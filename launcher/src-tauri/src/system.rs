//! System helpers: start with Windows, opening folders, storage and cache.

use crate::{config::data_dir, settings};
use serde::Serialize;
use std::{fs, path::Path, process::Command};
use tauri::AppHandle;

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_NAME: &str = "SeraphClient";

/// Run a helper program without flashing a console window.
fn quiet(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

// ---------- Start with Windows ----------

#[tauri::command]
pub fn get_autostart() -> bool {
    quiet(Command::new("reg").args(["query", RUN_KEY, "/v", RUN_NAME]))
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<bool, String> {
    if cfg!(debug_assertions) {
        return Err("Start with Windows is only available in the installed version of Seraph.".into());
    }
    let status = if enabled {
        let exe = std::env::current_exe().map_err(|e| format!("Could not find the launcher: {e}"))?;
        let value = format!("\"{}\"", exe.display());
        quiet(Command::new("reg").args(["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", value.as_str(), "/f"]))
            .status()
    } else {
        quiet(Command::new("reg").args(["delete", RUN_KEY, "/v", RUN_NAME, "/f"])).status()
    };
    match status {
        Ok(s) if s.success() => Ok(enabled),
        // Deleting a value that does not exist is fine.
        Ok(_) if !enabled => Ok(false),
        _ => Err("Windows did not allow that change.".into()),
    }
}

// ---------- Folders ----------

pub(crate) fn open_in_explorer(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| format!("Could not open the folder: {e}"))?;
    Command::new("explorer")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the folder: {e}"))
}

#[tauri::command]
pub fn open_data_folder(app: AppHandle) -> Result<(), String> {
    open_in_explorer(&data_dir(&app)?)
}

#[tauri::command]
pub fn open_instances_folder(app: AppHandle) -> Result<(), String> {
    let base = match settings::load(&app).instances_dir {
        Some(custom) => std::path::PathBuf::from(custom),
        None => data_dir(&app)?.join("instances"),
    };
    open_in_explorer(&base)
}

// ---------- Storage ----------

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_size(&e.path()),
            Ok(m) if m.is_file() => m.len(),
            _ => 0,
        })
        .sum()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub cache_bytes: u64,
    pub data_bytes: u64,
}

fn measure(app: &AppHandle) -> Result<StorageInfo, String> {
    let data = data_dir(app)?;
    Ok(StorageInfo { cache_bytes: dir_size(&data.join("cache")), data_bytes: dir_size(&data) })
}

#[tauri::command]
pub async fn get_storage_info(app: AppHandle) -> Result<StorageInfo, String> {
    tokio::task::spawn_blocking(move || measure(&app)).await.map_err(|e| e.to_string())?
}

/// Deletes the mod download cache. Installed mods are copies inside each instance, so nothing breaks.
#[tauri::command]
pub async fn clear_cache(app: AppHandle) -> Result<StorageInfo, String> {
    tokio::task::spawn_blocking(move || {
        let cache = data_dir(&app)?.join("cache");
        match fs::remove_dir_all(&cache) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("Could not clear the cache: {e}")),
        }
        measure(&app)
    })
    .await
    .map_err(|e| e.to_string())?
}
