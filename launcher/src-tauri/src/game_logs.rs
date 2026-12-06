//! Game logs of an instance: the live tail shown in the instance's Settings tab, a
//! keep-for-N-days cleanup (1 to 7 days), and opening / clearing the folder.
//!
//! Minecraft writes `<game folder>/logs/latest.log` while it runs and archives older runs
//! next to it (`2026-11-28-1.log.gz`). Only files inside that `logs` folder are ever touched.

use crate::instances;
use serde::Serialize;
use std::{fs, io::{Read, Seek, SeekFrom}, path::PathBuf, time::{Duration, SystemTime, UNIX_EPOCH}};
use tauri::AppHandle;

pub const DEFAULT_RETENTION_DAYS: u32 = 3;
const TAIL_BYTES: u64 = 256 * 1024;

fn logs_dir(app: &AppHandle, instance_id: &str) -> Result<PathBuf, String> {
    Ok(instances::game_dir(app, instance_id)?.join("logs"))
}

fn is_log_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".log") || lower.ends_with(".log.gz")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameLog {
    /// False until the game has been started at least once.
    pub exists: bool,
    pub text: String,
    /// Seconds since 1970 of the last write.
    pub modified: u64,
}

/// The end of `latest.log` (the last 256 KB, cut at a line break).
#[tauri::command]
pub async fn read_game_log(app: AppHandle, instance_id: String) -> Result<GameLog, String> {
    tokio::task::spawn_blocking(move || {
        let path = logs_dir(&app, &instance_id)?.join("latest.log");
        let Ok(mut file) = fs::File::open(&path) else {
            return Ok(GameLog { exists: false, text: String::new(), modified: 0 });
        };
        let meta = file.metadata().map_err(|e| format!("Could not read the log: {e}"))?;
        let modified = meta
            .modified()
            .ok()
            .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let len = meta.len();
        let cut = len > TAIL_BYTES;
        if cut {
            file.seek(SeekFrom::Start(len - TAIL_BYTES)).map_err(|e| format!("Could not read the log: {e}"))?;
        }
        let mut bytes = Vec::new();
        file.take(TAIL_BYTES).read_to_end(&mut bytes).map_err(|e| format!("Could not read the log: {e}"))?;
        let mut text = String::from_utf8_lossy(&bytes).to_string();
        if cut {
            // The first line is probably cut in half; drop it.
            if let Some(pos) = text.find('\n') {
                text = text[pos + 1..].to_string();
            }
        }
        Ok(GameLog { exists: true, text, modified })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Delete log files in one instance that are older than `days`. Returns how many were removed.
pub fn prune(app: &AppHandle, instance_id: &str, days: u32) -> u32 {
    let Ok(dir) = logs_dir(app, instance_id) else { return 0 };
    let Ok(entries) = fs::read_dir(&dir) else { return 0 };
    let Some(cutoff) = SystemTime::now().checked_sub(Duration::from_secs(u64::from(days) * 86_400)) else { return 0 };

    let mut removed = 0;
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !is_log_file(&name) {
            continue;
        }
        let old = e
            .metadata()
            .ok()
            .filter(|m| m.is_file())
            .and_then(|m| m.modified().ok())
            .map(|m| m < cutoff)
            .unwrap_or(false);
        // A log the running game still holds open cannot be deleted; it is simply tried again later.
        if old && fs::remove_file(e.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Apply every instance's retention setting. Runs when the launcher starts.
pub fn prune_all(app: &AppHandle) {
    let Ok(store) = instances::load(app) else { return };
    let mut total = 0;
    for inst in &store.instances {
        let days = inst.settings.log_retention_days.unwrap_or(DEFAULT_RETENTION_DAYS);
        total += prune(app, &inst.id, days);
    }
    if total > 0 {
        crate::log::info(&format!("Removed {total} old game log file(s)"));
    }
}

#[tauri::command]
pub fn open_game_logs_folder(app: AppHandle, instance_id: String) -> Result<(), String> {
    crate::system::open_in_explorer(&logs_dir(&app, &instance_id)?)
}

/// Delete every log file of an instance (a running game keeps the file it has open).
#[tauri::command]
pub fn clear_game_logs(app: AppHandle, instance_id: String) -> Result<u32, String> {
    let dir = logs_dir(&app, &instance_id)?;
    let Ok(entries) = fs::read_dir(&dir) else { return Ok(0) };
    let mut removed = 0;
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if is_log_file(&name) && e.metadata().map(|m| m.is_file()).unwrap_or(false) && fs::remove_file(e.path()).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}
