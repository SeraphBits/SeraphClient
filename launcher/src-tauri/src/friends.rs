//! Friends: talks to the Seraph Friends service (see /server in the repository).
//!
//! Friends use Seraph accounts (username + password), separate from Microsoft. The password is only
//! ever sent to the service when you sign in, register, change it or delete the account. What is kept
//! on this computer is the service's session token, in the Windows Credential Manager.
//! With no `serviceUrl` in `data/friends_config.json`, the Friends page says it is not set up.

use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

const KEYRING_SERVICE: &str = "com.seraphclient.launcher";
const KEYRING_KEY: &str = "friends-session";
const MAX_RESPONSE: usize = 1024 * 1024;
/// The service answers 401 with this text when the saved session is no longer valid.
const EXPIRED: &str = "SESSION_EXPIRED";

#[derive(Deserialize)]
struct Config {
    #[serde(rename = "serviceUrl", default)]
    service_url: String,
}

fn base_url() -> Option<String> {
    let cfg: Config = serde_json::from_str(include_str!("../data/friends_config.json")).ok()?;
    let url = cfg.service_url.trim().trim_end_matches('/').to_string();
    if url.starts_with("https://") { Some(url) } else { None }
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("SeraphClient/seraph-launcher/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_KEY).map_err(|e| e.to_string())
}
fn saved_session() -> Option<String> {
    entry().ok()?.get_password().ok()
}
fn save_session(token: &str) {
    if let Ok(e) = entry() {
        let _ = e.set_password(token);
    }
}
fn forget_session() {
    if let Ok(e) = entry() {
        let _ = e.delete_credential();
    }
}

async fn send(req: reqwest::RequestBuilder) -> Result<(u16, Value), String> {
    let resp = req.send().await.map_err(|_| "Could not reach the Friends service.".to_string())?;
    let status = resp.status().as_u16();
    let bytes = resp.bytes().await.map_err(|_| "The Friends service did not answer.".to_string())?;
    if bytes.len() > MAX_RESPONSE {
        return Err("The Friends service sent too much data.".into());
    }
    Ok((status, serde_json::from_slice(&bytes).unwrap_or(Value::Null)))
}

fn error_text(body: &Value) -> String {
    body.get("error").and_then(|e| e.as_str()).unwrap_or("The Friends service returned an error.").to_string()
}

/// A call that needs a saved session. An expired session is forgotten and reported as such.
async fn call(method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value, String> {
    let base = base_url().ok_or("The Friends service is not set up yet.")?;
    let token = saved_session().ok_or(EXPIRED)?;
    let mut req = client()?.request(method, format!("{base}{path}")).bearer_auth(token);
    if let Some(b) = body {
        req = req.json(&b);
    }
    let (status, value) = send(req).await?;
    if status == 401 {
        forget_session();
        return Err(EXPIRED.into());
    }
    if (200..300).contains(&status) { Ok(value) } else { Err(error_text(&value)) }
}

fn check_name(name: &str) -> Result<(), String> {
    if name.len() < 3 || name.len() > 16 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err("Usernames have 3 to 16 letters, numbers or underscores.".into());
    }
    Ok(())
}
fn check_password(p: &str) -> Result<(), String> {
    if p.chars().count() < 8 {
        return Err("Use a password with at least 8 characters.".into());
    }
    if p.len() > 128 {
        return Err("That password is too long.".into());
    }
    Ok(())
}

/// Register or sign in; both return a session which is saved.
async fn authenticate(path: &str, username: &str, password: &str) -> Result<Value, String> {
    let base = base_url().ok_or("The Friends service is not set up yet.")?;
    let (status, body) = send(client()?.post(format!("{base}{path}")).json(&json!({ "username": username, "password": password }))).await?;
    if status != 200 {
        return Err(error_text(&body));
    }
    let session = body.get("session").and_then(|s| s.as_str()).ok_or("Unexpected reply from the Friends service.")?;
    save_session(session);
    Ok(json!({ "username": body.get("username").cloned().unwrap_or(Value::Null) }))
}

#[tauri::command]
pub fn friends_configured() -> bool {
    base_url().is_some()
}

/// Who is signed in to Friends (`null` when nobody), with their privacy switches.
#[tauri::command]
pub async fn friends_account() -> Result<Value, String> {
    if base_url().is_none() || saved_session().is_none() {
        return Ok(Value::Null);
    }
    match call(reqwest::Method::GET, "/me", None).await {
        Err(e) if e == EXPIRED => Ok(Value::Null),
        other => other,
    }
}

#[tauri::command]
pub async fn friends_register(username: String, password: String) -> Result<Value, String> {
    let username = username.trim().to_string();
    check_name(&username)?;
    check_password(&password)?;
    authenticate("/register", &username, &password).await
}

#[tauri::command]
pub async fn friends_login(username: String, password: String) -> Result<Value, String> {
    let username = username.trim().to_string();
    check_name(&username)?;
    authenticate("/login", &username, &password).await
}

#[tauri::command]
pub fn friends_logout() {
    forget_session();
}

#[tauri::command]
pub async fn friends_change_password(old_password: String, new_password: String) -> Result<(), String> {
    check_password(&new_password)?;
    let value = call(reqwest::Method::POST, "/password", Some(json!({ "oldPassword": old_password, "newPassword": new_password }))).await?;
    if let Some(s) = value.get("session").and_then(|s| s.as_str()) {
        save_session(s); // the old session stopped working when the password changed
    }
    Ok(())
}

#[tauri::command]
pub async fn friends_delete_account(password: String) -> Result<(), String> {
    call(reqwest::Method::POST, "/delete-account", Some(json!({ "password": password }))).await?;
    forget_session();
    Ok(())
}

#[tauri::command]
pub async fn friends_state() -> Result<Value, String> {
    call(reqwest::Method::GET, "/friends", None).await
}

#[tauri::command]
pub async fn friends_request(name: String) -> Result<Value, String> {
    let name = name.trim().to_string();
    check_name(&name)?;
    call(reqwest::Method::POST, "/friends/request", Some(json!({ "name": name }))).await
}

/// `action` is "accept" or "remove" (remove also covers decline and cancel).
#[tauri::command]
pub async fn friends_respond(action: String, uuid: String) -> Result<Value, String> {
    let path = match action.as_str() {
        "accept" => "/friends/accept",
        "remove" => "/friends/remove",
        _ => return Err("Unknown action.".into()),
    };
    let uuid = check_id(&uuid)?;
    call(reqwest::Method::POST, path, Some(json!({ "uuid": uuid }))).await
}

fn check_id(uuid: &str) -> Result<String, String> {
    if uuid.len() != 32 || !uuid.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Unknown player.".into());
    }
    Ok(uuid.to_ascii_lowercase())
}

#[tauri::command]
pub async fn friends_block(uuid: String, blocked: bool) -> Result<(), String> {
    let uuid = check_id(&uuid)?;
    let path = if blocked { "/block" } else { "/unblock" };
    call(reqwest::Method::POST, path, Some(json!({ "uuid": uuid }))).await.map(|_| ())
}

#[tauri::command]
pub async fn friends_report(uuid: String, reason: String, details: String, evidence: Value) -> Result<(), String> {
    let uuid = check_id(&uuid)?;
    let details: String = details.chars().take(500).collect();
    call(reqwest::Method::POST, "/report", Some(json!({ "uuid": uuid, "reason": reason, "details": details, "evidence": evidence }))).await.map(|_| ())
}

/// Messages with one friend that are newer than `after` (0 = the latest ones).
#[tauri::command]
pub async fn friends_messages(uuid: String, after: u64) -> Result<Value, String> {
    let uuid = check_id(&uuid)?;
    call(reqwest::Method::GET, &format!("/messages?with={uuid}&after={after}"), None).await
}

/// `message` is already encrypted by the UI; this only forwards it.
#[tauri::command]
pub async fn friends_send(uuid: String, mut message: Value) -> Result<(), String> {
    let uuid = check_id(&uuid)?;
    let fields = message.as_object_mut().ok_or("Bad message.")?;
    fields.insert("uuid".into(), Value::String(uuid));
    call(reqwest::Method::POST, "/messages", Some(message)).await.map(|_| ())
}

#[tauri::command]
pub async fn friends_publish_key(key: String) -> Result<(), String> {
    call(reqwest::Method::PUT, "/key", Some(json!({ "key": key }))).await.map(|_| ())
}

#[tauri::command]
pub async fn friends_email_set(email: String, password: String) -> Result<(), String> {
    call(reqwest::Method::POST, "/email", Some(json!({ "email": email, "password": password }))).await.map(|_| ())
}

#[tauri::command]
pub async fn friends_email_verify(code: String) -> Result<(), String> {
    call(reqwest::Method::POST, "/email/verify", Some(json!({ "code": code }))).await.map(|_| ())
}

#[tauri::command]
pub async fn friends_email_remove(password: String) -> Result<(), String> {
    call(reqwest::Method::POST, "/email/remove", Some(json!({ "password": password }))).await.map(|_| ())
}

/// A call made while signed out (password recovery).
async fn public_post(path: &str, body: Value) -> Result<Value, String> {
    let base = base_url().ok_or("The Friends service is not set up yet.")?;
    let (status, value) = send(client()?.post(format!("{base}{path}")).json(&body)).await?;
    if status == 200 { Ok(value) } else { Err(error_text(&value)) }
}

#[tauri::command]
pub async fn friends_recover_start(username: String, email: String) -> Result<(), String> {
    public_post("/recover/start", json!({ "username": username.trim(), "email": email.trim() })).await.map(|_| ())
}

#[tauri::command]
pub async fn friends_recover_finish(username: String, code: String, new_password: String) -> Result<(), String> {
    check_password(&new_password)?;
    let value = public_post("/recover/finish", json!({ "username": username.trim(), "code": code.trim(), "newPassword": new_password })).await?;
    let session = value.get("session").and_then(|s| s.as_str()).ok_or("Unexpected reply from the Friends service.")?;
    save_session(session);
    Ok(())
}

#[tauri::command]
pub async fn friends_set_privacy(show_activity: bool, appear_offline: bool) -> Result<Value, String> {
    call(reqwest::Method::PUT, "/me", Some(json!({ "showActivity": show_activity, "appearOffline": appear_offline }))).await
}

/// "I am online and doing this" (short text). Sent every minute or so while the launcher is open.
#[tauri::command]
pub async fn friends_heartbeat(activity: String) -> Result<(), String> {
    let activity: String = activity.chars().filter(|c| !c.is_control()).take(60).collect();
    call(reqwest::Method::POST, "/presence", Some(json!({ "activity": activity }))).await.map(|_| ())
}
