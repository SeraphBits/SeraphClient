# Launcher architecture

Everything replaceable is registered, not hardcoded.

- **Pages:** `launcher/src/pages/index.ts` registers sidebar pages (`registerPage` / `unregisterPage`).
- **Look:** `launcher/src/styles/tokens.css` holds the design tokens; the brand color is fixed; glass blur/opacity and interface size are applied at runtime by `launcher/src/core/appearance.ts`.
- **Versions:** `launcher/src-tauri/data/supported_versions.json`. Adding a Minecraft version is a data change.
- **Config:** versioned JSON (`settings.json`, `instances.json`) in the app data folder. Invalid files fall back to defaults.
- **Instances:** capped by `MAX_INSTANCES` in `instances.rs`; each has its own game folder.
- **Backend:** Rust modules (`settings`, `instances`, `versions`, `config`). They become separate crates when auth, Mojang and Modrinth code lands.

Next: Microsoft sign-in (browser + PKCE, tokens in Windows Credential Manager), then game launching, then Modrinth mods.

- **Brand:** `launcher/src/core/brand.ts` (and `tauri.conf.json`) hold the product name.
- **Instances:** per-instance settings, duplicate, `.mrpack` export/import live in `instances.rs` and `instance_tools.rs`.
- **Legal:** `launcher/src/legal/legal.ts`; bump `TERMS_VERSION` when the texts change.
- **Content:** `modrinth.rs` installs mods (`mods/`), resource packs (`resourcepacks/`) and shaders (`shaderpacks/`) into an instance; a Modrinth modpack becomes a new instance through `instance_tools::import_inner`.
- **Screenshots:** `screenshots.rs` lists `<instance>/screenshots/*` across instances; pictures are shown through Tauri's asset protocol (`protocol-asset`), whose scope is opened per folder at runtime.
- **Game logs:** `game_logs.rs` tails `<instance>/logs/latest.log` and deletes logs older than the instance's retention (1 to 7 days, default 3) at launcher start and when the setting is saved.
- The Import modpack button is hidden for now; `import_mrpack` and `api.importMrpack` are still in place to bring it back.
