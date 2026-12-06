import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useAccounts } from "../core/accounts";
import { useT } from "../core/i18n";
import { PlayerHead } from "./PlayerHead";

export function AccountMenu({ hidden = false }: { hidden?: boolean }) {
  const { accounts, active, busy, error, login, cancelLogin, setActive, remove } = useAccounts();
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { if (hidden) setOpen(false); }, [hidden]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className={`account${hidden ? " hidden" : ""}`} ref={ref}>
      <button className="account-chip" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <PlayerHead skinUrl={active?.skinUrl} size={32} />
        <span className="account-name">{active?.username ?? t("account.signIn")}</span>
        <ChevronDown size={16} className={`chev${open ? " open" : ""}`} />
      </button>

      {open && (
        <div className="account-panel" role="menu">
          {accounts.length > 0 && (
            <div className="account-list">
              {accounts.map((a) => (
                <div className="account-row" key={a.id}>
                  <button className="account-pick" onClick={() => setActive(a.id)}>
                    <PlayerHead skinUrl={a.skinUrl} size={28} />
                    <span>{a.username}</span>
                    {active?.id === a.id && <Check size={16} className="account-check" />}
                  </button>
                  <button className="icon-btn" aria-label={`Remove ${a.username}`} title={t("account.remove")} onClick={() => remove(a.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {busy ? (
            <div className="account-wait">
              <p className="muted" style={{ margin: "0 0 10px" }}>{t("account.finish")}</p>
              <button className="btn small" onClick={cancelLogin}>{t("common.cancel")}</button>
            </div>
          ) : (
            <button className="btn account-add" onClick={login}><Plus size={16} /> {t("account.add")}</button>
          )}
          {error && <p className="error" style={{ margin: "10px 0 0" }}>{error}</p>}
        </div>
      )}
    </div>
  );
}
