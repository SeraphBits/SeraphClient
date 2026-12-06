# Auto-updater setup (one time)

Seraph checks for updates a few seconds after it starts (and every 6 hours), and shows a bar with
**Update now**. People stay signed in: the app identifier `com.seraphclient.launcher` never changes.

1. **Make a signing key** (keep the private one secret, never commit it):
   `cd launcher` then `npx tauri signer generate -w "$env:USERPROFILE\.tauri\seraph.key"`
   It prints a **public key**.
2. **Put the public key and your repository in `launcher/src-tauri/tauri.conf.json`**, under `plugins.updater`:
   - `pubkey`: the public key text
   - `endpoints`: `https://github.com/<you>/<repo>/releases/latest/download/latest.json`
3. **Add two GitHub secrets** (repo > Settings > Secrets and variables > Actions):
   `TAURI_SIGNING_PRIVATE_KEY` (contents of `seraph.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. **Release:** raise `version` in `tauri.conf.json` (and `Cargo.toml`), commit, then
   `git tag v0.2.0` and `git push origin v0.2.0`. The workflow in `.github/workflows/release.yml`
   builds the installer and publishes the release with `latest.json`.

Until steps 1-2 are done, About shows "Updates are not set up in this build yet." and nothing is downloaded.
