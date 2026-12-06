# Live news feed

The Home page shows news from a JSON file you host. Put a file like this in your GitHub repository:

```json
[
  { "id": "2026-12-launch", "tag": "Update", "title": "Hello world", "body": "What changed.", "date": "2026-12-01" }
]
```

Then open `launcher/src-tauri/data/news_config.json` and set `newsUrl` to the file's raw link, for example
`https://raw.githubusercontent.com/<you>/<repo>/main/news.json`. It must start with `https://`.

The launcher keeps the last good copy for offline use. With no URL set (or no internet and no saved copy),
it shows the built-in news in `launcher/src/data/news.json`. Up to 10 items, plain text only, newest first.
