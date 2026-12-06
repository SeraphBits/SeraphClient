//! Microsoft sign-in for Minecraft: Java Edition.
//!
//! Flow: the default browser opens Microsoft's own sign-in page (Seraph never sees a
//! password), Microsoft redirects back to a one-shot listener on this PC, and the
//! returned code is exchanged for Xbox Live, XSTS and finally Minecraft tokens.
//! Refresh tokens live in Windows Credential Manager. Tokens are never logged.

use crate::config::{data_dir, write_atomic};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{fs, sync::OnceLock, time::Duration};
use tauri::AppHandle;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}, sync::Notify};

const AUTHORIZE_URL: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize";
const TOKEN_URL: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const SCOPE: &str = "XboxLive.signin offline_access";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(180);
const STORE_VERSION: u32 = 1;
const KEYRING_SERVICE: &str = "com.seraphclient.launcher";
/// Windows Credential Manager limits each entry's size, so long tokens are split.
const SECRET_CHUNK: usize = 400;

static CANCEL: OnceLock<Notify> = OnceLock::new();
fn cancel_signal() -> &'static Notify {
    CANCEL.get_or_init(Notify::new)
}

// ---------- Stored data ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub username: String,
    #[serde(default)]
    pub skin_url: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Store {
    version: u32,
    accounts: Vec<Account>,
    active_id: Option<String>,
}
impl Default for Store {
    fn default() -> Self {
        Self { version: STORE_VERSION, accounts: Vec::new(), active_id: None }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountList {
    pub accounts: Vec<Account>,
    pub active_id: Option<String>,
}

fn store_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(data_dir(app)?.join("accounts.json"))
}

fn load_store(app: &AppHandle) -> Store {
    store_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<Store>(&raw).ok())
        .unwrap_or_default()
}

fn save_store(app: &AppHandle, store: &Store) -> Result<(), String> {
    let json = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    write_atomic(&store_path(app)?, &json)
}

fn to_list(store: Store) -> AccountList {
    // Make sure the active account always exists.
    let active = store
        .active_id
        .filter(|id| store.accounts.iter().any(|a| &a.id == id))
        .or_else(|| store.accounts.first().map(|a| a.id.clone()));
    AccountList { accounts: store.accounts, active_id: active }
}

// ---------- Secrets (Windows Credential Manager) ----------

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, name)
        .map_err(|e| format!("Could not access Windows Credential Manager: {e}"))
}

fn secret_delete(key: &str) {
    let count = entry(&format!("{key}:count"))
        .ok()
        .and_then(|e| e.get_password().ok())
        .and_then(|c| c.parse::<usize>().ok())
        .unwrap_or(0);
    for i in 0..count {
        if let Ok(e) = entry(&format!("{key}:{i}")) {
            let _ = e.delete_credential();
        }
    }
    if let Ok(e) = entry(&format!("{key}:count")) {
        let _ = e.delete_credential();
    }
}

fn secret_set(key: &str, value: &str) -> Result<(), String> {
    secret_delete(key);
    let chars: Vec<char> = value.chars().collect();
    let chunks: Vec<String> = chars.chunks(SECRET_CHUNK).map(|c| c.iter().collect()).collect();
    for (i, chunk) in chunks.iter().enumerate() {
        entry(&format!("{key}:{i}"))?
            .set_password(chunk)
            .map_err(|e| format!("Could not save your sign-in securely: {e}"))?;
    }
    entry(&format!("{key}:count"))?
        .set_password(&chunks.len().to_string())
        .map_err(|e| format!("Could not save your sign-in securely: {e}"))
}

/// Used by game launching (next milestone) to refresh the session.
#[allow(dead_code)]
pub fn refresh_token(account_id: &str) -> Option<String> {
    let key = format!("refresh:{account_id}");
    let count: usize = entry(&format!("{key}:count")).ok()?.get_password().ok()?.parse().ok()?;
    let mut out = String::new();
    for i in 0..count {
        out.push_str(&entry(&format!("{key}:{i}")).ok()?.get_password().ok()?);
    }
    Some(out)
}

// ---------- Helpers ----------

#[derive(Deserialize)]
struct AuthConfig {
    #[serde(rename = "clientId")]
    client_id: String,
}

fn client_id() -> Result<String, String> {
    let cfg: AuthConfig = serde_json::from_str(include_str!("../data/auth_config.json"))
        .map_err(|e| format!("The sign-in configuration is invalid: {e}"))?;
    let id = cfg.client_id.trim().to_string();
    if id.is_empty() {
        Err("Microsoft sign-in is not set up yet. Add your Azure Client ID to src-tauri/data/auth_config.json and restart the launcher.".into())
    } else {
        Ok(id)
    }
}

fn random_string(len: usize) -> Result<String, String> {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
    let mut bytes = vec![0u8; len];
    getrandom::getrandom(&mut bytes).map_err(|e| format!("Could not generate a secure random value: {e}"))?;
    Ok(bytes.iter().map(|b| CHARS[*b as usize % CHARS.len()] as char).collect())
}

#[cfg(windows)]
pub(crate) fn open_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open your browser: {e}"))
}
#[cfg(not(windows))]
pub(crate) fn open_browser(_url: &str) -> Result<(), String> {
    Err("Opening the browser is only supported on Windows for now.".into())
}

fn net_err(e: reqwest::Error) -> String {
    if e.is_timeout() || e.is_connect() {
        "Could not reach Microsoft. Check your internet connection and try again.".into()
    } else {
        format!("Network error during sign-in: {e}")
    }
}

async fn respond(stream: &mut TcpStream, ok: bool) {
    let message = if ok {
        "You're signed in to Seraph Client. You can close this tab and return to the launcher."
    } else {
        "Sign-in did not complete. You can close this tab and try again in the launcher."
    };
    let body = format!(
        "<!doctype html><meta charset=utf-8><title>Seraph Client</title>\
         <body style=\"margin:0;height:100vh;display:grid;place-items:center;background:#08080b;color:#f3f3f6;font-family:Segoe UI,sans-serif\">\
         <p style=\"font-size:18px\">{message}</p></body>"
    );
    let reply = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(reply.as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// Waits for Microsoft's redirect and returns the authorization code.
async fn wait_for_code(listener: &TcpListener, expected_state: &str) -> Result<String, String> {
    loop {
        let (mut stream, _) = listener
            .accept()
            .await
            .map_err(|e| format!("The sign-in listener failed: {e}"))?;
        let mut buf = vec![0u8; 8192];
        let n = match tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await {
            Ok(Ok(n)) if n > 0 => n,
            _ => continue,
        };
        let request = String::from_utf8_lossy(&buf[..n]).to_string();
        let Some(path) = request.lines().next().and_then(|l| l.split_whitespace().nth(1)) else {
            continue;
        };
        let Ok(url) = reqwest::Url::parse(&format!("http://localhost{path}")) else {
            continue;
        };

        let (mut code, mut state, mut error) = (None, None, None);
        for (k, v) in url.query_pairs() {
            match k.as_ref() {
                "code" => code = Some(v.into_owned()),
                "state" => state = Some(v.into_owned()),
                "error" => error = Some(v.into_owned()),
                _ => {}
            }
        }
        if code.is_none() && error.is_none() {
            // Not the sign-in response (for example the browser asking for an icon).
            let _ = stream.shutdown().await;
            continue;
        }

        let result = if state.as_deref() != Some(expected_state) {
            Err("The sign-in response did not match this request, so it was ignored. Please try again.".to_string())
        } else if let Some(e) = error {
            Err(format!("Microsoft sign-in did not complete ({e})."))
        } else {
            code.ok_or_else(|| "Microsoft did not return a sign-in code.".to_string())
        };
        respond(&mut stream, result.is_ok()).await;
        return result;
    }
}

// ---------- Token exchange ----------

#[derive(Deserialize)]
struct MsTokens {
    access_token: String,
    refresh_token: Option<String>,
}
#[derive(Deserialize)]
struct XblResponse {
    #[serde(rename = "Token")]
    token: String,
    #[serde(rename = "DisplayClaims")]
    display_claims: DisplayClaims,
}
#[derive(Deserialize)]
struct DisplayClaims {
    xui: Vec<Xui>,
}
#[derive(Deserialize)]
struct Xui {
    uhs: String,
}
#[derive(Deserialize)]
struct McLogin {
    access_token: String,
}
#[derive(Deserialize)]
struct McProfile {
    id: String,
    name: String,
    #[serde(default)]
    skins: Vec<McSkin>,
}
#[derive(Deserialize)]
struct McSkin {
    url: String,
    state: String,
}

fn xsts_error(code: u64) -> String {
    match code {
        2148916233 => "This Microsoft account has no Xbox profile. Sign in at minecraft.net once to create it, then try again.".into(),
        2148916235 => "Xbox Live is not available in your country or region.".into(),
        2148916236 | 2148916237 => "This account needs adult verification on Xbox before it can sign in.".into(),
        2148916238 => "This is a child account. An adult must add it to a Microsoft family group first.".into(),
        other => format!("Xbox sign-in was refused (code {other})."),
    }
}

async fn exchange_code(http: &reqwest::Client, client_id: &str, code: &str, redirect: &str, verifier: &str) -> Result<MsTokens, String> {
    let resp = http
        .post(TOKEN_URL)
        .form(&[
            ("client_id", client_id),
            ("scope", SCOPE),
            ("code", code),
            ("redirect_uri", redirect),
            ("grant_type", "authorization_code"),
            ("code_verifier", verifier),
        ])
        .send()
        .await
        .map_err(net_err)?;
    if !resp.status().is_success() {
        return Err(format!("Microsoft rejected the sign-in ({}). Check that the Azure app registration matches the setup steps.", resp.status()));
    }
    resp.json::<MsTokens>().await.map_err(|e| format!("Unexpected response from Microsoft: {e}"))
}

async fn refresh_tokens(http: &reqwest::Client, client_id: &str, refresh_token: &str) -> Result<MsTokens, String> {
    let resp = http
        .post(TOKEN_URL)
        .form(&[
            ("client_id", client_id),
            ("scope", SCOPE),
            ("refresh_token", refresh_token),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(net_err)?;
    if !resp.status().is_success() {
        return Err("Your sign-in has expired. Please sign in again.".into());
    }
    resp.json::<MsTokens>().await.map_err(|e| format!("Unexpected response from Microsoft: {e}"))
}

/// Xbox Live -> XSTS -> Minecraft services: turns a Microsoft access token into a Minecraft access token.
async fn minecraft_token(http: &reqwest::Client, ms_access_token: &str) -> Result<String, String> {
    // 1. Xbox Live
    let resp = http
        .post("https://user.auth.xboxlive.com/user/authenticate")
        .json(&json!({
            "Properties": { "AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com", "RpsTicket": format!("d={ms_access_token}") },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }))
        .send().await.map_err(net_err)?;
    if !resp.status().is_success() {
        return Err(format!("Xbox Live sign-in failed ({}).", resp.status()));
    }
    let xbl: XblResponse = resp.json().await.map_err(|e| format!("Unexpected response from Xbox Live: {e}"))?;
    let uhs = xbl.display_claims.xui.first().map(|x| x.uhs.clone()).ok_or("Xbox Live returned no user hash.")?;

    // 2. XSTS
    let resp = http
        .post("https://xsts.auth.xboxlive.com/xsts/authorize")
        .json(&json!({
            "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl.token] },
            "RelyingParty": "rp://api.minecraftservices.com/",
            "TokenType": "JWT"
        }))
        .send().await.map_err(net_err)?;
    if resp.status().as_u16() == 401 {
        let body: serde_json::Value = resp.json().await.unwrap_or_default();
        return Err(xsts_error(body.get("XErr").and_then(|v| v.as_u64()).unwrap_or(0)));
    }
    if !resp.status().is_success() {
        return Err(format!("Xbox authorization failed ({}).", resp.status()));
    }
    let xsts: XblResponse = resp.json().await.map_err(|e| format!("Unexpected response from Xbox: {e}"))?;

    // 3. Minecraft services
    let resp = http
        .post("https://api.minecraftservices.com/authentication/login_with_xbox")
        .json(&json!({ "identityToken": format!("XBL3.0 x={uhs};{}", xsts.token) }))
        .send().await.map_err(net_err)?;
    if resp.status().as_u16() == 403 {
        return Err("Microsoft sign-in worked, but Minecraft rejected this app registration. It may still need approval from Mojang.".into());
    }
    if !resp.status().is_success() {
        return Err(format!("Minecraft sign-in failed ({}).", resp.status()));
    }
    let mc: McLogin = resp.json().await.map_err(|e| format!("Unexpected response from Minecraft: {e}"))?;
    Ok(mc.access_token)
}

async fn minecraft_profile(http: &reqwest::Client, ms_access_token: &str) -> Result<McProfile, String> {
    let mc_token = minecraft_token(http, ms_access_token).await?;

    // 4. Profile (also proves the account owns the game)
    let resp = http
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&mc_token)
        .send().await.map_err(net_err)?;
    if resp.status().as_u16() == 404 {
        return Err("This Microsoft account does not own Minecraft: Java Edition.".into());
    }
    if !resp.status().is_success() {
        return Err(format!("Could not load your Minecraft profile ({}).", resp.status()));
    }
    resp.json::<McProfile>().await.map_err(|e| format!("Unexpected response from Minecraft: {e}"))
}

// ---------- Commands ----------

#[tauri::command]
pub fn list_accounts(app: AppHandle) -> AccountList {
    to_list(load_store(&app))
}

#[tauri::command]
pub fn cancel_login() {
    cancel_signal().notify_waiters();
}

#[tauri::command]
pub async fn begin_login(app: AppHandle) -> Result<AccountList, String> {
    let result = login_flow(app).await;
    match &result {
        Ok(_) => crate::log::info("Signed in with Microsoft"),
        Err(e) => crate::log::error(&format!("Sign-in failed: {e}")),
    }
    result
}

async fn login_flow(app: AppHandle) -> Result<AccountList, String> {
    let client_id = client_id()?;
    let verifier = random_string(64)?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_string(24)?;

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Could not start the sign-in listener: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://localhost:{port}");

    let url = reqwest::Url::parse_with_params(
        AUTHORIZE_URL,
        &[
            ("client_id", client_id.as_str()),
            ("response_type", "code"),
            ("redirect_uri", redirect.as_str()),
            ("scope", SCOPE),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("state", state.as_str()),
            ("prompt", "select_account"),
        ],
    )
    .map_err(|e| e.to_string())?;
    open_browser(url.as_str())?;

    let code = tokio::select! {
        result = wait_for_code(&listener, &state) => result?,
        _ = cancel_signal().notified() => return Err("Sign-in cancelled.".into()),
        _ = tokio::time::sleep(LOGIN_TIMEOUT) => return Err("Sign-in timed out. Please try again.".into()),
    };

    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Could not start the network client: {e}"))?;
    let tokens = exchange_code(&http, &client_id, &code, &redirect, &verifier).await?;
    let refresh = tokens.refresh_token.ok_or("Microsoft did not allow Seraph to stay signed in. Please try again.")?;
    let profile = minecraft_profile(&http, &tokens.access_token).await?;

    secret_set(&format!("refresh:{}", profile.id), &refresh)?;

    let skin_url = profile
        .skins
        .iter()
        .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
        .map(|s| s.url.clone());
    let mut store = load_store(&app);
    store.accounts.retain(|a| a.id != profile.id);
    store.accounts.push(Account { id: profile.id.clone(), username: profile.name, skin_url });
    store.active_id = Some(profile.id);
    save_store(&app, &store)?;
    Ok(to_list(store))
}

#[tauri::command]
pub fn set_active_account(app: AppHandle, id: String) -> Result<AccountList, String> {
    let mut store = load_store(&app);
    if !store.accounts.iter().any(|a| a.id == id) {
        return Err("That account no longer exists.".into());
    }
    store.active_id = Some(id);
    save_store(&app, &store)?;
    Ok(to_list(store))
}

#[tauri::command]
pub fn remove_account(app: AppHandle, id: String) -> Result<AccountList, String> {
    let mut store = load_store(&app);
    store.accounts.retain(|a| a.id != id);
    if store.active_id.as_deref() == Some(id.as_str()) {
        store.active_id = None;
    }
    secret_delete(&format!("refresh:{id}"));
    save_store(&app, &store)?;
    Ok(to_list(store))
}

/// Quietly re-checks the active account so its name and current skin stay up to date.
#[tauri::command]
pub async fn refresh_active_account(app: AppHandle) -> Result<AccountList, String> {
    let client_id = client_id()?;
    let store = load_store(&app);
    let active_id = store
        .active_id
        .clone()
        .filter(|id| store.accounts.iter().any(|a| &a.id == id))
        .or_else(|| store.accounts.first().map(|a| a.id.clone()));
    let Some(id) = active_id else {
        return Ok(to_list(store));
    };
    let Some(saved) = refresh_token(&id) else {
        return Ok(to_list(store));
    };

    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Could not start the network client: {e}"))?;
    let tokens = refresh_tokens(&http, &client_id, &saved).await?;
    if let Some(new_refresh) = tokens.refresh_token {
        secret_set(&format!("refresh:{id}"), &new_refresh)?;
    }
    let profile = minecraft_profile(&http, &tokens.access_token).await?;

    let mut store = load_store(&app);
    if profile.id == id {
        if let Some(acc) = store.accounts.iter_mut().find(|a| a.id == id) {
            acc.username = profile.name;
            acc.skin_url = profile
                .skins
                .iter()
                .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
                .map(|s| s.url.clone());
        }
        save_store(&app, &store)?;
    }
    Ok(to_list(store))
}

// ---------- Helpers for other modules ----------

/// The signed-in account that Play uses (None when nobody is signed in).
pub(crate) fn active_account(app: &AppHandle) -> Option<Account> {
    let store = load_store(app);
    let id = store
        .active_id
        .clone()
        .filter(|id| store.accounts.iter().any(|a| &a.id == id))
        .or_else(|| store.accounts.first().map(|a| a.id.clone()))?;
    store.accounts.into_iter().find(|a| a.id == id)
}

/// How many accounts are signed in (used by achievements).
pub(crate) fn account_count(app: &AppHandle) -> usize {
    load_store(app).accounts.len()
}

/// A fresh Minecraft access token for the active account (used to sign in to the Friends service).
/// Refreshes the saved Microsoft sign-in quietly; the token is never logged or stored.
#[allow(dead_code)]
pub(crate) async fn active_minecraft_token(app: &AppHandle) -> Result<String, String> {
    let client_id = client_id()?;
    let store = load_store(app);
    let id = store
        .active_id
        .clone()
        .filter(|id| store.accounts.iter().any(|a| &a.id == id))
        .or_else(|| store.accounts.first().map(|a| a.id.clone()))
        .ok_or("Sign in first.")?;
    let saved = refresh_token(&id).ok_or("Your sign-in is missing. Please sign in again.")?;

    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Could not start the network client: {e}"))?;
    let tokens = refresh_tokens(&http, &client_id, &saved).await?;
    if let Some(new_refresh) = tokens.refresh_token {
        secret_set(&format!("refresh:{id}"), &new_refresh)?;
    }
    minecraft_token(&http, &tokens.access_token).await
}
