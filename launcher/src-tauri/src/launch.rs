//! Starting Minecraft: Java Edition with Fabric.
//!
//! What happens when you press Play:
//!   1. Mojang's description of the Minecraft version and Fabric's loader profile are loaded and merged.
//!   2. Java (Mojang's own runtime for that version), libraries, assets and the game jar are downloaded
//!      the first time and checked afterwards. Everything is shared between instances.
//!   3. A fresh Minecraft access token is requested for the signed-in account (never logged or stored).
//!   4. Java is started in the instance's own game folder. A thread waits for it to end and records playtime.
//!
//! The UI listens to two events: `game-progress` (while preparing) and `game-state` (running / exited).

use crate::{auth, config::data_dir, instances, log as applog, settings, stats};
use serde::Serialize;
use serde_json::Value;
use sha1::{Digest, Sha1};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tokio::{sync::Semaphore, task::JoinSet};

const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const RUNTIME_INDEX_URL: &str =
    "https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
const FABRIC_META: &str = "https://meta.fabricmc.net/v2/versions/loader";
const ASSET_URL: &str = "https://resources.download.minecraft.net";
const LIBRARIES_URL: &str = "https://libraries.minecraft.net/";
/// Windows: start the process without opening a console window.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ---------- Which games are starting / running ----------

struct State {
    launching: Vec<String>,
    running: Vec<(String, u32)>,
    /// Instances the user stopped on purpose (so that is not reported as a crash).
    stopped: Vec<String>,
}

static STATE: Mutex<State> = Mutex::new(State { launching: Vec::new(), running: Vec::new(), stopped: Vec::new() });

fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Removes the instance from the "starting" list when the launch ends, however it ends.
struct LaunchGuard(String);
impl Drop for LaunchGuard {
    fn drop(&mut self) {
        state().launching.retain(|i| i != &self.0);
    }
}

// ---------- Events for the UI ----------

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    instance_id: String,
    stage: String,
    percent: u32,
    message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GameState {
    instance_id: String,
    /// "running" or "exited"
    state: String,
    exit_code: Option<i32>,
    crashed: bool,
    seconds: u64,
    /// The last lines the game printed, only filled after a crash.
    detail: String,
}

// ---------- Folders ----------

struct Dirs {
    libraries: PathBuf,
    assets: PathBuf,
    versions: PathBuf,
    runtime: PathBuf,
    natives: PathBuf,
    fabric: PathBuf,
}

fn dirs(app: &AppHandle) -> Result<Dirs, String> {
    let root = data_dir(app)?.join("launcher");
    Ok(Dirs {
        libraries: root.join("libraries"),
        assets: root.join("assets"),
        versions: root.join("versions"),
        runtime: root.join("runtime"),
        natives: root.join("natives"),
        fabric: root.join("fabric"),
    })
}

/// Join a relative path from downloaded data onto a folder, refusing anything that could escape it.
fn safe_join(base: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    let bad = p.is_absolute()
        || p.components().any(|c| matches!(c, Component::ParentDir | Component::Prefix(_) | Component::RootDir));
    if bad || rel.is_empty() {
        return Err(format!("Refused an unsafe file path in the game data: {rel}"));
    }
    Ok(base.join(p))
}

// ---------- Downloading ----------

#[derive(Clone)]
struct Job {
    url: String,
    path: PathBuf,
    sha1: Option<String>,
    size: Option<u64>,
}

fn sha1_hex(data: &[u8]) -> String {
    let mut hasher = Sha1::new();
    hasher.update(data);
    format!("{:x}", hasher.finalize())
}

fn write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    let mut tmp_name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    tmp_name.push(".part");
    let tmp = path.with_file_name(tmp_name);
    fs::write(&tmp, bytes).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("Could not save {}: {e}", path.display()))
}

async fn fetch_bytes(http: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let mut last = String::new();
    for attempt in 0u64..3 {
        match http.get(url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.bytes().await {
                Ok(bytes) => return Ok(bytes.to_vec()),
                Err(e) => last = e.to_string(),
            },
            Ok(resp) => last = format!("HTTP {}", resp.status()),
            Err(e) => last = e.to_string(),
        }
        tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
    }
    Err(format!("Could not download {url} ({last}). Check your internet connection and try again."))
}

async fn fetch_json(http: &reqwest::Client, url: &str) -> Result<Value, String> {
    let bytes = fetch_bytes(http, url).await?;
    serde_json::from_slice(&bytes).map_err(|e| format!("Unexpected answer from {url}: {e}"))
}

/// A file already on disk with the right size is trusted (hashes are checked when a file is downloaded).
fn up_to_date(job: &Job) -> bool {
    match fs::metadata(&job.path) {
        Ok(meta) => match job.size {
            Some(size) => meta.len() == size,
            None => meta.len() > 0,
        },
        Err(_) => false,
    }
}

fn pct(done: usize, total: usize) -> u32 {
    if total == 0 { 100 } else { ((done * 100) / total) as u32 }
}

/// Download every missing file, several at a time. `on_progress(done, total)` is called after each one.
async fn download_all(
    http: &reqwest::Client,
    jobs: Vec<Job>,
    concurrency: usize,
    mut on_progress: impl FnMut(usize, usize),
) -> Result<(), String> {
    let pending: Vec<Job> = jobs.into_iter().filter(|j| !up_to_date(j)).collect();
    let total = pending.len();
    if total == 0 {
        return Ok(());
    }
    let sem = Arc::new(Semaphore::new(concurrency));
    let mut set: JoinSet<Result<(), String>> = JoinSet::new();
    for job in pending {
        let http = http.clone();
        let sem = sem.clone();
        set.spawn(async move {
            let _permit = sem.acquire_owned().await.map_err(|e| e.to_string())?;
            let bytes = fetch_bytes(&http, &job.url).await?;
            if let Some(expected) = &job.sha1 {
                if !sha1_hex(&bytes).eq_ignore_ascii_case(expected) {
                    return Err(format!(
                        "A downloaded file was damaged ({}). Please try again.",
                        job.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
                    ));
                }
            }
            let path = job.path.clone();
            tokio::task::spawn_blocking(move || write_file(&path, &bytes))
                .await
                .map_err(|e| e.to_string())??;
            Ok(())
        });
    }
    let mut done = 0usize;
    while let Some(res) = set.join_next().await {
        res.map_err(|e| format!("A download stopped unexpectedly: {e}"))??;
        done += 1;
        on_progress(done, total);
    }
    Ok(())
}

/// A download entry like `{ "url": ..., "sha1": ..., "size": ... }` as used all over Mojang's files.
fn job_from_download(v: &Value, path: PathBuf) -> Option<Job> {
    let url = v.get("url").and_then(|u| u.as_str())?.to_string();
    if url.is_empty() {
        return None;
    }
    Some(Job {
        url,
        path,
        sha1: v.get("sha1").and_then(|s| s.as_str()).map(|s| s.to_string()),
        size: v.get("size").and_then(|s| s.as_u64()),
    })
}

// ---------- Version data ----------

async fn load_vanilla(http: &reqwest::Client, d: &Dirs, id: &str) -> Result<Value, String> {
    let path = d.versions.join(id).join(format!("{id}.json"));
    if let Ok(raw) = fs::read(&path) {
        if let Ok(v) = serde_json::from_slice::<Value>(&raw) {
            return Ok(v);
        }
    }
    let manifest = fetch_json(http, MANIFEST_URL).await?;
    let entry = manifest
        .get("versions")
        .and_then(|v| v.as_array())
        .and_then(|list| list.iter().find(|e| e.get("id").and_then(|i| i.as_str()) == Some(id)))
        .ok_or_else(|| format!("Minecraft {id} was not found in Mojang's version list."))?;
    let url = entry.get("url").and_then(|u| u.as_str()).ok_or("Mojang's version list is missing a link.")?;
    let bytes = fetch_bytes(http, url).await?;
    if let Some(expected) = entry.get("sha1").and_then(|s| s.as_str()) {
        if !sha1_hex(&bytes).eq_ignore_ascii_case(expected) {
            return Err("The Minecraft version file was damaged while downloading. Please try again.".into());
        }
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|e| format!("Unexpected Minecraft version data: {e}"))?;
    write_file(&path, &bytes)?;
    Ok(value)
}

async fn fabric_online(http: &reqwest::Client, mc: &str, cache: &Path) -> Result<Value, String> {
    let list = fetch_json(http, &format!("{FABRIC_META}/{mc}")).await?;
    let arr = list.as_array().ok_or("Fabric sent an unexpected answer.")?;
    if arr.is_empty() {
        return Err(format!("Fabric does not support Minecraft {mc} yet."));
    }
    let pick = arr
        .iter()
        .find(|e| e.pointer("/loader/stable").and_then(|s| s.as_bool()) == Some(true))
        .unwrap_or(&arr[0]);
    let loader = pick
        .pointer("/loader/version")
        .and_then(|v| v.as_str())
        .ok_or("Fabric sent an unexpected answer.")?
        .to_string();
    let bytes = fetch_bytes(http, &format!("{FABRIC_META}/{mc}/{loader}/profile/json")).await?;
    let profile: Value = serde_json::from_slice(&bytes).map_err(|e| format!("Unexpected Fabric data: {e}"))?;
    write_file(cache, &bytes)?;
    Ok(profile)
}

/// Fabric's launch profile for a Minecraft version: the newest stable loader, with the last good copy as a fallback.
async fn load_fabric(http: &reqwest::Client, d: &Dirs, mc: &str) -> Result<Value, String> {
    let cache = d.fabric.join(format!("{mc}.json"));
    match tokio::time::timeout(Duration::from_secs(25), fabric_online(http, mc, &cache)).await {
        Ok(Ok(profile)) => Ok(profile),
        other => {
            if let Ok(raw) = fs::read(&cache) {
                if let Ok(profile) = serde_json::from_slice::<Value>(&raw) {
                    return Ok(profile);
                }
            }
            match other {
                Ok(Err(e)) => Err(e),
                _ => Err("Could not reach Fabric. Check your internet connection and try again.".into()),
            }
        }
    }
}

fn arr_of(v: Option<&Value>) -> Vec<Value> {
    v.and_then(|x| x.as_array()).cloned().unwrap_or_default()
}

/// Vanilla Minecraft + Fabric = one launch description. Fabric's libraries come first.
fn merge_profiles(vanilla: &Value, fabric: &Value) -> Value {
    let mut merged = vanilla.clone();
    if let Some(main) = fabric.get("mainClass") {
        merged["mainClass"] = main.clone();
    }
    if let Some(id) = fabric.get("id") {
        merged["id"] = id.clone();
    }
    let mut libs = arr_of(fabric.get("libraries"));
    libs.extend(arr_of(vanilla.get("libraries")));
    merged["libraries"] = Value::Array(libs);

    let mut jvm = arr_of(vanilla.pointer("/arguments/jvm"));
    jvm.extend(arr_of(fabric.pointer("/arguments/jvm")));
    let mut game = arr_of(vanilla.pointer("/arguments/game"));
    game.extend(arr_of(fabric.pointer("/arguments/game")));
    merged["arguments"]["jvm"] = Value::Array(jvm);
    merged["arguments"]["game"] = Value::Array(game);
    merged
}

// ---------- Rules, libraries, arguments ----------

fn arch_matches(arch: &str) -> bool {
    match arch {
        "x86" => cfg!(target_arch = "x86"),
        "arm64" | "aarch64" => cfg!(target_arch = "aarch64"),
        "x64" | "x86_64" | "amd64" => cfg!(target_arch = "x86_64"),
        _ => false,
    }
}

fn rule_matches(rule: &Value, features: &HashMap<&str, bool>) -> bool {
    if let Some(os) = rule.get("os") {
        if let Some(name) = os.get("name").and_then(|n| n.as_str()) {
            if name != "windows" {
                return false;
            }
        }
        if let Some(arch) = os.get("arch").and_then(|a| a.as_str()) {
            if !arch_matches(arch) {
                return false;
            }
        }
    }
    if let Some(wanted) = rule.get("features").and_then(|f| f.as_object()) {
        for (key, value) in wanted {
            let want = value.as_bool().unwrap_or(false);
            let have = features.get(key.as_str()).copied().unwrap_or(false);
            if want != have {
                return false;
            }
        }
    }
    true
}

/// Mojang's allow / disallow rules: the last rule that applies wins; no rules means allowed.
fn rules_allow(rules: Option<&Value>, features: &HashMap<&str, bool>) -> bool {
    let Some(list) = rules.and_then(|r| r.as_array()) else { return true };
    if list.is_empty() {
        return true;
    }
    let mut allowed = false;
    for rule in list {
        if rule_matches(rule, features) {
            allowed = rule.get("action").and_then(|a| a.as_str()) == Some("allow");
        }
    }
    allowed
}

/// `group:artifact:version[:classifier]` -> the path of its jar in a Maven repository.
fn maven_path(name: &str) -> Option<String> {
    let mut parts = name.split(':');
    let group = parts.next()?;
    let artifact = parts.next()?;
    let version = parts.next()?;
    let file = match parts.next() {
        Some(classifier) => format!("{artifact}-{version}-{classifier}.jar"),
        None => format!("{artifact}-{version}.jar"),
    };
    Some(format!("{}/{artifact}/{version}/{file}", group.replace('.', "/")))
}

/// Two entries with the same group, artifact and classifier are the same library: keep the first.
fn dedupe_key(name: &str) -> String {
    let parts: Vec<&str> = name.split(':').collect();
    if parts.len() < 2 {
        return String::new();
    }
    format!("{}:{}:{}", parts[0], parts[1], parts.get(3).copied().unwrap_or(""))
}

/// The libraries to download and, in order, their files for the class path.
fn collect_libraries(
    merged: &Value,
    libs_dir: &Path,
    features: &HashMap<&str, bool>,
) -> Result<(Vec<Job>, Vec<PathBuf>), String> {
    let mut jobs = Vec::new();
    let mut paths = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let Some(libs) = merged.get("libraries").and_then(|l| l.as_array()) else {
        return Ok((jobs, paths));
    };
    for lib in libs {
        if !rules_allow(lib.get("rules"), features) {
            continue;
        }
        let name = lib.get("name").and_then(|n| n.as_str()).unwrap_or("");
        let key = dedupe_key(name);
        if !key.is_empty() && !seen.insert(key) {
            continue;
        }
        let (rel, url, sha1, size) = if let Some(artifact) = lib.pointer("/downloads/artifact") {
            let Some(path) = artifact.get("path").and_then(|p| p.as_str()) else { continue };
            let Some(url) = artifact.get("url").and_then(|u| u.as_str()) else { continue };
            if url.is_empty() {
                continue;
            }
            (
                path.to_string(),
                url.to_string(),
                artifact.get("sha1").and_then(|s| s.as_str()).map(|s| s.to_string()),
                artifact.get("size").and_then(|s| s.as_u64()),
            )
        } else if lib.get("downloads").is_none() {
            // Fabric style: just a name and the address of a Maven repository.
            let Some(rel) = maven_path(name) else { continue };
            let base = lib.get("url").and_then(|u| u.as_str()).unwrap_or(LIBRARIES_URL);
            let url = format!("{}/{}", base.trim_end_matches('/'), rel);
            (
                rel,
                url,
                lib.get("sha1").and_then(|s| s.as_str()).map(|s| s.to_string()),
                lib.get("size").and_then(|s| s.as_u64()),
            )
        } else {
            continue;
        };
        let path = safe_join(libs_dir, &rel)?;
        jobs.push(Job { url, path: path.clone(), sha1, size });
        paths.push(path);
    }
    Ok((jobs, paths))
}

fn substitute(s: &str, vars: &HashMap<&str, String>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        match after.find('}') {
            Some(end) => {
                if let Some(value) = vars.get(&after[..end]) {
                    out.push_str(value);
                }
                rest = &after[end + 1..];
            }
            None => {
                out.push_str(&rest[start..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

/// Turn a list of launch arguments (plain strings and rule-guarded entries) into real command-line arguments.
fn build_args(list: Option<&Value>, features: &HashMap<&str, bool>, vars: &HashMap<&str, String>) -> Vec<String> {
    let mut out = Vec::new();
    let Some(items) = list.and_then(|v| v.as_array()) else { return out };
    for item in items {
        match item {
            Value::String(s) => out.push(substitute(s, vars)),
            Value::Object(_) => {
                if !rules_allow(item.get("rules"), features) {
                    continue;
                }
                match item.get("value") {
                    Some(Value::String(s)) => out.push(substitute(s, vars)),
                    Some(Value::Array(values)) => {
                        for v in values {
                            if let Some(s) = v.as_str() {
                                out.push(substitute(s, vars));
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
    out
}

// ---------- Java ----------

/// The Java to run: the one chosen in Settings, or Mojang's own runtime for this Minecraft version.
async fn resolve_java(
    http: &reqwest::Client,
    d: &Dirs,
    merged: &Value,
    inst: &instances::InstanceSettings,
    global: &settings::Settings,
    report: &impl Fn(&str, u32, &str),
) -> Result<PathBuf, String> {
    let custom = inst.java_path.clone().or_else(|| global.java_path.clone());
    if let Some(raw) = custom {
        let mut path = PathBuf::from(raw.trim());
        if path.is_dir() {
            path = path.join("bin").join("java.exe");
        }
        if !path.is_file() {
            return Err(format!(
                "The Java you picked does not exist ({}). Fix it in Settings, or clear it so Seraph can manage Java for you.",
                path.display()
            ));
        }
        return Ok(path);
    }

    let component = merged
        .pointer("/javaVersion/component")
        .and_then(|v| v.as_str())
        .unwrap_or("java-runtime-delta")
        .to_string();
    let dir = d.runtime.join(&component);
    let java = dir.join("bin").join("java.exe");
    let marker = dir.join(".seraph-ok");
    if java.is_file() && marker.is_file() {
        return Ok(java);
    }

    report("java", 0, "Downloading Java (first launch only)…");
    let index = fetch_json(http, RUNTIME_INDEX_URL).await?;
    let manifest_url = index
        .pointer(&format!("/windows-x64/{component}/0/manifest/url"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            format!("Mojang has no Java runtime called {component} for Windows. Set a Java path in Settings instead.")
        })?
        .to_string();
    let manifest = fetch_json(http, &manifest_url).await?;
    let files = manifest
        .get("files")
        .and_then(|f| f.as_object())
        .ok_or("Mojang sent an unexpected Java file list.")?;
    let mut jobs = Vec::new();
    for (rel, info) in files {
        if info.get("type").and_then(|t| t.as_str()) != Some("file") {
            continue;
        }
        let Some(raw) = info.pointer("/downloads/raw") else { continue };
        if let Some(job) = job_from_download(raw, safe_join(&dir, rel)?) {
            jobs.push(job);
        }
    }
    let mut last = 101u32;
    download_all(http, jobs, 12, |done, total| {
        let p = pct(done, total);
        if p != last {
            last = p;
            report("java", p, &format!("Downloading Java… {p}%"));
        }
    })
    .await?;
    if !java.is_file() {
        return Err("Java was downloaded but java.exe is missing. Please try again.".into());
    }
    fs::write(&marker, "ok").map_err(|e| format!("Could not finish installing Java: {e}"))?;
    Ok(java)
}

// ---------- Launching ----------

/// The last lines of a text file (used to explain a crash).
fn tail_of(path: &Path, lines: usize) -> String {
    let text = fs::read(path).map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    let start = all.len().saturating_sub(lines);
    let joined = all[start..].join("\n");
    let chars: Vec<char> = joined.chars().collect();
    if chars.len() > 3000 {
        chars[chars.len() - 3000..].iter().collect()
    } else {
        joined
    }
}

async fn launch_inner(app: &AppHandle, id: &str) -> Result<(), String> {
    let report = |stage: &str, percent: u32, message: &str| {
        let _ = app.emit(
            "game-progress",
            Progress {
                instance_id: id.to_string(),
                stage: stage.to_string(),
                percent,
                message: message.to_string(),
            },
        );
    };
    report("prepare", 0, "Checking game files…");

    let instance = instances::find(app, id)?;
    let global = settings::load(app);
    let account = auth::active_account(app)
        .ok_or("Sign in with your Microsoft account first. Use the account menu in the top right.")?;
    let game_dir = instances::path_of(app, &instance)?;
    fs::create_dir_all(&game_dir).map_err(|e| format!("Could not open the instance folder: {e}"))?;
    let d = dirs(app)?;
    let http = reqwest::Client::builder()
        .user_agent(concat!("SeraphClient/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Could not start the network client: {e}"))?;

    applog::info(&format!("Preparing {} (Minecraft {} with Fabric)", instance.name, instance.version));

    // 1. What to run
    let mc_id = instance.version.clone();
    let vanilla = load_vanilla(&http, &d, &mc_id).await?;
    let fabric = load_fabric(&http, &d, &mc_id).await?;
    let merged = merge_profiles(&vanilla, &fabric);
    let main_class = merged
        .get("mainClass")
        .and_then(|v| v.as_str())
        .ok_or("The game data has no start class.")?
        .to_string();
    let version_name = merged.get("id").and_then(|v| v.as_str()).unwrap_or(mc_id.as_str()).to_string();
    let version_type = merged.get("type").and_then(|v| v.as_str()).unwrap_or("release").to_string();

    // 2. Java
    let java = resolve_java(&http, &d, &merged, &instance.settings, &global, &report).await?;

    // 3. Libraries and the game jar
    let (width, height) = match (instance.settings.width, instance.settings.height) {
        (Some(w), Some(h)) => (Some(w), Some(h)),
        _ => (None, None),
    };
    let mut features: HashMap<&str, bool> = HashMap::new();
    features.insert("has_custom_resolution", width.is_some());

    let (mut lib_jobs, lib_paths) = collect_libraries(&merged, &d.libraries, &features)?;
    let client = merged.pointer("/downloads/client").ok_or("This Minecraft version has no game file.")?;
    let client_jar = d.versions.join(&mc_id).join(format!("{mc_id}.jar"));
    lib_jobs.push(job_from_download(client, client_jar.clone()).ok_or("This Minecraft version has no game file.")?);
    report("libraries", 0, "Downloading game files…");
    let mut last = 101u32;
    download_all(&http, lib_jobs, 12, |done, total| {
        let p = pct(done, total);
        if p != last {
            last = p;
            report("libraries", p, &format!("Downloading game files… {p}%"));
        }
    })
    .await?;

    // 4. Assets (sounds, languages, icons...)
    let asset_index = merged.get("assetIndex").ok_or("This Minecraft version has no asset list.")?;
    let index_id = asset_index.get("id").and_then(|v| v.as_str()).ok_or("The asset list has no name.")?.to_string();
    let index_path = safe_join(&d.assets.join("indexes"), &format!("{index_id}.json"))?;
    let index_job = job_from_download(asset_index, index_path.clone()).ok_or("The asset list has no download link.")?;
    download_all(&http, vec![index_job], 1, |_, _| {}).await?;
    let index_raw = fs::read(&index_path).map_err(|e| format!("Could not read the asset list: {e}"))?;
    let index: Value = serde_json::from_slice(&index_raw).map_err(|e| format!("The asset list is damaged: {e}"))?;
    let mut asset_jobs = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    if let Some(objects) = index.get("objects").and_then(|o| o.as_object()) {
        for (_, obj) in objects {
            let Some(hash) = obj.get("hash").and_then(|h| h.as_str()) else { continue };
            if hash.len() < 2 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
                continue;
            }
            if !seen.insert(hash.to_string()) {
                continue;
            }
            let prefix = &hash[..2];
            asset_jobs.push(Job {
                url: format!("{ASSET_URL}/{prefix}/{hash}"),
                path: d.assets.join("objects").join(prefix).join(hash),
                sha1: Some(hash.to_string()),
                size: obj.get("size").and_then(|s| s.as_u64()),
            });
        }
    }
    report("assets", 0, "Downloading game assets (first launch takes a few minutes)…");
    let mut last = 101u32;
    download_all(&http, asset_jobs, 16, |done, total| {
        let p = pct(done, total);
        if p != last {
            last = p;
            report("assets", p, &format!("Downloading game assets… {p}%"));
        }
    })
    .await?;

    // 5. Game log settings (so the game writes logs/latest.log, which the Logs tab reads)
    let mut log_arg: Option<String> = None;
    if let Some(file) = merged.pointer("/logging/client/file") {
        let name = file.get("id").and_then(|v| v.as_str()).unwrap_or("client-log4j2.xml");
        let path = safe_join(&d.assets.join("log_configs"), name)?;
        if let Some(job) = job_from_download(file, path.clone()) {
            download_all(&http, vec![job], 1, |_, _| {}).await?;
            if let Some(arg) = merged.pointer("/logging/client/argument").and_then(|v| v.as_str()) {
                log_arg = Some(arg.replace("${path}", &path.display().to_string()));
            }
        }
    }

    let natives = d.natives.join(&mc_id);
    fs::create_dir_all(&natives).map_err(|e| format!("Could not create a folder: {e}"))?;

    // 6. Sign in to Minecraft right before starting (the token is short-lived)
    report("starting", 100, "Signing in to Minecraft…");
    let token = auth::active_minecraft_token(app).await?;

    // 7. Build the command line
    let mut class_path: Vec<String> = lib_paths.iter().map(|p| p.display().to_string()).collect();
    class_path.push(client_jar.display().to_string());

    let mut vars: HashMap<&str, String> = HashMap::new();
    vars.insert("auth_player_name", account.username.clone());
    vars.insert("auth_uuid", account.id.clone());
    vars.insert("auth_access_token", token);
    vars.insert("auth_xuid", String::new());
    vars.insert("clientid", String::new());
    vars.insert("user_type", "msa".to_string());
    vars.insert("version_name", version_name);
    vars.insert("version_type", version_type);
    vars.insert("game_directory", game_dir.display().to_string());
    vars.insert("assets_root", d.assets.display().to_string());
    vars.insert("assets_index_name", index_id);
    vars.insert("natives_directory", natives.display().to_string());
    vars.insert("library_directory", d.libraries.display().to_string());
    vars.insert("classpath", class_path.join(";"));
    vars.insert("classpath_separator", ";".to_string());
    vars.insert("launcher_name", "Seraph".to_string());
    vars.insert("launcher_version", env!("CARGO_PKG_VERSION").to_string());
    if let (Some(w), Some(h)) = (width, height) {
        vars.insert("resolution_width", w.to_string());
        vars.insert("resolution_height", h.to_string());
    }

    let ram = instance.settings.ram_mb.unwrap_or(global.ram_mb);
    let mut args: Vec<String> = vec![format!("-Xmx{ram}M"), "-Xms512M".to_string()];
    let user_jvm = instance.settings.jvm_args.clone().unwrap_or_else(|| global.jvm_args.clone());
    args.extend(user_jvm.split_whitespace().map(|s| s.to_string()));
    if let Some(arg) = log_arg {
        args.push(arg);
    }
    args.extend(build_args(merged.pointer("/arguments/jvm"), &features, &vars));
    args.push(main_class);
    args.extend(build_args(merged.pointer("/arguments/game"), &features, &vars));
    if instance.settings.fullscreen == Some(true) {
        args.push("--fullscreen".to_string());
    }

    // 8. Start Java. Its output goes to a file; the game itself writes logs/latest.log.
    let log_dir = game_dir.join("logs");
    fs::create_dir_all(&log_dir).map_err(|e| format!("Could not create the logs folder: {e}"))?;
    let output_path = log_dir.join("seraph-output.log");
    let out = fs::File::create(&output_path).map_err(|e| format!("Could not create the output log: {e}"))?;
    let err = out.try_clone().map_err(|e| format!("Could not create the output log: {e}"))?;

    let mut cmd = Command::new(&java);
    cmd.args(&args)
        .current_dir(&game_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::from(out))
        .stderr(Stdio::from(err));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start Java ({}): {e}", java.display()))?;
    let pid = child.id();
    applog::info(&format!("Started {} with Java process {pid}", instance.name));

    state().running.push((id.to_string(), pid));
    let _ = instances::touch_instance(app.clone(), id.to_string());
    let _ = app.emit(
        "game-state",
        GameState {
            instance_id: id.to_string(),
            state: "running".into(),
            exit_code: None,
            crashed: false,
            seconds: 0,
            detail: String::new(),
        },
    );

    // 9. Wait for the game to end (on its own thread), then record playtime and tell the UI.
    let app2 = app.clone();
    let id2 = id.to_string();
    let name = instance.name.clone();
    let started = Instant::now();
    std::thread::spawn(move || {
        let status = child.wait();
        let seconds = started.elapsed().as_secs();
        let code = status.ok().and_then(|s| s.code());
        let stopped_by_user = {
            let mut st = state();
            st.running.retain(|(i, _)| i != &id2);
            let was = st.stopped.iter().any(|i| i == &id2);
            st.stopped.retain(|i| i != &id2);
            was
        };
        let crashed = !stopped_by_user && code != Some(0);
        if !crashed || seconds >= 30 {
            stats::record_session(&app2, &id2, seconds);
        }
        let detail = if crashed { tail_of(&output_path, 25) } else { String::new() };
        applog::info(&format!("{name} closed after {seconds}s (exit code {code:?})"));
        let _ = app2.emit(
            "game-state",
            GameState {
                instance_id: id2,
                state: "exited".into(),
                exit_code: code,
                crashed,
                seconds,
                detail,
            },
        );
    });
    Ok(())
}

/// Download what is missing and start the game. Returns as soon as Minecraft has been started.
#[tauri::command]
pub async fn launch_instance(app: AppHandle, instance_id: String) -> Result<(), String> {
    {
        let mut st = state();
        if st.running.iter().any(|(i, _)| i == &instance_id) {
            return Err("This instance is already running.".into());
        }
        if st.launching.iter().any(|i| i == &instance_id) {
            return Err("This instance is already starting.".into());
        }
        st.launching.push(instance_id.clone());
    }
    let _guard = LaunchGuard(instance_id.clone());
    let result = launch_inner(&app, &instance_id).await;
    if let Err(e) = &result {
        applog::error(&format!("Launch failed: {e}"));
    }
    result
}

/// Ids of the instances whose game is running right now.
#[tauri::command]
pub fn running_instances() -> Vec<String> {
    state().running.iter().map(|(i, _)| i.clone()).collect()
}

/// Close a running game (like pressing the red X of its window, but immediate).
#[tauri::command]
pub fn stop_instance(instance_id: String) -> Result<(), String> {
    let pid = {
        let mut st = state();
        let pid = st.running.iter().find(|(i, _)| i == &instance_id).map(|(_, p)| *p);
        if pid.is_some() {
            st.stopped.push(instance_id.clone());
        }
        pid
    };
    let Some(pid) = pid else { return Ok(()) };
    let pid_text = pid.to_string();
    let mut cmd = Command::new("taskkill");
    cmd.args(["/PID", pid_text.as_str(), "/T", "/F"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.output().map_err(|e| format!("Could not stop the game: {e}"))?;
    Ok(())
}
