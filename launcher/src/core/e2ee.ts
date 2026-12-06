/**
 * End-to-end encryption for friend chat: ECDH P-256 + HKDF + AES-256-GCM (the browser's WebCrypto).
 * Each PC makes its own key pair. The private key is non-exportable and stays in this PC's IndexedDB.
 */
export interface Sealed { senderKey: string; recipientKey: string; iv: string; box: string; tag: string }
export interface Opened { text: string; k: string }
export interface ChatKeys { privateKey: CryptoKey; publicKey: string }

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (data: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(data)));
const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export async function generateKeys(): Promise<ChatKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  return { privateKey: pair.privateKey, publicKey: b64(await crypto.subtle.exportKey("raw", pair.publicKey)) };
}

async function sharedKey(mine: CryptoKey, theirs: string) {
  const pub = await crypto.subtle.importKey("raw", bytes(theirs), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, mine, 256);
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("seraph-chat-v1") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function fingerprint(k: BufferSource, text: string) {
  const key = await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

export async function seal(keys: ChatKeys, theirKey: string, myId: string, theirId: string, text: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = crypto.getRandomValues(new Uint8Array(32)); // lets a report prove what was sent
  const box = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(`${myId}>${theirId}`) },
    await sharedKey(keys.privateKey, theirKey), enc.encode(JSON.stringify({ t: text, k: b64(k) })));
  return { senderKey: keys.publicKey, recipientKey: theirKey, iv: b64(iv), box: b64(box), tag: await fingerprint(k, text) };
}

/** null = this PC cannot read it (made for another key, tampered with, or from an unknown key). */
export async function open(keys: ChatKeys, m: Sealed & { mine: boolean }, myId: string, friendId: string, friendKeys: string[]): Promise<Opened | null> {
  try {
    const own = m.mine ? m.senderKey : m.recipientKey;
    const peer = m.mine ? m.recipientKey : m.senderKey;
    if (own !== keys.publicKey || !friendKeys.includes(peer)) return null;
    const aad = m.mine ? `${myId}>${friendId}` : `${friendId}>${myId}`;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(m.iv), additionalData: enc.encode(aad) },
      await sharedKey(keys.privateKey, peer), bytes(m.box));
    const { t, k } = JSON.parse(dec.decode(plain));
    if (typeof t !== "string" || (await fingerprint(bytes(k), t)) !== m.tag) return null;
    return { text: t, k };
  } catch { return null; }
}

/** Both players see the same number. If it matches over a call or in person, nobody is in the middle. */
export async function safetyCode(a: string, b: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode([a, b].sort().join("|"))));
  return Array.from({ length: 5 }, (_, i) => String(((hash[i * 3] << 16) | (hash[i * 3 + 1] << 8) | hash[i * 3 + 2]) % 100000).padStart(5, "0")).join(" ");
}
