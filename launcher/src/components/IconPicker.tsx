import { useRef, useState } from "react";
import { ImagePlus, RotateCcw, X } from "lucide-react";
import { api, errorMessage, type Instance } from "../core/api";
import { INSTANCE_ICONS } from "../core/instanceIcons";
import { useT } from "../core/i18n";
import { InstanceIcon } from "./InstanceIcon";

/** Crop an image to a centered square and re-encode it as a small PNG (returns base64 without the prefix). */
async function toSquarePng(file: File, size: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("bad image"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL("image/png").split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function IconPicker({ instance, onClose, onSaved }: { instance: Instance; onClose: () => void; onSaved: (i: Instance) => void }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = async (preset: string | null, png: string | null) => {
    setBusy(true);
    try { onSaved(await api.setInstanceIcon(instance.id, preset, png)); onClose(); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.type !== "image/png" && file.type !== "image/jpeg") { setError(t("icons.badType")); return; }
    try { await save(null, await toSquarePng(file, 128)); }
    catch { setError(t("icons.unreadable")); }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-label={t("icons.title")}>
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <InstanceIcon instance={instance} size={44} />
            <div>
              <div className="row-title">{instance.name}</div>
              <div className="muted" style={{ fontSize: 13 }}>{t("icons.title")}</div>
            </div>
          </div>
          <button className="icon-btn" aria-label={t("common.close")} onClick={onClose}><X size={16} /></button>
        </div>

        <div className="icon-grid">
          {INSTANCE_ICONS.map(({ id, icon: Icon }) => (
            <button key={id} className={`icon-tile${!instance.customIcon && (instance.icon ?? "cube") === id ? " active" : ""}`}
                    disabled={busy} aria-label={id} onClick={() => save(id, null)}>
              <Icon size={22} />
            </button>
          ))}
        </div>

        <div className="modal-actions">
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}><ImagePlus size={16} /> {t("icons.upload")}</button>
          <button className="btn" disabled={busy} onClick={() => save(null, null)}><RotateCcw size={16} /> {t("common.reset")}</button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden
                 onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        {error && <p className="error" style={{ margin: "12px 0 0" }}>{error}</p>}
      </div>
    </div>
  );
}
