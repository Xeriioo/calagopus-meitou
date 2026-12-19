//! The mods' settings on the server. Meitou keeps the values of code mods (`[Setting]` properties,
//! by mod id from `meitou.json`) and KenshiLua mods (`settings.set`, under `lua:<mod name>`) in the
//! data folder's `meitou.user.json`, `modSettings`: mod, key, value as invariant text (Lua values
//! typed `b:`, `n:` or `s:`). The server reads them when its mods start and writes the whole file
//! again when it closes, so the page edits them while the server is stopped.
use crate::meitou::{self, InstalledMod};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use utoipa::ToSchema;

pub const MAX_KEYS: usize = 256;
pub const MAX_VALUE: usize = 4096;

#[derive(ToSchema, Serialize, Debug, Clone, PartialEq)]
pub struct ModSettings {
    /// The key in `modSettings`: a code mod id, or `lua:<mod name>`.
    pub id: String,
    /// `code` or `lua`.
    pub kind: &'static str,
    /// The `Name.mod` it belongs to, when the inventory knows it.
    pub entry: Option<String>,
    pub title: Option<String>,
    /// Whether the mod is in the server's load order.
    pub enabled: bool,
    /// Values kept for it (keys at their default are not kept).
    pub values: BTreeMap<String, String>,
    /// Named presets kept for it (`modSettingPresets`), read only.
    pub presets: Vec<String>,
}

/// The `lua:` key of a Lua mod: its folder name, the entry without `.mod`.
pub fn lua_id(entry: &str) -> String {
    format!("lua:{}", entry.strip_suffix(".mod").unwrap_or(entry))
}

/// Parses `meitou.user.json` (an object; a missing file is an empty one).
pub fn parse_config(bytes: Option<&[u8]>) -> Result<Map<String, Value>, String> {
    let Some(bytes) = bytes else {
        return Ok(Map::new());
    };
    let text = String::from_utf8_lossy(bytes);
    meitou::parse_settings(&text).map_err(|_| format!("{} is not valid JSON", meitou::USER_CONFIG))
}

fn string_map(value: Option<&Value>) -> BTreeMap<String, String> {
    value
        .and_then(Value::as_object)
        .map(|map| {
            map.iter()
                .filter_map(|(key, value)| Some((key.clone(), value.as_str()?.to_string())))
                .collect()
        })
        .unwrap_or_default()
}

/// One row per mod that can have settings (code or Lua mods of the inventory) or has values kept.
pub fn collect(
    config: &Map<String, Value>,
    installed: &[InstalledMod],
    enabled: &[String],
) -> Vec<ModSettings> {
    let kept = config.get("modSettings").and_then(Value::as_object);
    let presets = config.get("modSettingPresets").and_then(Value::as_object);
    let mut rows: Vec<ModSettings> = Vec::new();
    let mut push = |id: String, kind: &'static str, mod_: Option<&InstalledMod>| {
        if rows.iter().any(|row| row.id == id) {
            return;
        }
        rows.push(ModSettings {
            values: string_map(kept.and_then(|kept| kept.get(&id))),
            presets: presets
                .and_then(|presets| presets.get(&id))
                .and_then(Value::as_object)
                .map(|names| names.keys().cloned().collect())
                .unwrap_or_default(),
            entry: mod_.map(|m| m.entry.clone()),
            title: mod_.and_then(|m| m.title.clone()),
            enabled: mod_.is_some_and(|m| enabled.contains(&m.entry)),
            kind,
            id,
        });
    };
    // load order first, then the other installed mods
    let mut ordered: Vec<&InstalledMod> = enabled
        .iter()
        .filter_map(|entry| installed.iter().find(|m| &m.entry == entry))
        .collect();
    ordered.extend(installed.iter().filter(|m| !enabled.contains(&m.entry)));
    for mod_ in ordered {
        if let Some(id) = &mod_.code_id {
            push(id.clone(), "code", Some(mod_));
        }
        if mod_.lua {
            push(lua_id(&mod_.entry), "lua", Some(mod_));
        }
    }
    if let Some(kept) = kept {
        for id in kept.keys() {
            let kind = if id.starts_with("lua:") {
                "lua"
            } else {
                "code"
            };
            push(id.clone(), kind, None);
        }
    }
    rows
}

/// Checks one value: one line of text; for a Lua mod, typed `b:true|false`, `n:<number>` or `s:<text>`.
pub fn validate_value(lua: bool, key: &str, value: &str) -> Result<(), String> {
    if key.is_empty() || key.chars().count() > 128 || key.chars().any(char::is_control) {
        return Err("a setting key must be one line of 1 to 128 characters".into());
    }
    if value.chars().count() > MAX_VALUE || value.chars().any(char::is_control) {
        return Err(format!(
            "{key}: a value is one line of at most {MAX_VALUE} characters"
        ));
    }
    if lua {
        let ok = match value.split_at_checked(2) {
            Some(("b:", rest)) => rest == "true" || rest == "false",
            Some(("n:", rest)) => rest.parse::<f64>().is_ok_and(f64::is_finite),
            Some(("s:", rest)) => rest.chars().count() <= 256,
            _ => false,
        };
        if !ok {
            return Err(format!(
                "{key}: a Lua value is b:true, b:false, n:<number> or s:<text of at most 256 characters>"
            ));
        }
    }
    Ok(())
}

/// Replaces one mod's kept values (none removes its entry), keeping the rest of the file.
pub fn apply(
    config: &mut Map<String, Value>,
    id: &str,
    values: &BTreeMap<String, String>,
) -> Result<(), String> {
    if !meitou::valid_mod_id(id) {
        return Err("invalid mod id".into());
    }
    if values.len() > MAX_KEYS {
        return Err(format!("at most {MAX_KEYS} settings a mod"));
    }
    let lua = id.starts_with("lua:");
    for (key, value) in values {
        validate_value(lua, key, value)?;
    }
    let settings = config
        .entry("modSettings")
        .or_insert_with(|| Value::Object(Map::new()));
    if !settings.is_object() {
        *settings = Value::Object(Map::new());
    }
    let Some(settings) = settings.as_object_mut() else {
        return Ok(());
    };
    if values.is_empty() {
        settings.remove(id);
    } else {
        settings.insert(
            id.to_string(),
            Value::Object(
                values
                    .iter()
                    .map(|(key, value)| (key.clone(), Value::String(value.clone())))
                    .collect(),
            ),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rows_follow_the_load_order_and_kept_values() {
        let installed = meitou::parse_inventory(
            "workshop\t1\tA.mod\tA\t\tcom.a\t0\nworkshop\t2\tB.mod\tB\t\t\t1\nlocal\t\tC.mod\t\t\n",
        );
        let config = json!({
            "modSettings": { "com.a": { "Speed": "2" }, "gone.mod": { "x": "true" } },
            "modSettingPresets": { "com.a": { "fast": { "Speed": "3" } } },
            "graphics": {}
        });
        let rows = collect(
            config.as_object().unwrap(),
            &installed,
            &["B.mod".to_string(), "A.mod".to_string()],
        );
        let ids: Vec<&str> = rows.iter().map(|row| row.id.as_str()).collect();
        assert_eq!(ids, vec!["lua:B", "com.a", "gone.mod"]);
        assert_eq!(rows[1].values["Speed"], "2");
        assert_eq!(rows[1].presets, vec!["fast"]);
        assert!(rows[1].enabled);
        assert!(!rows[2].enabled);
        assert_eq!(rows[2].entry, None);
    }

    #[test]
    fn edits_keep_the_rest_of_the_file() {
        let mut config = json!({ "graphics": { "x": 1 } })
            .as_object()
            .unwrap()
            .clone();
        let values = BTreeMap::from([("Speed".to_string(), "2.5".to_string())]);
        apply(&mut config, "com.a", &values).unwrap();
        assert_eq!(config["modSettings"]["com.a"]["Speed"], "2.5");
        assert_eq!(config["graphics"]["x"], 1);
        apply(&mut config, "com.a", &BTreeMap::new()).unwrap();
        assert!(config["modSettings"].as_object().unwrap().is_empty());

        let lua = BTreeMap::from([("on".to_string(), "true".to_string())]);
        assert!(apply(&mut config, "lua:B", &lua).is_err());
        let lua = BTreeMap::from([("on".to_string(), "b:true".to_string())]);
        assert!(apply(&mut config, "lua:B", &lua).is_ok());
        assert!(validate_value(true, "n", "n:NaN").is_err());
        assert!(validate_value(false, "t", "a\nb").is_err());
    }
}
