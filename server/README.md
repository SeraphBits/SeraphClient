# Seraph Friends service

A tiny backend (Cloudflare Worker + D1 database) for the Friends page. Free tier is plenty to start.

## What it stores
Friends use **Seraph accounts** (username + password, separate from Microsoft). The service stores the username,
a salted PBKDF2 password hash (never the password), two privacy switches, a "last seen" time, a short activity text,
and who is friends with whom. The launcher keeps only a 30-day session token in the Windows Credential Manager.

Built-in protections: login attempts are throttled per username and per network, new accounts are limited per
network, changing the password signs out every other device, and deleting an account removes all its data.

## Deploy (about 10 minutes)
1. Make a free Cloudflare account (no card needed for Workers free).
2. In this `server` folder:
   - `npx wrangler login`
   - `npx wrangler d1 create seraph-friends` and paste the printed `database_id` into `wrangler.toml`
   - `npx wrangler d1 execute seraph-friends --remote --file=schema.sql`
   - `npx wrangler secret put SESSION_SECRET` (type any long random text)
   - `npx wrangler deploy`
3. Wrangler prints your address, like `https://seraph-friends.<you>.workers.dev`.
   Put it in `launcher/src-tauri/data/friends_config.json` as `"serviceUrl"` and rebuild.

## Email codes (for forgotten passwords)
1. Make a free Brevo account, verify a sender address (a domain you own delivers far better) and create an API key.
2. In this folder: `npx wrangler secret put BREVO_API_KEY`, then `npx wrangler secret put MAIL_FROM` (the verified address).

Without both, the launcher says email is not set up. Do not change `SESSION_SECRET` later: saved emails would stop matching.

## Updating an existing service
In this folder: `npx wrangler d1 execute seraph-friends --remote --file=schema.sql`, then `npx wrangler deploy`.

## Reports and bans
Nobody is notified of a new report, so check regularly. In this folder:

```
npx wrangler d1 execute seraph-friends --remote --command="SELECT id, datetime(created,'unixepoch') AS at, reporter_name, reported_name, reason, details, evidence FROM reports ORDER BY id DESC LIMIT 20"
npx wrangler d1 execute seraph-friends --remote --command="INSERT OR REPLACE INTO bans (user_id, reason, created) SELECT id, 'why', unixepoch() FROM users WHERE username_lower = 'name_in_lowercase'"
npx wrangler d1 execute seraph-friends --remote --command="DELETE FROM bans WHERE user_id = (SELECT id FROM users WHERE username_lower = 'name_in_lowercase')"
```

## Privacy rules enforced on the server
- Friends see you as online only if you are not set to "Appear offline".
- Your activity text is only sent to friends while "Show what I'm playing" is on.
- Only accepted friends ever see anything; requests show just a name.
- Usernames are not tied to Minecraft names, so someone can register a famous name. A "verified Minecraft account"
  badge (link through Microsoft sign-in) is a good later addition.

## Known limits (decide before launch)
- A forgotten password can only be reset if the player added an email first.
- Chat is end-to-end encrypted (ECDH P-256 + AES-GCM) but has not had an independent security review. Messages are deleted after 30 days.
- Chat keys stay on one PC. Moving to another PC means older messages cannot be read there.
- The word filter lists are in `server/filter.js` and `launcher/src/core/filter.ts`.
- Add a short "Friends service" section to your Privacy Notice (what is stored, above).
