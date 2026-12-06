import { useCallback, useEffect, useState } from "react";
import { Copy, Pencil, Plus, Settings as SettingsIcon, Share2, Trash2, X } from "lucide-react";
import { save as saveFile } from "@tauri-apps/plugin-dialog";
import { api, errorMessage, type Instance, type SupportedVersion } from "../core/api";
import { useNav } from "../core/nav";
import { useModUpdates } from "../core/modUpdates";
import { useT } from "../core/i18n";
import { InstanceIcon } from "../components/InstanceIcon";
import { IconPicker } from "../components/IconPicker";
import { InstanceMods } from "./InstanceMods";

export function Instances() {
  const { params } = useNav();
  const t = useT();
  const { counts: updateCounts } = useModUpdates();
  const [instances, setInstances] = useState<Instance[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [versions, setVersions] = useState<SupportedVersion[]>([]);
  const [name, setName] = useState("");
  const [version, setVersion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [selected, setSelected] = useState<Instance | null>(null);
  const [editingIcon, setEditingIcon] = useState<Instance | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try { setInstances((await api.listInstances()).instances); setLoaded(true); }
    catch (e) { setError(errorMessage(e)); }
  }, []);

  useEffect(() => {
    refresh();
    api.listVersions().then((v) => { setVersions(v); setVersion(v[0]?.id ?? ""); }).catch(() => {});
  }, [refresh]);

  const open = useCallback((i: Instance) => {
    setSelected(i);
    api.touchInstance(i.id).catch(() => {});
  }, []);

  // Opened from Home (e.g. a "Recent instances" card).
  useEffect(() => {
    if (!loaded || !params.instanceId) return;
    const target = instances.find((i) => i.id === params.instanceId);
    if (target) open(target);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, params.instanceId]);

  const openCreate = () => { setName(""); setVersion((v) => v || versions[0]?.id || ""); setError(null); setCreating(true); };
  const closeCreate = () => { setCreating(false); setError(null); };

  const create = async () => {
    if (!name.trim()) return;
    try {
      await api.createInstance(name, version);
      setName(""); setError(null); setCreating(false);
      await refresh();
    } catch (e) { setError(errorMessage(e)); }
  };

  useEffect(() => {
    if (!creating) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeCreate(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [creating]);

  const remove = async (id: string) => {
    if (confirming !== id) { setConfirming(id); return; }
    try { await api.deleteInstance(id); setConfirming(null); setError(null); await refresh(); }
    catch (e) { setError(errorMessage(e)); }
  };

  const duplicate = async (i: Instance) => {
    try { setError(null); setNote(null); await api.duplicateInstance(i.id); await refresh(); }
    catch (e) { setError(errorMessage(e)); }
  };

  const exportPack = async (i: Instance) => {
    try {
      const path = await saveFile({ defaultPath: `${i.name}.mrpack`, filters: [{ name: "Modrinth modpack", extensions: ["mrpack"] }] });
      if (!path) return;
      setError(null); setNote(null);
      await api.exportInstance(i.id, path);
      setNote(`${t("instances.exported")}: ${i.name}`);
    } catch (e) { setError(errorMessage(e)); }
  };

  const replaceInstance = (updated: Instance) =>
    setInstances((list) => list.map((i) => (i.id === updated.id ? updated : i)));

  if (selected) return <InstanceMods instance={selected} onBack={() => setSelected(null)} onInstancesChanged={refresh} />;

  return (
    <>
      <h1 className="page-title">{t("nav.instances")}</h1>
      <div className="create-row">
        <button className="btn primary" onClick={openCreate}><Plus size={16} /> {t("common.create")}</button>
      </div>
      {error && !creating && <p className="error">{error}</p>}
      {note && <p className="muted">{note}</p>}
      {loaded && instances.length === 0 ? (
        <p className="muted">{t("instances.empty")}</p>
      ) : (
        <div className="list">
          {instances.map((i) => (
            <div className="row" key={i.id}>
              <div className="mod-main">
                <button className="icon-edit" onClick={() => setEditingIcon(i)} aria-label={t("instances.changeIconFor", { name: i.name })} title={t("instances.changeIcon")}>
                  <InstanceIcon instance={i} size={52} />
                  <span className="icon-edit-hint"><Pencil size={14} /></span>
                </button>
                <div>
                  <div className="row-title">{i.name}{(updateCounts[i.id] ?? 0) > 0 && <> <span className="badge update">{t("modUpdates.badge", { count: updateCounts[i.id] })}</span></>}</div>
                  <div className="muted">{t("common.minecraftFabric", { version: i.version })}</div>
                </div>
              </div>
              <div className="row-actions">
                <button className="btn small icon-only" onClick={() => open(i)} aria-label={t("instances.manage")} title={t("instances.manage")}><SettingsIcon size={14} /></button>
                <button className="btn small icon-only" onClick={() => duplicate(i)} aria-label={t("instances.duplicate")} title={t("instances.duplicate")}><Copy size={14} /></button>
                <button className="btn small icon-only" onClick={() => exportPack(i)} aria-label={t("instances.export")} title={t("instances.export")}><Share2 size={14} /></button>
                <button className="btn small danger" onClick={() => remove(i.id)} onBlur={() => setConfirming(null)}>
                  <Trash2 size={14} /> {confirming === i.id ? t("common.confirmDelete") : t("common.delete")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {creating && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeCreate(); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={t("instances.createTitle")}>
            <div className="modal-head">
              <h2 className="section" style={{ margin: 0 }}>{t("instances.createTitle")}</h2>
              <button className="icon-btn" onClick={closeCreate} aria-label={t("common.cancel")}><X size={16} /></button>
            </div>
            <div className="create-form">
              <label className="form-label">{t("instances.nameLabel")}
                <input className="field" autoFocus placeholder={t("instances.namePlaceholder")} value={name} maxLength={32}
                       onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
              </label>
              <label className="form-label">{t("common.minecraftVersion")}
                <select className="select" value={version} onChange={(e) => setVersion(e.target.value)}>
                  {versions.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}
                </select>
              </label>
            </div>
            {error && <p className="error">{error}</p>}
            <div className="create-actions">
              <button className="btn" onClick={closeCreate}>{t("common.cancel")}</button>
              <button className="btn primary" onClick={create} disabled={!name.trim()}><Plus size={16} /> {t("common.create")}</button>
            </div>
          </div>
        </div>
      )}
      {editingIcon && (
        <IconPicker instance={editingIcon} onClose={() => setEditingIcon(null)} onSaved={replaceInstance} />
      )}
    </>
  );
}
