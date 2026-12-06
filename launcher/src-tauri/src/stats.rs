//! Playtime statistics: how long and how often each instance has been played.
//!
//! Game launching calls [`record_session`] when the game closes. Until then the numbers stay at zero.

use crate::{config::{data_dir, write_atomic}, instances};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};
use tauri::AppHandle;

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct InstanceStats {
    seconds: u64,
    launches: u64,
    last_played: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Store {
    instances: HashMap<String, InstanceStats>,
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("stats.json"))
}

fn load(app: &AppHandle) -> Store {
    path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<Store>(&raw).ok())
        .unwrap_or_default()
}

/// Add one finished play session. Called by game launching once the game process ends.
#[allow(dead_code)]
pub fn record_session(app: &AppHandle, instance_id: &str, seconds: u64) {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = load(app);
    let entry = store.instances.entry(instance_id.to_string()).or_default();
    entry.seconds = entry.seconds.saturating_add(seconds);
    entry.launches = entry.launches.saturating_add(1);
    entry.last_played = instances::now_secs();
    if let (Ok(json), Ok(p)) = (serde_json::to_string_pretty(&store), path(app)) {
        let _ = write_atomic(&p, &json);
    }
}

/// (total seconds, total launches) over everything ever played.
pub(crate) fn totals(app: &AppHandle) -> (u64, u64) {
    let store = load(app);
    store.instances.values().fold((0, 0), |(s, l), i| (s + i.seconds, l + i.launches))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstancePlaytime {
    pub instance_id: String,
    pub name: String,
    pub seconds: u64,
    pub launches: u64,
    pub last_played: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayStats {
    pub total_seconds: u64,
    pub launches: u64,
    pub last_played: u64,
    /// Most played first. Only instances that still exist.
    pub instances: Vec<InstancePlaytime>,
}

#[tauri::command]
pub fn get_play_stats(app: AppHandle) -> Result<PlayStats, String> {
    let store = load(&app);
    let existing = instances::load(&app)?;
    let mut list: Vec<InstancePlaytime> = existing
        .instances
        .iter()
        .filter_map(|inst| {
            let s = store.instances.get(&inst.id)?;
            Some(InstancePlaytime {
                instance_id: inst.id.clone(),
                name: inst.name.clone(),
                seconds: s.seconds,
                launches: s.launches,
                last_played: s.last_played,
            })
        })
        .collect();
    list.sort_by(|a, b| b.seconds.cmp(&a.seconds));
    let (total_seconds, launches) = totals(&app);
    let last_played = list.iter().map(|i| i.last_played).max().unwrap_or(0);
    Ok(PlayStats { total_seconds, launches, last_played, instances: list })
}
