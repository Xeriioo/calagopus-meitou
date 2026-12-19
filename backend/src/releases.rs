//! Meitou's GitHub releases, to tell the installed server version from the newest one.
use crate::meitou::tag_version;
use serde::{Deserialize, Serialize};
use shared::State;
use utoipa::ToSchema;

const RELEASES_URL: &str = "https://api.github.com/repos/VlcekM/MeitouClient/releases?per_page=30";
/// GitHub allows 60 unauthenticated requests an hour; Meitou releases about once a day.
const CACHE_TTL: u64 = 30 * 60;
const MAX_NOTES: usize = 6000;

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(ToSchema, Serialize, Deserialize, Clone, Debug)]
pub struct Release {
    pub tag: String,
    pub name: String,
    pub notes: String,
    pub url: String,
    pub published_at: Option<String>,
}

/// Stable releases that ship the Linux server build, newest first.
pub async fn stable(state: &State) -> Result<Vec<Release>, anyhow::Error> {
    state
        .cache
        .cached("bzh.clem.meitou::releases", CACHE_TTL, || async {
            let releases: Vec<GithubRelease> = state
                .client
                .get(RELEASES_URL)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            Ok::<_, anyhow::Error>(select(releases))
        })
        .await
}

fn select(releases: Vec<GithubRelease>) -> Vec<Release> {
    let mut stable: Vec<Release> = releases
        .into_iter()
        .filter(|release| !release.draft && !release.prerelease)
        .filter(|release| tag_version(&release.tag_name).is_some())
        .filter(|release| {
            release
                .assets
                .iter()
                .any(|asset| asset.name.ends_with("-linux-x64.zip"))
        })
        .map(|release| {
            let mut notes = release.body.unwrap_or_default();
            if notes.len() > MAX_NOTES {
                let mut end = MAX_NOTES;
                while !notes.is_char_boundary(end) {
                    end -= 1;
                }
                notes.truncate(end);
                notes.push_str("\n…");
            }
            Release {
                name: release
                    .name
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or_else(|| release.tag_name.clone()),
                tag: release.tag_name,
                notes,
                url: release.html_url,
                published_at: release.published_at,
            }
        })
        .collect();
    stable.sort_by_key(|release| std::cmp::Reverse(tag_version(&release.tag)));
    stable
}

/// The releases newer than `installed`, newest first; all of them when the installed tag is unknown.
pub fn newer_than<'r>(releases: &'r [Release], installed: Option<&str>) -> Vec<&'r Release> {
    let installed = installed.and_then(tag_version);
    releases
        .iter()
        .filter(|release| match (&installed, tag_version(&release.tag)) {
            (Some(installed), Some(version)) => version > *installed,
            _ => false,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn github(tag: &str, prerelease: bool, linux: bool) -> GithubRelease {
        GithubRelease {
            tag_name: tag.into(),
            name: None,
            body: Some("notes".into()),
            html_url: format!("https://example.com/{tag}"),
            published_at: None,
            draft: false,
            prerelease,
            assets: if linux {
                vec![GithubAsset {
                    name: format!("Meitou-{}-linux-x64.zip", tag.trim_start_matches('v')),
                }]
            } else {
                vec![]
            },
        }
    }

    #[test]
    fn keeps_stable_linux_releases_newest_first() {
        let releases = select(vec![
            github("v0.35.0", false, true),
            github("v0.36.0", false, true),
            github("nightly", true, true),
            github("v0.37.0", true, true),
            github("launcher-v2", false, false),
        ]);
        let tags: Vec<_> = releases
            .iter()
            .map(|release| release.tag.as_str())
            .collect();
        assert_eq!(tags, ["v0.36.0", "v0.35.0"]);
        assert_eq!(newer_than(&releases, Some("v0.35.0")).len(), 1);
        assert!(newer_than(&releases, Some("v0.36.0")).is_empty());
        assert!(newer_than(&releases, None).is_empty());
    }
}
