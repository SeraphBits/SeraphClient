import { useState } from "react";
import { api, errorMessage, type FriendAccount } from "../core/api";
import { useFriends } from "../core/friends";
import { useT } from "../core/i18n";

/** "Forgot password": ask for a code by email, then set a new password with it. */
export function ForgotPassword({ onBack }: { onBack: () => void }) {
  const t = useT();
  const { recovered } = useFriends();
  const [sent, setSent] = useState(false);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(errorMessage(e)); }
    setBusy(false);
  };

  return (
    <>
      <h1 className="page-title">{t("friends.forgot")}</h1>
      <div className="card friends-auth">
        <p className="muted" style={{ margin: 0 }}>{sent ? t("friends.codeSentMaybe") : t("friends.forgotHelp")}</p>
        <input className="field" placeholder={t("friends.username")} maxLength={16} disabled={sent} value={username} onChange={(e) => setUsername(e.target.value)} />
        {!sent && <input className="field" type="email" placeholder={t("friends.email")} value={email} onChange={(e) => setEmail(e.target.value)} />}
        {sent && <input className="field" inputMode="numeric" placeholder={t("friends.code")} maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} />}
        {sent && <input className="field" type="password" autoComplete="new-password" placeholder={t("friends.newPassword")} value={password} onChange={(e) => setPassword(e.target.value)} />}
        {error && <p className="error" style={{ margin: 0 }}>{error}</p>}
        {sent ? (
          <button className="btn primary" disabled={busy || !code || !password}
            onClick={() => void run(async () => { await api.friendsRecoverFinish(username, code, password); await recovered(); })}>{t("friends.setPassword")}</button>
        ) : (
          <button className="btn primary" disabled={busy || !username.trim() || !email.trim()}
            onClick={() => void run(async () => { await api.friendsRecoverStart(username, email); setSent(true); })}>{t("friends.sendCode")}</button>
        )}
        <button className="btn small" onClick={onBack}>{t("friends.back")}</button>
      </div>
    </>
  );
}

/** Add, change or remove the recovery email of the signed-in account. */
export function RecoveryEmail({ account }: { account: FriendAccount }) {
  const t = useT();
  const { reconnect } = useFriends();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const run = async (fn: () => Promise<void>, done: string) => {
    setBusy(true);
    try { await fn(); setNote({ text: done, bad: false }); }
    catch (e) { setNote({ text: errorMessage(e), bad: true }); }
    setBusy(false);
  };

  return (
    <>
      <h2 className="section">{t("friends.emailTitle")}</h2>
      <div className="card stack">
        <p className="muted" style={{ margin: 0 }}>
          {!account.emailAvailable ? t("friends.emailOff") : account.hasEmail ? t("friends.emailSet") : t("friends.emailHelp")}
        </p>
        {(account.emailAvailable || account.hasEmail) && (
          <div className="server-form" style={{ margin: 0 }}>
            {account.emailAvailable && <input className="field" type="email" placeholder={t("friends.email")} value={email} onChange={(e) => setEmail(e.target.value)} />}
            <input className="field" type="password" autoComplete="current-password" placeholder={t("friends.currentPassword")} value={password} onChange={(e) => setPassword(e.target.value)} />
            {account.emailAvailable && (
              <button className="btn small primary" disabled={busy || !email.trim() || !password}
                onClick={() => void run(async () => { await api.friendsEmailSet(email, password); setSent(true); }, t("friends.codeSent"))}>{t("friends.sendCode")}</button>
            )}
            {account.hasEmail && (
              <button className="btn small danger" disabled={busy || !password}
                onClick={() => void run(async () => { await api.friendsEmailRemove(password); setPassword(""); reconnect(); }, t("friends.emailRemoved"))}>{t("common.remove")}</button>
            )}
          </div>
        )}
        {sent && (
          <div className="server-form" style={{ margin: 0 }}>
            <input className="field" inputMode="numeric" placeholder={t("friends.code")} maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn small primary" disabled={busy || code.trim().length !== 8}
              onClick={() => void run(async () => { await api.friendsEmailVerify(code); setSent(false); setEmail(""); setPassword(""); setCode(""); reconnect(); }, t("friends.emailSaved"))}>{t("friends.confirmCode")}</button>
          </div>
        )}
        {note && <p className={note.bad ? "error" : "muted"} style={{ margin: 0 }}>{note.text}</p>}
      </div>
    </>
  );
}
