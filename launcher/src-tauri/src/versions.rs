//! Supported Minecraft versions. This is data, not code: edit
//! `data/supported_versions.json` to add or remove a version.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportedVersion {
    pub id: String,
    pub java_major: u32,
    pub loader: String,
}

#[derive(Deserialize)]
struct VersionFile {
    versions: Vec<SupportedVersion>,
}

pub fn supported() -> Vec<SupportedVersion> {
    let raw = include_str!("../data/supported_versions.json");
    serde_json::from_str::<VersionFile>(raw)
        .map(|f| f.versions)
        .unwrap_or_default()
}

pub fn is_supported(id: &str) -> bool {
    supported().iter().any(|v| v.id == id)
}

#[tauri::command]
pub fn list_supported_versions() -> Vec<SupportedVersion> {
    supported()
}
