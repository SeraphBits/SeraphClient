//! Discord Rich Presence: shows "Seraph Client" (with the Seraph icon) on your Discord profile.
//!
//! Needs a Discord application id in `data/discord_config.json` (see docs/DISCORD.md). With no id, or
//! when Discord is not running, or when the setting is off, nothing happens and nothing is reported.

use crate::settings;
use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::Deserialize;
use std::{sync::Mutex, time::{SystemTime, UNIX_EPOCH}};
use tauri::AppHandle;

#[derive(Deserialize)]
struct Config {
    #[serde(rename = "applicationId", default)]
    application_id: String,
}

struct State {
    client: Option<DiscordIpcClient>,
    started: i64,
}

static STATE: Mutex<State> = Mutex::new(State { client: None, started: 0 });

fn application_id() -> Option<String> {
    let cfg: Config = serde_json::from_str(include_str!("../data/discord_config.json")).ok()?;
    let id = cfg.application_id.trim().to_string();
    if !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) { Some(id) } else { None }
}

fn clip(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(100).collect()
}

fn disconnect(state: &mut State) {
    if let Some(mut c) = state.client.take() {
        let _ = c.close();
    }
}

/// Update (or clear) the presence. Called by the UI whenever the page changes.
#[tauri::command]
pub async fn set_presence(app: AppHandle, details: String, state: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let enabled = settings::load(&app).discord_presence;
        let mut guard = STATE.lock().unwrap_or_else(|e| e.into_inner());
        let Some(id) = application_id().filter(|_| enabled) else {
            disconnect(&mut guard);
            return Ok(());
        };
        if guard.client.is_none() {
            let Ok(mut client) = DiscordIpcClient::new(&id) else { return Ok(()) };
            if client.connect().is_err() {
                return Ok(()); // Discord is not running; try again on the next page change.
            }
            guard.started = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
            guard.client = Some(client);
        }
        let started = guard.started;
        let details = clip(&details);
        let state_text = clip(&state);
        let act = activity::Activity::new()
            .details(&details)
            .state(&state_text)
            .assets(activity::Assets::new().large_image("seraph").large_text("Seraph Client"))
            .timestamps(activity::Timestamps::new().start(started));
        let failed = guard.client.as_mut().map(|c| c.set_activity(act).is_err()).unwrap_or(false);
        if failed {
            disconnect(&mut guard); // Discord was closed; reconnect next time.
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
