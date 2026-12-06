-- Seraph accounts. Passwords are never stored: only a salted PBKDF2 hash.
CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,            -- random 32 hex characters
  username       TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  pass_hash      TEXT NOT NULL,
  salt           TEXT NOT NULL,
  token_version  INTEGER NOT NULL DEFAULT 0,  -- raised on password change: signs out every device
  show_activity  INTEGER NOT NULL DEFAULT 1,
  appear_offline INTEGER NOT NULL DEFAULT 0,
  last_seen      INTEGER NOT NULL DEFAULT 0,
  activity       TEXT NOT NULL DEFAULT '',
  created        INTEGER NOT NULL
);

-- One row per pair; user_a < user_b so a pair is never stored twice.
CREATE TABLE IF NOT EXISTS friendships (
  user_a    TEXT NOT NULL,
  user_b    TEXT NOT NULL,
  status    TEXT NOT NULL,          -- 'pending' | 'accepted'
  requester TEXT NOT NULL,
  created   INTEGER NOT NULL,
  PRIMARY KEY (user_a, user_b)
);
CREATE INDEX IF NOT EXISTS friendships_b ON friendships (user_b);

-- Counts attempts so passwords cannot be guessed quickly.
CREATE TABLE IF NOT EXISTS throttle (
  key   TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS blocks (
  blocker TEXT NOT NULL,
  blocked TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (blocker, blocked)
);

-- Chat between friends, end-to-end encrypted: the server only has ciphertext. Deleted after 30 days.
CREATE TABLE IF NOT EXISTS dm (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  sender        TEXT NOT NULL,
  recipient     TEXT NOT NULL,
  sender_key    TEXT NOT NULL,
  recipient_key TEXT NOT NULL,
  iv            TEXT NOT NULL,
  box           TEXT NOT NULL,  -- AES-GCM ciphertext
  tag           TEXT NOT NULL,  -- fingerprint of the text, used to check reports
  is_read       INTEGER NOT NULL DEFAULT 0,
  created       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dm_pair ON dm (sender, recipient, id);
CREATE INDEX IF NOT EXISTS dm_unread ON dm (recipient, is_read, sender);

-- Public half of each account's chat key. The private half never leaves the player's PC.
CREATE TABLE IF NOT EXISTS chat_keys (user_id TEXT PRIMARY KEY, key TEXT NOT NULL);

-- Recovery email, stored only as a keyed hash.
CREATE TABLE IF NOT EXISTS emails (user_id TEXT PRIMARY KEY, email_hash TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS codes (
  user_id    TEXT NOT NULL,
  purpose    TEXT NOT NULL,   -- 'verify' | 'recover'
  code_hash  TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  expires    INTEGER NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, purpose)
);

CREATE TABLE IF NOT EXISTS reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter      TEXT NOT NULL,
  reporter_name TEXT NOT NULL,
  reported      TEXT NOT NULL,
  reported_name TEXT NOT NULL,
  reason        TEXT NOT NULL,
  details       TEXT NOT NULL DEFAULT '',
  evidence      TEXT NOT NULL DEFAULT '[]',  -- reported messages whose fingerprint the server checked
  created       INTEGER NOT NULL
);

-- Suspended accounts. Add a row to ban, delete it to unban (see README.md).
CREATE TABLE IF NOT EXISTS bans (
  user_id TEXT PRIMARY KEY,
  reason  TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL DEFAULT 0
);
