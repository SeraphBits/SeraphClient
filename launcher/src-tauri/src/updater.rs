//! Auto-update support. The actual download and install is done by Tauri's updater plugin
//! (called from the UI); this only tells the UI whether updating has been set up yet
//! (a signing key and a release address in `tauri.conf.json`, see docs/AUTO_UPDATE.md).

use tauri::AppHandle;

#[tauri::command]
pub fn updates_configured(app: AppHandle) -> bool {
    let Some(cfg) = app.config().plugins.0.get("updater") else { return false };
    let key_ok = cfg.get("pubkey").and_then(|k| k.as_str()).map(|k| k.trim().len() > 20).unwrap_or(false);
    let endpoint_ok = cfg
        .get("endpoints")
        .and_then(|e| e.as_array())
        .map(|list| list.iter().filter_map(|u| u.as_str()).any(|u| u.starts_with("https://") && !u.contains("YOUR-NAME")))
        .unwrap_or(false);
    key_ok && endpoint_ok
}
