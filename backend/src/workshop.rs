//! Steam Workshop details of Kenshi mods, without a Steam Web API key (`GetPublishedFileDetails`
//! is keyless). Cached in memory: the mods page asks for every installed item at once.
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use utoipa::ToSchema;

/// Kenshi's Steam app id; items of other games are dropped.
pub const APP_ID: u64 = 233860;
const DETAILS_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const BATCH: usize = 100;
const CACHE_LIMIT: usize = 5000;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .user_agent("Calagopus-Meitou")
        .timeout(Duration::from_secs(15))
        .build()
        .expect("failed to build the steam workshop http client")
});

static DETAILS: LazyLock<Mutex<HashMap<String, (Instant, WorkshopItem)>>> =
    LazyLock::new(Default::default);

#[derive(ToSchema, Serialize, Clone, Debug)]
pub struct WorkshopItem {
    pub id: String,
    pub title: String,
    pub preview_url: Option<String>,
    /// Unix seconds of the last upload on the Workshop.
    pub time_updated: Option<i64>,
    pub file_size: Option<u64>,
}

fn item_from_details(details: &Value) -> Option<WorkshopItem> {
    if details.get("result").and_then(Value::as_i64) != Some(1)
        || details.get("consumer_app_id").and_then(Value::as_u64) != Some(APP_ID)
    {
        return None;
    }
    Some(WorkshopItem {
        id: details.get("publishedfileid")?.as_str()?.to_string(),
        title: details.get("title")?.as_str()?.to_string(),
        preview_url: details
            .get("preview_url")
            .and_then(Value::as_str)
            .filter(|url| url.starts_with("https://"))
            .map(str::to_string),
        time_updated: details.get("time_updated").and_then(Value::as_i64),
        file_size: details
            .get("file_size")
            .and_then(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok())),
    })
}

/// Details of the given items by id; unknown ids and items of other games are left out.
pub async fn items(ids: &[String]) -> Result<HashMap<String, WorkshopItem>, String> {
    let mut found = HashMap::new();
    let missing: Vec<String> = {
        let cache = DETAILS.lock().unwrap_or_else(|err| err.into_inner());
        ids.iter()
            .filter(|id| match cache.get(*id) {
                Some((at, item)) if at.elapsed() < DETAILS_TTL => {
                    found.insert((*id).clone(), item.clone());
                    false
                }
                _ => true,
            })
            .cloned()
            .collect()
    };

    for chunk in missing.chunks(BATCH) {
        let mut form: Vec<(String, String)> = vec![("itemcount".into(), chunk.len().to_string())];
        for (index, id) in chunk.iter().enumerate() {
            form.push((format!("publishedfileids[{index}]"), id.clone()));
        }
        let response: Value = CLIENT
            .post("https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/")
            .form(&form)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|err| format!("the Steam Workshop could not be reached: {err}"))?
            .json()
            .await
            .map_err(|err| format!("the Steam Workshop sent an invalid answer: {err}"))?;
        let mut cache = DETAILS.lock().unwrap_or_else(|err| err.into_inner());
        if cache.len() > CACHE_LIMIT {
            cache.retain(|_, (at, _)| at.elapsed() < DETAILS_TTL);
        }
        for details in response["response"]["publishedfiledetails"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if let Some(item) = item_from_details(details) {
                cache.insert(item.id.clone(), (Instant::now(), item.clone()));
                found.insert(item.id.clone(), item);
            }
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_only_kenshi_items() {
        let kenshi = json!({
            "result": 1, "consumer_app_id": 233860, "publishedfileid": "1116463641",
            "title": "Longer Mercenary Contracts", "time_updated": 1503284978, "file_size": "1024",
            "preview_url": "https://steamuserimages-a.akamaihd.net/x.jpg"
        });
        let item = item_from_details(&kenshi).unwrap();
        assert_eq!(item.file_size, Some(1024));
        assert_eq!(item.time_updated, Some(1503284978));
        let other =
            json!({ "result": 1, "consumer_app_id": 294100, "publishedfileid": "1", "title": "x" });
        assert!(item_from_details(&other).is_none());
        assert!(item_from_details(&json!({ "result": 9 })).is_none());
    }
}
