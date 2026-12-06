import { useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useSettings } from "../core/settings";
import { useT } from "../core/i18n";
import { BRAND } from "../core/brand";
import { TERMS_VERSION } from "../legal/legal";
import { LegalDialog, type LegalKind } from "./LegalDialog";
import { Logo } from "./Logo";

/** Shown on first launch (and whenever the legal texts change) until the terms are accepted. */
export function TermsGate() {
  const t = useT();
  const { settings, update } = useSettings();
  const [agreed, setAgreed] = useState(false);
  const [viewing, setViewing] = useState<LegalKind | null>(null);

  if (!settings || settings.termsAccepted === TERMS_VERSION) return null;

  return (
    <>
      <div className="modal-backdrop gate">
        <div className="modal" role="dialog" aria-label={t("legal.welcome", { name: BRAND.name })}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 12 }}><Logo height={56} /></div>
          <div className="row-title" style={{ textAlign: "center", fontSize: 18 }}>{t("legal.welcome", { name: BRAND.name })}</div>
          <p className="muted" style={{ textAlign: "center" }}>{t("legal.intro")}</p>
          <label className="check-row">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>
              {t("legal.agreePrefix")}{" "}
              <button className="link-btn" onClick={() => setViewing("terms")}>{t("legal.terms")}</button>{" "}
              {t("legal.and")}{" "}
              <button className="link-btn" onClick={() => setViewing("privacy")}>{t("legal.privacy")}</button>.
            </span>
          </label>
          <div className="modal-actions">
            <button className="btn primary" disabled={!agreed} onClick={() => update({ termsAccepted: TERMS_VERSION })}>{t("legal.accept")}</button>
            <button className="btn" onClick={() => getCurrentWindow().close()}>{t("legal.decline")}</button>
          </div>
        </div>
      </div>
      {viewing && <LegalDialog kind={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
