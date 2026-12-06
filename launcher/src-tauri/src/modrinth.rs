//! Modrinth integration: search, install (with required dependencies) and remove
//! Fabric mods, resource packs and shader packs for an instance, and turn a Modrinth
//! modpack into a new instance.
//!
//! Safety: every download is checked against the SHA-512 hash Modrinth publishes,
//! only files from Modrinth's CDN are accepted, and file names are validated.
//!
//! Speed: one shared HTTP client (connections stay warm), mod and dependency
//! installs run in parallel, and verified jars are cached by hash, so installing
//! the same mod again (for example in another instance) is instant.

use crate::{config::{data_dir, write_atomic}, instances};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use std::{collections::HashSet, fs, path::{Path, PathBuf}, sync::OnceLock, time::{Duration, Instant}};
use tauri::AppHandle;
use tokio::task::JoinSet;

const API: &str = "https://api.modrinth.com/v2";
const CDN_PREFIX: &str = "https://cdn.modrinth.com/";
const USER_AGENT: &str = concat!("SeraphClient/seraph-launcher/", env!("CARGO_PKG_VERSION"));
const MAX_JAR_BYTES: u64 = 200 * 1024 * 1024;
const STATE_VERSION: u32 = 1;
const MAX_PACK_BYTES: u64 = 300 * 1024 * 1024;
/// What can be installed into an existing instance (modpacks create a new instance instead).
const KINDS: &[&str] = &["mod", "resourcepack", "shader"];

static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

// ---------- Types sent to the UI ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModHit {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub icon_url: Option<String>,
    pub downloads: u64,
    pub author: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<ModHit>,
    pub total: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledMod {
    pub project_id: String,
    pub title: String,
    pub version_id: String,
    pub version_number: String,
    pub filename: String,
    pub dependency: bool,
    /// `None` = not looked up yet, `Some("")` = the mod has no icon.
    #[serde(default)]
    pub icon_url: Option<String>,
    /// "mod" | "resourcepack" | "shader". Older records have no kind and are mods.
    #[serde(default = "default_kind")]
    pub kind: String,
}

fn default_kind() -> String {
    "mod".into()
}

/// The game folder each kind of content lives in.
pub(crate) fn folder_for(kind: &str) -> &'static str {
    match kind {
        "resourcepack" => "resourcepacks",
        "shader" => "shaderpacks",
        _ => "mods",
    }
}

fn check_kind(kind: Option<String>) -> Result<String, String> {
    let kind = kind.unwrap_or_else(default_kind);
    if KINDS.contains(&kind.as_str()) { Ok(kind) } else { Err("Unknown content type.".into()) }
}

#[derive(Serialize, Deserialize)]
#[serde(default)]
struct ModState {
    version: u32,
    mods: Vec<InstalledMod>,
}
impl Default for ModState {
    fn default() -> Self {
        Self { version: STATE_VERSION, mods: Vec::new() }
    }
}

// ---------- Modrinth API shapes ----------

#[derive(Deserialize)]
struct SearchResponse {
    hits: Vec<Hit>,
    total_hits: u32,
}
#[derive(Deserialize)]
struct Hit {
    project_id: String,
    slug: String,
    title: String,
    description: String,
    icon_url: Option<String>,
    downloads: u64,
    author: String,
}
#[derive(Deserialize)]
struct Project {
    title: String,
    icon_url: Option<String>,
}
#[derive(Deserialize, Clone)]
struct Version {
    id: String,
    #[serde(default)]
    project_id: String,
    version_number: String,
    version_type: String,
    #[serde(default)]
    game_versions: Vec<String>,
    files: Vec<VersionFile>,
    dependencies: Vec<Dependency>,
}
#[derive(Deserialize, Clone)]
struct VersionFile {
    hashes: Hashes,
    url: String,
    filename: String,
    primary: bool,
    size: u64,
}
#[derive(Deserialize, Clone)]
struct Hashes {
    sha512: String,
}
#[derive(Deserialize, Clone)]
struct Dependency {
    project_id: Option<String>,
    dependency_type: String,
}

// ---------- Helpers ----------

fn http_client() -> Result<reqwest::Client, String> {
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| format!("Could not start the network client: {e}"))?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

fn net_err(e: reqwest::Error) -> String {
    if e.is_timeout() || e.is_connect() {
        "Could not reach Modrinth. Check your internet connection and try again.".into()
    } else {
        format!("Network error while talking to Modrinth: {e}")
    }
}

async fn get_json<T: serde::de::DeserializeOwned>(req: reqwest::RequestBuilder) -> Result<T, String> {
    let resp = req.send().await.map_err(net_err)?;
    if !resp.status().is_success() {
        return Err(format!("Modrinth returned an error ({}). Try again in a moment.", resp.status()));
    }
    resp.json::<T>()
        .await
        .map_err(|e| format!("Unexpected response from Modrinth: {e}"))
}

/// Accept only plain file names (`.jar` for mods, `.zip` for resource and shader packs),
/// with nothing that could leave the target folder.
pub(crate) fn safe_filename(name: &str, kind: &str) -> Result<String, String> {
    let ext = if kind == "mod" { ".jar" } else { ".zip" };
    let bad = name.is_empty()
        || name.contains("..")
        || name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*') || c.is_control())
        || !name.to_ascii_lowercase().ends_with(ext);
    if bad {
        Err(format!("Refusing to save a file with an unsafe name: {name}"))
    } else {
        Ok(name.to_string())
    }
}

/// The list of mods Seraph installed in an instance (older builds used `dash-mods.json`; it is still read).
fn state_path(app: &AppHandle, instance_id: &str) -> Result<PathBuf, String> {
    Ok(instances::game_dir(app, instance_id)?.join("seraph-mods.json"))
}

fn load_state(app: &AppHandle, instance_id: &str) -> Result<ModState, String> {
    let dir = instances::game_dir(app, instance_id)?;
    let raw = fs::read_to_string(dir.join("seraph-mods.json"))
        .or_else(|_| fs::read_to_string(dir.join("dash-mods.json")))
        .ok();
    Ok(raw
        .and_then(|raw| serde_json::from_str::<ModState>(&raw).ok())
        .unwrap_or_default())
}

fn save_state(app: &AppHandle, instance_id: &str, state: &ModState) -> Result<(), String> {
    let path = state_path(app, instance_id)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create the instance folder: {e}"))?;
    }
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    write_atomic(&path, &json)
}

fn cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("cache").join("mods"))
}

/// Newest release compatible with this Minecraft version (falls back to beta/alpha).
/// Mods must also support Fabric; resource and shader packs have no such loader.
async fn fetch_compatible(client: &reqwest::Client, project_id: &str, mc_version: &str, kind: &str) -> Result<Version, String> {
    let mut query = vec![("game_versions", format!("[\"{mc_version}\"]"))];
    if kind == "mod" {
        query.push(("loaders", "[\"fabric\"]".to_string()));
    }
    let req = client.get(format!("{API}/project/{project_id}/version")).query(&query);
    let versions: Vec<Version> = get_json(req).await?;
    versions
        .iter()
        .find(|v| v.version_type == "release")
        .or_else(|| versions.first())
        .cloned()
        .ok_or_else(|| {
            if kind == "mod" {
                format!("No version of this mod works with Minecraft {mc_version} on Fabric.")
            } else {
                format!("No version of this pack works with Minecraft {mc_version}.")
            }
        })
}

/// Title and icon of a project.
async fn fetch_meta(client: &reqwest::Client, project_id: &str) -> Result<(String, Option<String>), String> {
    let project: Project = get_json(client.get(format!("{API}/project/{project_id}"))).await?;
    Ok((project.title, project.icon_url))
}

/// Put a verified file into `dest_dir`. Uses the hash-keyed cache when possible.
async fn download(client: &reqwest::Client, file: &VersionFile, dest_dir: &Path, cache: &Path, kind: &str) -> Result<String, String> {
    let filename = safe_filename(&file.filename, kind)?;
    let hash = file.hashes.sha512.to_ascii_lowercase();
    if hash.is_empty() || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Modrinth did not provide a valid checksum for this file, so Seraph will not install it.".into());
    }

    let cached = cache.join(format!("{hash}.jar"));
    if !cached.exists() {
        if !file.url.starts_with(CDN_PREFIX) {
            return Err("This file is not hosted on Modrinth's servers, so Seraph will not download it.".into());
        }
        if file.size > MAX_JAR_BYTES {
            return Err("This file is unusually large, so Seraph will not download it.".into());
        }

        let resp = client.get(&file.url).send().await.map_err(net_err)?;
        if !resp.status().is_success() {
            return Err(format!("Download failed ({}).", resp.status()));
        }
        let bytes = resp.bytes().await.map_err(net_err)?;
        if bytes.len() as u64 > MAX_JAR_BYTES {
            return Err("The downloaded file is unusually large, so Seraph discarded it.".into());
        }

        let mut hasher = Sha512::new();
        hasher.update(&bytes);
        let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if actual != hash {
            return Err(format!("{filename} failed its integrity check, so it was not installed. Try again."));
        }

        fs::create_dir_all(cache).map_err(|e| format!("Could not create the download cache: {e}"))?;
        let part = cache.join(format!("{hash}.part"));
        fs::write(&part, &bytes).map_err(|e| format!("Could not save {filename}: {e}"))?;
        fs::rename(&part, &cached).map_err(|e| format!("Could not save {filename}: {e}"))?;
    }

    fs::create_dir_all(dest_dir).map_err(|e| format!("Could not create the {} folder: {e}", folder_for(kind)))?;
    let part = dest_dir.join(format!("{filename}.part"));
    fs::copy(&cached, &part).map_err(|e| format!("Could not save {filename}: {e}"))?;
    fs::rename(&part, dest_dir.join(&filename)).map_err(|e| format!("Could not save {filename}: {e}"))?;
    Ok(filename)
}

#[cfg(debug_assertions)]
fn trace(t0: Instant, msg: &str) {
    eprintln!("[seraph] {:>5}ms  {msg}", t0.elapsed().as_millis());
}
#[cfg(not(debug_assertions))]
fn trace(_t0: Instant, _msg: &str) {}

struct Resolved {
    kind: String,
    project_id: String,
    is_dependency: bool,
    version: Version,
    title: String,
    icon: Option<String>,
}

enum Step {
    Resolved(Resolved),
    Installed(InstalledMod),
}

/// Find the compatible version of a mod and its display info (fetched at the same time).
async fn resolve(
    client: reqwest::Client,
    mc_version: String,
    project_id: String,
    kind: String,
    is_dependency: bool,
    known_meta: Option<(String, Option<String>)>,
    t0: Instant,
) -> Result<Step, String> {
    let version_fut = fetch_compatible(&client, &project_id, &mc_version, &kind);
    let meta_fut = async {
        match known_meta {
            Some(meta) => meta,
            None => fetch_meta(&client, &project_id)
                .await
                .unwrap_or_else(|_| (project_id.clone(), None)),
        }
    };
    let (version, (title, icon)) = tokio::join!(version_fut, meta_fut);

    let version = version.map_err(|e| {
        if is_dependency {
            format!("A required dependency could not be installed: {e}")
        } else {
            e
        }
    })?;
    trace(t0, &format!("resolved {title}"));
    Ok(Step::Resolved(Resolved { kind, project_id, is_dependency, version, title, icon }))
}

/// Download (or copy from cache) the jar for a resolved mod.
async fn download_step(
    client: reqwest::Client,
    r: Resolved,
    dest_dir: PathBuf,
    cache: PathBuf,
    t0: Instant,
) -> Result<Step, String> {
    let file = r
        .version
        .files
        .iter()
        .find(|f| f.primary)
        .or_else(|| r.version.files.first())
        .cloned()
        .ok_or_else(|| "This version has no downloadable file.".to_string())?;

    let filename = download(&client, &file, &dest_dir, &cache, &r.kind).await?;
    trace(t0, &format!("installed {}", r.title));

    Ok(Step::Installed(InstalledMod {
        project_id: r.project_id,
        title: r.title,
        version_id: r.version.id,
        version_number: r.version.version_number,
        filename,
        dependency: r.is_dependency,
        icon_url: Some(r.icon.unwrap_or_default()),
        kind: r.kind,
    }))
}

// ---------- Commands ----------

async fn search(mc_version: &str, query: &str, offset: u32, limit: u32, kind: &str) -> Result<SearchResult, String> {
    let facets = match kind {
        "resourcepack" => serde_json::json!([["project_type:resourcepack"], [format!("versions:{mc_version}")]]),
        "shader" => serde_json::json!([["project_type:shader"], [format!("versions:{mc_version}")]]),
        // A modpack brings its own Minecraft version, so it is matched against every version Seraph supports.
        "modpack" => {
            let any_supported: Vec<String> = crate::versions::supported().iter().map(|v| format!("versions:{}", v.id)).collect();
            serde_json::json!([["project_type:modpack"], ["categories:fabric"], any_supported])
        }
        _ => serde_json::json!([["project_type:mod"], ["categories:fabric"], [format!("versions:{mc_version}")]]),
    };
    let index = if query.trim().is_empty() { "downloads" } else { "relevance" };

    let client = http_client()?;
    let req = client.get(format!("{API}/search")).query(&[
        ("query", query.trim().to_string()),
        ("facets", facets.to_string()),
        ("limit", limit.to_string()),
        ("offset", offset.to_string()),
        ("index", index.to_string()),
    ]);
    let res: SearchResponse = get_json(req).await?;

    Ok(SearchResult {
        total: res.total_hits,
        hits: res
            .hits
            .into_iter()
            .map(|h| ModHit {
                project_id: h.project_id,
                slug: h.slug,
                title: h.title,
                description: h.description,
                icon_url: h.icon_url,
                downloads: h.downloads,
                author: h.author,
            })
            .collect(),
    })
}

#[tauri::command]
pub async fn search_mods(app: AppHandle, instance_id: String, query: String, offset: u32, kind: Option<String>) -> Result<SearchResult, String> {
    let instance = instances::find(&app, &instance_id)?;
    let kind = kind.unwrap_or_else(default_kind);
    if !KINDS.contains(&kind.as_str()) && kind != "modpack" {
        return Err("Unknown content type.".into());
    }
    search(&instance.version, &query, offset, 20, &kind).await
}

/// Most downloaded Fabric mods for a Minecraft version (Home "Mod highlights").
#[tauri::command]
pub async fn top_mods(version: String, limit: u32) -> Result<Vec<ModHit>, String> {
    if !crate::versions::is_supported(&version) {
        return Err(format!("Minecraft {version} is not supported yet."));
    }
    Ok(search(&version, "", 0, limit.clamp(1, 50), "mod").await?.hits)
}

#[tauri::command]
pub async fn list_installed_mods(app: AppHandle, instance_id: String) -> Result<Vec<InstalledMod>, String> {
    instances::find(&app, &instance_id)?;
    let mut state = load_state(&app, &instance_id)?;

    // Mods installed by an older version of Seraph have no icon saved yet; fetch them once.
    let missing: Vec<String> = state
        .mods
        .iter()
        .filter(|m| m.icon_url.is_none())
        .map(|m| m.project_id.clone())
        .collect();
    if !missing.is_empty() {
        if let Ok(client) = http_client() {
            let mut set = JoinSet::new();
            for pid in missing {
                let c = client.clone();
                set.spawn(async move {
                    let meta = fetch_meta(&c, &pid).await;
                    (pid, meta)
                });
            }
            let mut changed = false;
            let _ = tokio::time::timeout(Duration::from_secs(4), async {
                while let Some(res) = set.join_next().await {
                    if let Ok((pid, Ok((_title, icon)))) = res {
                        if let Some(m) = state.mods.iter_mut().find(|m| m.project_id == pid) {
                            m.icon_url = Some(icon.unwrap_or_default());
                            changed = true;
                        }
                    }
                }
            })
            .await;
            if changed {
                let _ = save_state(&app, &instance_id, &state);
            }
        }
    }
    Ok(state.mods)
}

/// Opens the connections to Modrinth's API and CDN ahead of time so the first install is not slowed by TLS setup.
#[tauri::command]
pub async fn warm_up() {
    if let Ok(client) = http_client() {
        let _ = tokio::join!(
            client.head("https://api.modrinth.com/").send(),
            client.head(CDN_PREFIX).send()
        );
    }
}

type Root = (String, bool, Option<(String, Option<String>)>);

/// Installs the given mods and everything they require. Everything runs as a pipeline: as soon as a
/// mod is resolved, its download starts and its dependencies are resolved at the same time.
#[allow(clippy::too_many_arguments)]
async fn run_pipeline(
    app: &AppHandle,
    instance_id: &str,
    client: &reqwest::Client,
    mc_version: &str,
    game_dir: &Path,
    cache: &Path,
    state: &mut ModState,
    seen: &mut HashSet<String>,
    kind: &str,
    roots: Vec<Root>,
) -> Result<(), String> {
    let t0 = Instant::now();
    let mut first_error: Option<String> = None;
    let mut set: JoinSet<Result<Step, String>> = JoinSet::new();

    for (pid, is_dependency, meta) in roots {
        if seen.insert(pid.clone()) {
            set.spawn(resolve(client.clone(), mc_version.to_string(), pid, kind.to_string(), is_dependency, meta, t0));
        }
    }

    while let Some(res) = set.join_next().await {
        match res {
            Ok(Ok(Step::Resolved(r))) => {
                if first_error.is_some() {
                    continue; // something failed: start no new work, let running jobs finish
                }
                // Only mods bring required dependencies along (resource and shader packs install on their own).
                let deps: Vec<String> = if r.kind == "mod" {
                    r.version
                        .dependencies
                        .iter()
                        .filter(|d| d.dependency_type == "required")
                        .filter_map(|d| d.project_id.clone())
                        .collect()
                } else {
                    Vec::new()
                };
                for dep in deps {
                    if seen.insert(dep.clone()) {
                        set.spawn(resolve(client.clone(), mc_version.to_string(), dep, "mod".to_string(), true, None, t0));
                    }
                }
                let dest = game_dir.join(folder_for(&r.kind));
                set.spawn(download_step(client.clone(), r, dest, cache.to_path_buf(), t0));
            }
            Ok(Ok(Step::Installed(installed))) => {
                state.mods.push(installed);
                // Save as we go so the record always matches what is on disk.
                if let Err(e) = save_state(app, instance_id, state) {
                    first_error.get_or_insert(e);
                }
            }
            Ok(Err(e)) => {
                first_error.get_or_insert(e);
            }
            Err(e) => {
                first_error.get_or_insert(format!("An install task failed unexpectedly: {e}"));
            }
        }
    }

    trace(t0, "done");
    match first_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn install_mod(
    app: AppHandle,
    instance_id: String,
    project_id: String,
    title: Option<String>,
    icon_url: Option<String>,
    kind: Option<String>,
) -> Result<Vec<InstalledMod>, String> {
    let kind = check_kind(kind)?;
    let instance = instances::find(&app, &instance_id)?;
    let game_dir = instances::game_dir(&app, &instance_id)?;
    let cache = cache_dir(&app)?;
    let mut state = load_state(&app, &instance_id)?;

    let mut seen: HashSet<String> = state.mods.iter().map(|m| m.project_id.clone()).collect();
    if seen.contains(&project_id) {
        return Err("This is already installed.".into());
    }

    let client = http_client()?;
    let root: Root = (project_id, false, title.map(|t| (t, icon_url)));
    let result = run_pipeline(&app, &instance_id, &client, &instance.version, &game_dir, &cache, &mut state, &mut seen, &kind, vec![root]).await;
    if let Err(e) = &result {
        crate::log::error(&format!("Install failed: {e}"));
    }
    result.map(|_| state.mods)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModUpdate {
    pub project_id: String,
    pub title: String,
    pub current_version: String,
    pub latest_version: String,
}

/// Which installed mods have a newer compatible release.
#[tauri::command]
pub async fn check_mod_updates(app: AppHandle, instance_id: String) -> Result<Vec<ModUpdate>, String> {
    let instance = instances::find(&app, &instance_id)?;
    let state = load_state(&app, &instance_id)?;
    let client = http_client()?;

    let mut set = JoinSet::new();
    // Files the user added by hand have no Modrinth page, so there is nothing to compare them with.
    for m in state.mods.iter().filter(|m| !m.project_id.starts_with("local-")).cloned() {
        let c = client.clone();
        let mc = instance.version.clone();
        set.spawn(async move {
            let latest = fetch_compatible(&c, &m.project_id, &mc, &m.kind).await;
            (m, latest)
        });
    }

    let mut updates = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok((m, Ok(latest))) = res {
            if latest.id != m.version_id {
                updates.push(ModUpdate {
                    project_id: m.project_id,
                    title: m.title,
                    current_version: m.version_number,
                    latest_version: latest.version_number,
                });
            }
        }
    }
    updates.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    Ok(updates)
}

/// Update one mod to its newest compatible release (new required dependencies are installed too).
/// The old file is only removed once the new one is in place.
#[tauri::command]
pub async fn update_mod(app: AppHandle, instance_id: String, project_id: String) -> Result<Vec<InstalledMod>, String> {
    let instance = instances::find(&app, &instance_id)?;
    let game_dir = instances::game_dir(&app, &instance_id)?;
    let cache = cache_dir(&app)?;
    let mut state = load_state(&app, &instance_id)?;

    let Some(pos) = state.mods.iter().position(|m| m.project_id == project_id) else {
        return Err("That item is not installed.".into());
    };
    let old = state.mods.remove(pos);
    let mut seen: HashSet<String> = state.mods.iter().map(|m| m.project_id.clone()).collect();

    let client = http_client()?;
    let known = Some((old.title.clone(), old.icon_url.clone().filter(|u| !u.is_empty())));
    let root: Root = (project_id.clone(), old.dependency, known);
    let kind = old.kind.clone();
    let result = run_pipeline(&app, &instance_id, &client, &instance.version, &game_dir, &cache, &mut state, &mut seen, &kind, vec![root]).await;

    match result {
        Ok(()) => {
            let new_file = state.mods.iter().find(|m| m.project_id == project_id).map(|m| m.filename.clone());
            if new_file.as_deref() != Some(old.filename.as_str()) {
                if let Ok(name) = safe_filename(&old.filename, &old.kind) {
                    let _ = fs::remove_file(game_dir.join(folder_for(&old.kind)).join(name));
                }
            }
            Ok(state.mods)
        }
        Err(e) => {
            // Keep the old version on record.
            if !state.mods.iter().any(|m| m.project_id == project_id) {
                state.mods.push(old);
            }
            let _ = save_state(&app, &instance_id, &state);
            crate::log::error(&format!("Update failed: {e}"));
            Err(e)
        }
    }
}

/// Recognize the jars in an instance's mods folder (for example after importing a modpack) by their
/// hash, so they show up with names and icons and can be updated. Best effort: failures are ignored.
pub(crate) async fn adopt_mods(app: &AppHandle, instance_id: &str) {
    let Ok(dir) = instances::game_dir(app, instance_id).map(|d| d.join("mods")) else { return };
    let Ok(entries) = fs::read_dir(&dir) else { return };
    let mut by_hash: Vec<(String, String)> = Vec::new(); // (sha512, filename)
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !name.to_ascii_lowercase().ends_with(".jar") {
            continue;
        }
        if let Ok(bytes) = fs::read(e.path()) {
            let mut h = Sha512::new();
            h.update(&bytes);
            by_hash.push((h.finalize().iter().map(|b| format!("{b:02x}")).collect(), name));
        }
    }
    if by_hash.is_empty() {
        return;
    }
    let Ok(client) = http_client() else { return };
    let body = serde_json::json!({ "hashes": by_hash.iter().map(|(h, _)| h.clone()).collect::<Vec<_>>(), "algorithm": "sha512" });
    let found: std::collections::HashMap<String, Version> =
        match get_json(client.post(format!("{API}/version_files")).json(&body)).await {
            Ok(f) => f,
            Err(_) => return,
        };

    let project_ids: Vec<String> = found.values().map(|v| v.project_id.clone()).collect::<HashSet<_>>().into_iter().collect();
    #[derive(Deserialize)]
    struct Meta { id: String, title: String, icon_url: Option<String> }
    let metas: Vec<Meta> = if project_ids.is_empty() {
        Vec::new()
    } else {
        let ids = serde_json::to_string(&project_ids).unwrap_or_default();
        get_json(client.get(format!("{API}/projects")).query(&[("ids", ids)])).await.unwrap_or_default()
    };

    let Ok(mut state) = load_state(app, instance_id) else { return };
    for (hash, filename) in by_hash {
        let Some(v) = found.get(&hash) else { continue };
        if state.mods.iter().any(|m| m.project_id == v.project_id) {
            continue;
        }
        let meta = metas.iter().find(|m| m.id == v.project_id);
        state.mods.push(InstalledMod {
            project_id: v.project_id.clone(),
            title: meta.map(|m| m.title.clone()).unwrap_or_else(|| filename.clone()),
            version_id: v.id.clone(),
            version_number: v.version_number.clone(),
            filename,
            dependency: false,
            icon_url: Some(meta.and_then(|m| m.icon_url.clone()).unwrap_or_default()),
            kind: default_kind(),
        });
    }
    let _ = save_state(app, instance_id, &state);
}

#[tauri::command]
pub fn remove_mod(app: AppHandle, instance_id: String, project_id: String) -> Result<Vec<InstalledMod>, String> {
    instances::find(&app, &instance_id)?;
    let mut state = load_state(&app, &instance_id)?;
    let Some(pos) = state.mods.iter().position(|m| m.project_id == project_id) else {
        return Err("That item is not installed.".into());
    };

    let kind = state.mods[pos].kind.clone();
    let filename = safe_filename(&state.mods[pos].filename, &kind)?;
    let path = instances::game_dir(&app, &instance_id)?.join(folder_for(&kind)).join(&filename);
    match fs::remove_file(&path) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Could not delete {filename}: {e}")),
    }

    state.mods.remove(pos);
    save_state(&app, &instance_id, &state)?;
    Ok(state.mods)
}

// ---------- Modrinth modpacks ----------

fn supports_seraph(v: &Version) -> bool {
    v.game_versions.iter().any(|g| crate::versions::is_supported(g))
}

async fn install_modpack_inner(app: &AppHandle, project_id: &str) -> Result<instances::InstanceView, String> {
    if project_id.is_empty() || project_id.len() > 16 || !project_id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Invalid modpack.".into());
    }
    let client = http_client()?;
    let req = client
        .get(format!("{API}/project/{project_id}/version"))
        .query(&[("loaders", "[\"fabric\"]")]);
    let versions: Vec<Version> = get_json(req).await?;
    let version = versions
        .iter()
        .find(|v| supports_seraph(v) && v.version_type == "release")
        .or_else(|| versions.iter().find(|v| supports_seraph(v)))
        .cloned()
        .ok_or("No version of this modpack works with a Minecraft version Seraph supports yet.")?;

    let is_pack = |f: &&VersionFile| f.filename.to_ascii_lowercase().ends_with(".mrpack");
    let file = version
        .files
        .iter()
        .filter(is_pack)
        .find(|f| f.primary)
        .or_else(|| version.files.iter().find(is_pack))
        .cloned()
        .ok_or("This modpack has no .mrpack file to install.")?;

    let hash = file.hashes.sha512.to_ascii_lowercase();
    if hash.is_empty() || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Modrinth did not provide a valid checksum for this modpack, so Seraph will not install it.".into());
    }
    if !file.url.starts_with(CDN_PREFIX) {
        return Err("This modpack is not hosted on Modrinth's servers, so Seraph will not download it.".into());
    }
    if file.size > MAX_PACK_BYTES {
        return Err("This modpack is unusually large, so Seraph will not download it.".into());
    }

    // Modpack files can be big: allow a long download.
    let slow = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("Could not start the network client: {e}"))?;
    let resp = slow.get(&file.url).send().await.map_err(net_err)?;
    if !resp.status().is_success() {
        return Err(format!("Download failed ({}).", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(net_err)?;
    if bytes.len() as u64 > MAX_PACK_BYTES {
        return Err("The downloaded modpack is unusually large, so Seraph discarded it.".into());
    }
    let mut hasher = Sha512::new();
    hasher.update(&bytes);
    let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if actual != hash {
        return Err("The modpack failed its integrity check, so it was not installed. Try again.".into());
    }

    let dir = cache_dir(app)?.join("packs");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the download cache: {e}"))?;
    let path = dir.join(format!("{hash}.mrpack"));
    fs::write(&path, &bytes).map_err(|e| format!("Could not save the modpack: {e}"))?;

    let result = crate::instance_tools::import_inner(app, &path.display().to_string()).await;
    let _ = fs::remove_file(&path);
    result
}

/// Download a Modrinth modpack and create a new instance from it.
#[tauri::command]
pub async fn install_modpack(app: AppHandle, project_id: String) -> Result<instances::InstanceView, String> {
    let result = install_modpack_inner(&app, &project_id).await;
    match &result {
        Ok(v) => crate::log::info(&format!("Installed modpack as instance \"{}\"", v.instance.name)),
        Err(e) => crate::log::error(&format!("Modpack install failed: {e}")),
    }
    result
}

// ---------- Files added by hand ----------

/// Remember a file the user dropped into an instance so it shows up under Installed.
pub(crate) fn register_local(app: &AppHandle, instance_id: &str, entry: InstalledMod) -> Result<(), String> {
    let mut state = load_state(app, instance_id)?;
    state.mods.retain(|m| m.project_id != entry.project_id && !(m.kind == entry.kind && m.filename == entry.filename));
    state.mods.push(entry);
    save_state(app, instance_id, &state)
}

/// (mods, resource packs, shader packs) installed in an instance (used by achievements).
pub(crate) fn count_installed(app: &AppHandle, instance_id: &str) -> (u32, u32, u32) {
    let Ok(state) = load_state(app, instance_id) else { return (0, 0, 0) };
    let count = |k: &str| state.mods.iter().filter(|m| m.kind == k && !m.dependency).count() as u32;
    (count("mod"), count("resourcepack"), count("shader"))
}
