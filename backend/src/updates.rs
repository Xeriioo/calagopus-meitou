//! Workshop mod updates. `start.sh` downloads them at each start (SteamCMD); this module decides
//! when a start is worth it: it compares the enabled Workshop mods with Steam and, when updates
//! wait and nobody is connected, restarts the server. Players' clients update their mods on their
//! own and Meitou refuses a player whose mods differ, so a server left behind locks everyone out.
use crate::{admin::Admin, meitou, wings::Wings, workshop};
use serde::{Deserialize, Serialize};
use shared::{
    State,
    models::{
        CreatableModel,
        server::Server,
        server_activity::{CreateServerActivityOptions, ServerActivity},
    },
    response::ApiResponse,
};
use std::{
    collections::{HashMap, HashSet},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use utoipa::ToSchema;

/// How often the background task looks at the servers; each server has its own interval on top.
pub const TICK: Duration = Duration::from_secs(5 * 60);
pub const MIN_INTERVAL: u32 = 15;
pub const MAX_INTERVAL: u32 = 24 * 60;
const HISTORY_LIMIT: usize = 200;

#[derive(ToSchema, Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct AutoUpdate {
    /// Restart the server when Workshop updates wait and no player is connected.
    pub enabled: bool,
    /// Minutes between two checks.
    pub interval_minutes: u32,
}

impl Default for AutoUpdate {
    fn default() -> Self {
        Self {
            enabled: true,
            interval_minutes: 60,
        }
    }
}

impl AutoUpdate {
    pub fn parse(bytes: Option<&[u8]>) -> Self {
        bytes
            .and_then(|bytes| serde_json::from_slice::<Self>(bytes).ok())
            .map(|mut settings| {
                settings.interval_minutes =
                    settings.interval_minutes.clamp(MIN_INTERVAL, MAX_INTERVAL);
                settings
            })
            .unwrap_or_default()
    }
}

/// A Workshop mod newer on Steam than the copy installed, or queued to be added.
#[derive(ToSchema, Serialize, Clone, Debug)]
pub struct Pending {
    pub id: String,
    pub title: Option<String>,
    /// `update` or `add`.
    pub kind: &'static str,
    /// Unix seconds of the installed copy, when known.
    pub installed: Option<i64>,
    /// Unix seconds of the Workshop's current upload.
    pub workshop: Option<i64>,
}

#[derive(ToSchema, Serialize, Clone, Debug)]
pub struct HistoryEntry {
    /// Unix seconds.
    pub at: i64,
    pub id: String,
    /// `updated`, `added` or `failed`.
    pub kind: String,
    pub previous: Option<i64>,
    pub current: Option<i64>,
}

/// What the background task last did on a server, for the mods page.
#[derive(ToSchema, Serialize, Clone, Debug)]
pub struct LastCheck {
    pub at: chrono::DateTime<chrono::Utc>,
    pub pending: usize,
    /// `up-to-date`, `restarted`, `waiting-for-players`, `offline`, `disabled` or `error`.
    pub outcome: String,
    pub detail: Option<String>,
}

static LAST: LazyLock<Mutex<HashMap<uuid::Uuid, (Instant, LastCheck)>>> =
    LazyLock::new(Default::default);

pub fn last_check(server: uuid::Uuid) -> Option<LastCheck> {
    LAST.lock()
        .unwrap_or_else(|err| err.into_inner())
        .get(&server)
        .map(|(_, check)| check.clone())
}

fn record(server: uuid::Uuid, pending: usize, outcome: &str, detail: Option<String>) {
    LAST.lock().unwrap_or_else(|err| err.into_inner()).insert(
        server,
        (
            Instant::now(),
            LastCheck {
                at: chrono::Utc::now(),
                pending,
                outcome: outcome.into(),
                detail,
            },
        ),
    );
}

fn due(server: uuid::Uuid, interval: Duration) -> bool {
    LAST.lock()
        .unwrap_or_else(|err| err.into_inner())
        .get(&server)
        .is_none_or(|(at, _)| at.elapsed() + Duration::from_secs(30) >= interval)
}

/// `id \t time_updated` lines.
pub fn parse_state(text: &str) -> HashMap<String, i64> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.trim_end_matches('\r').split('\t');
            let id = fields.next()?.trim();
            let time = fields.next()?.trim().parse().ok()?;
            id.chars()
                .all(|c| c.is_ascii_digit())
                .then(|| (id.to_string(), time))
        })
        .collect()
}

/// Newest first.
pub fn parse_history(text: &str) -> Vec<HistoryEntry> {
    let number = |value: Option<&str>| value.and_then(|v| v.trim().parse::<i64>().ok());
    let mut entries: Vec<HistoryEntry> = text
        .lines()
        .filter_map(|line| {
            let mut fields = line.trim_end_matches('\r').split('\t');
            let at = number(fields.next())?;
            let id = fields.next()?.trim().to_string();
            let kind = fields.next()?.trim().to_string();
            Some(HistoryEntry {
                at,
                id,
                kind,
                previous: number(fields.next()),
                current: number(fields.next()),
            })
        })
        .collect();
    entries.reverse();
    entries.truncate(HISTORY_LIMIT);
    entries
}

pub fn parse_queue(text: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    text.lines()
        .map(|line| line.trim().to_string())
        .filter(|id| !id.is_empty() && id.len() <= 20 && id.chars().all(|c| c.is_ascii_digit()))
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

/// A Workshop id from an id or a `steamcommunity.com/sharedfiles/filedetails/?id=` link.
pub fn workshop_id(input: &str) -> Option<String> {
    let input = input.trim();
    let candidate = match input.find("id=") {
        Some(start) => input[start + 3..]
            .split(|c: char| !c.is_ascii_digit())
            .next()
            .unwrap_or_default(),
        None => input,
    };
    (!candidate.is_empty()
        && candidate.len() <= 20
        && candidate.chars().all(|c| c.is_ascii_digit()))
    .then(|| candidate.to_string())
}

/// The enabled Workshop mods' ids, in load order.
pub fn enabled_workshop_ids(enabled: &[String], installed: &[meitou::InstalledMod]) -> Vec<String> {
    let by_entry: HashMap<&str, &str> = installed
        .iter()
        .filter_map(|m| Some((m.entry.as_str(), m.workshop_id.as_deref()?)))
        .collect();
    let mut seen = HashSet::new();
    enabled
        .iter()
        .filter_map(|entry| by_entry.get(entry.as_str()))
        .map(|id| id.to_string())
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

pub struct Overview {
    pub pending: Vec<Pending>,
    pub queued: Vec<String>,
    pub history: Vec<HistoryEntry>,
    pub settings: AutoUpdate,
    /// Whether `start.sh` has recorded installed times yet (servers on the older egg have not).
    pub tracking: bool,
}

fn text(bytes: Option<Vec<u8>>) -> String {
    bytes
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default()
}

/// What waits for the next start, read from the server's files and Steam.
pub async fn overview(wings: &Wings<'_>) -> Result<Overview, ApiResponse> {
    let (cfg, inventory, state, queue, history, settings) = tokio::try_join!(
        wings.read(meitou::MODS_CFG, meitou::MAX_TEXT_FILE),
        wings.read(meitou::INVENTORY, 4 * meitou::MAX_TEXT_FILE),
        wings.read(meitou::WORKSHOP_STATE, meitou::MAX_TEXT_FILE),
        wings.read(meitou::WORKSHOP_QUEUE, 64 * 1024),
        wings.read(meitou::MODS_HISTORY, 2 * meitou::MAX_TEXT_FILE),
        wings.read(meitou::AUTO_UPDATE, 4096),
    )?;
    let settings = AutoUpdate::parse(settings.as_deref());
    let tracking = state.is_some();
    let enabled = meitou::parse_mods_cfg(&text(cfg));
    let installed = meitou::parse_inventory(&text(inventory));
    let state = parse_state(&text(state));
    let queued = parse_queue(&text(queue));
    let history = parse_history(&text(history));

    let ids = enabled_workshop_ids(&enabled, &installed);
    let mut lookup: Vec<String> = ids
        .iter()
        .filter(|id| state.contains_key(*id))
        .cloned()
        .chain(queued.iter().cloned())
        .collect();
    lookup.sort();
    lookup.dedup();
    let details = if lookup.is_empty() {
        HashMap::new()
    } else {
        workshop::items(&lookup).await.map_err(|err| {
            ApiResponse::error(err).with_status(axum::http::StatusCode::BAD_GATEWAY)
        })?
    };

    let mut pending: Vec<Pending> = ids
        .iter()
        .filter_map(|id| {
            let installed = *state.get(id)?;
            let item = details.get(id)?;
            let current = item.time_updated?;
            (current > installed).then(|| Pending {
                id: id.clone(),
                title: Some(item.title.clone()),
                kind: "update",
                installed: Some(installed),
                workshop: Some(current),
            })
        })
        .collect();
    pending.extend(queued.iter().map(|id| Pending {
        id: id.clone(),
        title: details.get(id).map(|item| item.title.clone()),
        kind: "add",
        installed: None,
        workshop: details.get(id).and_then(|item| item.time_updated),
    }));

    Ok(Overview {
        pending,
        queued,
        history,
        settings,
        tracking,
    })
}

async fn players_online(wings: &Wings<'_>) -> Result<usize, String> {
    let admin = Admin::connect(wings).await.map_err(|err| err.0)?;
    let reply = admin.command("status --json").await.map_err(|err| err.0)?;
    let status: serde_json::Value = serde_json::from_str(&reply)
        .map_err(|_| "the server status could not be read".to_string())?;
    Ok(status
        .get("players")
        .and_then(serde_json::Value::as_array)
        .map_or(0, Vec::len))
}

/// Restarts the server through Wings; its stop command saves the world first.
pub async fn restart(wings: &Wings<'_>) -> Result<(), ApiResponse> {
    wings
        .client()
        .post_servers_server_power(
            wings.server_uuid(),
            &wings_api::servers_server_power::post::RequestBody {
                action: wings_api::ServerPowerAction::Restart,
                wait_seconds: None,
            },
        )
        .await?;
    Ok(())
}

async fn check_server(state: &State, server: &Server) -> Result<(), String> {
    let wings = Wings::connect(state, server)
        .await
        .map_err(|_| "the node could not be reached".to_string())?;
    let settings = AutoUpdate::parse(
        wings
            .read(meitou::AUTO_UPDATE, 4096)
            .await
            .map_err(|_| "the server files could not be read".to_string())?
            .as_deref(),
    );
    if !due(
        server.uuid,
        Duration::from_secs(u64::from(settings.interval_minutes) * 60),
    ) {
        return Ok(());
    }
    if !settings.enabled {
        record(server.uuid, 0, "disabled", None);
        return Ok(());
    }
    if !matches!(
        wings
            .power_state()
            .await
            .map_err(|_| "the server state could not be read".to_string())?,
        wings_api::ServerState::Running
    ) {
        record(server.uuid, 0, "offline", None);
        return Ok(());
    }

    let overview = overview(&wings)
        .await
        .map_err(|_| "the mods could not be compared with the Workshop".to_string())?;
    let count = overview.pending.len();
    if count == 0 {
        record(server.uuid, 0, "up-to-date", None);
        return Ok(());
    }

    let players = players_online(&wings).await?;
    if players > 0 {
        record(
            server.uuid,
            count,
            "waiting-for-players",
            Some(format!("{players} connected")),
        );
        return Ok(());
    }

    restart(&wings)
        .await
        .map_err(|_| "the restart was refused by the node".to_string())?;
    record(server.uuid, count, "restarted", None);
    let ids: Vec<&str> = overview.pending.iter().map(|p| p.id.as_str()).collect();
    if let Err(err) = ServerActivity::create(
        state,
        CreateServerActivityOptions {
            server_uuid: server.uuid,
            user_uuid: None,
            impersonator_uuid: None,
            api_key_uuid: None,
            schedule_uuid: None,
            event: "server:meitou.mods.auto-update".into(),
            ip: None,
            data: serde_json::json!({ "mods": ids }),
            created: None,
        },
    )
    .await
    {
        tracing::warn!(server = %server.uuid, "meitou: activity not recorded: {err:?}");
    }
    tracing::info!(server = %server.uuid, mods = count, "meitou: restarted an empty server for Workshop updates");
    Ok(())
}

/// One pass over every Meitou server of the panel.
pub async fn run(state: &State) -> Result<(), anyhow::Error> {
    let mut page = 1;
    loop {
        let servers = Server::all_with_pagination(&state.database, page, 100, None).await?;
        for server in servers
            .data
            .iter()
            .filter(|server| server.egg.name.to_lowercase().contains("meitou"))
        {
            if server.status.is_some() || server.suspended {
                continue;
            }
            if let Err(err) = check_server(state, server).await {
                tracing::debug!(server = %server.uuid, "meitou auto-update: {err}");
                record(server.uuid, 0, "error", Some(err));
            }
        }
        if page * servers.per_page >= servers.total {
            break;
        }
        page += 1;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ids_from_links() {
        assert_eq!(workshop_id("1116463641").as_deref(), Some("1116463641"));
        assert_eq!(
            workshop_id(
                "https://steamcommunity.com/sharedfiles/filedetails/?id=1116463641&searchtext=x"
            )
            .as_deref(),
            Some("1116463641")
        );
        assert_eq!(workshop_id("hello"), None);
        assert_eq!(workshop_id("?id="), None);
    }

    #[test]
    fn parses_state_history_and_queue() {
        let state = parse_state("1\t100\r\n2\tx\nabc\t5\n");
        assert_eq!(state.get("1"), Some(&100));
        assert_eq!(state.len(), 1);

        let history = parse_history("10\t1\tupdated\t5\t9\n20\t2\tadded\t-\t7\n");
        assert_eq!(history[0].id, "2");
        assert_eq!(history[0].previous, None);
        assert_eq!(history[1].current, Some(9));

        assert_eq!(parse_queue("12\n12\nx\n 34 \n"), vec!["12", "34"]);
    }

    #[test]
    fn keeps_enabled_workshop_mods_in_order() {
        let installed = meitou::parse_inventory(
            "workshop\t2\tB.mod\tB\t\nworkshop\t1\tA.mod\tA\t\nlocal\t\tC.mod\t\t\n",
        );
        let enabled = vec!["A.mod".to_string(), "C.mod".into(), "B.mod".into()];
        assert_eq!(enabled_workshop_ids(&enabled, &installed), vec!["1", "2"]);
    }

    #[test]
    fn clamps_the_interval() {
        let settings = AutoUpdate::parse(Some(br#"{"enabled":false,"interval_minutes":1}"#));
        assert!(!settings.enabled);
        assert_eq!(settings.interval_minutes, MIN_INTERVAL);
        assert_eq!(AutoUpdate::parse(Some(b"nope")), AutoUpdate::default());
    }
}
