//! Adding files by hand: drop a `.jar` mod, a resource pack, a shader pack or a `.mrpack`
//! modpack onto an instance's Installed tab.
//!
//! Every file is looked at before it is copied: a mod must contain `fabric.mod.json`, a `.zip` must
//! really be a resource pack or shader pack, and file names are checked like downloads are.

use crate::{instances, modrinth::{self, InstalledMod}};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::{Path, PathBuf}};
use tauri::AppHandle;

const MAX_BYTES: u64 = 300 * 1024 * 1024;
const MAX_FILES: usize = 50;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddResult {
    /// Titles of what was added to this instance.
    pub added: Vec<String>,
    /// Names of new instances created from dropped modpacks.
    pub created: Vec<String>,
    /// One line per file that could not be added.
    pub errors: Vec<String>,
}

enum Outcome {
    Added(InstalledMod),
    Modpack(String),
}

fn open_zip(path: &Path) -> Result<zip::ZipArchive<fs::File>, String> {
    let file = fs::File::open(path).map_err(|_| "Could not open the file.".to_string())?;
    zip::ZipArchive::new(file).map_err(|_| "This is not a valid archive.".to_string())
}

/// (title, version) of a Fabric mod, read from `fabric.mod.json`.
fn fabric_info(path: &Path, fallback_title: &str) -> Result<(String, String), String> {
    let mut zip = open_zip(path)?;
    let entry = zip
        .by_name("fabric.mod.json")
        .map_err(|_| "This is not a Fabric mod (it has no fabric.mod.json). Seraph instances use Fabric.".to_string())?;
    let mut text = String::new();
    let _ = entry.take(256 * 1024).read_to_string(&mut text);
    let json: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
    let clean = |v: Option<&str>, max: usize| -> String {
        v.unwrap_or("").chars().filter(|c| !c.is_control()).take(max).collect::<String>().trim().to_string()
    };
    let name = clean(json.get("name").and_then(|v| v.as_str()), 80);
    let version = clean(json.get("version").and_then(|v| v.as_str()), 40);
    Ok((if name.is_empty() { fallback_title.to_string() } else { name }, version))
}

/// "shader" or "resourcepack"; anything else is explained to the user.
fn classify_zip(path: &Path) -> Result<&'static str, String> {
    let zip = open_zip(path)?;
    let (mut pack_meta, mut shaders, mut assets, mut data) = (false, false, false, false);
    for name in zip.file_names().take(50_000) {
        let n = name.replace('\\', "/");
        if n == "pack.mcmeta" {
            pack_meta = true;
        } else if n.starts_with("shaders/") {
            shaders = true;
        } else if n.starts_with("assets/") {
            assets = true;
        } else if n.starts_with("data/") {
            data = true;
        }
    }
    if shaders {
        Ok("shader")
    } else if pack_meta && data && !assets {
        Err("This looks like a data pack. Data packs belong to a world, not to an instance.".into())
    } else if pack_meta {
        Ok("resourcepack")
    } else {
        Err("This is not a resource pack or shader pack. Its pack.mcmeta or shaders folder must be at the top level of the .zip, not inside another folder.".into())
    }
}

fn sha256_prefix(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|_| "Could not read the file.".to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|_| "Could not read the file.".to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let hex: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    Ok(hex[..12].to_string())
}

fn install_file(game_dir: &Path, path: &Path) -> Result<Outcome, String> {
    let meta = fs::metadata(path).map_err(|_| "Could not open the file.".to_string())?;
    if !meta.is_file() {
        return Err("Only files can be added, not folders.".into());
    }
    if meta.len() > MAX_BYTES {
        return Err("The file is too large.".into());
    }
    let filename = path.file_name().and_then(|n| n.to_str()).ok_or("Invalid file name.")?.to_string();
    let lower = filename.to_ascii_lowercase();
    let stem = Path::new(&filename).file_stem().and_then(|s| s.to_str()).unwrap_or("Unnamed").to_string();

    if lower.ends_with(".mrpack") {
        return Ok(Outcome::Modpack(path.display().to_string()));
    }

    let (kind, title, version) = if lower.ends_with(".jar") {
        let (title, version) = fabric_info(path, &stem)?;
        ("mod", title, version)
    } else if lower.ends_with(".zip") {
        (classify_zip(path)?, stem.clone(), String::new())
    } else {
        return Err("Unsupported file type. Use a .jar mod, a .zip resource or shader pack, or a .mrpack modpack.".into());
    };

    let safe = modrinth::safe_filename(&filename, kind)?;
    let dest_dir: PathBuf = game_dir.join(modrinth::folder_for(kind));
    fs::create_dir_all(&dest_dir).map_err(|e| format!("Could not create the folder: {e}"))?;
    let dest = dest_dir.join(&safe);
    if dest.exists() {
        return Err("A file with this name is already in this instance.".into());
    }
    let hash = sha256_prefix(path)?;
    let part = dest_dir.join(format!("{safe}.part"));
    fs::copy(path, &part).map_err(|e| format!("Could not copy the file: {e}"))?;
    fs::rename(&part, &dest).map_err(|e| format!("Could not save the file: {e}"))?;

    Ok(Outcome::Added(InstalledMod {
        project_id: format!("local-{hash}"),
        title,
        version_id: "local".into(),
        version_number: version,
        filename: safe,
        dependency: false,
        icon_url: Some(String::new()),
        kind: kind.into(),
    }))
}

#[tauri::command]
pub async fn add_local_files(app: AppHandle, instance_id: String, paths: Vec<String>) -> Result<AddResult, String> {
    instances::find(&app, &instance_id)?;
    let game_dir = instances::game_dir(&app, &instance_id)?;
    let mut result = AddResult { added: Vec::new(), created: Vec::new(), errors: Vec::new() };

    for p in paths.into_iter().take(MAX_FILES) {
        let name = Path::new(&p).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| p.clone());
        let (dir, file) = (game_dir.clone(), PathBuf::from(&p));
        let step = tokio::task::spawn_blocking(move || install_file(&dir, &file))
            .await
            .map_err(|e| e.to_string())?;
        match step {
            Ok(Outcome::Added(entry)) => {
                let title = entry.title.clone();
                match modrinth::register_local(&app, &instance_id, entry) {
                    Ok(()) => result.added.push(title),
                    Err(e) => result.errors.push(format!("{name}: {e}")),
                }
            }
            Ok(Outcome::Modpack(path)) => match crate::instance_tools::import_inner(&app, &path).await {
                Ok(view) => result.created.push(view.instance.name),
                Err(e) => result.errors.push(format!("{name}: {e}")),
            },
            Err(e) => result.errors.push(format!("{name}: {e}")),
        }
    }
    Ok(result)
}
