//! Duplicate, export and import instances. Exports and imports use the Modrinth modpack
//! format (.mrpack): a zip with `modrinth.index.json` and an `overrides/` folder.

use crate::{instances::{self, Instance, InstanceView}, modrinth, versions};
use serde::Deserialize;
use sha2::{Digest, Sha512};
use std::{
    collections::HashMap,
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::AppHandle;
use tokio::task::JoinSet;

/// Recorded in exported packs until launching installs (and records) the real loader version.
const FABRIC_LOADER_VERSION: &str = "0.19.1";
const MAX_PACK_FILE_BYTES: u64 = 200 * 1024 * 1024;
const MAX_EXTRACT_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
const MAX_EXTRACT_FILE: u64 = 1024 * 1024 * 1024;
const TRUSTED_HOSTS: &[&str] = &["cdn.modrinth.com", "github.com", "raw.githubusercontent.com", "gitlab.com"];
const PACK_DIRS: &[&str] = &["mods", "resourcepacks", "shaderpacks", "config"];
const BLOCKED_EXTENSIONS: &[&str] = &[".exe", ".dll", ".bat", ".cmd", ".ps1", ".msi", ".scr", ".vbs", ".lnk", ".com"];
/// Never exported (worlds, logs and launcher bookkeeping).
const EXPORT_SKIP_DIRS: &[&str] = &["saves", "logs", "crash-reports", "screenshots", ".cache"];
const EXPORT_SKIP_FILES: &[&str] = &["icon.png", "seraph-mods.json", "dash-mods.json"];

fn is_blocked_extension(name: &str) -> bool {
    let lower = name.to_lowercase();
    BLOCKED_EXTENSIONS.iter().any(|e| lower.ends_with(e))
}

// ---------- Duplicate ----------

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let dest = to.join(entry.file_name());
        if kind.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), &dest)?;
        }
    }
    Ok(())
}

fn duplicate_blocking(app: AppHandle, id: String) -> Result<InstanceView, String> {
    let mut store = instances::load(&app)?;
    let src = store
        .instances
        .iter()
        .find(|i| i.id == id)
        .cloned()
        .ok_or("That instance no longer exists.")?;
    let src_dir = instances::path_of(&app, &src)?;

    let new_id = instances::new_id();
    let (dst_dir, remembered) = instances::create_folder(&app, &new_id)?;
    if let Err(e) = copy_dir(&src_dir, &dst_dir) {
        let _ = fs::remove_dir_all(&dst_dir);
        return Err(format!("Could not copy the instance: {e}"));
    }

    let now = instances::now_secs();
    let copy = Instance {
        id: new_id,
        name: instances::unique_name(&store, &format!("{} copy", src.name)),
        version: src.version.clone(),
        created_at: now,
        last_used: now,
        icon: src.icon.clone(),
        custom_icon: src.custom_icon,
        dir: remembered,
        settings: src.settings.clone(),
    };
    store.instances.push(copy.clone());
    instances::save(&app, &store)?;
    Ok(instances::view(&app, copy))
}

#[tauri::command]
pub async fn duplicate_instance(app: AppHandle, id: String) -> Result<InstanceView, String> {
    tokio::task::spawn_blocking(move || duplicate_blocking(app, id))
        .await
        .map_err(|e| e.to_string())?
}

// ---------- Export ----------

fn add_dir(zip: &mut zip::ZipWriter<fs::File>, root: &Path, dir: &Path, opts: zip::write::SimpleFileOptions) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        let top_level = dir == root;

        if kind.is_dir() {
            if top_level && EXPORT_SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            add_dir(zip, root, &path, opts.clone())?;
        } else if kind.is_file() {
            if (top_level && EXPORT_SKIP_FILES.contains(&name.as_str())) || name.ends_with(".part") || name.ends_with(".tmp") {
                continue;
            }
            let rel = path.strip_prefix(root).map_err(|e| e.to_string())?;
            let zip_name = format!("overrides/{}", rel.to_string_lossy().replace('\\', "/"));
            zip.start_file(zip_name, opts.clone()).map_err(|e| e.to_string())?;
            let mut file = fs::File::open(&path).map_err(|e| e.to_string())?;
            io::copy(&mut file, zip).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn export_blocking(app: AppHandle, id: String, path: String) -> Result<(), String> {
    let inst = instances::find(&app, &id)?;
    let dir = instances::path_of(&app, &inst)?;
    let mut out_path = PathBuf::from(&path);
    if out_path.extension().is_none() {
        out_path.set_extension("mrpack");
    }

    let file = fs::File::create(&out_path).map_err(|e| format!("Could not create the file: {e}"))?;
    let mut zip = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    let index = serde_json::json!({
        "formatVersion": 1,
        "game": "minecraft",
        "versionId": "1.0.0",
        "name": inst.name,
        "summary": "Exported from Seraph Client",
        "files": [],
        "dependencies": { "minecraft": inst.version, "fabric-loader": FABRIC_LOADER_VERSION }
    });
    zip.start_file("modrinth.index.json", opts.clone()).map_err(|e| e.to_string())?;
    zip.write_all(index.to_string().as_bytes()).map_err(|e| e.to_string())?;

    add_dir(&mut zip, &dir, &dir, opts.clone())?;
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn export_instance(app: AppHandle, id: String, path: String) -> Result<(), String> {
    let result = tokio::task::spawn_blocking(move || export_blocking(app, id, path))
        .await
        .map_err(|e| e.to_string())?;
    if let Err(e) = &result {
        crate::log::error(&format!("Export failed: {e}"));
    }
    result
}

// ---------- Import (.mrpack) ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MrIndex {
    #[serde(default)]
    game: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    files: Vec<MrFile>,
    #[serde(default)]
    dependencies: HashMap<String, String>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MrFile {
    path: String,
    hashes: MrHashes,
    #[serde(default)]
    env: Option<MrEnv>,
    downloads: Vec<String>,
    #[serde(default)]
    file_size: u64,
}

#[derive(Deserialize, Clone)]
struct MrHashes {
    sha512: String,
}

#[derive(Deserialize, Clone)]
struct MrEnv {
    #[serde(default)]
    client: String,
}

fn read_index(path: &str) -> Result<MrIndex, String> {
    let file = fs::File::open(path).map_err(|e| format!("Could not open that file: {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|_| "That is not a valid .mrpack file.".to_string())?;
    let mut entry = zip
        .by_name("modrinth.index.json")
        .map_err(|_| "That file is missing its modpack index.".to_string())?;
    if entry.size() > 5 * 1024 * 1024 {
        return Err("The modpack index is too large.".into());
    }
    let mut text = String::new();
    entry.read_to_string(&mut text).map_err(|_| "The modpack index could not be read.".to_string())?;
    serde_json::from_str(&text).map_err(|_| "The modpack index could not be read.".to_string())
}

/// Unpack `overrides/` and `client-overrides/` into the instance. Unsafe paths and program files are skipped.
fn extract_overrides(path: &str, dest: &Path) -> Result<(), String> {
    let file = fs::File::open(path).map_err(|e| format!("Could not open that file: {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|_| "That is not a valid .mrpack file.".to_string())?;
    let mut total: u64 = 0;

    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let Some(rel) = entry.enclosed_name() else { continue }; // refuses paths that escape the folder
        let name = rel.to_string_lossy().replace('\\', "/");
        let Some(inner) = name
            .strip_prefix("overrides/")
            .or_else(|| name.strip_prefix("client-overrides/"))
        else {
            continue;
        };
        if inner.is_empty() || is_blocked_extension(inner) {
            continue;
        }

        total += entry.size();
        if total > MAX_EXTRACT_TOTAL {
            return Err("This modpack is unusually large, so Seraph stopped importing it.".into());
        }

        let target = dest.join(inner);
        if !target.starts_with(dest) {
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Could not unpack the modpack: {e}"))?;
        }
        let mut out = fs::File::create(&target).map_err(|e| format!("Could not unpack the modpack: {e}"))?;
        let mut limited = (&mut entry).take(MAX_EXTRACT_FILE);
        io::copy(&mut limited, &mut out).map_err(|e| format!("Could not unpack the modpack: {e}"))?;
    }
    Ok(())
}

fn sanitize_pack_path(raw: &str) -> Result<PathBuf, String> {
    let unsafe_path = || format!("The modpack contains an unsafe path: {raw}");
    let normalized = raw.replace('\\', "/");
    let mut out = PathBuf::new();
    for (i, part) in normalized.split('/').enumerate() {
        if part.is_empty() || part == "." || part == ".." || part.contains(':') {
            return Err(unsafe_path());
        }
        if i == 0 && !PACK_DIRS.contains(&part) {
            return Err(unsafe_path());
        }
        out.push(part);
    }
    if out.components().count() < 2 || is_blocked_extension(&normalized) {
        return Err(unsafe_path());
    }
    Ok(out)
}

fn trusted_url(url: &str) -> bool {
    reqwest::Url::parse(url)
        .ok()
        .filter(|u| u.scheme() == "https")
        .and_then(|u| u.host_str().map(|h| TRUSTED_HOSTS.contains(&h)))
        .unwrap_or(false)
}

async fn fetch_pack_file(client: reqwest::Client, file: MrFile, dir: PathBuf) -> Result<(), String> {
    if file.env.as_ref().map(|e| e.client == "unsupported").unwrap_or(false) {
        return Ok(()); // server-only file
    }
    let rel = sanitize_pack_path(&file.path)?;
    let url = file
        .downloads
        .iter()
        .find(|u| trusted_url(u))
        .ok_or_else(|| format!("No trusted download source for {}.", file.path))?;
    if file.file_size > MAX_PACK_FILE_BYTES {
        return Err(format!("{} is unusually large, so Seraph will not download it.", file.path));
    }

    let resp = client.get(url).send().await.map_err(|e| format!("Download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed ({}).", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| format!("Download failed: {e}"))?;
    if bytes.len() as u64 > MAX_PACK_FILE_BYTES {
        return Err(format!("{} is unusually large, so Seraph discarded it.", file.path));
    }

    let mut hasher = Sha512::new();
    hasher.update(&bytes);
    let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if !actual.eq_ignore_ascii_case(&file.hashes.sha512) {
        return Err(format!("{} failed its integrity check, so the import was stopped.", file.path));
    }

    let target = dir.join(rel);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&target, &bytes).map_err(|e| format!("Could not save {}: {e}", file.path))
}

async fn fill_instance(path: &str, index: &MrIndex, dir: &Path) -> Result<(), String> {
    let (p, d) = (path.to_string(), dir.to_path_buf());
    tokio::task::spawn_blocking(move || extract_overrides(&p, &d))
        .await
        .map_err(|e| e.to_string())??;

    let client = reqwest::Client::builder()
        .user_agent(concat!("SeraphClient/seraph-launcher/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Could not start the network client: {e}"))?;

    // A few downloads at a time keeps big packs fast without hammering the server.
    for chunk in index.files.chunks(8) {
        let mut set = JoinSet::new();
        for f in chunk.iter().cloned() {
            set.spawn(fetch_pack_file(client.clone(), f, dir.to_path_buf()));
        }
        while let Some(res) = set.join_next().await {
            res.map_err(|e| e.to_string())??;
        }
    }
    Ok(())
}

pub(crate) async fn import_inner(app: &AppHandle, path: &str) -> Result<InstanceView, String> {
    let p = path.to_string();
    let index = tokio::task::spawn_blocking(move || read_index(&p))
        .await
        .map_err(|e| e.to_string())??;

    if !index.game.is_empty() && index.game != "minecraft" {
        return Err("That modpack is not for Minecraft.".into());
    }
    let version = index
        .dependencies
        .get("minecraft")
        .cloned()
        .ok_or("That modpack does not say which Minecraft version it needs.")?;
    if !versions::is_supported(&version) {
        return Err(format!("That modpack is for Minecraft {version}, which Seraph does not support yet."));
    }
    if !index.dependencies.contains_key("fabric-loader") {
        return Err("That modpack needs a different mod loader. Seraph only supports Fabric modpacks for now.".into());
    }

    let mut store = instances::load(app)?;
    let wanted: String = index.name.trim().chars().filter(|c| !c.is_control()).take(28).collect();
    let name = instances::unique_name(&store, if wanted.is_empty() { "Imported pack" } else { &wanted });

    let id = instances::new_id();
    let (dir, remembered) = instances::create_folder(app, &id)?;
    if let Err(e) = fill_instance(path, &index, &dir).await {
        let _ = fs::remove_dir_all(&dir); // leave nothing half-imported behind
        return Err(e);
    }

    let now = instances::now_secs();
    let inst = Instance {
        id,
        name,
        version,
        created_at: now,
        last_used: now,
        icon: None,
        custom_icon: false,
        dir: remembered,
        settings: Default::default(),
    };
    store.instances.push(inst.clone());
    instances::save(app, &store)?;

    // Recognize the imported mods so they show names/icons and can be updated.
    modrinth::adopt_mods(app, &inst.id).await;
    Ok(instances::view(app, inst))
}

#[tauri::command]
pub async fn import_mrpack(app: AppHandle, path: String) -> Result<InstanceView, String> {
    let result = import_inner(&app, &path).await;
    match &result {
        Ok(v) => crate::log::info(&format!("Imported modpack as instance \"{}\"", v.instance.name)),
        Err(e) => crate::log::error(&format!("Import failed: {e}")),
    }
    result
}
