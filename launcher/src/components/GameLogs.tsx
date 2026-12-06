import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, type GameLog, type Instance } from "../core/api";
import { useT } from "../core/i18n";

const DEFAULT_DAYS = 3;
const DAYS = [1, 2, 3, 4, 5, 6, 7];

/** The game's live log for one instance, plus how long old logs are kept (1 to 7 days). */
export function GameLogs({ instance, onSaved }: { instance: Instance; onSaved: (i: Instance) => void }) {
  const t = useT();
  const [log, setLog] = useState<GameLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const boxRef = useRef<HTMLPreElement>(null);
  const stickToEnd = useRef(true);

  const days = instance.settings.logRetentionDays ?? DEFAULT_DAYS;

  const load = useCallback(async () => {
    try { setLog(await api.readGameLog(instance.id)); setError(null); }
    catch (e) { setError(errorMessage(e)); }
  }, [instance.id]);

  // Follow the log while this card is on screen: the game writes to it as it runs.
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 2000);
    return () => clearInterval(timer);
  }, [load]);

  // Keep the newest line in view unless the user scrolled up to read.
  useEffect(() => {
    const el = boxRef.current;
    if (el && stickToEnd.current) el.scrollTop = el.scrollHeight;
  }, [log?.text]);

  const setRetention = async (value: number) => {
    try {
      onSaved(await api.updateInstanceSettings(instance.id, { ...instance.settings, logRetentionDays: value }));
      setError(null);
    } catch (e) { setError(errorMessage(e)); }
  };

  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); setError(null); } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <div className="card">
      <h2 className="section">{t("logs.title")}</h2>
      <p className="muted" style={{ marginTop: 0 }}>{t("logs.help")}</p>

      <div className="setting">
        <div className="setting-label">{t("logs.keep")}</div>
        <div className="setting-control">
          <select className="select" value={days} onChange={(e) => setRetention(Number(e.target.value))} aria-label={t("logs.keep")}>
            {DAYS.map((d) => <option key={d} value={d}>{d === 1 ? t("logs.day") : t("logs.days", { count: d })}</option>)}
          </select>
        </div>
      </div>

      <pre ref={boxRef} className="log-box"
           onScroll={(e) => { const el = e.currentTarget; stickToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
        {log?.exists ? log.text : t("logs.empty")}
      </pre>

      <div className="row-actions" style={{ justifyContent: "flex-start", marginTop: 12 }}>
        <button className="btn small" disabled={!log?.exists}
                onClick={() => run(async () => { await navigator.clipboard.writeText(log?.text ?? ""); setCopied(true); setTimeout(() => setCopied(false), 2000); })}>
          {copied ? t("logs.copied") : t("logs.copy")}
        </button>
        <button className="btn small" onClick={() => run(() => api.openGameLogsFolder(instance.id))}>{t("logs.openFolder")}</button>
        <button className="btn small danger" disabled={!log?.exists} onClick={() => run(async () => { await api.clearGameLogs(instance.id); await load(); })}>{t("logs.clear")}</button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
