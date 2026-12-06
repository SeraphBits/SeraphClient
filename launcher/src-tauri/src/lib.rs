mod achievements;
mod auth;
mod config;
mod discord;
mod friends;
mod game_logs;
mod instance_tools;
mod instances;
mod launch;
mod local_files;
mod log;
mod modrinth;
mod news;
mod screenshots;
mod servers;
mod settings;
mod stats;
mod system;
mod updater;
mod versions;

/// The launcher's web view must be told to skip the GPU before it starts, so this reads the saved
/// setting straight from disk at startup. A change in Settings applies the next time Seraph opens.
fn apply_hardware_acceleration_setting() {
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let path = std::path::Path::new(&appdata).join("com.seraphclient.launcher").join("settings.json");
            let off = std::fs::read_to_string(path)
                .ok()
                .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                .and_then(|v| v.get("hardwareAcceleration").and_then(|b| b.as_bool()))
                == Some(false);
            if off {
                std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--disable-gpu");
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    apply_hardware_acceleration_setting();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            log::init(app.handle());
            log::info(concat!("Seraph Client ", env!("CARGO_PKG_VERSION"), " started"));
            // Apply every instance's "keep game logs for N days" setting.
            let handle = app.handle().clone();
            std::thread::spawn(move || game_logs::prune_all(&handle));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::save_settings,
            versions::list_supported_versions,
            instances::list_instances,
            instances::create_instance,
            instances::set_instance_icon,
            instances::touch_instance,
            instances::update_instance_settings,
            instances::delete_instance,
            instance_tools::duplicate_instance,
            instance_tools::export_instance,
            instance_tools::import_mrpack,
            config::get_app_info,
            config::get_system_info,
            system::get_autostart,
            system::set_autostart,
            system::open_data_folder,
            system::open_instances_folder,
            system::get_storage_info,
            system::clear_cache,
            launch::launch_instance,
            launch::running_instances,
            launch::stop_instance,
            game_logs::read_game_log,
            game_logs::open_game_logs_folder,
            game_logs::clear_game_logs,
            achievements::check_achievements,
            updater::updates_configured,
            friends::friends_configured,
            friends::friends_account,
            friends::friends_register,
            friends::friends_login,
            friends::friends_logout,
            friends::friends_change_password,
            friends::friends_delete_account,
            friends::friends_state,
            friends::friends_request,
            friends::friends_respond,
            friends::friends_set_privacy,
            friends::friends_heartbeat,
            friends::friends_block,
            friends::friends_report,
            friends::friends_messages,
            friends::friends_send,
            friends::friends_publish_key,
            friends::friends_email_set,
            friends::friends_email_verify,
            friends::friends_email_remove,
            friends::friends_recover_start,
            friends::friends_recover_finish,
            discord::set_presence,
            stats::get_play_stats,
            news::fetch_news,
            servers::list_servers,
            servers::add_server,
            servers::remove_server,
            servers::ping_servers,
            local_files::add_local_files,
            screenshots::list_screenshots,
            screenshots::delete_screenshot,
            screenshots::open_screenshots_folder,
            auth::list_accounts,
            auth::begin_login,
            auth::cancel_login,
            auth::set_active_account,
            auth::remove_account,
            auth::refresh_active_account,
            modrinth::warm_up,
            modrinth::search_mods,
            modrinth::top_mods,
            modrinth::check_mod_updates,
            modrinth::update_mod,
            modrinth::list_installed_mods,
            modrinth::install_mod,
            modrinth::remove_mod,
            modrinth::install_modpack,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Seraph Client launcher");
}
