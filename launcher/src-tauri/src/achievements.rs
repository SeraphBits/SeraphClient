//! Launcher achievements. Progress is worked out from what the launcher already knows
//! (instances, installed content, screenshots, servers, accounts, playtime), and the moment each
//! one is first reached is remembered in `achievements.json`, so it stays unlocked afterwards.

use crate::{auth, config::{data_dir, write_atomic}, instances, modrinth, screenshots, servers, stats};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};
use tauri::AppHandle;

static LOCK: Mutex<()> = Mutex::new(());

/// (id, target) - titles and descriptions live in the UI's language files.
const ACHIEVEMENTS: &[(&str, u64)] = &[
    ("first_instance", 1),
    ("collector", 3),
    ("five_instances", 5),
    ("builder", 10),
    ("first_mod", 1),
    ("ten_mods", 10),
    ("mod_hoarder", 25),
    ("mod_master", 50),
    ("first_pack", 1),
    ("first_resourcepack", 1),
    ("first_shader", 1),
    ("pack_collector", 5),
    ("signed_in", 1),
    ("first_server", 1),
    ("server_hopper", 5),
    ("first_screenshot", 1),
    ("shutterbug", 25),
    ("photographer", 100),
    ("first_launch", 1),
    ("ten_launches", 10),
    ("regular", 25),
    ("hundred_launches", 100),
    ("one_hour", 3600),
    ("five_hours", 18000),
    ("ten_hours", 36000),
    ("fifty_hours", 180000),
    ("hundred_hours", 360000),
    ("server_collector", 10),
    ("version_hopper", 3),
    ("loaded_instance", 20),
    ("mod_legend", 100),
    ("shader_fan", 3),
    ("texture_hoarder", 10),
    ("gallery_owner", 250),
    ("art_gallery", 500),
    ("loyal", 50),
    ("addict", 250),
    ("weekend_warrior", 90000),
    ("no_sleep", 900000),
];

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Store {
    /// id -> unix seconds when it was first reached.
    unlocked: HashMap<String, u64>,
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("achievements.json"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AchievementView {
    pub id: String,
    pub progress: u64,
    pub target: u64,
    /// Unix seconds, or 0 when locked.
    pub unlocked_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AchievementState {
    pub list: Vec<AchievementView>,
    /// Reached since the last check. Each one is reported exactly once.
    pub newly: Vec<String>,
}

fn current(app: &AppHandle, id: &str) -> u64 {
    match id {
        "version_hopper" => {
            let mut v: Vec<String> = instances::load(app).map(|s| s.instances.into_iter().map(|i| i.version).collect()).unwrap_or_default();
            v.sort();
            v.dedup();
            v.len() as u64
        }
        "loaded_instance" => {
            let ids: Vec<String> = instances::load(app).map(|s| s.instances.into_iter().map(|i| i.id).collect()).unwrap_or_default();
            ids.iter().map(|i| u64::from(modrinth::count_installed(app, i).0)).max().unwrap_or(0)
        }
        "first_instance" | "collector" | "five_instances" | "builder" => instances::load(app).map(|s| s.instances.len() as u64).unwrap_or(0),
        "first_mod" | "ten_mods" | "mod_hoarder" | "mod_master" | "mod_legend" | "shader_fan" | "texture_hoarder" | "first_pack" | "first_resourcepack" | "first_shader" | "pack_collector" => {
            let ids: Vec<String> = instances::load(app).map(|s| s.instances.into_iter().map(|i| i.id).collect()).unwrap_or_default();
            let (mut mods, mut rp, mut sh) = (0u64, 0u64, 0u64);
            for i in &ids {
                let (m, r, s) = modrinth::count_installed(app, i);
                mods += u64::from(m);
                rp += u64::from(r);
                sh += u64::from(s);
            }
            match id {
                "first_resourcepack" => rp,
                "first_shader" | "shader_fan" => sh,
                "texture_hoarder" => rp,
                "first_pack" | "pack_collector" => rp + sh,
                _ => mods,
            }
        }
        "signed_in" => auth::account_count(app) as u64,
        "first_server" | "server_hopper" | "server_collector" => servers::count(app) as u64,
        "first_screenshot" | "shutterbug" | "photographer" | "gallery_owner" | "art_gallery" => screenshots::count(app) as u64,
        "first_launch" | "ten_launches" | "loyal" | "regular" | "addict" | "hundred_launches" => stats::totals(app).1,
        "one_hour" | "five_hours" | "weekend_warrior" | "ten_hours" | "fifty_hours" | "hundred_hours" | "no_sleep" => stats::totals(app).0,
        _ => 0,
    }
}

#[tauri::command]
pub async fn check_achievements(app: AppHandle) -> Result<AchievementState, String> {
    tokio::task::spawn_blocking(move || {
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let file = path(&app)?;
        // The very first check silently records what is already true, so nobody gets a pile of pop-ups
        // for things they did before achievements existed.
        let first_run = !file.exists();
        let mut store: Store = fs::read_to_string(&file)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();

        let now = instances::now_secs();
        let mut list = Vec::new();
        let mut newly = Vec::new();
        let mut changed = first_run;
        for (id, target) in ACHIEVEMENTS {
            let progress = current(&app, id).min(*target);
            if progress >= *target && !store.unlocked.contains_key(*id) {
                store.unlocked.insert((*id).to_string(), now);
                changed = true;
                if !first_run {
                    newly.push((*id).to_string());
                }
            }
            list.push(AchievementView {
                id: (*id).to_string(),
                progress: if store.unlocked.contains_key(*id) { *target } else { progress },
                target: *target,
                unlocked_at: store.unlocked.get(*id).copied().unwrap_or(0),
            });
        }
        if changed {
            let json = serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?;
            write_atomic(&file, &json)?;
        }
        Ok(AchievementState { list, newly })
    })
    .await
    .map_err(|e| e.to_string())?
}
