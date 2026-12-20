//! The server's saves as files: the save folders under `data/save`, their archives under
//! `data/.meitou/backups` (made here, or uploaded), restoring one, the save the next start runs and
//! the automatic backups. Everything goes through Wings' file API, so it works with the server
//! stopped; only `save` and `load` need it running (they go through the console, see actions.rs).
use crate::{admin::Admin, meitou, wings::Wings};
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
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use utoipa::ToSchema;

pub const TICK: Duration = Duration::from_secs(5 * 60);
pub const MIN_INTERVAL: u32 = 30;
pub const MAX_INTERVAL: u32 = 7 * 24 * 60;
pub const MAX_KEEP: u32 = 200;
/// The slot the automatic backups and the "back up first" option save the running world to.
pub const PANEL_SLOT: &str = "panel-backup";
/// Answer of `start-save` asking for a new world.
pub const NEW_WORLD: &str = "@new";
/// A failed automatic backup is tried again after this long, whatever the interval.
const RETRY: Duration = Duration::from_secs(30 * 60);
const ARCHIVE_EXTENSIONS: &[&str] = &[
    ".tar.gz", ".tgz", ".tar.xz", ".tar.zst", ".tar.bz2", ".tar.lz4", ".tar", ".zip", ".7z",
];

#[derive(ToSchema, Serialize, Clone, Debug)]
pub struct SaveInfo {
    /// The folder under `data/save`, `group/name` for a save in a playthrough folder.
    pub name: String,
    /// `quicksave`, `autosave`, `shutdown`, `panel` or `manual`.
    pub kind: &'static str,
    /// When its `quick.save` was last written.
    pub modified: chrono::DateTime<chrono::Utc>,
    /// Bytes on disk, when Wings could count them.
    pub size: Option<u64>,
}

#[derive(ToSchema, Serialize, Clone, Debug)]
pub struct BackupInfo {
    /// The archive's file name in `data/.meitou/backups`.
    pub file: String,
    /// `manual`, `auto`, `before-load`, `before-restore`, `before-delete` or `upload`.
    pub kind: String,
    /// The save it was made from, for the panel's own archives.
    pub save: Option<String>,
    pub created: chrono::DateTime<chrono::Utc>,
    pub size: u64,
}

/// Automatic backups of one server, kept in [`meitou::BACKUP_SCHEDULE`].
#[derive(ToSchema, Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Schedule {
    pub enabled: bool,
    /// Minutes between two backups.
    pub interval_minutes: u32,
    /// Automatic backups kept; older ones are deleted.
    pub keep: u32,
    /// Save the running world to a fresh slot first, so the backup holds the world as it is now.
    pub save_first: bool,
}

impl Default for Schedule {
    fn default() -> Self {
        Self {
            enabled: false,
            interval_minutes: 6 * 60,
            keep: 12,
            save_first: true,
        }
    }
}

impl Schedule {
    pub fn parse(bytes: Option<&[u8]>) -> Self {
        bytes
            .and_then(|bytes| serde_json::from_slice::<Self>(bytes).ok())
            .map(|mut schedule| {
                schedule.interval_minutes =
                    schedule.interval_minutes.clamp(MIN_INTERVAL, MAX_INTERVAL);
                schedule.keep = schedule.keep.clamp(1, MAX_KEEP);
                schedule
            })
            .unwrap_or_default()
    }

    pub fn validate(&self) -> Result<(), String> {
        if !(MIN_INTERVAL..=MAX_INTERVAL).contains(&self.interval_minutes) {
            return Err(format!(
                "the interval must be between {MIN_INTERVAL} and {MAX_INTERVAL} minutes"
            ));
        }
        if !(1..=MAX_KEEP).contains(&self.keep) {
            return Err(format!("keep between 1 and {MAX_KEEP} backups"));
        }
        Ok(())
    }
}

/// What the automatic backup last did on a server.
#[derive(ToSchema, Serialize, Clone, Debug)]
pub struct LastRun {
    pub at: chrono::DateTime<chrono::Utc>,
    /// `backed-up`, `unchanged`, `no-save` or `error`.
    pub outcome: String,
    pub detail: Option<String>,
}

static LAST: LazyLock<Mutex<HashMap<uuid::Uuid, (Instant, LastRun)>>> =
    LazyLock::new(Default::default);

pub fn last_run(server: uuid::Uuid) -> Option<LastRun> {
    LAST.lock()
        .unwrap_or_else(|err| err.into_inner())
        .get(&server)
        .map(|(_, run)| run.clone())
}

fn record(server: uuid::Uuid, outcome: &str, detail: Option<String>) {
    LAST.lock().unwrap_or_else(|err| err.into_inner()).insert(
        server,
        (
            Instant::now(),
            LastRun {
                at: chrono::Utc::now(),
                outcome: outcome.into(),
                detail,
            },
        ),
    );
}

fn failed_recently(server: uuid::Uuid) -> bool {
    LAST.lock()
        .unwrap_or_else(|err| err.into_inner())
        .get(&server)
        .is_some_and(|(at, run)| run.outcome == "error" && at.elapsed() < RETRY)
}

/// A save path from the page: one folder name, or `group/name` (playthrough folders).
pub fn validate_save_path(path: &str) -> Result<(), String> {
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() > 2 {
        return Err("a save is a folder of data/save, or of one folder inside it".into());
    }
    parts.into_iter().try_for_each(meitou::validate_save_name)
}

/// `(parent directory, folder name)` of a save path.
pub fn split_save_path(path: &str) -> (String, &str) {
    match path.rsplit_once('/') {
        Some((group, name)) => (format!("{}/{group}", meitou::SAVE_DIR), name),
        None => (meitou::SAVE_DIR.to_string(), path),
    }
}

/// A backup archive's file name: no path, one line, an archive extension.
pub fn validate_backup_file(file: &str) -> Result<(), String> {
    if file.is_empty()
        || file.len() > 255
        || file.starts_with('.')
        || file
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\')
    {
        return Err("invalid backup file name".into());
    }
    if !is_archive(file) {
        return Err("a backup is a .tar.gz, .tar.xz, .tar.zst, .tar, .zip or .7z archive".into());
    }
    Ok(())
}

fn is_archive(file: &str) -> bool {
    let lower = file.to_ascii_lowercase();
    ARCHIVE_EXTENSIONS.iter().any(|ext| lower.ends_with(ext))
}

/// `<stamp>__<kind>__<save>.tar.gz`, the name of the panel's own archives.
pub fn backup_file_name(at: chrono::DateTime<chrono::Utc>, kind: &str, save: &str) -> String {
    let leaf = save.rsplit('/').next().unwrap_or(save);
    format!("{}__{kind}__{leaf}.tar.gz", at.format("%Y%m%d-%H%M%S"))
}

/// The kind and save of an archive name; uploads and other names are `upload`.
pub fn parse_backup_name(file: &str) -> (String, Option<String>) {
    let parsed = file.strip_suffix(".tar.gz").and_then(|stem| {
        let mut parts = stem.splitn(3, "__");
        let stamp = parts.next()?;
        let kind = parts.next()?;
        let save = parts.next()?;
        let valid_stamp = stamp.len() == 15
            && stamp
                .chars()
                .enumerate()
                .all(|(i, c)| if i == 8 { c == '-' } else { c.is_ascii_digit() });
        let known = matches!(
            kind,
            "manual" | "auto" | "before-load" | "before-restore" | "before-delete"
        );
        (valid_stamp && known && !save.is_empty())
            .then(|| (kind.to_string(), Some(save.to_string())))
    });
    parsed.unwrap_or_else(|| ("upload".to_string(), None))
}

fn utc(at: chrono::DateTime<chrono::Local>) -> chrono::DateTime<chrono::Utc> {
    at.with_timezone(&chrono::Utc)
}

/// The save folders, newest first. A folder without `quick.save` is a playthrough folder and is
/// looked into once, as Meitou does.
pub async fn scan(wings: &Wings<'_>, sizes: bool) -> Result<Vec<SaveInfo>, ApiResponse> {
    let Some(entries) = wings.list(meitou::SAVE_DIR).await? else {
        return Ok(Vec::new());
    };
    let folders: Vec<String> = entries
        .iter()
        .filter(|entry| entry.directory && !entry.name.starts_with('.'))
        .map(|entry| entry.name.to_string())
        .collect();

    let mut saves = Vec::new();
    let mut groups = Vec::new();
    let listed = futures_util::future::join_all(
        folders
            .iter()
            .map(|name| wings.list_owned(format!("{}/{name}", meitou::SAVE_DIR))),
    )
    .await;
    for (name, listing) in folders.iter().zip(listed) {
        let Some(children) = listing? else { continue };
        match children
            .iter()
            .find(|child| child.file && child.name == meitou::SAVE_MARKER)
        {
            Some(marker) => saves.push(SaveInfo {
                kind: meitou::save_kind(name),
                name: name.clone(),
                modified: utc(marker.modified),
                size: None,
            }),
            None => groups.extend(
                children
                    .iter()
                    .filter(|child| child.directory && !child.name.starts_with('.'))
                    .map(|child| format!("{name}/{}", child.name)),
            ),
        }
    }

    let listed = futures_util::future::join_all(
        groups
            .iter()
            .take(200)
            .map(|path| wings.list_owned(format!("{}/{path}", meitou::SAVE_DIR))),
    )
    .await;
    for (path, listing) in groups.iter().zip(listed) {
        let Some(children) = listing? else { continue };
        if let Some(marker) = children
            .iter()
            .find(|child| child.file && child.name == meitou::SAVE_MARKER)
        {
            saves.push(SaveInfo {
                kind: meitou::save_kind(path.rsplit('/').next().unwrap_or(path)),
                name: path.clone(),
                modified: utc(marker.modified),
                size: None,
            });
        }
    }

    if sizes {
        let counted =
            futures_util::future::join_all(saves.iter().map(|save| {
                wings.directory_size_owned(format!("{}/{}", meitou::SAVE_DIR, save.name))
            }))
            .await;
        for (save, size) in saves.iter_mut().zip(counted) {
            save.size = size.ok();
        }
    }
    saves.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(saves)
}

/// The archives in the backup folder, newest first.
pub async fn backups(wings: &Wings<'_>) -> Result<Vec<BackupInfo>, ApiResponse> {
    let Some(entries) = wings.list(meitou::BACKUP_DIR).await? else {
        return Ok(Vec::new());
    };
    let mut backups: Vec<BackupInfo> = entries
        .into_iter()
        .filter(|entry| entry.file && is_archive(&entry.name) && !entry.name.starts_with('.'))
        .map(|entry| {
            let (kind, save) = parse_backup_name(&entry.name);
            BackupInfo {
                file: entry.name.to_string(),
                kind,
                save,
                created: utc(entry.modified),
                size: entry.size,
            }
        })
        .collect();
    backups.sort_by(|a, b| b.created.cmp(&a.created).then_with(|| a.file.cmp(&b.file)));
    Ok(backups)
}

/// Packs a save folder into a new archive of the backup folder and returns its file name.
pub async fn create_backup(
    wings: &Wings<'_>,
    save: &str,
    kind: &str,
) -> Result<String, ApiResponse> {
    validate_save_path(save).map_err(crate::routes::context::unprocessable)?;
    let (parent, leaf) = split_save_path(save);
    let file = backup_file_name(chrono::Utc::now(), kind, save);
    wings
        .compress(&parent, &[leaf], &file, wings_api::ArchiveFormat::TarGz)
        .await?;
    // the archive is written next to the save, then moved out of the save root
    let relative_parent = parent.trim_start_matches("data/");
    let moved = wings
        .rename(
            "data",
            &format!("{relative_parent}/{file}"),
            &format!(".meitou/backups/{file}"),
        )
        .await;
    if let Err(err) = moved {
        let _ = wings.delete(&parent, &[file.as_str()]).await;
        return Err(err);
    }
    Ok(file)
}

/// Unpacks an archive of the backup folder and puts the save it holds at `data/save/<target>`.
/// The archive may hold the save folder or the folder's content.
pub async fn restore(
    wings: &Wings<'_>,
    file: &str,
    target: &str,
    replace: bool,
) -> Result<(), ApiResponse> {
    let staging = format!("{:016x}", rand::random::<u64>());
    let staging_dir = format!("{}/{staging}", meitou::RESTORE_DIR);
    // Never move the only copy of an archive into a directory scheduled for cleanup.
    let copy = format!(".restore-{staging}");
    wings
        .copy(&format!("{}/{file}", meitou::BACKUP_DIR), &copy)
        .await?;
    if let Err(err) = wings
        .rename(
            "data/.meitou",
            &format!("backups/{copy}"),
            &format!("restore/{staging}/{file}"),
        )
        .await
    {
        let _ = wings.delete(meitou::BACKUP_DIR, &[copy.as_str()]).await;
        return Err(err);
    }
    let result = async {
        wings.decompress(&staging_dir, file).await?;
        wings.delete(&staging_dir, &[file]).await?;
        let found = find_save(wings, &staging_dir).await?;
        let from = match found.as_deref() {
            Some("") => format!(".meitou/restore/{staging}"),
            Some(inner) => format!(".meitou/restore/{staging}/{inner}"),
            None => {
                return Err(crate::routes::context::unprocessable(
                    "the archive holds no Meitou save (no quick.save inside)",
                ));
            }
        };
        let destination = format!("save/{target}");
        if !replace {
            return wings.rename("data", &from, &destination).await;
        }

        // Only displace a validated slot after extraction. Keep the rollback folder
        // outside staging so even a failed rollback survives cleanup.
        let rollback = format!("previous-{staging}");
        let previous = format!(".meitou/restore/{rollback}");
        wings.rename("data", &destination, &previous).await?;
        if let Err(err) = wings.rename("data", &from, &destination).await {
            if wings.rename("data", &previous, &destination).await.is_err() {
                return Err(crate::routes::context::conflict(format!(
                    "restore failed; the previous save remains at data/{previous}"
                )));
            }
            return Err(err);
        }
        let _ = wings
            .delete(meitou::RESTORE_DIR, &[rollback.as_str()])
            .await;
        Ok(())
    }
    .await;
    let _ = wings.delete(meitou::RESTORE_DIR, &[staging.as_str()]).await;
    result
}

/// The folder (relative to `root`, `""` for `root` itself) holding `quick.save`, two levels deep
/// at most; an archive with several saves is refused.
async fn find_save(wings: &Wings<'_>, root: &str) -> Result<Option<String>, ApiResponse> {
    let has_marker = |entries: &[wings_api::DirectoryEntry]| {
        entries
            .iter()
            .any(|entry| entry.file && entry.name == meitou::SAVE_MARKER)
    };
    let Some(top) = wings.list(root).await? else {
        return Ok(None);
    };
    if has_marker(&top) {
        return Ok(Some(String::new()));
    }
    let mut found = Vec::new();
    let mut queue: Vec<String> = top
        .iter()
        .filter(|entry| entry.directory)
        .map(|entry| entry.name.to_string())
        .collect();
    for depth in 0..2 {
        let mut next = Vec::new();
        for path in queue.iter().take(64) {
            let Some(children) = wings.list(&format!("{root}/{path}")).await? else {
                continue;
            };
            if has_marker(&children) {
                found.push(path.clone());
            } else if depth == 0 {
                next.extend(
                    children
                        .iter()
                        .filter(|child| child.directory)
                        .map(|child| format!("{path}/{}", child.name)),
                );
            }
        }
        queue = next;
    }
    match found.len() {
        0 => Ok(None),
        1 => Ok(found.pop()),
        _ => Err(crate::routes::context::unprocessable(format!(
            "the archive holds {} saves ({}): unpack it in Files and keep one",
            found.len(),
            found.join(", ")
        ))),
    }
}

/// What the next start runs, from [`meitou::START_SAVE`].
pub fn parse_start(bytes: Option<&[u8]>) -> Option<String> {
    let text = String::from_utf8_lossy(bytes?).trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// Whether the server's start script reads [`meitou::START_SAVE`] (eggs from this release on).
pub async fn start_supported(wings: &Wings<'_>) -> bool {
    matches!(
        wings.read("start.sh", 256 * 1024).await,
        Ok(Some(bytes)) if String::from_utf8_lossy(&bytes).contains(".meitou/start-save")
    )
}

/// Never overwrite the slot we are about to load or import.
pub fn safety_slot(source: &str) -> &'static str {
    if source.eq_ignore_ascii_case(PANEL_SLOT) {
        "panel-before-load"
    } else {
        PANEL_SLOT
    }
}

/// Saves the running world to a panel slot and waits for the write.
pub async fn save_now(wings: &Wings<'_>, slot: &str) -> Result<(), String> {
    let admin = Admin::connect(wings).await.map_err(|err| err.0)?;
    let reply = admin
        .command(&format!("save {slot}"))
        .await
        .map_err(|err| err.0)?;
    if reply.starts_with("saved") {
        Ok(())
    } else {
        Err(format!("the server did not save: {reply}"))
    }
}

/// Status of the running server: players connected and whether its clock is paused.
async fn activity(wings: &Wings<'_>) -> Option<(usize, bool)> {
    let admin = Admin::connect(wings).await.ok()?;
    let reply = admin.command("status --json").await.ok()?;
    let status: serde_json::Value = serde_json::from_str(&reply).ok()?;
    let players = status
        .get("players")
        .and_then(serde_json::Value::as_array)
        .map_or(0, Vec::len);
    let paused = status
        .get("paused")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    Some((players, paused))
}

/// Deletes the automatic backups beyond `keep`, oldest first.
pub async fn prune(wings: &Wings<'_>, keep: u32) -> Result<usize, ApiResponse> {
    let old: Vec<String> = backups(wings)
        .await?
        .into_iter()
        .filter(|backup| backup.kind == "auto")
        .skip(keep as usize)
        .map(|backup| backup.file)
        .collect();
    if !old.is_empty() {
        let files: Vec<&str> = old.iter().map(String::as_str).collect();
        wings.delete(meitou::BACKUP_DIR, &files).await?;
    }
    Ok(old.len())
}

async fn log_activity(state: &State, server: uuid::Uuid, event: &str, data: serde_json::Value) {
    if let Err(err) = ServerActivity::create(
        state,
        CreateServerActivityOptions {
            server_uuid: server,
            user_uuid: None,
            impersonator_uuid: None,
            api_key_uuid: None,
            schedule_uuid: None,
            event: event.into(),
            ip: None,
            data,
            created: None,
        },
    )
    .await
    {
        tracing::warn!(server = %server, "meitou: activity not recorded: {err:?}");
    }
}

async fn check_server(state: &State, server: &Server) -> Result<(), String> {
    let wings = Wings::connect(state, server)
        .await
        .map_err(|_| "the node could not be reached".to_string())?;
    let schedule = Schedule::parse(
        wings
            .read(meitou::BACKUP_SCHEDULE, 4096)
            .await
            .map_err(|_| "the server files could not be read".to_string())?
            .as_deref(),
    );
    if !schedule.enabled || failed_recently(server.uuid) {
        return Ok(());
    }
    let listing = |_: ApiResponse| "the saves could not be listed".to_string();
    let last_auto = backups(&wings)
        .await
        .map_err(listing)?
        .into_iter()
        .find(|backup| backup.kind == "auto")
        .map(|backup| backup.created);
    let interval = chrono::Duration::minutes(i64::from(schedule.interval_minutes));
    let now = chrono::Utc::now();
    if last_auto.is_some_and(|at| now - at < interval) {
        return Ok(());
    }

    let running = matches!(
        wings.power_state().await,
        Ok(wings_api::ServerState::Running)
    );
    // a running world nobody plays in (or paused) changes no more than a stopped one
    let live = if running {
        activity(&wings).await
    } else {
        None
    };
    let active = live.is_some_and(|(players, paused)| players > 0 || !paused);

    let saved_now = active
        && schedule.save_first
        && match save_now(&wings, PANEL_SLOT).await {
            Ok(()) => true,
            Err(err) => {
                tracing::debug!(server = %server.uuid, "meitou backups: {err}");
                false
            }
        };
    let source = if saved_now {
        PANEL_SLOT.to_string()
    } else {
        let saves = scan(&wings, false).await.map_err(listing)?;
        let Some(newest) = saves.first() else {
            record(server.uuid, "no-save", None);
            return Ok(());
        };
        if !active && last_auto.is_some_and(|at| newest.modified <= at) {
            record(server.uuid, "unchanged", None);
            return Ok(());
        }
        newest.name.clone()
    };
    let file = create_backup(&wings, &source, "auto")
        .await
        .map_err(|_| format!("{source} could not be archived"))?;
    let pruned = prune(&wings, schedule.keep).await.unwrap_or(0);
    record(server.uuid, "backed-up", Some(file.clone()));
    log_activity(
        state,
        server.uuid,
        "server:meitou.saves.auto-backup",
        serde_json::json!({ "save": source, "file": file, "pruned": pruned }),
    )
    .await;
    Ok(())
}

/// One pass of the automatic backups over every Meitou server of the panel.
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
                tracing::debug!(server = %server.uuid, "meitou backups: {err}");
                record(server.uuid, "error", Some(err));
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
    fn safety_slot_never_overwrites_source() {
        for name in [PANEL_SLOT, "PANEL-BACKUP", "panel-before-load", "quicksave"] {
            assert!(!safety_slot(name).eq_ignore_ascii_case(name));
        }
    }

    #[test]
    fn backup_names_round_trip() {
        let at = chrono::DateTime::from_timestamp(1_766_180_700, 0).unwrap();
        let file = backup_file_name(at, "auto", "group/My world");
        assert_eq!(file, "20251219-214500__auto__My world.tar.gz");
        assert_eq!(
            parse_backup_name(&file),
            ("auto".to_string(), Some("My world".to_string()))
        );
        assert_eq!(
            parse_backup_name("my-upload.zip"),
            ("upload".to_string(), None)
        );
        assert_eq!(
            parse_backup_name("20251219-214500__weird__x.tar.gz"),
            ("upload".to_string(), None)
        );
        assert!(validate_backup_file(&file).is_ok());
        assert!(validate_backup_file("../x.zip").is_err());
        assert!(validate_backup_file("notes.txt").is_err());
    }

    #[test]
    fn save_paths() {
        assert!(validate_save_path("quicksave").is_ok());
        assert!(validate_save_path("run 2/autosave1").is_ok());
        assert!(validate_save_path("a/b/c").is_err());
        assert!(validate_save_path("../x").is_err());
        assert_eq!(split_save_path("x"), ("data/save".to_string(), "x"));
        assert_eq!(split_save_path("g/x"), ("data/save/g".to_string(), "x"));
    }

    #[test]
    fn schedule_defaults_and_bounds() {
        let parsed = Schedule::parse(Some(br#"{"enabled":true,"interval_minutes":1,"keep":0}"#));
        assert!(parsed.enabled);
        assert_eq!(parsed.interval_minutes, MIN_INTERVAL);
        assert_eq!(parsed.keep, 1);
        assert_eq!(Schedule::parse(None), Schedule::default());
        assert!(
            Schedule {
                keep: 0,
                ..Default::default()
            }
            .validate()
            .is_err()
        );
        assert_eq!(parse_start(Some(b" @new\n")).as_deref(), Some(NEW_WORLD));
        assert_eq!(parse_start(Some(b"\n")), None);
    }
}
