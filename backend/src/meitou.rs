//! Meitou server files and formats: where the egg keeps things, the load order, the mod inventory
//! `start.sh` writes, the world settings file and the console command arguments.
use serde::Serialize;
use serde_json::{Map, Value};
use utoipa::ToSchema;

/// `port=<n>` and `password=<text>` lines, rewritten by `start.sh` at each start.
pub const ADMIN_SECRET: &str = "data/.meitou/admin.secret";
/// The server's own load order (`MEITOU_MODS_CFG`); seeded from the Kenshi install's on first start.
pub const MODS_CFG: &str = "data/mods.cfg";
/// Tab-separated list of the mods found in the Kenshi install, written by `start.sh`.
pub const INVENTORY: &str = "data/.meitou/mods.tsv";
/// World settings read by `--server` runs ([`SETTINGS`] keys).
pub const SETTINGS_FILE: &str = "data/meitou.server.json";
/// The installed release tag (`v0.35.0`), written by the installer.
pub const VERSION_FILE: &str = "meitou/VERSION";
/// `id \t time_updated` of each Workshop item as installed, kept by `start.sh`.
pub const WORKSHOP_STATE: &str = "data/.meitou/workshop.tsv";
/// Workshop ids to download and append to the load order at the next start.
pub const WORKSHOP_QUEUE: &str = "data/.meitou/workshop-add.txt";
/// `unix time \t id \t updated|added|failed \t previous \t new` lines, appended by `start.sh`.
pub const MODS_HISTORY: &str = "data/.meitou/mods-history.tsv";
/// Automatic mod updates of this server ([`crate::updates::AutoUpdate`]).
pub const AUTO_UPDATE: &str = "data/.meitou/auto-update.json";
/// The public mod list link ([`crate::share::Share`]); empty when off.
pub const SHARE: &str = "data/.meitou/share.json";
/// Meitou's save root: one folder a save, holding `quick.save`.
pub const SAVE_DIR: &str = "data/save";
/// The file that makes a folder a save.
pub const SAVE_MARKER: &str = "quick.save";
/// Save archives made by the panel (`<stamp>__<kind>__<save>.tar.gz`) or uploaded.
pub const BACKUP_DIR: &str = "data/.meitou/backups";
/// Where an archive is unpacked before its save joins [`SAVE_DIR`].
pub const RESTORE_DIR: &str = "data/.meitou/restore";
/// What the next start runs: a save name (`--load`) or `@new` (`--new-game`); read once by `start.sh`.
pub const START_SAVE: &str = "data/.meitou/start-save";
/// Automatic backups of this server ([`crate::saves::Schedule`]).
pub const BACKUP_SCHEDULE: &str = "data/.meitou/save-backups.json";
/// Meitou's user config in the data folder: the mods' settings (`modSettings`) among others.
pub const USER_CONFIG: &str = "data/meitou.user.json";

pub const MAX_MODS: usize = 2048;
pub const MAX_TEXT_FILE: u64 = 1024 * 1024;

pub fn parse_admin_secret(text: &str) -> Option<(u16, String)> {
    let mut port = None;
    let mut password = None;
    for line in text.lines() {
        match line.trim_end_matches('\r').split_once('=') {
            Some(("port", value)) => port = value.trim().parse::<u16>().ok(),
            Some(("password", value)) if !value.is_empty() => password = Some(value.to_string()),
            _ => {}
        }
    }
    Some((port.filter(|port| *port != 0)?, password?))
}

/// The entries of a `mods.cfg`, in load order (`Name.mod` lines).
pub fn parse_mods_cfg(text: &str) -> Vec<String> {
    text.lines()
        .map(|line| line.trim_end_matches('\r').trim())
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect()
}

/// A `mods.cfg` with Windows line endings, as the game writes it.
pub fn render_mods_cfg(entries: &[String]) -> String {
    let mut out = String::new();
    for entry in entries {
        out.push_str(entry);
        out.push_str("\r\n");
    }
    out
}

/// A load order entry: a mod file name the game can look up, never a path or a control line.
pub fn validate_mod_entry(entry: &str) -> Result<(), String> {
    if entry.is_empty() || entry.len() > 255 {
        return Err("a mod name must have 1 to 255 characters".into());
    }
    if entry.chars().any(char::is_control) || entry.contains(['/', '\\']) {
        return Err(format!("invalid mod name: {entry}"));
    }
    if entry.starts_with(['#', ';', '.']) {
        return Err(format!(
            "a mod name cannot start with '#', ';' or '.': {entry}"
        ));
    }
    Ok(())
}

#[derive(ToSchema, Serialize, Clone, Debug, PartialEq)]
pub struct InstalledMod {
    /// The load order entry, `Name.mod`.
    pub entry: String,
    /// `workshop` or `local` (the install's `mods/` folder).
    pub source: String,
    pub workshop_id: Option<String>,
    pub title: Option<String>,
    /// The `.info` file's `lastUpdate` (the mod's upload time as the copy knows it).
    pub last_update: Option<String>,
    /// The code mod id of its `meitou.json`, the key of its settings in `meitou.user.json`.
    pub code_id: Option<String>,
    /// Whether the mod carries KenshiLua scripts (`scripts/init/*.lua`).
    pub lua: bool,
}

/// The inventory `start.sh` writes: `source \t workshop id \t Name.mod \t title \t lastUpdate`,
/// then on newer eggs `\t code mod id \t lua` (`1` when it has scripts).
pub fn parse_inventory(text: &str) -> Vec<InstalledMod> {
    let optional = |value: Option<&str>| {
        value
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    };
    text.lines()
        .filter_map(|line| {
            let mut fields = line.trim_end_matches('\r').split('\t');
            let source = fields.next()?.trim();
            if source != "workshop" && source != "local" {
                return None;
            }
            let workshop_id =
                optional(fields.next()).filter(|id| id.chars().all(|c| c.is_ascii_digit()));
            let entry = optional(fields.next())?;
            Some(InstalledMod {
                entry,
                source: source.to_string(),
                workshop_id,
                title: optional(fields.next()),
                last_update: optional(fields.next()),
                code_id: optional(fields.next()).filter(|id| valid_mod_id(id)),
                lua: fields.next().is_some_and(|flag| flag.trim() == "1"),
            })
        })
        .take(MAX_MODS * 2)
        .collect()
}

/// A player identity or name as a single console argument.
pub fn validate_target(target: &str) -> Result<(), String> {
    if target.is_empty() || target.len() > 128 {
        return Err("a player must have 1 to 128 characters".into());
    }
    if target
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '"')
    {
        return Err("use the player's identity: names with spaces cannot be passed".into());
    }
    Ok(())
}

/// Free text at the end of a command (announces, ban reasons): one line.
pub fn clean_text(text: &str, max: usize) -> Result<String, String> {
    let text = text.trim();
    if text.chars().any(char::is_control) {
        return Err("the text must be a single line".into());
    }
    if text.chars().count() > max {
        return Err(format!("the text is limited to {max} characters"));
    }
    Ok(text.to_string())
}

/// A save folder name as Meitou accepts one (`SaveCatalog.ValidateName`): 1 to 80 characters, no
/// path or control character, no leading or trailing dot or space, no reserved device name. A
/// leading dot is refused too: the egg's own folders are hidden ones.
pub fn validate_save_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.chars().count() > 80 {
        return Err("a save name must have 1 to 80 characters".into());
    }
    if name != name.trim() || name.starts_with('.') || name.ends_with('.') {
        return Err("a save name cannot start or end with a space or a dot".into());
    }
    if name
        .chars()
        .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
    {
        return Err("a save name cannot hold < > : \" / \\ | ? * or control characters".into());
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let numbered = stem.len() == 4
        && (stem.starts_with("COM") || stem.starts_with("LPT"))
        && stem.as_bytes()[3].is_ascii_digit();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered {
        return Err("this save name is reserved by the operating system".into());
    }
    Ok(())
}

/// A save name as one console argument, quoted when it holds spaces.
pub fn save_argument(name: &str) -> Result<String, String> {
    let name = name.trim();
    validate_save_name(name)?;
    Ok(if name.contains(char::is_whitespace) {
        format!("\"{name}\"")
    } else {
        name.to_string()
    })
}

/// Names the game picks itself: `quicksave`, `autosave<n>` and `shutdown` (the `stop` save).
pub fn save_kind(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower == "quicksave" {
        "quicksave"
    } else if lower
        .strip_prefix("autosave")
        .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
    {
        "autosave"
    } else if lower == "shutdown" {
        "shutdown"
    } else if lower.starts_with("panel-") {
        "panel"
    } else {
        "manual"
    }
}

/// A code mod id (`meitou.json`: letters, digits, `. _ -`) or a Lua mod's `lua:<name>` key, as
/// `meitou.user.json` keys them: one short line.
pub fn valid_mod_id(id: &str) -> bool {
    let bare = id.strip_prefix("lua:").unwrap_or(id);
    !bare.trim().is_empty() && bare.chars().count() <= 128 && !bare.chars().any(char::is_control)
}

#[derive(Clone, Copy, Debug)]
pub enum Kind {
    Switch,
    Integer(i64, i64),
    Number(f64, f64),
    Text(usize),
}

/// The `meitou.server.json` keys the page edits. The command line the egg builds (port, player
/// mode, player cap, pause, message of the day, navmesh prebake, admin and RCON) wins over the
/// file, so those keys are left out.
pub const SETTINGS: &[(&str, Kind)] = &[
    ("serverName", Kind::Text(48)),
    ("allowNonLatinNames", Kind::Switch),
    ("public", Kind::Switch),
    ("publicPort", Kind::Integer(1, 65535)),
    ("freezeOffline", Kind::Switch),
    ("noOfflineRaids", Kind::Switch),
    ("offlineCagesOpen", Kind::Switch),
    ("mutualWar", Kind::Switch),
    ("pvpZone", Kind::Text(200)),
    ("noSparring", Kind::Switch),
    ("maxCoalitionFactions", Kind::Integer(0, 64)),
    ("warOpenReinforcements", Kind::Switch),
    ("bossLootClaimSeconds", Kind::Integer(0, 600)),
    ("noBossAssassination", Kind::Switch),
    ("bossAttackSlots", Kind::Integer(1, 5)),
    ("bossLeash", Kind::Integer(0, 500)),
    ("charactersPerPlayer", Kind::Integer(1, 2048)),
    ("coopFactionSize", Kind::Integer(1, 2048)),
    ("coopSquadSize", Kind::Integer(1, 2048)),
    ("coopMaxSquads", Kind::Integer(1, 2048)),
    ("interactionTime", Kind::Number(0.01, 100.0)),
    ("bedHealRate", Kind::Number(0.25, 10.0)),
    ("bedrollHealRate", Kind::Number(0.25, 10.0)),
    ("learnInPlace", Kind::Switch),
    ("blueprintRecovery", Kind::Integer(0, 60)),
    ("vendorRespawn", Kind::Switch),
    ("dailyRestock", Kind::Switch),
    ("perPlayerVendorCats", Kind::Switch),
    ("noPlayerShops", Kind::Switch),
    ("bossRespawn", Kind::Integer(0, 2400)),
    ("bossGuards", Kind::Integer(1, 10)),
    ("bossGuardRespawn", Kind::Integer(0, 2400)),
    ("nestRespawn", Kind::Integer(0, 2400)),
    ("lootRespawn", Kind::Integer(0, 2400)),
    ("uniqueRespawn", Kind::Integer(0, 2400)),
    ("barRecruitRespawn", Kind::Integer(0, 2400)),
    ("noTakeovers", Kind::Switch),
    ("npcRelationsChange", Kind::Switch),
    ("noLandlords", Kind::Switch),
    ("reclaimNotice", Kind::Integer(0, 2400)),
    ("maxHousesPerTown", Kind::Integer(0, 1000)),
    ("freeBuildingMoves", Kind::Switch),
    ("noCameraLeash", Kind::Switch),
    ("localHiddenSlots", Kind::Switch),
    ("sharedHiddenSlots", Kind::Switch),
    ("chatLocalRadius", Kind::Integer(1, 100_000)),
    ("noVoice", Kind::Switch),
    ("voiceRadius", Kind::Integer(1, 100_000)),
    ("noMeitouChatHighlight", Kind::Switch),
    ("noFeedbackSaves", Kind::Switch),
    ("releaseNormalSpeed", Kind::Switch),
];

fn kind_of(key: &str) -> Option<Kind> {
    SETTINGS
        .iter()
        .find(|(name, _)| *name == key)
        .map(|(_, kind)| *kind)
}

/// Checks one edited value; `null` removes the key (the server's default applies).
pub fn validate_setting(key: &str, value: &Value) -> Result<(), String> {
    let kind = kind_of(key).ok_or_else(|| format!("unknown setting: {key}"))?;
    if value.is_null() {
        return Ok(());
    }
    let ok = match kind {
        Kind::Switch => value.is_boolean(),
        Kind::Integer(min, max) => value.as_i64().is_some_and(|v| (min..=max).contains(&v)),
        Kind::Number(min, max) => value.as_f64().is_some_and(|v| v >= min && v <= max),
        Kind::Text(max) => value.as_str().is_some_and(|v| {
            !v.trim().is_empty() && v.chars().count() <= max && !v.chars().any(char::is_control)
        }),
    };
    if ok {
        Ok(())
    } else {
        Err(match kind {
            Kind::Switch => format!("{key} must be true or false"),
            Kind::Integer(min, max) => format!("{key} must be a whole number from {min} to {max}"),
            Kind::Number(min, max) => format!("{key} must be a number from {min} to {max}"),
            Kind::Text(max) => format!("{key} must be one line of 1 to {max} characters"),
        })
    }
}

/// Applies edits over the file's object: known keys are set or removed, every other key the file
/// holds (options this page does not show) is kept as it is.
pub fn apply_settings(
    file: &mut Map<String, Value>,
    edits: &Map<String, Value>,
) -> Result<(), String> {
    for (key, value) in edits {
        validate_setting(key, value)?;
    }
    for (key, value) in edits {
        if value.is_null() {
            file.remove(key);
        } else {
            file.insert(key.clone(), value.clone());
        }
    }
    Ok(())
}

/// Parses the settings file, which may hold `//` and `/* */` comments and trailing commas.
pub fn parse_settings(text: &str) -> Result<Map<String, Value>, String> {
    let cleaned = strip_trailing_commas(&strip_comments(text));
    if cleaned.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(&cleaned) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Err(format!("{SETTINGS_FILE} is not a JSON object")),
        Err(err) => Err(format!("{SETTINGS_FILE} is not valid JSON: {err}")),
    }
}

fn strip_comments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            if c == '\\' {
                if let Some(next) = chars.next() {
                    out.push(next);
                }
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        match (c, chars.peek()) {
            ('"', _) => {
                in_string = true;
                out.push(c);
            }
            ('/', Some('/')) => {
                for next in chars.by_ref() {
                    if next == '\n' {
                        out.push('\n');
                        break;
                    }
                }
            }
            ('/', Some('*')) => {
                chars.next();
                let mut previous = '\0';
                for next in chars.by_ref() {
                    if previous == '*' && next == '/' {
                        break;
                    }
                    previous = next;
                }
                out.push(' ');
            }
            _ => out.push(c),
        }
    }
    out
}

fn strip_trailing_commas(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut in_string = false;
    let mut index = 0;
    while index < chars.len() {
        let c = chars[index];
        if in_string {
            out.push(c);
            if c == '\\' && index + 1 < chars.len() {
                index += 1;
                out.push(chars[index]);
            } else if c == '"' {
                in_string = false;
            }
        } else if c == '"' {
            in_string = true;
            out.push(c);
        } else if c == ',' {
            let next = chars[index + 1..].iter().find(|c| !c.is_whitespace());
            if !matches!(next, Some('}') | Some(']')) {
                out.push(c);
            }
        } else {
            out.push(c);
        }
        index += 1;
    }
    out
}

/// Release tags sort as versions: `v0.36.0` > `v0.35.2`.
pub fn tag_version(tag: &str) -> Option<semver::Version> {
    semver::Version::parse(tag.trim().trim_start_matches('v')).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn admin_secret() {
        assert_eq!(
            parse_admin_secret("port=27080\npassword=abc=def\n"),
            Some((27080, "abc=def".to_string()))
        );
        assert_eq!(parse_admin_secret("port=0\npassword=x"), None);
        assert_eq!(parse_admin_secret("port=27080\n"), None);
    }

    #[test]
    fn mods_cfg_round_trip() {
        let entries = parse_mods_cfg("A.mod\r\n\r\nB mod.mod\r\n");
        assert_eq!(entries, vec!["A.mod", "B mod.mod"]);
        assert_eq!(render_mods_cfg(&entries), "A.mod\r\nB mod.mod\r\n");
        assert!(validate_mod_entry("Heightmap Fix.mod").is_ok());
        assert!(validate_mod_entry("../x.mod").is_err());
        assert!(validate_mod_entry("#x").is_err());
        assert!(validate_mod_entry("a\nb").is_err());
    }

    #[test]
    fn inventory() {
        let mods = parse_inventory(
            "workshop\t1116463641\tLonger Mercenary Contracts.mod\tLonger Mercenary Contracts\t2017-08-20T22:09:38\nlocal\t\tMine.mod\t\t\nbogus\tline\n",
        );
        assert_eq!(mods.len(), 2);
        assert_eq!(mods[0].workshop_id.as_deref(), Some("1116463641"));
        assert_eq!(mods[1].source, "local");
        assert_eq!(mods[1].title, None);
        assert_eq!(mods[1].code_id, None);
        assert!(!mods[1].lua);

        let code = parse_inventory("workshop\t1\tA.mod\tA\t\tcom.example.a\t1\n");
        assert_eq!(code[0].code_id.as_deref(), Some("com.example.a"));
        assert!(code[0].lua);
    }

    #[test]
    fn save_names() {
        assert!(validate_save_name("my world 2").is_ok());
        assert!(validate_save_name("Clan d'Ayla").is_ok());
        for bad in [
            "",
            " x",
            "x ",
            ".hidden",
            "x.",
            "a/b",
            "a\\b",
            "a:b",
            "CON",
            "lpt1.save",
            "a\tb",
        ] {
            assert!(validate_save_name(bad).is_err(), "{bad:?}");
        }
        assert!(validate_save_name(&"x".repeat(81)).is_err());
        assert_eq!(save_kind("autosave2"), "autosave");
        assert_eq!(save_kind("autosave"), "manual");
        assert_eq!(save_kind("QuickSave"), "quicksave");
        assert_eq!(save_kind("shutdown"), "shutdown");
        assert_eq!(save_kind("panel-backup"), "panel");
        assert!(valid_mod_id("lua:My Mod"));
        assert!(!valid_mod_id("lua:"));
    }

    #[test]
    fn arguments() {
        assert!(validate_target("76561198000000000").is_ok());
        assert!(validate_target("two words").is_err());
        assert_eq!(save_argument("my save").unwrap(), "\"my save\"");
        assert_eq!(save_argument("quicksave").unwrap(), "quicksave");
        assert!(save_argument("../x").is_err());
        assert!(clean_text("hi\nthere", 10).is_err());
    }

    #[test]
    fn settings_file() {
        let mut file = parse_settings(
            "{\n // comment\n \"maxPlayers\": 8, /* kept */ \"freezeOffline\": true,\n \"url\": \"http://x//y\",\n}",
        )
        .unwrap();
        assert_eq!(file["url"], "http://x//y");
        let edits = json!({ "freezeOffline": null, "bossGuards": 3 });
        apply_settings(&mut file, edits.as_object().unwrap()).unwrap();
        assert!(!file.contains_key("freezeOffline"));
        assert_eq!(file["bossGuards"], 3);
        assert_eq!(file["maxPlayers"], 8);
        assert!(
            apply_settings(&mut file, json!({ "bossGuards": 11 }).as_object().unwrap()).is_err()
        );
        assert!(apply_settings(&mut file, json!({ "listen": 1 }).as_object().unwrap()).is_err());
        assert!(parse_settings("[1]").is_err());
        assert!(parse_settings("").unwrap().is_empty());
    }

    #[test]
    fn versions() {
        assert!(tag_version("v0.36.0").unwrap() > tag_version("v0.35.2").unwrap());
        assert!(tag_version("nightly").is_none());
    }
}
