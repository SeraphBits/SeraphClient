//! Persistent launcher settings (versioned JSON). A missing or corrupt file
//! falls back to defaults instead of crashing.

use crate::config::{data_dir, max_ram_mb, write_atomic};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};
use tauri::AppHandle;

pub const SETTINGS_VERSION: u32 = 1;
const ON_LAUNCH: &[&str] = &["keep", "minimize", "close"];

/// Java options Seraph refuses to pass: memory is managed by the Memory setting, and the rest
/// could load arbitrary code or switch on experimental/unsafe JVM behavior.
const BLOCKED_JVM_PREFIXES: &[&str] = &[
    "-Xmx", "-Xms", "-javaagent", "-agentlib", "-agentpath", "-Xbootclasspath", "-cp", "-classpath", "--class-path",
    "-XX:+UnlockExperimentalVMOptions", "-XX:+UnlockDiagnosticVMOptions", "-XX:+UnlockCommercialFeatures",
    "-Djava.system.class.loader",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub version: u32,
    pub ram_mb: u32,
    pub java_path: Option<String>,
    pub jvm_args: String,
    /// Folder where NEW instances are created. `None` = inside the launcher's data folder.
    pub instances_dir: Option<String>,
    /// "keep" | "minimize" | "close": what the launcher does when the game starts.
    pub on_launch: String,
    pub hardware_acceleration: bool,
    /// Launcher look: "dark" or "light", and interface size in percent.
    pub theme: String,
    pub ui_scale: u32,
    /// Page transitions and small effects.
    pub animations: bool,
    /// Soft click sounds and achievement chimes.
    pub sounds: bool,
    /// Show "Playing Seraph Client" on Discord (only when a Discord application id is configured).
    pub discord_presence: bool,
    /// Version of the Terms of Service / Privacy Notice the user accepted ("" = not yet).
    pub terms_accepted: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            ram_mb: 4096,
            java_path: None,
            jvm_args: String::new(),
            instances_dir: None,
            on_launch: "keep".into(),
            hardware_acceleration: true,
            theme: "dark".into(),
            ui_scale: 100,
            animations: true,
            sounds: true,
            discord_presence: true,
            terms_accepted: String::new(),
        }
    }
}

pub(crate) fn clean_jvm_args(raw: &str) -> String {
    raw.split_whitespace()
        .take(60)
        .filter(|t| {
            t.starts_with('-')
                && t.len() <= 200
                && !t.chars().any(|c| c.is_control())
                && !BLOCKED_JVM_PREFIXES.iter().any(|b| t.starts_with(b))
        })
        .collect::<Vec<_>>()
        .join(" ")
}

impl Settings {
    /// Clamp / replace anything invalid so bad input can never break the app.
    fn sanitized(mut self) -> Self {
        self.ram_mb = self.ram_mb.clamp(1024, max_ram_mb());
        self.java_path = self
            .java_path
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty());
        self.jvm_args = clean_jvm_args(&self.jvm_args);
        self.instances_dir = self
            .instances_dir
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty() && Path::new(p).is_absolute());
        if !ON_LAUNCH.contains(&self.on_launch.as_str()) {
            self.on_launch = "keep".into();
        }
        if self.theme != "dark" && self.theme != "light" {
            self.theme = "dark".into();
        }
        self.ui_scale = self.ui_scale.clamp(90, 125);
        self.terms_accepted.truncate(32);
        self.version = SETTINGS_VERSION;
        self
    }
}

pub fn load(app: &AppHandle) -> Settings {
    let Ok(dir) = data_dir(app) else {
        return Settings::default();
    };
    fs::read_to_string(dir.join("settings.json"))
        .ok()
        .and_then(|raw| serde_json::from_str::<Settings>(&raw).ok())
        .unwrap_or_default()
        .sanitized()
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Settings {
    load(&app)
}

#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    let clean = settings.sanitized();
    let json = serde_json::to_string_pretty(&clean).map_err(|e| e.to_string())?;
    write_atomic(&data_dir(&app)?.join("settings.json"), &json)?;
    Ok(clean)
}
