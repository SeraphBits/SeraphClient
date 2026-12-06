import { useEffect, useState } from "react";
import { Ban, Check, Eye, EyeOff, Flag, LogOut, MessageCircle, RefreshCw, User, UserPlus, X } from "lucide-react";
import { api, errorMessage, type FriendPerson } from "../core/api";
import { FriendChat } from "../components/FriendChat";
import { ReportDialog } from "../components/ReportDialog";
import { ForgotPassword, RecoveryEmail } from "../components/FriendRecovery";
import { maskText } from "../core/filter";
import { useFriends } from "../core/friends";
import { useAccounts } from "../core/accounts";
import { useT } from "../core/i18n";

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Friends() {
  const t = useT();
  const { active } = useAccounts();
  const { configured, account, state, error, loading, refresh, reconnect, setPrivacy } = useFriends();
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const [chat, setChat] = useState<FriendPerson | null>(null);
  const [reporting, setReporting] = useState<FriendPerson | null>(null);
  const [blocking, setBlocking] = useState<FriendPerson | null>(null);

  useEffect(() => {
    setChat(null); setReporting(null); setBlocking(null); setMsg(null);
    if (account) void refresh();
  }, [account?.username]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); setMsg(null); await refresh(); }
    catch (e) { setMsg({ text: errorMessage(e), bad: true }); }
    setBusy(false);
  };

  const add = () => act(async () => {
    const res = await api.friendsRequest(name);
    setName("");
    setMsg({ text: res.accepted ? t("friends.nowFriends") : t("friends.requestSent"), bad: false });
  });

  if (!configured) {
    return (
      <>
        <h1 className="page-title">{t("nav.friends")}</h1>
        <div className="card"><p className="muted" style={{ margin: 0 }}>{t("friends.notConfigured")}</p></div>
      </>
    );
  }
  if (account === undefined) {
    return (
      <>
        <h1 className="page-title">{t("nav.friends")}</h1>
        {error ? (
          <div className="card"><p className="error">{error}</p><button className="btn small" onClick={reconnect}><RefreshCw size={14} /> {t("friends.retry")}</button></div>
        ) : <p className="muted">{t("common.loading")}</p>}
      </>
    );
  }
  if (account === null) return <FriendsAuth suggestion={active?.username ?? ""} />;

  const online = state?.friends.filter((f) => f.online) ?? [];
  const offline = state?.friends.filter((f) => !f.online) ?? [];

  const block = (p: FriendPerson) => {
    setBlocking(null); setChat(null);
    void act(() => api.friendsBlock(p.uuid, true));
  };

  const dialogs = (
    <>
      {reporting && (
        <ReportDialog person={reporting} onClose={() => setReporting(null)} onDone={(blocked) => {
          setReporting(null);
          if (blocked) setChat(null);
          setMsg({ text: t("friends.reportDone"), bad: false });
          void refresh();
        }} />
      )}
      {blocking && (
        <div className="card">
          <p style={{ marginTop: 0 }}>{t("friends.blockConfirm", { name: blocking.name })}</p>
          <div className="row-actions">
            <button className="btn small danger" disabled={busy} onClick={() => block(blocking)}>{t("friends.block")}</button>
            <button className="btn small" onClick={() => setBlocking(null)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
    </>
  );

  if (chat) {
    return (
      <>
        {dialogs}
        {msg && <p className={msg.bad ? "error" : "muted"}>{msg.text}</p>}
        <FriendChat key={chat.uuid} friend={state?.friends.find((f) => f.uuid === chat.uuid) ?? { ...chat, online: false, activity: "", unread: 0, key: null }} onBack={() => { setChat(null); setBlocking(null); setMsg(null); void refresh(); }}
          onReport={() => setReporting(chat)} onBlock={() => setBlocking(chat)} />
      </>
    );
  }

  return (
    <>
      {dialogs}
      <div className="section-head">
        <h1 className="page-title" style={{ margin: 0 }}>{t("nav.friends")}</h1>
        <button className="btn small" disabled={loading} onClick={() => void refresh()}><RefreshCw size={14} /> {t("servers.refresh")}</button>
      </div>

      <div className="card server-form">
        <input className="field" placeholder={t("friends.addPlaceholder")} maxLength={16} value={name}
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) void add(); }} />
        <button className="btn small primary" disabled={busy || !name.trim()} onClick={() => void add()}><UserPlus size={14} /> {t("friends.add")}</button>
      </div>
      {msg && <p className={msg.bad ? "error" : "muted"}>{msg.text}</p>}
      {error && <p className="error">{error}</p>}

      {state && state.incoming.length > 0 && (
        <>
          <h2 className="section">{t("friends.requests")}</h2>
          <div className="list">
            {state.incoming.map((p) => (
              <div className="row" key={p.uuid}>
                <div className="mod-main"><div className="mod-icon server-fallback"><User size={20} /></div><div className="row-title">{maskText(p.name)}</div></div>
                <div className="row-actions">
                  <button className="btn small primary" disabled={busy} onClick={() => void act(() => api.friendsRespond("accept", p.uuid))}><Check size={14} /> {t("friends.accept")}</button>
                  <button className="btn small" disabled={busy} onClick={() => void act(() => api.friendsRespond("remove", p.uuid))}><X size={14} /> {t("friends.decline")}</button>
                  {safetyButtons(p)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section">{t("friends.online", { count: online.length })}</h2>
      {online.length === 0 && <p className="muted">{state ? t("friends.noneOnline") : t("common.loading")}</p>}
      <div className="list">
        {online.map((f) => (
          <div className="row" key={f.uuid}>
            <div className="mod-main">
              <div className="mod-icon server-fallback friend-online"><User size={20} /></div>
              <div className="mod-info">
                <div className="row-title">{maskText(f.name)}</div>
                <div className="muted server-motd">{maskText(f.activity) || t("friends.onlineNoActivity")}</div>
              </div>
            </div>
            <div className="row-actions">{chatButton(f)}{safetyButtons(f)}{removeButton(f.uuid)}</div>
          </div>
        ))}
      </div>

      {offline.length > 0 && (
        <>
          <h2 className="section">{t("friends.offline", { count: offline.length })}</h2>
          <div className="list">
            {offline.map((f) => (
              <div className="row friend-offline" key={f.uuid}>
                <div className="mod-main"><div className="mod-icon server-fallback"><User size={20} /></div><div className="row-title">{maskText(f.name)}</div></div>
                <div className="row-actions">{chatButton(f)}{safetyButtons(f)}{removeButton(f.uuid)}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {state && state.outgoing.length > 0 && (
        <>
          <h2 className="section">{t("friends.sent")}</h2>
          <div className="list">
            {state.outgoing.map((p) => (
              <div className="row" key={p.uuid}>
                <div className="mod-main"><div className="mod-icon server-fallback"><User size={20} /></div><div className="row-title">{maskText(p.name)}</div></div>
                <div className="row-actions"><button className="btn small" disabled={busy} onClick={() => void act(() => api.friendsRespond("remove", p.uuid))}>{t("common.cancel")}</button></div>
              </div>
            ))}
          </div>
        </>
      )}

      {state && state.blocked.length > 0 && (
        <>
          <h2 className="section">{t("friends.blocked")}</h2>
          <div className="list">
            {state.blocked.map((p) => (
              <div className="row" key={p.uuid}>
                <div className="mod-main"><div className="mod-icon server-fallback"><Ban size={20} /></div><div className="row-title">{maskText(p.name)}</div></div>
                <div className="row-actions">
                  <button className="btn small" onClick={() => setReporting(p)}><Flag size={14} /> {t("friends.report")}</button>
                  <button className="btn small" disabled={busy} onClick={() => void act(() => api.friendsBlock(p.uuid, false))}>{t("friends.unblock")}</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section">{t("friends.privacyTitle")}</h2>
      <div className="card">
        <div className="setting">
          <div><div className="setting-label">{t("friends.showActivity")}</div><div className="setting-help">{t("friends.showActivityHelp")}</div></div>
          <div className="setting-control"><Switch checked={account.showActivity} label={t("friends.showActivity")} onChange={(v) => void setPrivacy(v, account.appearOffline)} /></div>
        </div>
        <div className="setting">
          <div><div className="setting-label">{account.appearOffline ? <EyeOff size={14} /> : <Eye size={14} />} {t("friends.appearOffline")}</div><div className="setting-help">{t("friends.appearOfflineHelp")}</div></div>
          <div className="setting-control"><Switch checked={account.appearOffline} label={t("friends.appearOffline")} onChange={(v) => void setPrivacy(account.showActivity, v)} /></div>
        </div>
      </div>

      <RecoveryEmail account={account} />

      <AccountCard username={account.username} />
    </>
  );

  function chatButton(f: FriendPerson & { unread: number }) {
    return (
      <button className="btn small primary" onClick={() => { setMsg(null); setChat(f); }}>
        <MessageCircle size={14} /> {t("friends.chat")} {f.unread > 0 && <span className="nav-badge">{f.unread}</span>}
      </button>
    );
  }

  function safetyButtons(p: FriendPerson) {
    return (
      <>
        <button className="icon-btn" title={t("friends.report")} aria-label={t("friends.report")} onClick={() => setReporting(p)}><Flag size={15} /></button>
        <button className="icon-btn" title={t("friends.block")} aria-label={t("friends.block")} onClick={() => { setBlocking(p); document.querySelector(".content")?.scrollTo({ top: 0 }); }}><Ban size={15} /></button>
      </>
    );
  }

  function removeButton(uuid: string) {
    return confirming === uuid ? (
      <button className="btn small danger" disabled={busy} onClick={() => { setConfirming(null); void act(() => api.friendsRespond("remove", uuid)); }}>{t("common.confirmDelete")}</button>
    ) : (
      <button className="icon-btn" aria-label={t("common.remove")} onClick={() => setConfirming(uuid)}><X size={15} /></button>
    );
  }
}

function FriendsAuth({ suggestion }: { suggestion: string }) {
  const t = useT();
  const { signIn } = useFriends();
  const [create, setCreate] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (create && password !== again) { setError(t("friends.passwordsDiffer")); return; }
    setBusy(true);
    try { await signIn(username, password, create); }
    catch (e) { setError(errorMessage(e)); }
    setBusy(false);
  };

  if (forgot) return <ForgotPassword onBack={() => setForgot(false)} />;

  return (
    <>
      <h1 className="page-title">{t("nav.friends")}</h1>
      <div className="card friends-auth">
        <div className="segmented" role="tablist">
          <button className={`seg-btn${!create ? " active" : ""}`} onClick={() => { setCreate(false); setError(null); }}>{t("friends.signInTab")}</button>
          <button className={`seg-btn${create ? " active" : ""}`} onClick={() => { setCreate(true); setError(null); if (!username) setUsername(suggestion); }}>{t("friends.createTab")}</button>
        </div>
        <p className="muted" style={{ margin: 0 }}>{create ? t("friends.createHelp") : t("friends.signInHelp")}</p>
        <input className="field" placeholder={t("friends.username")} maxLength={16} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        <input className="field" type="password" placeholder={t("friends.password")} autoComplete={create ? "new-password" : "current-password"} value={password}
          onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !create) void submit(); }} />
        {create && <input className="field" type="password" placeholder={t("friends.passwordAgain")} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}
        {error && <p className="error" style={{ margin: 0 }}>{error}</p>}
        <button className="btn primary" disabled={busy || !username.trim() || !password} onClick={() => void submit()}>
          {busy ? t("common.loading") : create ? t("friends.createAccount") : t("friends.signInButton")}
        </button>
        {create && <p className="muted" style={{ margin: 0, fontSize: 12 }}>{t("friends.noRecovery")}</p>}
        {!create && <button className="btn small" onClick={() => setForgot(true)}>{t("friends.forgot")}</button>}
      </div>
    </>
  );
}

function AccountCard({ username }: { username: string }) {
  const t = useT();
  const { signOut } = useFriends();
  const [mode, setMode] = useState<"none" | "password" | "delete">("none");
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const run = async (fn: () => Promise<void>, done: string | null) => {
    setBusy(true);
    try { await fn(); setNote(done ? { text: done, bad: false } : null); setMode("none"); setOldPw(""); setNewPw(""); }
    catch (e) { setNote({ text: errorMessage(e), bad: true }); }
    setBusy(false);
  };

  return (
    <>
      <h2 className="section">{t("friends.account")}</h2>
      <div className="card stack">
        <div className="section-head" style={{ margin: 0 }}>
          <div><div className="row-title">{username}</div><div className="muted">{t("friends.accountHelp")}</div></div>
          <button className="btn small" onClick={() => void signOut()}><LogOut size={14} /> {t("friends.signOut")}</button>
        </div>
        <div className="row-actions">
          <button className="btn small" onClick={() => { setMode(mode === "password" ? "none" : "password"); setNote(null); }}>{t("friends.changePassword")}</button>
          <button className="btn small danger" onClick={() => { setMode(mode === "delete" ? "none" : "delete"); setNote(null); }}>{t("friends.deleteAccount")}</button>
        </div>
        {mode === "password" && (
          <div className="server-form" style={{ margin: 0 }}>
            <input className="field" type="password" placeholder={t("friends.currentPassword")} autoComplete="current-password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} />
            <input className="field" type="password" placeholder={t("friends.newPassword")} autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            <button className="btn small primary" disabled={busy || !oldPw || !newPw} onClick={() => void run(() => api.friendsChangePassword(oldPw, newPw), t("friends.passwordChanged"))}>{t("friends.save")}</button>
          </div>
        )}
        {mode === "delete" && (
          <div className="server-form" style={{ margin: 0 }}>
            <p className="muted" style={{ margin: 0, flexBasis: "100%" }}>{t("friends.deleteWarning")}</p>
            <input className="field" type="password" placeholder={t("friends.password")} autoComplete="current-password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} />
            <button className="btn small danger" disabled={busy || !oldPw} onClick={() => void run(async () => { await api.friendsDeleteAccount(oldPw); await signOut(); }, null)}>{t("friends.deleteConfirm")}</button>
          </div>
        )}
        {note && <p className={note.bad ? "error" : "muted"} style={{ margin: 0 }}>{note.text}</p>}
      </div>
    </>
  );
}
