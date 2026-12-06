//! Instance management. Each instance has its own game folder under
//! `<app data>/instances/<id>/`. There is no limit on how many you can create.

use crate::{config::{data_dir, max_ram_mb, write_atomic}, settings, versions};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, time::{SystemTime, UNIX_EPOCH}};
use tauri::AppHandle;

const STORE_VERSION: u32 = 1;
const MAX_ICON_BYTES: usize = 512 * 1024;
const MAX_ICON_SIDE: u32 = 512;
const PNG_MAGIC: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

/// Per-instance overrides. `None` means "use the global setting".
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct InstanceSettings {
    pub ram_mb: Option<u32>,
    pub jvm_args: Option<String>,
    pub java_path: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fullscreen: Option<bool>,
    /// How many days game logs are kept (1 to 7). `None` = the default of 3 days.
    pub log_retention_days: Option<u32>,
}

impl InstanceSettings {
    fn sanitized(mut self) -> Self {
        self.ram_mb = self.ram_mb.map(|r| r.clamp(1024, max_ram_mb()));
        self.jvm_args = self
            .jvm_args
            .map(|a| settings::clean_jvm_args(&a))
            .filter(|a| !a.is_empty());
        self.java_path = self
            .java_path
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty());
        self.log_retention_days = self.log_retention_days.map(|d| d.clamp(1, 7));
        // Window size only makes sense as a pair.
        match (self.width, self.height) {
            (Some(w), Some(h)) => {
                self.width = Some(w.clamp(320, 7680));
                self.height = Some(h.clamp(240, 4320));
            }
            _ => {
                self.width = None;
                self.height = None;
            }
        }
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub name: String,
    pub version: String,
    pub created_at: u64,
    #[serde(default)]
    pub last_used: u64,
    /// Id of a built-in icon (the UI owns the list). `None` = default icon.
    #[serde(default)]
    pub icon: Option<String>,
    /// True when the user uploaded their own image (stored as icon.png in the instance folder).
    #[serde(default)]
    pub custom_icon: bool,
    /// Full path of the instance folder when it was created outside the default location.
    #[serde(default)]
    pub dir: Option<String>,
    #[serde(default)]
    pub settings: InstanceSettings,
}

/// What the UI receives: the instance plus its uploaded icon (if any) as a data URL.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceView {
    #[serde(flatten)]
    pub instance: Instance,
    pub icon_data: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Store {
    pub(crate) version: u32,
    pub(crate) instances: Vec<Instance>,
}

impl Default for Store {
    fn default() -> Self {
        Self { version: STORE_VERSION, instances: Vec::new() }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceList {
    pub instances: Vec<InstanceView>,
}

pub(crate) fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub(crate) fn new_id() -> String {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{nanos:x}")
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("instances.json"))
}

pub(crate) fn load(app: &AppHandle) -> Result<Store, String> {
    let path = store_path(app)?;
    Ok(fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Store>(&raw).ok())
        .unwrap_or_default())
}

pub(crate) fn save(app: &AppHandle, store: &Store) -> Result<(), String> {
    let json = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    write_atomic(&store_path(app)?, &json)
}

fn instance_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("instances").join(id))
}

/// Where an instance lives on disk.
pub(crate) fn path_of(app: &AppHandle, inst: &Instance) -> Result<PathBuf, String> {
    match &inst.dir {
        Some(dir) => Ok(PathBuf::from(dir)),
        None => instance_dir(app, &inst.id),
    }
}

/// Create the folder for a NEW instance (in the folder chosen in Settings, or the default one).
/// Returns the folder and the custom path to remember, if any.
pub(crate) fn create_folder(app: &AppHandle, id: &str) -> Result<(PathBuf, Option<String>), String> {
    let custom_base = settings::load(app).instances_dir;
    let dir = match &custom_base {
        Some(base) => PathBuf::from(base).join(id),
        None => instance_dir(app, id)?,
    };
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the instance folder: {e}"))?;
    let remembered = custom_base.map(|_| dir.display().to_string());
    Ok((dir, remembered))
}

/// A name that no other instance uses, adding "(2)", "(3)"... if needed.
pub(crate) fn unique_name(store: &Store, wanted: &str) -> String {
    let taken = |n: &str| store.instances.iter().any(|i| i.name.eq_ignore_ascii_case(n));
    let base: String = wanted.chars().take(28).collect();
    if !taken(&base) {
        return base;
    }
    let alternative = (2..).map(|n| format!("{base} ({n})")).find(|n| !taken(n));
    alternative.unwrap_or(base)
}

/// Look up one instance by id.
pub fn find(app: &AppHandle, id: &str) -> Result<Instance, String> {
    load(app)?
        .instances
        .into_iter()
        .find(|i| i.id == id)
        .ok_or_else(|| "That instance no longer exists.".to_string())
}

/// The instance's game folder (the id is validated so it can never escape the instances folder).
pub fn game_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid instance.".into());
    }
    match load(app)?.instances.into_iter().find(|i| i.id == id) {
        Some(inst) => path_of(app, &inst),
        None => instance_dir(app, id),
    }
}

pub(crate) fn view(app: &AppHandle, instance: Instance) -> InstanceView {
    let icon_data = if instance.custom_icon {
        path_of(app, &instance)
            .ok()
            .and_then(|d| fs::read(d.join("icon.png")).ok())
            .map(|bytes| format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
    } else {
        None
    };
    InstanceView { instance, icon_data }
}

pub(crate) fn validate_name(name: &str) -> Result<String, String> {
    let name = name.trim().to_string();
    if name.is_empty() || name.chars().count() > 32 || name.chars().any(|c| c.is_control()) {
        return Err("Enter a name between 1 and 32 characters.".into());
    }
    Ok(name)
}

#[tauri::command]
pub fn list_instances(app: AppHandle) -> Result<InstanceList, String> {
    let store = load(&app)?;
    Ok(InstanceList {
        instances: store.instances.into_iter().map(|i| view(&app, i)).collect(),
    })
}

#[tauri::command]
pub fn create_instance(app: AppHandle, name: String, version: String) -> Result<InstanceView, String> {
    let name = validate_name(&name)?;
    if !versions::is_supported(&version) {
        return Err(format!("Minecraft {version} is not supported yet."));
    }

    let mut store = load(&app)?;
    if store.instances.iter().any(|i| i.name.eq_ignore_ascii_case(&name)) {
        return Err("An instance with that name already exists.".into());
    }

    let id = new_id();
    let (_dir, remembered) = create_folder(&app, &id)?;
    let now = now_secs();
    let instance = Instance {
        id,
        name,
        version,
        created_at: now,
        last_used: now,
        icon: None,
        custom_icon: false,
        dir: remembered,
        settings: InstanceSettings::default(),
    };
    store.instances.push(instance.clone());
    save(&app, &store)?;
    Ok(view(&app, instance))
}

/// Set the icon: pass `preset` for a built-in icon, `custom_png_base64` for an uploaded image,
/// or neither to reset to the default.
#[tauri::command]
pub fn set_instance_icon(
    app: AppHandle,
    id: String,
    preset: Option<String>,
    custom_png_base64: Option<String>,
) -> Result<InstanceView, String> {
    let mut store = load(&app)?;
    let dir = game_dir(&app, &id)?;
    let inst = store
        .instances
        .iter_mut()
        .find(|i| i.id == id)
        .ok_or("That instance no longer exists.")?;

    if let Some(b64) = custom_png_base64 {
        let bytes = STANDARD
            .decode(b64.trim())
            .map_err(|_| "That image could not be read.".to_string())?;
        if bytes.len() > MAX_ICON_BYTES {
            return Err("That image is too large. Choose a smaller one.".into());
        }
        if bytes.len() < 24 || bytes[..8] != PNG_MAGIC {
            return Err("Only PNG or JPEG images can be used as icons.".into());
        }
        let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if width == 0 || height == 0 || width > MAX_ICON_SIDE || height > MAX_ICON_SIDE {
            return Err("That image has unsupported dimensions.".into());
        }
        fs::create_dir_all(&dir).map_err(|e| format!("Could not save the icon: {e}"))?;
        let tmp = dir.join("icon.tmp");
        fs::write(&tmp, &bytes).map_err(|e| format!("Could not save the icon: {e}"))?;
        fs::rename(&tmp, dir.join("icon.png")).map_err(|e| format!("Could not save the icon: {e}"))?;
        inst.custom_icon = true;
        inst.icon = None;
    } else {
        if let Some(p) = &preset {
            if p.is_empty() || p.len() > 24 || !p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                return Err("Unknown icon.".into());
            }
        }
        let _ = fs::remove_file(dir.join("icon.png"));
        inst.custom_icon = false;
        inst.icon = preset;
    }

    let updated = inst.clone();
    save(&app, &store)?;
    Ok(view(&app, updated))
}

/// Save this instance's own memory / Java / window settings (empty values fall back to the global ones).
#[tauri::command]
pub fn update_instance_settings(app: AppHandle, id: String, settings: InstanceSettings) -> Result<InstanceView, String> {
    let mut store = load(&app)?;
    let inst = store
        .instances
        .iter_mut()
        .find(|i| i.id == id)
        .ok_or("That instance no longer exists.")?;
    inst.settings = settings.sanitized();
    let updated = inst.clone();
    save(&app, &store)?;
    // A shorter log retention takes effect right away.
    crate::game_logs::prune(&app, &updated.id, updated.settings.log_retention_days.unwrap_or(crate::game_logs::DEFAULT_RETENTION_DAYS));
    Ok(view(&app, updated))
}

/// Mark an instance as just used (drives "Recent instances").
#[tauri::command]
pub fn touch_instance(app: AppHandle, id: String) -> Result<(), String> {
    let mut store = load(&app)?;
    if let Some(inst) = store.instances.iter_mut().find(|i| i.id == id) {
        inst.last_used = now_secs();
        save(&app, &store)?;
    }
    Ok(())
}

#[tauri::command]
pub fn delete_instance(app: AppHandle, id: String) -> Result<(), String> {
    let dir = game_dir(&app, &id).ok(); // work out the folder before the instance is forgotten
    let mut store = load(&app)?;
    let before = store.instances.len();
    store.instances.retain(|i| i.id != id);
    if store.instances.len() == before {
        return Err("That instance no longer exists.".into());
    }
    save(&app, &store)?;
    // Only ever delete a folder named exactly like the instance id.
    if let Some(dir) = dir {
        let named_like_id = dir.file_name().map(|n| n == id.as_str()).unwrap_or(false);
        if named_like_id && dir.exists() {
            fs::remove_dir_all(&dir).map_err(|e| format!("Removed the instance, but could not delete its folder: {e}"))?;
        }
    }
    Ok(())
}
