import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, FolderOpen, Trash2, X } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api, errorMessage, type Screenshot } from "../core/api";
import { useT } from "../core/i18n";

const dateTime = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
const src = (s: Screenshot) => convertFileSrc(s.path);
const key = (s: Screenshot) => `${s.instanceId}/${s.filename}`;

/** Pictures taken in game (F2), from every instance, newest first. */
export function Screenshots() {
  const t = useT();
  const [all, setAll] = useState<Screenshot[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [instanceId, setInstanceId] = useState("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const refresh = useCallback(async () => {
    try { setAll(await api.listScreenshots()); setError(null); }
    catch (e) { setError(errorMessage(e)); }
    finally { setLoaded(true); }
  }, []);

  // Load on open, and again whenever the launcher regains focus (after a play session).
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const instances = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of all) seen.set(s.instanceId, s.instanceName);
    return [...seen.entries()];
  }, [all]);

  // If the chosen instance no longer has pictures, go back to showing all of them.
  useEffect(() => { if (instanceId !== "all" && !instances.some(([id]) => id === instanceId)) setInstanceId("all"); }, [instances, instanceId]);

  const shown = useMemo(() => (instanceId === "all" ? all : all.filter((s) => s.instanceId === instanceId)), [all, instanceId]);
  const index = openKey ? shown.findIndex((s) => key(s) === openKey) : -1;
  const current = index >= 0 ? shown[index] : null;

  const step = useCallback((d: number) => {
    if (shown.length === 0 || index < 0) return;
    setOpenKey(key(shown[(index + d + shown.length) % shown.length]));
    setConfirming(false);
  }, [shown, index]);

  const close = () => { setOpenKey(null); setConfirming(false); };

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, step]);

  const remove = async (s: Screenshot) => {
    if (!confirming) { setConfirming(true); return; }
    try {
      await api.deleteScreenshot(s.instanceId, s.filename);
      const next = shown.length > 1 ? shown[index + 1 < shown.length ? index + 1 : index - 1] : null;
      setOpenKey(next ? key(next) : null);
      setConfirming(false);
      await refresh();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <>
      <h1 className="page-title">{t("screenshots.title")}</h1>
      {instances.length > 1 && (
        <div className="create-row">
          <select className="select" value={instanceId} onChange={(e) => setInstanceId(e.target.value)} aria-label={t("screenshots.filter")}>
            <option value="all">{t("screenshots.allInstances")}</option>
            {instances.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {loaded && shown.length === 0 ? (
        <p className="muted">{t("screenshots.empty")}</p>
      ) : (
        <div className="shot-grid">
          {shown.map((s) => (
            <button key={key(s)} className="shot" onClick={() => setOpenKey(key(s))}>
              <img src={src(s)} alt="" loading="lazy" decoding="async" />
              <span className="shot-meta">
                <span className="shot-name">{s.instanceName}</span>
                <span className="muted">{dateTime.format(new Date(s.modified * 1000))}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {current && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="lightbox" role="dialog" aria-label={current.filename}>
            <div className="lightbox-stage">
              {shown.length > 1 && <button className="icon-btn lightbox-nav" aria-label={t("screenshots.previous")} onClick={() => step(-1)}><ChevronLeft size={22} /></button>}
              <img src={src(current)} alt="" />
              {shown.length > 1 && <button className="icon-btn lightbox-nav" aria-label={t("screenshots.next")} onClick={() => step(1)}><ChevronRight size={22} /></button>}
            </div>
            <div className="lightbox-bar">
              <div>
                <div className="row-title">{current.instanceName}</div>
                <div className="muted">{dateTime.format(new Date(current.modified * 1000))} · {current.filename}</div>
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => api.openScreenshotsFolder(current.instanceId).catch((e) => setError(errorMessage(e)))}>
                  <FolderOpen size={14} /> {t("screenshots.openFolder")}
                </button>
                <button className="btn small danger" onClick={() => remove(current)} onBlur={() => setConfirming(false)}>
                  <Trash2 size={14} /> {confirming ? t("common.confirmDelete") : t("common.delete")}
                </button>
                <button className="icon-btn" aria-label={t("common.close")} onClick={close}><X size={16} /></button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
