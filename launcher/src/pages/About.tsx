import { useEffect, useState } from "react";
import { LegalDialog, type LegalKind } from "../components/LegalDialog";
import { api, type AppInfo } from "../core/api";
import { Logo } from "../components/Logo";
import { useT } from "../core/i18n";
import { useUpdater } from "../core/updater";

export function About() {
  const t = useT();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [legal, setLegal] = useState<LegalKind | null>(null);
  const up = useUpdater();
  useEffect(() => { api.getAppInfo().then(setInfo).catch(() => {}); }, []);

  return (
    <>
      <h1 className="page-title">{t("about.title")}</h1>
      <div className="card stack" style={{ alignItems: "flex-start" }}>
        <Logo height={72} />
        <div>
          <div className="row-title">{info?.name ?? "Seraph Client"}</div>
          <div className="muted">{t("about.version", { version: info?.version ?? "…" })}</div>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <button className="btn small" disabled={up.status === "checking" || up.status === "downloading"} onClick={up.checkNow}>
            {up.status === "checking" ? t("updater.checking") : t("updater.check")}
          </button>
          {up.status === "uptodate" && <span className="muted">{t("updater.upToDate")}</span>}
          {up.status === "notconfigured" && <span className="muted">{t("updater.notConfigured")}</span>}
          {up.status === "available" && <span className="muted">{t("updater.available", { version: up.version })}</span>}
          {up.status === "error" && <span className="error">{up.error}</span>}
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 13, maxWidth: 520 }}>{t("about.disclaimer")}</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn small" onClick={() => setLegal("terms")}>{t("legal.terms")}</button>
          <button className="btn small" onClick={() => setLegal("privacy")}>{t("legal.privacy")}</button>
        </div>
        {info && <div className="muted">{t("about.dataFolder")} <span style={{ userSelect: "text" }}>{info.dataDir}</span></div>}
      </div>
      {legal && <LegalDialog kind={legal} onClose={() => setLegal(null)} />}
    </>
  );
}
