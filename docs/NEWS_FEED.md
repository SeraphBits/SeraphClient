# Live news feed

The Home page shows the "Latest news" cards from `launcher/src/data/news.json` in your GitHub repository.
The launcher downloads that file from `newsUrl` (set in `launcher/src-tauri/data/news_config.json`), keeps the last good
copy for offline use, and falls back to the copy built into the app when it has nothing else.

## What to do with every update

Add a card at the **top** of `launcher/src/data/news.json` that says shortly what changed:

```json
{ "id": "update-0-1-4", "tag": "Update", "title": "Seraph 0.1.4: what is new", "body": "One or two sentences.", "date": "2026-12-10" }
```

Commit and push it together with the release. Because the file is also read live from GitHub, you can edit it later
(for example to fix a typo or announce something) without releasing a new version; the launcher picks it up within minutes.

Rules: up to 10 items, newest first, plain text only, `id` unique, `date` as `YYYY-MM-DD`.
