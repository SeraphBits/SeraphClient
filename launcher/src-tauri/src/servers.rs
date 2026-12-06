//! The favorite servers list on the Home page.
//!
//! Status (online, players, version, message of the day, icon) is read straight from each
//! server with Minecraft's standard "server list ping", so no third-party service learns
//! which servers you follow.
//!
//! Not supported yet: servers that rely on an SRV DNS record instead of a plain host and port.

use crate::config::{data_dir, write_atomic};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, time::{Duration, Instant}};
use tauri::AppHandle;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpStream, task::JoinSet, time::timeout};

const MAX_SERVERS: usize = 20;
const MAX_RESPONSE: usize = 512 * 1024;
const PING_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Server {
    /// The normalized `host:port`, which is also the unique id.
    pub id: String,
    pub name: String,
    pub address: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Store {
    servers: Vec<Server>,
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("servers.json"))
}

fn load(app: &AppHandle) -> Store {
    path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<Store>(&raw).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle, store: &Store) -> Result<(), String> {
    let json = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    write_atomic(&path(app)?, &json)
}

/// How many servers are saved (used by achievements).
pub(crate) fn count(app: &AppHandle) -> usize {
    load(app).servers.len()
}

/// `host` or `host:port` -> (host, port). Only letters, digits, dots and dashes are allowed in the host.
fn parse_address(raw: &str) -> Result<(String, u16), String> {
    let raw = raw.trim().to_ascii_lowercase();
    let (host, port) = match raw.rsplit_once(':') {
        Some((h, p)) => {
            let port: u16 = p.parse().map_err(|_| "The port must be a number between 1 and 65535.".to_string())?;
            (h.to_string(), port)
        }
        None => (raw.clone(), 25565),
    };
    let host_ok = !host.is_empty()
        && host.len() <= 253
        && !host.starts_with(|c| c == '.' || c == '-')
        && !host.ends_with(|c| c == '.' || c == '-')
        && !host.contains("..")
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !host_ok {
        return Err("Enter a server address like play.example.com or play.example.com:25566.".into());
    }
    if port == 0 {
        return Err("The port must be a number between 1 and 65535.".into());
    }
    Ok((host, port))
}

#[tauri::command]
pub fn list_servers(app: AppHandle) -> Vec<Server> {
    load(&app).servers
}

#[tauri::command]
pub fn add_server(app: AppHandle, name: String, address: String) -> Result<Vec<Server>, String> {
    let (host, port) = parse_address(&address)?;
    let id = if port == 25565 { host.clone() } else { format!("{host}:{port}") };
    let mut store = load(&app);
    if store.servers.iter().any(|s| s.id == id) {
        return Err("That server is already in your list.".into());
    }
    if store.servers.len() >= MAX_SERVERS {
        return Err(format!("You can save up to {MAX_SERVERS} servers."));
    }
    let name: String = name.chars().filter(|c| !c.is_control()).take(40).collect::<String>().trim().to_string();
    let name = if name.is_empty() { host } else { name };
    store.servers.push(Server { id: id.clone(), name, address: id });
    save(&app, &store)?;
    Ok(store.servers)
}

#[tauri::command]
pub fn remove_server(app: AppHandle, id: String) -> Result<Vec<Server>, String> {
    let mut store = load(&app);
    store.servers.retain(|s| s.id != id);
    save(&app, &store)?;
    Ok(store.servers)
}

// ---------- Server list ping ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    pub id: String,
    pub online: bool,
    pub players_online: u32,
    pub players_max: u32,
    pub version: String,
    /// The message of the day as plain text.
    pub motd: String,
    pub latency_ms: u64,
    /// A PNG data URL, if the server has an icon.
    pub favicon: Option<String>,
}

fn offline(id: String) -> ServerStatus {
    ServerStatus { id, online: false, players_online: 0, players_max: 0, version: String::new(), motd: String::new(), latency_ms: 0, favicon: None }
}

fn write_varint(out: &mut Vec<u8>, mut value: u32) {
    loop {
        let byte = (value & 0x7F) as u8;
        value >>= 7;
        if value == 0 {
            out.push(byte);
            return;
        }
        out.push(byte | 0x80);
    }
}

async fn read_varint(stream: &mut TcpStream) -> Result<u32, String> {
    let mut value: u32 = 0;
    for shift in 0..5 {
        let byte = stream.read_u8().await.map_err(|e| e.to_string())?;
        value |= u32::from(byte & 0x7F) << (7 * shift);
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err("The server sent an invalid reply.".into())
}

/// Flatten a chat component (a string, or an object with `text` and `extra`) into plain text.
fn flatten_text(v: &serde_json::Value, out: &mut String) {
    match v {
        serde_json::Value::String(s) => out.push_str(s),
        serde_json::Value::Array(a) => a.iter().for_each(|x| flatten_text(x, out)),
        serde_json::Value::Object(o) => {
            if let Some(t) = o.get("text").and_then(|t| t.as_str()) {
                out.push_str(t);
            }
            if let Some(extra) = o.get("extra") {
                flatten_text(extra, out);
            }
        }
        _ => {}
    }
}

/// Remove `§x` formatting codes, line breaks and control characters, and shorten the result.
fn plain_motd(raw: &str) -> String {
    let mut out = String::new();
    let mut skip = false;
    for c in raw.chars() {
        if skip {
            skip = false;
        } else if c == '§' {
            skip = true;
        } else if c == '\n' || c == '\r' {
            out.push(' ');
        } else if !c.is_control() {
            out.push(c);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect()
}

fn valid_favicon(f: &str) -> bool {
    f.len() <= 80_000
        && f.strip_prefix("data:image/png;base64,")
            .map(|b| b.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=')))
            .unwrap_or(false)
}

async fn ping(id: &str, host: &str, port: u16) -> Result<ServerStatus, String> {
    let started = Instant::now();
    let mut stream = timeout(PING_TIMEOUT, TcpStream::connect((host, port)))
        .await
        .map_err(|_| "Timed out.".to_string())?
        .map_err(|e| e.to_string())?;

    // Handshake (next state = status) followed by the status request.
    let mut data = Vec::new();
    write_varint(&mut data, 0x00);
    write_varint(&mut data, 765);
    write_varint(&mut data, host.len() as u32);
    data.extend_from_slice(host.as_bytes());
    data.extend_from_slice(&port.to_be_bytes());
    write_varint(&mut data, 1);
    let mut packet = Vec::new();
    write_varint(&mut packet, data.len() as u32);
    packet.extend_from_slice(&data);
    packet.extend_from_slice(&[0x01, 0x00]);
    stream.write_all(&packet).await.map_err(|e| e.to_string())?;

    let len = read_varint(&mut stream).await? as usize;
    if len == 0 || len > MAX_RESPONSE {
        return Err("The server sent an unexpected reply.".into());
    }
    let mut buf = vec![0u8; len];
    stream.read_exact(&mut buf).await.map_err(|e| e.to_string())?;
    let latency_ms = started.elapsed().as_millis() as u64;

    // buf = packet id (varint) + string length (varint) + JSON text
    let mut pos = 0usize;
    let mut next_varint = |buf: &[u8]| -> Option<u32> {
        let mut value = 0u32;
        for shift in 0..5 {
            let byte = *buf.get(pos)?;
            pos += 1;
            value |= u32::from(byte & 0x7F) << (7 * shift);
            if byte & 0x80 == 0 {
                return Some(value);
            }
        }
        None
    };
    let packet_id = next_varint(&buf).ok_or("Invalid reply.")?;
    let text_len = next_varint(&buf).ok_or("Invalid reply.")? as usize;
    if packet_id != 0 || pos + text_len > buf.len() {
        return Err("The server sent an unexpected reply.".into());
    }
    let json: serde_json::Value =
        serde_json::from_slice(&buf[pos..pos + text_len]).map_err(|_| "The server sent an unreadable reply.".to_string())?;

    let mut motd_raw = String::new();
    if let Some(d) = json.get("description") {
        flatten_text(d, &mut motd_raw);
    }
    let favicon = json.get("favicon").and_then(|f| f.as_str()).filter(|f| valid_favicon(f)).map(str::to_string);
    let version: String = json
        .pointer("/version/name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(40)
        .collect();

    Ok(ServerStatus {
        id: id.to_string(),
        online: true,
        players_online: json.pointer("/players/online").and_then(|v| v.as_u64()).unwrap_or(0).min(u64::from(u32::MAX)) as u32,
        players_max: json.pointer("/players/max").and_then(|v| v.as_u64()).unwrap_or(0).min(u64::from(u32::MAX)) as u32,
        version,
        motd: plain_motd(&motd_raw),
        latency_ms,
        favicon,
    })
}

/// Ask every saved server for its status, all at the same time.
#[tauri::command]
pub async fn ping_servers(app: AppHandle) -> Vec<ServerStatus> {
    let servers = load(&app).servers;
    let mut set = JoinSet::new();
    for s in servers {
        set.spawn(async move {
            let id = s.id.clone();
            let Ok((host, port)) = parse_address(&s.address) else { return offline(id) };
            let result = timeout(PING_TIMEOUT + Duration::from_secs(1), ping(&id, &host, port)).await;
            match result {
                Ok(Ok(status)) => status,
                _ => offline(id),
            }
        });
    }
    let mut out = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok(status) = res {
            out.push(status);
        }
    }
    out
}
