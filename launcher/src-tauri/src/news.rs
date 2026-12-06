//! The live news feed on the Home page.
//!
//! `data/news_config.json` holds the address of a JSON file you host (for example a file in
//! your GitHub repository). The launcher downloads it, keeps the last good copy for offline
//! use, and the UI falls back to its built-in news when there is nothing to show.

use crate::config::{data_dir, write_atomic};
use serde::{Deserialize, Serialize};
use std::{fs, time::Duration};
use tauri::AppHandle;

const MAX_BYTES: usize = 256 * 1024;
const MAX_ITEMS: usize = 10;

#[derive(Deserialize)]
struct NewsConfig {
    #[serde(rename = "newsUrl", default)]
    news_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewsItem {
    pub id: String,
    pub tag: String,
    pub title: String,
    pub body: String,
    /// `YYYY-MM-DD`
    pub date: String,
}

fn config_url() -> Option<String> {
    let cfg: NewsConfig = serde_json::from_str(include_str!("../data/news_config.json")).ok()?;
    let url = cfg.news_url.trim().to_string();
    if url.starts_with("https://") { Some(url) } else { None }
}

fn clip(s: &str, max: usize) -> String {
    s.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect::<String>().trim().to_string()
}

fn valid_date(d: &str) -> bool {
    let b = d.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Only plain text is kept, lengths are limited, and items with a broken date are dropped.
fn clean(items: Vec<NewsItem>) -> Vec<NewsItem> {
    let mut out: Vec<NewsItem> = items
        .into_iter()
        .map(|n| NewsItem {
            id: clip(&n.id, 64),
            tag: clip(&n.tag, 24),
            title: clip(&n.title, 120),
            body: clip(&n.body, 600),
            date: n.date.trim().to_string(),
        })
        .filter(|n| !n.id.is_empty() && !n.title.is_empty() && valid_date(&n.date))
        .collect();
    out.sort_by(|a, b| b.date.cmp(&a.date));
    out.truncate(MAX_ITEMS);
    out
}

fn cache_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(data_dir(app)?.join("news_cache.json"))
}

fn cached(app: &AppHandle) -> Option<Vec<NewsItem>> {
    let raw = fs::read_to_string(cache_path(app).ok()?).ok()?;
    let items = clean(serde_json::from_str::<Vec<NewsItem>>(&raw).ok()?);
    if items.is_empty() { None } else { Some(items) }
}

/// The latest news, the last saved copy if offline, or an error when none is set up
/// (the UI then shows its built-in news).
#[tauri::command]
pub async fn fetch_news(app: AppHandle) -> Result<Vec<NewsItem>, String> {
    let Some(url) = config_url() else {
        return Err("No news feed is configured.".into());
    };
    let fetched = async {
        let client = reqwest::Client::builder()
            .user_agent(concat!("SeraphClient/seraph-launcher/", env!("CARGO_PKG_VERSION")))
            .timeout(Duration::from_secs(8))
            .build()
            .ok()?;
        let resp = client.get(&url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let bytes = resp.bytes().await.ok()?;
        if bytes.len() > MAX_BYTES {
            return None;
        }
        let items = clean(serde_json::from_slice::<Vec<NewsItem>>(&bytes).ok()?);
        if items.is_empty() { None } else { Some(items) }
    }
    .await;

    match fetched {
        Some(items) => {
            if let (Ok(json), Ok(p)) = (serde_json::to_string(&items), cache_path(&app)) {
                let _ = write_atomic(&p, &json);
            }
            Ok(items)
        }
        None => cached(&app).ok_or_else(|| "The news feed could not be loaded.".to_string()),
    }
}
