// Seraph Friends service: a small Cloudflare Worker + D1 database.
// Seraph accounts are a username + password. Passwords are stored only as salted PBKDF2 hashes.

import { badName, maskText } from "./filter.js";

const SESSION_SECONDS = 30 * 24 * 3600;
const ONLINE_WINDOW = 150; // seconds since the last heartbeat that still count as online
const MAX_FRIENDS = 100;
const MAX_OUTGOING = 30;
const MAX_BLOCKED = 500;
const MESSAGE_DAYS = 30;  // chat messages are deleted after this
const REPORT_DAYS = 180;  // reports are deleted after this
const REPORT_REASONS = ["harassment", "spam", "inappropriate", "name", "other"];
const CODE_SECONDS = 15 * 60;
const CODE_TRIES = 5;
const MAILS_PER_DAY = 250; // stays under the mail provider's free daily limit
const BAD_CODE = "Wrong or expired code.";
const EMAIL_RE = /^[^\s@<>]{1,64}@[^\s@<>]{1,180}\.[^\s@<>]{2,24}$/;
const KEY_RE = /^[A-Za-z0-9+/]{87}=$/;  // P-256 public key
const TAG_RE = /^[A-Za-z0-9+/]{43}=$/;  // 32 bytes
const IV_RE = /^[A-Za-z0-9+/]{16}$/;    // 12 bytes
const BOX_RE = /^[A-Za-z0-9+/]{24,6000}={0,2}$/;
const NOT_FOUND_PLAYER = "No Seraph player with that username.";
const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const ID_RE = /^[0-9a-f]{32}$/;
const PBKDF2_ITERATIONS = 100000; // the most Cloudflare Workers allow

const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status, error) => json({ error }, status);

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const same = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

async function hmac(env, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}
async function makeSession(env, id, version) {
  const body = `${id}.${now() + SESSION_SECONDS}.${version}`;
  return `${body}.${await hmac(env, body)}`;
}
/** Returns { id, version } for a valid, unexpired session, else null. */
async function readSession(env, request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [id, exp, version, sig] = parts;
  if (!ID_RE.test(id) || !(Number(exp) > now())) return null;
  if (!same(await hmac(env, `${id}.${exp}.${version}`), sig)) return null;
  return { id, version: Number(version) };
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return toHex(bits);
}
const fromHex = (hex) => new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));

/** true = allowed. Counts an attempt against `key`; blocks after `limit` within the window. */
async function allow(env, key, limit, windowSeconds) {
  const t = now();
  const row = await env.DB.prepare("SELECT count, reset FROM throttle WHERE key = ?").bind(key).first();
  if (!row || row.reset < t) {
    await env.DB.prepare("INSERT OR REPLACE INTO throttle (key, count, reset) VALUES (?, 1, ?)").bind(key, t + windowSeconds).run();
    return true;
  }
  if (row.count >= limit) return false;
  await env.DB.prepare("UPDATE throttle SET count = count + 1 WHERE key = ?").bind(key).run();
  return true;
}

const pair = (a, b) => (a < b ? [a, b] : [b, a]);
const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
const ip = (request) => request.headers.get("cf-connecting-ip") || "unknown";

function checkCredentials(username, password) {
  if (!NAME_RE.test(String(username || ""))) return "Usernames have 3 to 16 letters, numbers or underscores.";
  const p = String(password || "");
  if (p.length < 8) return "Use a password with at least 8 characters.";
  if (p.length > 128) return "That password is too long.";
  return null;
}

async function register(request, env) {
  const { username, password } = await request.json().catch(() => ({}));
  const bad = checkCredentials(username, password);
  if (bad) return fail(400, bad);
  if (badName(username)) return fail(400, "That username is not allowed.");
  if (!(await allow(env, `reg:${ip(request)}`, 5, 3600))) return fail(429, "Too many new accounts from this network. Try again later.");
  const taken = await env.DB.prepare("SELECT 1 AS x FROM users WHERE username_lower = ?").bind(username.toLowerCase()).first();
  if (taken) return fail(409, "That username is taken.");
  const id = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await env.DB.prepare(
    "INSERT INTO users (id, username, username_lower, pass_hash, salt, created) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(id, username, username.toLowerCase(), await hashPassword(password, salt), toHex(salt), now()).run();
  return json({ session: await makeSession(env, id, 0), username });
}

async function login(request, env) {
  const { username, password } = await request.json().catch(() => ({}));
  if (!NAME_RE.test(String(username || "")) || typeof password !== "string" || password.length > 128) return fail(400, "Wrong username or password.");
  const lower = username.toLowerCase();
  if (!(await allow(env, `login:${lower}`, 8, 900)) || !(await allow(env, `loginip:${ip(request)}`, 40, 900))) {
    return fail(429, "Too many attempts. Wait a few minutes and try again.");
  }
  const user = await env.DB.prepare("SELECT id, username, pass_hash, salt, token_version FROM users WHERE username_lower = ?").bind(lower).first();
  // Hash even when the user does not exist, so timing does not reveal which usernames are taken.
  const hash = await hashPassword(password, user ? fromHex(user.salt) : new Uint8Array(16));
  if (!user || !same(hash, user.pass_hash)) return fail(401, "Wrong username or password.");
  if (await isBanned(env, user.id)) return fail(403, "This account is suspended.");
  return json({ session: await makeSession(env, user.id, user.token_version), username: user.username });
}

const isBanned = async (env, id) => !!(await env.DB.prepare("SELECT 1 AS x FROM bans WHERE user_id = ?").bind(id).first());

async function getFriends(env, me) {
  const rows = (await env.DB.prepare(
    `SELECT f.status, f.requester, u.id, u.username, u.show_activity, u.appear_offline, u.last_seen, u.activity, k.key
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.user_a = ?1 THEN f.user_b ELSE f.user_a END
       LEFT JOIN chat_keys k ON k.user_id = u.id
      WHERE f.user_a = ?1 OR f.user_b = ?1
      ORDER BY u.username_lower`,
  ).bind(me).all()).results;
  const unread = new Map((await env.DB.prepare(
    "SELECT sender, COUNT(*) AS n FROM dm WHERE recipient = ? AND is_read = 0 GROUP BY sender",
  ).bind(me).all()).results.map((r) => [r.sender, r.n]));
  const blocked = (await env.DB.prepare(
    "SELECT u.id AS uuid, u.username AS name FROM blocks b JOIN users u ON u.id = b.blocked WHERE b.blocker = ? ORDER BY u.username_lower",
  ).bind(me).all()).results;
  const friends = [], incoming = [], outgoing = [];
  for (const r of rows) {
    if (r.status === "accepted") {
      const online = !r.appear_offline && now() - r.last_seen < ONLINE_WINDOW;
      friends.push({ uuid: r.id, name: r.username, online, activity: online && r.show_activity ? maskText(r.activity) : "", key: r.key || null, unread: unread.get(r.id) || 0 });
    } else if (r.requester === me) outgoing.push({ uuid: r.id, name: r.username });
    else incoming.push({ uuid: r.id, name: r.username });
  }
  friends.sort((a, b) => Number(b.online) - Number(a.online));
  return { friends, incoming, outgoing, blocked };
}

async function requestFriend(env, me, request) {
  const { name } = await request.json().catch(() => ({}));
  if (!NAME_RE.test(String(name || ""))) return fail(400, "Enter a Seraph username.");
  const target = await env.DB.prepare("SELECT id FROM users WHERE username_lower = ?").bind(name.toLowerCase()).first();
  if (!target) return fail(404, NOT_FOUND_PLAYER);
  if (target.id === me) return fail(400, "That is you.");
  if (await hasBlocked(env, me, target.id)) return fail(409, "You blocked this player. Unblock them first.");
  // Same answer as an unknown name, so nobody is told they were blocked.
  if (await hasBlocked(env, target.id, me)) return fail(404, NOT_FOUND_PLAYER);
  const [a, b] = pair(me, target.id);
  const existing = await env.DB.prepare("SELECT status, requester FROM friendships WHERE user_a = ? AND user_b = ?").bind(a, b).first();
  if (existing) {
    if (existing.status === "accepted") return fail(409, "You are already friends.");
    if (existing.requester === me) return fail(409, "Request already sent.");
    if (await listFull(env, me, target.id)) return fail(409, "One of the friends lists is full.");
    await env.DB.prepare("UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ?").bind(a, b).run();
    return json({ ok: true, accepted: true });
  }
  const counts = await env.DB.prepare(
    `SELECT SUM(status = 'accepted') AS friends, SUM(status = 'pending' AND requester = ?1) AS outgoing
       FROM friendships WHERE user_a = ?1 OR user_b = ?1`,
  ).bind(me).first();
  if ((counts?.friends || 0) >= MAX_FRIENDS) return fail(409, "Your friends list is full.");
  if ((counts?.outgoing || 0) >= MAX_OUTGOING) return fail(429, "Too many pending requests.");
  await env.DB.prepare("INSERT INTO friendships (user_a, user_b, status, requester, created) VALUES (?, ?, 'pending', ?, ?)")
    .bind(a, b, me, now()).run();
  return json({ ok: true, accepted: false });
}

async function respond(env, me, request, action) {
  const { uuid } = await request.json().catch(() => ({}));
  if (!ID_RE.test(String(uuid || ""))) return fail(400, "Bad request.");
  const [a, b] = pair(me, uuid);
  if (action === "accept") {
    if (await listFull(env, me, uuid)) return fail(409, "One of the friends lists is full.");
    // Only the person who was asked can accept.
    await env.DB.prepare("UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requester != ?")
      .bind(a, b, me).run();
  } else {
    // decline, cancel and remove all just delete the pair.
    await env.DB.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").bind(a, b).run();
  }
  return json({ ok: true });
}

async function listFull(env, ...ids) {
  for (const id of ids) {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted' AND (user_a = ?1 OR user_b = ?1)").bind(id).first();
    if (row.n >= MAX_FRIENDS) return true;
  }
  return false;
}

const hasBlocked = async (env, blocker, blocked) =>
  !!(await env.DB.prepare("SELECT 1 AS x FROM blocks WHERE blocker = ? AND blocked = ?").bind(blocker, blocked).first());

async function areFriends(env, me, other) {
  const [a, b] = pair(me, other);
  return !!(await env.DB.prepare("SELECT 1 AS x FROM friendships WHERE user_a = ? AND user_b = ? AND status = 'accepted'").bind(a, b).first());
}

/** The other player's id from a request body, or null if it is not a valid one. */
const otherId = (me, uuid) => (ID_RE.test(String(uuid || "")) && uuid !== me ? uuid : null);

async function block(env, me, request) {
  const other = otherId(me, (await request.json().catch(() => ({}))).uuid);
  if (!other || !(await env.DB.prepare("SELECT 1 AS x FROM users WHERE id = ?").bind(other).first())) return fail(400, "Unknown player.");
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM blocks WHERE blocker = ?").bind(me).first();
  if (count.n >= MAX_BLOCKED) return fail(409, "Your block list is full.");
  const [a, b] = pair(me, other);
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO blocks (blocker, blocked, created) VALUES (?, ?, ?)").bind(me, other, now()),
    env.DB.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").bind(a, b),
    env.DB.prepare("UPDATE dm SET is_read = 1 WHERE recipient = ? AND sender = ?").bind(me, other),
  ]);
  return json({ ok: true });
}

async function unblock(env, me, request) {
  const other = otherId(me, (await request.json().catch(() => ({}))).uuid);
  if (!other) return fail(400, "Unknown player.");
  await env.DB.prepare("DELETE FROM blocks WHERE blocker = ? AND blocked = ?").bind(me, other).run();
  return json({ ok: true });
}

async function sign(keyBytes, text) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)))));
}

/**
 * Chat is encrypted, so the reporter sends the text of messages along with each message's secret `k`.
 * Every message carries a fingerprint (tag) made from its text and k when it was sent, so the server
 * can check that a reported message really was sent, by that player, with that text.
 */
async function checkEvidence(env, me, other, myName, otherName, items) {
  const list = (Array.isArray(items) ? items : []).slice(-20).filter(
    (e) => e && Number.isSafeInteger(e.id) && typeof e.text === "string" && e.text.length <= 500 && TAG_RE.test(String(e.k)));
  if (!list.length) return [];
  const rows = (await env.DB.prepare(
    `SELECT id, sender, tag, created FROM dm WHERE id IN (${list.map(() => "?").join(",")})
        AND ((sender = ? AND recipient = ?) OR (sender = ? AND recipient = ?))`,
  ).bind(...list.map((e) => e.id), me, other, other, me).all()).results;
  const out = [];
  for (const row of rows) {
    const item = list.find((e) => e.id === row.id);
    const k = Uint8Array.from(atob(item.k), (c) => c.charCodeAt(0));
    if (same(await sign(k, item.text), row.tag)) out.push({ from: row.sender === me ? myName : otherName, body: item.text, at: row.created });
  }
  return out.sort((a, b) => a.at - b.at);
}

async function report(env, me, myName, request) {
  const body = await request.json().catch(() => ({}));
  const other = otherId(me, body.uuid);
  if (!other || !REPORT_REASONS.includes(body.reason)) return fail(400, "Bad request.");
  const target = await env.DB.prepare("SELECT username FROM users WHERE id = ?").bind(other).first();
  if (!target) return fail(404, "That account no longer exists.");
  const [a, b] = pair(me, other);
  const linked = (await hasBlocked(env, me, other)) ||
    (await env.DB.prepare("SELECT 1 AS x FROM friendships WHERE user_a = ? AND user_b = ?").bind(a, b).first()) ||
    (await env.DB.prepare("SELECT 1 AS x FROM dm WHERE (sender = ?1 AND recipient = ?2) OR (sender = ?2 AND recipient = ?1) LIMIT 1").bind(me, other).first());
  if (!linked) return fail(403, "You can only report players you have had contact with.");
  if (!(await allow(env, `report:${me}`, 10, 86400))) return fail(429, "Too many reports today. Try again tomorrow.");
  const evidence = await checkEvidence(env, me, other, myName, target.username, body.evidence);
  await env.DB.prepare(
    "INSERT INTO reports (reporter, reporter_name, reported, reported_name, reason, details, evidence, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(me, myName, other, target.username, body.reason, clean(body.details, 500), JSON.stringify(evidence), now()).run();
  return json({ ok: true });
}

const chatKey = async (env, id) => (await env.DB.prepare("SELECT key FROM chat_keys WHERE user_id = ?").bind(id).first())?.key || null;

async function publishKey(env, me, request) {
  const { key } = await request.json().catch(() => ({}));
  if (!KEY_RE.test(String(key || ""))) return fail(400, "Bad request.");
  await env.DB.prepare("INSERT OR REPLACE INTO chat_keys (user_id, key) VALUES (?, ?)").bind(me, key).run();
  return json({ ok: true });
}

async function readMessages(env, me, url) {
  const other = otherId(me, url.searchParams.get("with"));
  // Players you blocked stay readable so they can still be reported with proof.
  if (!other || !((await areFriends(env, me, other)) || (await hasBlocked(env, me, other)))) return fail(403, "You can only chat with friends.");
  const after = Math.max(0, Math.floor(Number(url.searchParams.get("after")) || 0));
  const rows = (await env.DB.prepare(
    `SELECT * FROM dm WHERE ((sender = ?1 AND recipient = ?2) OR (sender = ?2 AND recipient = ?1)) AND id > ?3
      ORDER BY id DESC LIMIT 100`,
  ).bind(me, other, after).all()).results.reverse();
  if (rows.some((m) => m.sender === other && !m.is_read)) {
    await env.DB.prepare("UPDATE dm SET is_read = 1 WHERE recipient = ? AND sender = ? AND is_read = 0").bind(me, other).run();
  }
  return json({ messages: rows.map((m) => ({
    id: m.id, mine: m.sender === me, created: m.created,
    senderKey: m.sender_key, recipientKey: m.recipient_key, iv: m.iv, box: m.box, tag: m.tag,
  })) });
}

async function sendMessage(env, me, request) {
  const m = await request.json().catch(() => ({}));
  const other = otherId(me, m.uuid);
  if (!other || !(await areFriends(env, me, other))) return fail(403, "You can only chat with friends.");
  if (!KEY_RE.test(String(m.senderKey)) || !KEY_RE.test(String(m.recipientKey)) || !IV_RE.test(String(m.iv)) ||
      !BOX_RE.test(String(m.box)) || !TAG_RE.test(String(m.tag))) return fail(400, "Bad message.");
  if (m.senderKey !== (await chatKey(env, me)) || m.recipientKey !== (await chatKey(env, other))) {
    return fail(409, "A chat key changed. Close the chat and open it again.");
  }
  if (!(await allow(env, `msg:${me}`, 20, 60))) return fail(429, "You are sending messages too fast.");
  await env.DB.prepare("INSERT INTO dm (sender, recipient, sender_key, recipient_key, iv, box, tag, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(me, other, m.senderKey, m.recipientKey, m.iv, m.box, m.tag, now()).run();
  return json({ ok: true });
}

/* ---------- Email recovery. Only a keyed hash of the address is stored. ---------- */

const mailReady = (env) => !!(env.BREVO_API_KEY && env.MAIL_FROM);
const emailHash = (env, email) => hmac(env, `email:${email}`);
const cleanEmail = (value) => {
  const e = String(value || "").trim().toLowerCase();
  return EMAIL_RE.test(e) ? e : null;
};

async function sendCode(env, userId, purpose, email) {
  if (!(await allow(env, `mail:${userId}`, 3, 3600)) || !(await allow(env, "mail:all", MAILS_PER_DAY, 86400))) return false;
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, "0");
  await env.DB.prepare("INSERT OR REPLACE INTO codes (user_id, purpose, code_hash, email_hash, expires, attempts) VALUES (?, ?, ?, ?, ?, 0)")
    .bind(userId, purpose, await hmac(env, `code:${userId}:${purpose}:${code}`), await emailHash(env, email), now() + CODE_SECONDS).run();
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "Seraph Client", email: env.MAIL_FROM },
      to: [{ email }],
      subject: purpose === "recover" ? "Reset your Seraph password" : "Confirm your email for Seraph",
      textContent: `Your Seraph code is ${code}\n\nIt works for 15 minutes. If you did not ask for it, ignore this email.`,
    }),
  });
  if (!res.ok) console.log("mail failed", res.status, await res.text());
  return res.ok;
}

/** Returns the stored row when the code is right (and uses it up), else null. */
async function useCode(env, userId, purpose, code) {
  // Count the try first, so parallel guesses cannot get around the limit.
  const row = await env.DB.prepare(
    "UPDATE codes SET attempts = attempts + 1 WHERE user_id = ? AND purpose = ? AND attempts < ? AND expires > ? RETURNING code_hash, email_hash",
  ).bind(userId, purpose, CODE_TRIES, now()).first();
  if (!row || !same(await hmac(env, `code:${userId}:${purpose}:${String(code || "").trim()}`), row.code_hash)) return null;
  await env.DB.prepare("DELETE FROM codes WHERE user_id = ? AND purpose = ?").bind(userId, purpose).run();
  return row;
}

async function setEmail(env, me, request) {
  if (!mailReady(env)) return fail(503, "Email is not set up on this service yet.");
  const body = await request.json().catch(() => ({}));
  const email = cleanEmail(body.email);
  if (!email) return fail(400, "Enter a real email address.");
  if (!(await allow(env, `pw:${me}`, 8, 900))) return fail(429, "Too many attempts. Try again later.");
  if (!(await verifyPassword(env, me, body.password))) return fail(403, "Your password is wrong.");
  if (!(await sendCode(env, me, "verify", email))) return fail(502, "Could not send the email. Try again later.");
  return json({ ok: true });
}

async function verifyEmail(env, me, request) {
  const { code } = await request.json().catch(() => ({}));
  const row = await useCode(env, me, "verify", code);
  if (!row) return fail(400, BAD_CODE);
  await env.DB.prepare("INSERT OR REPLACE INTO emails (user_id, email_hash) VALUES (?, ?)").bind(me, row.email_hash).run();
  return json({ ok: true });
}

async function removeEmail(env, me, request) {
  const { password } = await request.json().catch(() => ({}));
  if (!(await allow(env, `pw:${me}`, 8, 900))) return fail(429, "Too many attempts. Try again later.");
  if (!(await verifyPassword(env, me, password))) return fail(403, "Your password is wrong.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM emails WHERE user_id = ?").bind(me),
    env.DB.prepare("DELETE FROM codes WHERE user_id = ?").bind(me),
  ]);
  return json({ ok: true });
}

/** Always answers the same, so nobody learns which accounts or addresses exist. */
async function recoverStart(request, env, ctx) {
  if (!mailReady(env)) return fail(503, "Email is not set up on this service yet.");
  const body = await request.json().catch(() => ({}));
  const email = cleanEmail(body.email);
  if (!email || !NAME_RE.test(String(body.username || ""))) return fail(400, "Enter your username and email.");
  if (!(await allow(env, `rs:${ip(request)}`, 10, 3600))) return fail(429, "Too many attempts. Try again later.");
  ctx.waitUntil((async () => {
    const row = await env.DB.prepare("SELECT u.id, e.email_hash FROM users u JOIN emails e ON e.user_id = u.id WHERE u.username_lower = ?")
      .bind(body.username.toLowerCase()).first();
    if (row && same(row.email_hash, await emailHash(env, email))) await sendCode(env, row.id, "recover", email);
  })());
  return json({ ok: true });
}

async function recoverFinish(request, env) {
  const { username, code, newPassword } = await request.json().catch(() => ({}));
  const bad = checkCredentials(username, newPassword);
  if (bad) return fail(400, bad);
  if (!(await allow(env, `rf:${ip(request)}`, 20, 900))) return fail(429, "Too many attempts. Try again later.");
  const user = await env.DB.prepare("SELECT id, username, token_version FROM users WHERE username_lower = ?").bind(username.toLowerCase()).first();
  if (!user || !(await useCode(env, user.id, "recover", code))) return fail(400, BAD_CODE);
  if (await isBanned(env, user.id)) return fail(403, "This account is suspended.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const version = user.token_version + 1;
  await env.DB.prepare("UPDATE users SET pass_hash = ?, salt = ?, token_version = ? WHERE id = ?")
    .bind(await hashPassword(newPassword, salt), toHex(salt), version, user.id).run();
  return json({ session: await makeSession(env, user.id, version), username: user.username });
}

async function verifyPassword(env, me, password) {
  if (typeof password !== "string" || password.length > 128) return null;
  const u = await env.DB.prepare("SELECT pass_hash, salt, token_version FROM users WHERE id = ?").bind(me).first();
  if (!u) return null;
  return same(await hashPassword(password, fromHex(u.salt)), u.pass_hash) ? u : null;
}

export default {
  // Daily clean-up (see [triggers] in wrangler.toml).
  async scheduled(_event, env) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM dm WHERE created < ?").bind(now() - MESSAGE_DAYS * 86400),
      env.DB.prepare("DELETE FROM reports WHERE created < ?").bind(now() - REPORT_DAYS * 86400),
      env.DB.prepare("DELETE FROM throttle WHERE reset < ?").bind(now()),
      env.DB.prepare("DELETE FROM codes WHERE expires < ?").bind(now()),
    ]);
  },

  async fetch(request, env, ctx) {
    if (!env.SESSION_SECRET || !env.DB) return fail(500, "Service is not configured.");
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    try {
      if (method === "GET" && path === "/") return json({ service: "seraph-friends", ok: true });
      if (method === "POST" && path === "/register") return await register(request, env);
      if (method === "POST" && path === "/login") return await login(request, env);

      if (method === "POST" && path === "/recover/start") return await recoverStart(request, env, ctx);
      if (method === "POST" && path === "/recover/finish") return await recoverFinish(request, env);

      const session = await readSession(env, request);
      if (!session) return fail(401, "SESSION_EXPIRED");
      const me = session.id;
      const row = await env.DB.prepare("SELECT username, token_version, show_activity, appear_offline FROM users WHERE id = ?").bind(me).first();
      if (!row || row.token_version !== session.version || (await isBanned(env, me))) return fail(401, "SESSION_EXPIRED");

      if (method === "GET" && path === "/me") {
        const hasEmail = !!(await env.DB.prepare("SELECT 1 AS x FROM emails WHERE user_id = ?").bind(me).first());
        return json({ id: me, username: row.username, showActivity: !!row.show_activity, appearOffline: !!row.appear_offline,
          key: await chatKey(env, me), hasEmail, emailAvailable: mailReady(env) });
      }
      if (method === "PUT" && path === "/me") {
        const b = await request.json().catch(() => ({}));
        await env.DB.prepare("UPDATE users SET show_activity = ?, appear_offline = ? WHERE id = ?").bind(b.showActivity ? 1 : 0, b.appearOffline ? 1 : 0, me).run();
        return json({ ok: true });
      }
      if (method === "POST" && path === "/presence") {
        const b = await request.json().catch(() => ({}));
        await env.DB.prepare("UPDATE users SET last_seen = ?, activity = ? WHERE id = ?").bind(now(), clean(b.activity, 60), me).run();
        return json({ ok: true });
      }
      if (method === "POST" && path === "/password") {
        const { oldPassword, newPassword } = await request.json().catch(() => ({}));
        if (!(await allow(env, `pw:${me}`, 8, 900))) return fail(429, "Too many attempts. Try again later.");
        const u = await verifyPassword(env, me, oldPassword);
        if (!u) return fail(403, "Your current password is wrong.");
        const bad = checkCredentials(row.username, newPassword);
        if (bad) return fail(400, bad);
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const version = u.token_version + 1;
        await env.DB.prepare("UPDATE users SET pass_hash = ?, salt = ?, token_version = ? WHERE id = ?")
          .bind(await hashPassword(newPassword, salt), toHex(salt), version, me).run();
        await env.DB.prepare("DELETE FROM codes WHERE user_id = ?").bind(me).run();
        return json({ session: await makeSession(env, me, version) }); // other devices are signed out
      }
      if (method === "POST" && path === "/delete-account") {
        const { password } = await request.json().catch(() => ({}));
        if (!(await allow(env, `pw:${me}`, 8, 900))) return fail(429, "Too many attempts. Try again later.");
        if (!(await verifyPassword(env, me, password))) return fail(403, "Your password is wrong.");
        await env.DB.batch([
          env.DB.prepare("DELETE FROM friendships WHERE user_a = ?1 OR user_b = ?1").bind(me),
          env.DB.prepare("DELETE FROM dm WHERE sender = ?1 OR recipient = ?1").bind(me),
          env.DB.prepare("DELETE FROM chat_keys WHERE user_id = ?").bind(me),
          env.DB.prepare("DELETE FROM emails WHERE user_id = ?").bind(me),
          env.DB.prepare("DELETE FROM codes WHERE user_id = ?").bind(me),
          env.DB.prepare("DELETE FROM blocks WHERE blocker = ?1 OR blocked = ?1").bind(me),
          env.DB.prepare("DELETE FROM reports WHERE reporter = ?").bind(me),
          env.DB.prepare("DELETE FROM users WHERE id = ?").bind(me),
        ]);
        return json({ ok: true });
      }
      if (method === "GET" && path === "/friends") return json(await getFriends(env, me));
      if (method === "POST" && path === "/friends/request") return await requestFriend(env, me, request);
      if (method === "POST" && path === "/friends/accept") return await respond(env, me, request, "accept");
      if (method === "POST" && path === "/friends/remove") return await respond(env, me, request, "remove");
      if (method === "PUT" && path === "/key") return await publishKey(env, me, request);
      if (method === "POST" && path === "/email") return await setEmail(env, me, request);
      if (method === "POST" && path === "/email/verify") return await verifyEmail(env, me, request);
      if (method === "POST" && path === "/email/remove") return await removeEmail(env, me, request);
      if (method === "POST" && path === "/block") return await block(env, me, request);
      if (method === "POST" && path === "/unblock") return await unblock(env, me, request);
      if (method === "POST" && path === "/report") return await report(env, me, row.username, request);
      if (method === "GET" && path === "/messages") return await readMessages(env, me, url);
      if (method === "POST" && path === "/messages") return await sendMessage(env, me, request);
      return fail(404, "Not found.");
    } catch {
      return fail(500, "Something went wrong.");
    }
  },
};
