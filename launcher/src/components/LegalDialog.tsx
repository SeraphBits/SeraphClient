import { X } from "lucide-react";
import { LAST_UPDATED, PRIVACY, TERMS } from "../legal/legal";
import { useT } from "../core/i18n";

export type LegalKind = "terms" | "privacy";

export function LegalDialog({ kind, onClose }: { kind: LegalKind; onClose: () => void }) {
  const t = useT();
  const doc = kind === "terms" ? TERMS : PRIVACY;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal wide" role="dialog" aria-label={doc.title}>
        <div className="modal-head">
          <div>
            <div className="row-title">{doc.title}</div>
            <div className="muted" style={{ fontSize: 13 }}>{t("legal.updated", { date: LAST_UPDATED })}</div>
          </div>
          <button className="icon-btn" aria-label={t("common.close")} onClick={onClose}><X size={16} /></button>
        </div>
        <div className="legal-body">
          {doc.sections.map((s) => (
            <section key={s.title}>
              <h3>{s.title}</h3>
              {s.body.map((p, i) => <p key={i}>{p}</p>)}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
