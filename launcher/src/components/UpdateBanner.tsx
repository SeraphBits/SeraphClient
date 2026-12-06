import { Download, RotateCw } from "lucide-react";
import { useUpdater } from "../core/updater";
import { useT } from "../core/i18n";

/** Appears at the top of the launcher only when there is something to do about an update. */
export function UpdateBanner() {
  const t = useT();
  const { status, version, progress, install, restart } = useUpdater();
  if (status !== "available" && status !== "downloading" && status !== "ready") return null;
  return (
    <div className="update-banner" role="status">
      {status === "available" && (<>
        <span>{t("updater.available", { version })}</span>
        <button className="btn small primary" onClick={install}><Download size={14} /> {t("updater.install")}</button>
      </>)}
      {status === "downloading" && (<>
        <span>{t("updater.downloading", { percent: progress })}</span>
        <div className="ach-bar" style={{ width: 160 }}><div style={{ width: `${progress}%` }} /></div>
      </>)}
      {status === "ready" && (<>
        <span>{t("updater.ready")}</span>
        <button className="btn small primary" onClick={restart}><RotateCw size={14} /> {t("updater.restart")}</button>
      </>)}
    </div>
  );
}
