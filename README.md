# Seraph Client

A custom Minecraft: Java Edition client and launcher. Target: Minecraft 26.2 (Fabric, Java 25).

```
launcher/   Tauri 2 + React + TypeScript + Rust (the launcher)
client/     Fabric client mod (later milestone)
shared/     Schemas shared by launcher and client
docs/       Architecture notes and setup guides
```

## Run the launcher (Windows 11)

Requires Node.js LTS, Rust (MSVC toolchain) and the Visual Studio C++ Build Tools.

```powershell
cd launcher
npm install
npx tauri icon app-icon.png     # generates src-tauri/icons from the Seraph logo (run once, and after changing the icon)
npm run tauri dev               # first Rust build takes several minutes
```

Build an installer: `npm run tauri build` (output in `launcher/src-tauri/target/release/bundle/nsis`).

## Before you can sign in

Microsoft sign-in needs an Azure Client ID. See [docs/AZURE_SETUP.md](docs/AZURE_SETUP.md).

## Before a public release

- Fill in `CONTACT_EMAIL`, `OPERATOR_NAME` and `GOVERNING_LAW` in `launcher/src/legal/legal.ts` and have a lawyer review the Terms and Privacy Notice.

## Home & extras
Playtime stats, a favorite servers list (direct server ping), achievements, a live news feed
(see `docs/NEWS_FEED.md`), interface sounds/animations (Settings > Appearance), drag-and-drop of
mods/resource packs/shaders/modpacks onto an instance's Installed tab, and a Skins page.
Also: auto-updater (`docs/AUTO_UPDATE.md`), Discord Rich Presence (`docs/DISCORD.md`), mod update
notifications (sidebar badge + toast), and a Friends page (placeholder until an online service exists).

Friends: the launcher side is built in; Seraph accounts (username + password); the backend lives in `server/` (see `server/README.md`).

## Look
Two themes only, dark and light (Settings > Appearance). Navigation is a top bar; the background is a soft animated glow (pure CSS, no video).
