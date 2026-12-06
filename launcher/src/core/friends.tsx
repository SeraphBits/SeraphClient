import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorMessage, type FriendAccount, type FriendsState } from "./api";
import { useT } from "./i18n";
import { loadKeys } from "./chatKeys";
import type { ChatKeys } from "./e2ee";

interface Ctx {
  /** False when the build has no Friends service address yet. */
  configured: boolean;
  /** undefined = still checking, null = not signed in to Friends. */
  account: FriendAccount | null | undefined;
  state: FriendsState | null;
  error: string | null;
  loading: boolean;
  /** Friend requests waiting for you (shown as a badge). */
  pending: number;
  /** Chat messages you have not opened yet. */
  unread: number;
  /** Check the saved sign-in again (after a network problem). */
  reconnect: () => void;
  /** This PC's chat keys. null while loading, or when chat is currently set up on another PC. */
  keys: ChatKeys | null;
  claimChat: () => Promise<void>;
  /** Call after a password reset signed us in. */
  recovered: () => Promise<void>;
  refresh: () => Promise<void>;
  signIn: (username: string, password: string, create: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  setPrivacy: (showActivity: boolean, appearOffline: boolean) => Promise<void>;
  /** What friends see you doing (when you allow it). Game launching will set this to "Playing ...". */
  setActivity: (text: string | null) => void;
}
const noop = async () => {};
const FriendsContext = createContext<Ctx>({
  configured: false, account: null, state: null, error: null, loading: false, pending: 0, unread: 0, reconnect: () => {}, keys: null, claimChat: noop, recovered: noop,
  refresh: noop, signIn: noop, signOut: noop, setPrivacy: noop, setActivity: () => {},
});
export const useFriends = () => useContext(FriendsContext);

const REFRESH_MS = 45_000;
const HEARTBEAT_MS = 50_000;
const EXPIRED = "SESSION_EXPIRED";

export function FriendsProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [configured, setConfigured] = useState(false);
  const [account, setAccount] = useState<FriendAccount | null | undefined>(undefined);
  const [state, setState] = useState<FriendsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const activity = useRef<string | null>(null);
  const defaultActivity = useRef("");
  defaultActivity.current = t("presence.default");
  const signedIn = !!account;

  const handle = useCallback((e: unknown) => {
    const msg = errorMessage(e);
    if (msg === EXPIRED) { setAccount(null); setState(null); setError(null); return; }
    setError(msg);
  }, []);

  // A network or server problem is not the same as being signed out: keep "checking" and show why.
  const reconnect = useCallback(() => {
    setError(null);
    api.friendsAccount().then(setAccount).catch((e) => { setAccount(undefined); setError(errorMessage(e)); });
  }, []);

  useEffect(() => {
    api.friendsConfigured().then((c) => {
      setConfigured(c);
      if (!c) { setAccount(null); return; }
      reconnect();
    }).catch(() => { setConfigured(false); setAccount(null); });
  }, [reconnect]);

  const refresh = useCallback(async () => {
    if (!configured || !signedIn) return;
    setLoading(true);
    try { setState(await api.friendsState()); setError(null); }
    catch (e) { handle(e); }
    setLoading(false);
  }, [configured, signedIn, handle]);

  const beat = useCallback(() => {
    if (!configured || !signedIn) return;
    api.friendsHeartbeat(activity.current ?? defaultActivity.current).catch((e) => { if (errorMessage(e) === EXPIRED) setAccount(null); });
  }, [configured, signedIn]);

  useEffect(() => { if (signedIn) { void refresh(); beat(); } }, [signedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!configured || !signedIn) return;
    const r = setInterval(() => { if (!document.hidden) void refresh(); }, REFRESH_MS);
    const h = setInterval(beat, HEARTBEAT_MS);
    return () => { clearInterval(r); clearInterval(h); };
  }, [configured, signedIn, refresh, beat]);

  const [keys, setKeys] = useState<ChatKeys | null>(null);
  const claim = useRef(false); // true right after signing in: this PC becomes the chat PC

  useEffect(() => {
    setKeys(null);
    if (!account) return;
    let current = true;
    (async () => {
      const mine = await loadKeys(account.id);
      if (account.key !== mine.publicKey) {
        if (account.key && !claim.current) return; // chat is on another PC; the user can move it here
        await api.friendsPublishKey(mine.publicKey);
        if (current) setAccount((a) => (a ? { ...a, key: mine.publicKey } : a));
      }
      claim.current = false;
      if (current) setKeys(mine);
    })().catch((e) => { if (current) handle(e); });
    return () => { current = false; };
  }, [account?.id, account?.key, handle]); // eslint-disable-line react-hooks/exhaustive-deps

  const claimChat = useCallback(async () => {
    if (!account) return;
    try {
      const mine = await loadKeys(account.id);
      await api.friendsPublishKey(mine.publicKey);
      setAccount((a) => (a ? { ...a, key: mine.publicKey } : a));
    } catch (e) { handle(e); }
  }, [account, handle]);

  const recovered = useCallback(async () => {
    claim.current = true;
    setError(null);
    setAccount(await api.friendsAccount());
  }, []);

  const signIn = useCallback(async (username: string, password: string, create: boolean) => {
    if (create) await api.friendsRegister(username, password);
    else await api.friendsLogin(username, password);
    claim.current = true;
    setError(null);
    setAccount(await api.friendsAccount());
  }, []);

  const signOut = useCallback(async () => {
    await api.friendsLogout();
    setAccount(null); setState(null); setError(null);
  }, []);

  const setPrivacy = useCallback(async (showActivity: boolean, appearOffline: boolean) => {
    setAccount((a) => (a ? { ...a, showActivity, appearOffline } : a));
    try { await api.friendsSetPrivacy(showActivity, appearOffline); }
    catch (e) { handle(e); setAccount(await api.friendsAccount().catch(() => null)); }
  }, [handle]);

  const setActivity = useCallback((text: string | null) => { activity.current = text; beat(); }, [beat]);

  return (
    <FriendsContext.Provider value={{ configured, account, state, error, loading, pending: state?.incoming.length ?? 0, unread: state?.friends.reduce((n, f) => n + f.unread, 0) ?? 0, reconnect, keys, claimChat, recovered, refresh, signIn, signOut, setPrivacy, setActivity }}>
      {children}
    </FriendsContext.Provider>
  );
}
