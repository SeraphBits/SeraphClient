# Discord Rich Presence setup (one time)

1. Go to https://discord.com/developers/applications and create an application named **Seraph Client**
   (this name is what shows as "Playing Seraph Client").
2. Copy the **Application ID** into `launcher/src-tauri/data/discord_config.json` (`"applicationId": "123..."`).
3. In the application, open **Rich Presence > Art Assets**, upload `docs/discord/seraph-icon.png`
   and name the asset exactly **seraph**. This is the Seraph icon people see on your profile.
4. Restart the launcher. Presence can be switched off in Settings > Launcher > Discord Rich Presence.

It only shows what you are doing in the launcher (for example "Managing instances"), never your account name or files.
Assets can take a few minutes to appear after upload.
