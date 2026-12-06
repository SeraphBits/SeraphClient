import { generateKeys, type ChatKeys } from "./e2ee";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("seraph-chat", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction("keys", mode);
    const req = fn(tx.objectStore("keys"));
    tx.oncomplete = () => { database.close(); resolve(req.result); };
    tx.onerror = tx.onabort = () => { database.close(); reject(tx.error); };
  });
}

/** This PC's key pair for one Seraph account, created the first time. */
export async function loadKeys(accountId: string): Promise<ChatKeys> {
  const saved = await run<ChatKeys | undefined>("readonly", (s) => s.get(accountId));
  if (saved) return saved;
  const made = await generateKeys();
  await run("readwrite", (s) => s.put(made, accountId));
  return made;
}

/**
 * Every chat key this PC has seen for a friend. `changed` means their key is different from last
 * time (new PC, or someone pretending to be them) and the chat should say so.
 */
export function rememberFriendKey(myId: string, friendId: string, key: string) {
  const name = `seraph-friend-keys:${myId}:${friendId}`;
  let seen: string[] = [];
  try { seen = JSON.parse(localStorage.getItem(name) ?? "[]"); } catch { /* start again */ }
  const changed = seen.length > 0 && seen[seen.length - 1] !== key;
  if (seen[seen.length - 1] !== key) {
    seen = [...seen.filter((k) => k !== key), key].slice(-10);
    try { localStorage.setItem(name, JSON.stringify(seen)); } catch { /* only for this visit */ }
  }
  return { seen, changed };
}
