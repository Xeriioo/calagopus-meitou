//! The public mod list of a server: a link the owner hands to players (no panel account needed)
//! with the load order, each Workshop mod's subscribe page, the total download and the server's
//! `mods.cfg`. The token lives in the server's files, so revoking it is deleting a line.
use crate::{meitou, workshop::WorkshopItem};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use utoipa::ToSchema;

#[derive(ToSchema, Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Share {
    /// Empty when the link is off.
    pub token: String,
    /// Address shown to players (`host:port`); the primary allocation when empty.
    pub address: String,
}

impl Share {
    pub fn parse(bytes: Option<&[u8]>) -> Self {
        bytes
            .and_then(|bytes| serde_json::from_slice(bytes).ok())
            .unwrap_or_default()
    }

    pub fn enabled(&self) -> bool {
        self.token.len() >= 32
    }

    /// Constant-time comparison with the token in the link.
    pub fn accepts(&self, token: &str) -> bool {
        if !self.enabled() || token.len() != self.token.len() {
            return false;
        }
        self.token
            .bytes()
            .zip(token.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
    }
}

pub fn new_token() -> String {
    let bytes = rand::random::<[u8; 24]>();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

pub fn validate_address(address: &str) -> Result<(), String> {
    if address.len() > 120
        || !address
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']' | '_'))
    {
        return Err("the address may only hold a host name or IP and a port".into());
    }
    Ok(())
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

fn size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1000.0 && unit < UNITS.len() - 1 {
        value /= 1000.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{bytes} B")
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

fn date(unix: i64) -> String {
    chrono::DateTime::from_timestamp(unix, 0)
        .map(|at| at.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

pub struct Page<'a> {
    pub server_name: &'a str,
    pub address: Option<&'a str>,
    pub version: Option<&'a str>,
    pub enabled: &'a [String],
    pub installed: &'a [meitou::InstalledMod],
    pub details: &'a HashMap<String, WorkshopItem>,
    pub cfg_href: &'a str,
}

const STYLE: &str = r#"
:root{color-scheme:dark light;--bg:#09090b;--surface:#111113;--border:#232326;--fg:#fafafa;--muted:#a1a1aa;--subtle:#71717a;--accent:#3b82f6}
@media (prefers-color-scheme:light){:root{--bg:#fafafa;--surface:#fff;--border:#e4e4e7;--fg:#09090b;--muted:#52525b;--subtle:#71717a;--accent:#2563eb}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:880px;margin:0 auto;padding:48px 20px 64px}
.eyebrow{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--subtle);font-weight:500}
h1{font-size:28px;line-height:1.15;letter-spacing:-.02em;margin:6px 0 4px;font-weight:600}
.lead{color:var(--muted);margin:0 0 24px;max-width:62ch}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:1px;background:var(--border);border:1px solid var(--border);border-radius:10px;overflow:hidden;margin-bottom:24px}
.facts div{background:var(--surface);padding:12px 14px}.facts b{display:block;font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;margin-top:2px;word-break:break-all}
.steps{margin:0 0 28px;padding-left:20px;color:var(--muted)}.steps li{margin:4px 0}.steps b{color:var(--fg);font-weight:500}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:28px}
.btn{display:inline-flex;align-items:center;height:34px;padding:0 14px;border-radius:8px;border:1px solid var(--border);color:var(--fg);text-decoration:none;font-weight:500;background:var(--surface)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}.btn:hover{border-color:var(--subtle)}
ol.mods{list-style:none;margin:0;padding:0;border:1px solid var(--border);border-radius:10px;overflow:hidden}
ol.mods li{display:grid;grid-template-columns:32px 64px 1fr auto;gap:14px;align-items:center;padding:10px 14px;background:var(--surface);border-top:1px solid var(--border)}
ol.mods li:first-child{border-top:0}
.n{color:var(--subtle);font-variant-numeric:tabular-nums;text-align:right;font-size:12px}
.thumb{width:64px;height:36px;border-radius:6px;object-fit:cover;background:var(--border);display:block}
.t{min-width:0}.t a{color:var(--fg);text-decoration:none;font-weight:500}.t a:hover{color:var(--accent)}
.t small{display:block;color:var(--subtle);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tag{font-size:11px;border:1px solid var(--border);border-radius:999px;padding:1px 8px;color:var(--muted);white-space:nowrap}
.tag.local{border-color:#a16207;color:#eab308}
footer{margin-top:28px;color:var(--subtle);font-size:12px}
@media (max-width:560px){ol.mods li{grid-template-columns:24px 1fr auto}.thumb{display:none}}
"#;

pub fn render(page: &Page) -> String {
    let by_entry: HashMap<&str, &meitou::InstalledMod> = page
        .installed
        .iter()
        .map(|m| (m.entry.as_str(), m))
        .collect();

    let mut rows = String::new();
    let mut total: u64 = 0;
    let mut workshop_count = 0;
    let mut local_count = 0;
    for (index, entry) in page.enabled.iter().enumerate() {
        let installed = by_entry.get(entry.as_str());
        let id = installed.and_then(|m| m.workshop_id.as_deref());
        let item = id.and_then(|id| page.details.get(id));
        let title = item
            .map(|item| item.title.as_str())
            .or_else(|| installed.and_then(|m| m.title.as_deref()))
            .unwrap_or(entry.trim_end_matches(".mod"));
        let thumb = item
            .and_then(|item| item.preview_url.as_deref())
            .map(|url| {
                format!(
                    r#"<img class="thumb" src="{}" alt="" loading="lazy">"#,
                    escape(url)
                )
            })
            .unwrap_or_else(|| r#"<span class="thumb"></span>"#.into());

        let (link, meta, tag) = match id {
            Some(id) => {
                workshop_count += 1;
                total += item.and_then(|item| item.file_size).unwrap_or(0);
                let meta = match item {
                    Some(item) => format!(
                        "{} · updated {}",
                        item.file_size.map(size).unwrap_or_default(),
                        item.time_updated.map(date).unwrap_or_default()
                    ),
                    None => String::new(),
                };
                (
                    format!(
                        r#"<a href="https://steamcommunity.com/sharedfiles/filedetails/?id={id}" target="_blank" rel="noopener">{}</a>"#,
                        escape(title)
                    ),
                    meta,
                    r#"<span class="tag">Workshop</span>"#,
                )
            }
            None => {
                local_count += 1;
                (
                    escape(title),
                    "Not on the Workshop: ask the server owner for it".into(),
                    r#"<span class="tag local">Local</span>"#,
                )
            }
        };
        rows.push_str(&format!(
            r#"<li><span class="n">{}</span>{thumb}<div class="t">{link}<small>{} · {}</small></div>{tag}</li>"#,
            index + 1,
            escape(entry),
            escape(&meta),
        ));
    }

    let name = escape(page.server_name);
    let address = page
        .address
        .map(|address| {
            format!(
                r#"<div><span class="eyebrow">Address</span><b>{}</b></div>"#,
                escape(address)
            )
        })
        .unwrap_or_default();
    let version = page
        .version
        .map(|version| {
            format!(
                r#"<div><span class="eyebrow">Meitou</span><b>{}</b></div>"#,
                escape(version)
            )
        })
        .unwrap_or_default();
    let local_note = if local_count > 0 {
        format!(
            "<li><b>{local_count} local mod(s)</b> are not on the Workshop: get them from the server owner and put them in Kenshi's <code>mods</code> folder.</li>"
        )
    } else {
        String::new()
    };

    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>{name} · mods</title><style>{STYLE}</style></head><body><main>
<span class="eyebrow">Kenshi · Meitou server</span>
<h1>{name}</h1>
<p class="lead">The mods this server runs, in load order. You need the same ones, at the same version, to join.</p>
<div class="facts">{address}{version}<div><span class="eyebrow">Mods</span><b>{count}</b></div><div><span class="eyebrow">Workshop download</span><b>{total}</b></div></div>
<ol class="steps"><li><b>Easiest:</b> join with Meitou and accept <b>Sync from Steam Workshop and join</b>: it subscribes to the missing mods for you.</li><li><b>By hand:</b> subscribe to every Workshop mod below, then load <b>mods.cfg</b> (place it in Kenshi's <code>data</code> folder) to get the same order.</li>{local_note}</ol>
<div class="actions"><a class="btn primary" href="{cfg}" download="mods.cfg">Download mods.cfg</a></div>
<ol class="mods">{rows}</ol>
<footer>{workshop_count} Workshop mod(s), {local_count} local. Updated automatically from the server.</footer>
</main></body></html>"#,
        count = page.enabled.len(),
        total = size(total),
        cfg = escape(page.cfg_href),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_compare_exactly() {
        let share = Share {
            token: new_token(),
            address: String::new(),
        };
        assert!(share.enabled());
        assert!(share.accepts(&share.token.clone()));
        assert!(!share.accepts("x"));
        assert!(!Share::default().accepts(""));
    }

    #[test]
    fn escapes_and_renders() {
        let installed =
            meitou::parse_inventory("workshop\t1\tA.mod\t<b>A</b>\t\nlocal\t\tL.mod\t\t\n");
        let enabled = vec!["A.mod".to_string(), "L.mod".into()];
        let html = render(&Page {
            server_name: "Srv <x>",
            address: Some("1.2.3.4:30000"),
            version: Some("v0.35.0"),
            enabled: &enabled,
            installed: &installed,
            details: &HashMap::new(),
            cfg_href: "mods.cfg",
        });
        assert!(html.contains("Srv &lt;x&gt;"));
        assert!(html.contains("&lt;b&gt;A&lt;/b&gt;"));
        assert!(html.contains("filedetails/?id=1"));
        assert!(html.contains("1 local mod(s)"));
        assert!(validate_address("play.example.org:30000").is_ok());
        assert!(validate_address("a b").is_err());
    }
}
