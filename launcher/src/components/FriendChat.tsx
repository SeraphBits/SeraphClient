import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Ban, Flag, Lock, Send } from "lucide-react";
import { errorMessage, api, type Friend } from "../core/api";
import { useFriends } from "../core/friends";
import { fetchMessages, type ReadMessage } from "../core/chat";
import { rememberFriendKey } from "../core/chatKeys";
import { safetyCode, seal } from "../core/e2ee";
import { maskText } from "../core/filter";
import { useT } from "../core/i18n";

const POLL_MS = 4_000;
const time = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function FriendChat({ friend, onBack, onReport, onBlock }: {
  friend: Friend; onBack: () => void; onReport: () => void; onBlock: () => void;
}) {
  const t = useT();
  const { account, keys, refresh, reconnect, claimChat } = useFriends();
  const [messages, setMessages] = useState<ReadMessage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState("");
  const [keyChanged, setKeyChanged] = useState(false);
  const lastId = useRef(0);
  const polling = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const myId = account?.id ?? "";
  const friendKey = friend.key;
  const ready = !!keys && !!friendKey;

  useEffect(() => {
    if (!keys || !friendKey) return;
    if (rememberFriendKey(myId, friend.uuid, friendKey).changed) setKeyChanged(true);
    void safetyCode(keys.publicKey, friendKey).then(setCode);
  }, [keys, friendKey, myId, friend.uuid]);

  const poll = useCallback(async () => {
    if (!keys || !friendKey || polling.current || document.hidden) return;
    polling.current = true;
    try {
      const fresh = await fetchMessages(keys, myId, friend.uuid, friendKey, lastId.current);
      if (fresh.length > 0) {
        lastId.current = fresh[fresh.length - 1].id;
        setMessages((old) => [...old, ...fresh.filter((m) => !old.some((o) => o.id === m.id))]);
        void refresh(); // clears the unread badge
      }
      setError(null);
    } catch (e) { setError(errorMessage(e)); }
    polling.current = false;
  }, [keys, friendKey, myId, friend.uuid, refresh]);

  useEffect(() => {
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  }, [poll]);

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending || !keys || !friendKey) return;
    setSending(true);
    try {
      await api.friendsSend(friend.uuid, await seal(keys, friendKey, myId, friend.uuid, body));
      setText(""); setError(null); await poll();
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      void refresh();
      if (message.includes("chat key")) reconnect(); // chat may have moved to another PC
    }
    setSending(false);
  };

  return (
    <>
      <div className="section-head">
        <div className="row-actions">
          <button className="btn small" onClick={onBack}><ArrowLeft size={14} /> {t("friends.back")}</button>
          <h1 className="page-title" style={{ margin: 0 }}>{maskText(friend.name)}</h1>
        </div>
        <div className="row-actions">
          <button className="btn small" onClick={onReport}><Flag size={14} /> {t("friends.report")}</button>
          <button className="btn small danger" onClick={onBlock}><Ban size={14} /> {t("friends.block")}</button>
        </div>
      </div>
      <div className="card chat">
        <div className="muted" style={{ fontSize: 12 }}><Lock size={12} /> {t("friends.encrypted")} {code && t("friends.safetyCode", { code })}</div>
        {keyChanged && <p className="warn">{t("friends.keyChanged", { name: friend.name })}</p>}
        {!keys && <div><p className="warn">{t("friends.otherPc")}</p><button className="btn small" onClick={() => void claimChat()}>{t("friends.claimChat")}</button></div>}
        {!friendKey && <p className="warn">{t("friends.noKey", { name: friend.name })}</p>}
        <div className="chat-log">
          {ready && messages.length === 0 && <p className="muted">{t("friends.chatEmpty")}</p>}
          {messages.map((m) => (
            <div key={m.id} className={`chat-msg${m.mine ? " mine" : ""}`}>
              {m.opened ? <div>{maskText(m.opened.text)}</div> : <div className="muted">{t("friends.unreadable")}</div>}
              <div className="chat-time">{time.format(m.created * 1000)}</div>
            </div>
          ))}
          <div ref={end} />
        </div>
        {error && <p className="error" style={{ margin: 0 }}>{error}</p>}
        <div className="chat-input">
          <input className="field" autoFocus maxLength={500} disabled={!ready} placeholder={t("friends.chatPlaceholder")} value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void send(); }} />
          <button className="btn primary" disabled={!ready || sending || !text.trim()} onClick={() => void send()}><Send size={15} /> {t("friends.send")}</button>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>{t("friends.chatNotice")}</p>
      </div>
    </>
  );
}
