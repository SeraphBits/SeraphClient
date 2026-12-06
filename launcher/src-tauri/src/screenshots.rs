//! Screenshots taken in game. Minecraft saves them to `<game folder>/screenshots/`;
//! this lists them across all instances so the Screenshots page can show them.

use crate::instances;
use serde::Serialize;
use std::{fs, path::PathBuf, time::UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const MAX_LISTED: usize = 600;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screenshot {
    pub instance_id: String,
    pub instance_name: String,
    pub filename: String,
    /// Full path, used by the UI to display the picture.
    pub path: String,
    pub modified: u64,
}

fn is_image(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".png") || lower.ends_with(".jpg") || lower.ends_with(".jpeg")
}

/// A plain file name from the list above, with nothing that could leave the screenshots folder.
fn safe_name(name: &str) -> Result<&str, String> {
    let bad = name.is_empty()
        || name.contains("..")
        || name.chars().any(|c| matches!(c, '/' | '\\' | ':') || c.is_control())
        || !is_image(name);
    if bad { Err("Invalid screenshot.".into()) } else { Ok(name) }
}

fn screenshots_dir(app: &AppHandle, instance_id: &str) -> Result<PathBuf, String> {
    Ok(instances::game_dir(app, instance_id)?.join("screenshots"))
}

/// Every screenshot of every instance, newest first.
#[tauri::command]
pub async fn list_screenshots(app: AppHandle) -> Result<Vec<Screenshot>, String> {
    tokio::task::spawn_blocking(move || {
        let store = instances::load(&app)?;
        let mut out: Vec<Screenshot> = Vec::new();
        for inst in &store.instances {
            let Ok(base) = instances::path_of(&app, inst) else { continue };
            let dir = base.join("screenshots");
            let Ok(entries) = fs::read_dir(&dir) else { continue };
            // Let the web view load pictures from this folder (and only this folder).
            let _ = app.asset_protocol_scope().allow_directory(&dir, false);

            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if !is_image(&name) {
                    continue;
                }
                let Ok(meta) = e.metadata() else { continue };
                if !meta.is_file() {
                    continue;
                }
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out.push(Screenshot {
                    instance_id: inst.id.clone(),
                    instance_name: inst.name.clone(),
                    path: e.path().display().to_string(),
                    filename: name,
                    modified,
                });
            }
        }
        out.sort_by(|a, b| b.modified.cmp(&a.modified));
        out.truncate(MAX_LISTED);
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn delete_screenshot(app: AppHandle, instance_id: String, filename: String) -> Result<(), String> {
    let name = safe_name(&filename)?;
    let path = screenshots_dir(&app, &instance_id)?.join(name);
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not delete the screenshot: {e}")),
    }
}

#[tauri::command]
pub fn open_screenshots_folder(app: AppHandle, instance_id: String) -> Result<(), String> {
    crate::system::open_in_explorer(&screenshots_dir(&app, &instance_id)?)
}

/// How many screenshots exist across all instances (used by achievements).
pub(crate) fn count(app: &AppHandle) -> usize {
    let Ok(store) = instances::load(app) else { return 0 };
    let mut total = 0;
    for inst in &store.instances {
        let Ok(base) = instances::path_of(app, inst) else { continue };
        if let Ok(entries) = fs::read_dir(base.join("screenshots")) {
            total += entries.flatten().filter(|e| is_image(&e.file_name().to_string_lossy())).count();
        }
    }
    total
}
