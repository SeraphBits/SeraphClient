//! Shared paths, file helpers and app info.

use serde::Serialize;
use std::{fs, path::{Path, PathBuf}};
use tauri::{AppHandle, Manager};

/// Directory where the launcher keeps all of its data (settings, instances).
pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not locate the app data folder: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    Ok(dir)
}

/// Write a file atomically (temp file + rename) so a crash never leaves half a config.
pub fn write_atomic(path: &Path, contents: &str) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, contents).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("Could not save {}: {e}", path.display()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub data_dir: String,
}

#[tauri::command]
pub fn get_app_info(app: AppHandle) -> Result<AppInfo, String> {
    Ok(AppInfo {
        name: "Seraph Client",
        version: env!("CARGO_PKG_VERSION"),
        data_dir: data_dir(&app)?.display().to_string(),
    })
}

/// Total installed RAM in MB (0 if it cannot be read).
#[cfg(windows)]
fn total_ram_mb() -> u64 {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    // SAFETY: MEMORYSTATUSEX is plain data; dwLength is set as the API requires.
    unsafe {
        let mut status: MEMORYSTATUSEX = std::mem::zeroed();
        status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if GlobalMemoryStatusEx(&mut status) != 0 {
            status.ullTotalPhys / (1024 * 1024)
        } else {
            0
        }
    }
}
#[cfg(not(windows))]
fn total_ram_mb() -> u64 {
    0
}

/// The most memory the launcher offers: your total RAM rounded to whole gigabytes.
/// Windows reports slightly less than the nominal amount (15.9 GB for a 16 GB PC), hence the rounding.
pub fn max_ram_mb() -> u32 {
    let gb = (total_ram_mb() as f64 / 1024.0).round() as u32;
    if gb == 0 { 16384 } else { (gb * 1024).max(2048) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub max_ram_mb: u32,
}

#[tauri::command]
pub fn get_system_info() -> SystemInfo {
    SystemInfo { max_ram_mb: max_ram_mb() }
}
