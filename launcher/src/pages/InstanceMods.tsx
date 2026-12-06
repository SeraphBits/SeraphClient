import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Download, FilePlus, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, errorMessage, type ContentKind, type Instance, type InstalledMod, type ModHit, type ModUpdate } from "../core/api";
import { InstanceSettingsForm } from "../components/InstanceSettingsForm";
import { GameLogs } from "../components/GameLogs";
import { useT } from "../core/i18n";
import { useModUpdates } from "../core/modUpdates";
import type { MessageKey } from "../locales/en";

const compact = new Intl.NumberFormat("en", { notation: "compact" });

const KINDS: ContentKind[] = ["mod", "resourcepack", "shader", "modpack"];
const KIND_LABEL: Record<ContentKind, MessageKey> = {
  mod: "mods.kind.mod", resourcepack: "mods.kind.resourcepack", shader: "mods.kind.shader", modpack: "mods.kind.modpack",
};
const SEARCH_LABEL: Record<ContentKind, MessageKey> = {
  mod: "mods.search.mod", resourcepack: "mods.search.resourcepack", shader: "mods.search.shader", modpack: "mods.search.modpack",
};

export function InstanceMods({ instance: initial, onBack, onInstancesChanged }: { instance: Instance; onBack: () => void; onInstancesChanged: () => void }) {
  const [instance, setInstance] = useState(initial);
  const t = useT();
  const { setCount } = useModUpdates();
  const [tab, setTab] = useState<"browse" | "installed" | "settings">("browse");
  const [kind, setKind] = useState<ContentKind>("mod");
  const [note, setNote] = useState<string | null>(null);
  const [installed, setInstalled] = useState<InstalledMod[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ModHit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const [updates, setUpdates] = useState<ModUpdate[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [addNote, setAddNote] = useState<{ text: string; errors: string[] } | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const refreshInstalled = useCallback(async () => {
    try { setInstalled(await api.listInstalledMods(instance.id)); }
    catch (e) { setError(errorMessage(e)); }
  }, [instance.id]);

  const search = useCallback(async (q: string, offset: number) => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const res = await api.searchMods(instance.id, q, offset, kind);
      if (id !== requestId.current) return; // a newer search replaced this one
      setHits((prev) => (offset === 0 ? res.hits : [...prev, ...res.hits]));
      setTotal(res.total);
      setError(null);
    } catch (e) {
      if (id === requestId.current) setError(errorMessage(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [instance.id, kind]);

  useEffect(() => { refreshInstalled(); api.warmUp().catch(() => {}); }, [refreshInstalled]);
  useEffect(() => {
    const t = setTimeout(() => search(query, 0), query ? 350 : 0);
    return () => clearTimeout(t);
  }, [query, search]);

  const pickKind = (k: ContentKind) => {
    if (k === kind) return;
    setKind(k); setHits([]); setTotal(0); setNote(null);
  };

  const install = async (hit: ModHit) => {
    setBusy(hit.projectId); setNote(null);
    try {
      if (kind === "modpack") {
        const created = await api.installModpack(hit.projectId);
        setNote(t("mods.modpackAdded", { name: created.name }));
        onInstancesChanged();
      } else {
        setInstalled(await api.installMod(instance.id, hit.projectId, hit.title, hit.iconUrl, kind));
      }
      setError(null);
    }
    catch (e) { setError(errorMessage(e)); await refreshInstalled(); }
    finally { setBusy(null); }
  };

  const remove = async (projectId: string) => {
    setBusy(projectId);
    try { setInstalled(await api.removeMod(instance.id, projectId)); setError(null); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(null); }
  };

  const checkUpdates = useCallback(async () => {
    setChecking(true);
    try { setUpdates(await api.checkModUpdates(instance.id)); setError(null); }
    catch (e) { setError(errorMessage(e)); }
    finally { setChecking(false); }
  }, [instance.id]);

  // Keep the badges in the sidebar and instance list in step with what this page knows.
  useEffect(() => { if (updates) setCount(instance.id, updates.length); }, [updates, instance.id, setCount]);

  // Check once when the Installed tab is first opened.
  useEffect(() => {
    if (tab === "installed" && updates === null && installed.length > 0 && !checking) checkUpdates();
  }, [tab, installed.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateOne = async (projectId: string) => {
    setBusy(projectId);
    try {
      setInstalled(await api.updateMod(instance.id, projectId));
      setUpdates((u) => (u ? u.filter((x) => x.projectId !== projectId) : u));
      setError(null);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(null); }
  };

  const updateAll = async () => {
    for (const u of updates ?? []) {
      setBusy(u.projectId);
      try {
        setInstalled(await api.updateMod(instance.id, u.projectId));
        setUpdates((list) => (list ? list.filter((x) => x.projectId !== u.projectId) : list));
      } catch (e) { setError(errorMessage(e)); break; }
    }
    setBusy(null);
  };

  const addFiles = useCallback(async (paths: string[]) => {
    if (paths.length === 0) return;
    setBusy("local");
    try {
      const res = await api.addLocalFiles(instance.id, paths);
      setAddNote({ text: t("mods.localAdded", { count: res.added.length + res.created.length }), errors: res.errors });
      if (res.created.length > 0) onInstancesChanged();
      await refreshInstalled();
      setError(null);
    } catch (e) { setError(errorMessage(e)); }
    setBusy(null);
  }, [instance.id, onInstancesChanged, refreshInstalled, t]);

  // Dropping files anywhere on the window while the Installed tab is open adds them.
  useEffect(() => {
    let off: (() => void) | undefined;
    let dead = false;
    getCurrentWebview().onDragDropEvent((e) => {
      if (tabRef.current !== "installed") { setDragging(false); return; }
      const p = e.payload;
      if (p.type === "enter" || p.type === "over") setDragging(true);
      else if (p.type === "leave") setDragging(false);
      else if (p.type === "drop") { setDragging(false); void addFiles(p.paths); }
    }).then((fn) => { if (dead) fn(); else off = fn; }).catch(() => {});
    return () => { dead = true; off?.(); };
  }, [addFiles]);

  const pickFiles = async () => {
    try {
      const picked = await openDialog({
        multiple: true,
        filters: [{ name: t("mods.localFilter"), extensions: ["jar", "zip", "mrpack"] }],
      });
      if (Array.isArray(picked)) await addFiles(picked);
      else if (typeof picked === "string") await addFiles([picked]);
    } catch (e) { setError(errorMessage(e)); }
  };

  const installedIds = new Set(installed.map((m) => m.projectId));
  const updateFor = (id: string) => updates?.find((u) => u.projectId === id);

  return (
    <>
      <button className="btn small" onClick={onBack}><ArrowLeft size={14} /> {t("nav.instances")}</button>
      <h1 className="page-title" style={{ marginTop: 16 }}>{instance.name}</h1>
      <p className="muted" style={{ marginTop: -16, marginBottom: 20 }}>{t("common.minecraftFabric", { version: instance.version })}</p>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "browse"} className={`tab${tab === "browse" ? " active" : ""}`} onClick={() => setTab("browse")}>{t("mods.browse")}</button>
        <button role="tab" aria-selected={tab === "installed"} className={`tab${tab === "installed" ? " active" : ""}`} onClick={() => setTab("installed")}>{t("mods.installedTab", { count: installed.length })}</button>
        <button role="tab" aria-selected={tab === "settings"} className={`tab${tab === "settings" ? " active" : ""}`} onClick={() => setTab("settings")}>{t("instances.settings")}</button>
      </div>

      {error && <p className="error">{error}</p>}

      {tab === "browse" && (
        <>
          <div className="kind-row">
            <div className="segmented" role="radiogroup" aria-label={t("mods.filter")}>
              {KINDS.map((k) => (
                <button key={k} role="radio" aria-checked={kind === k} className={`seg-btn${kind === k ? " active" : ""}`} onClick={() => pickKind(k)}>
                  {t(KIND_LABEL[k])}
                </button>
              ))}
            </div>
          </div>
          <div className="search-box">
            <Search size={16} />
            <input className="field" placeholder={t(SEARCH_LABEL[kind], { version: instance.version })} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {kind === "modpack" && <p className="muted" style={{ marginTop: 0 }}>{t("mods.modpackHelp")}</p>}
          {note && <p className="muted">{note}</p>}
          <div className="list">
            {hits.map((h) => (
              <div className="row" key={h.projectId}>
                <div className="mod-main">
                  {h.iconUrl ? <img className="mod-icon" src={h.iconUrl} alt="" loading="lazy" /> : <div className="mod-icon" />}
                  <div className="mod-info">
                    <div className="row-title">{h.title} <span className="muted" style={{ fontWeight: 400 }}>{t("mods.by", { author: h.author })}</span></div>
                    <div className="muted mod-desc">{h.description}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{t("common.downloads", { count: compact.format(h.downloads) })}</div>
                  </div>
                </div>
                {kind === "modpack" ? (
                  <button className="btn small primary" disabled={busy !== null} onClick={() => install(h)}>
                    <Download size={14} /> {busy === h.projectId ? t("mods.addingModpack") : t("mods.addModpack")}
                  </button>
                ) : (
                  <button className="btn small primary" disabled={installedIds.has(h.projectId) || busy !== null} onClick={() => install(h)}>
                    <Download size={14} /> {installedIds.has(h.projectId) ? t("common.installed") : busy === h.projectId ? t("common.installing") : t("common.install")}
                  </button>
                )}
              </div>
            ))}
          </div>
          {!loading && hits.length === 0 && !error && <p className="muted">{t("mods.none")}</p>}
          {loading && <p className="muted">{t("mods.searching")}</p>}
          {!loading && hits.length < total && (
            <button className="btn" style={{ marginTop: 16 }} onClick={() => search(query, hits.length)}>{t("mods.loadMore")}</button>
          )}
        </>
      )}

      {tab === "installed" && (
        <>
        {dragging && <div className="drop-overlay"><Upload size={40} /><div>{t("mods.dropHere")}</div></div>}
        <div className="card drop-hint">
          <span className="muted">{t("mods.dropTip")}</span>
          <button className="btn small" disabled={busy !== null} onClick={pickFiles}><FilePlus size={14} /> {busy === "local" ? t("mods.adding") : t("mods.addFiles")}</button>
        </div>
        {addNote && (
          <div className="stack" style={{ marginBottom: 12 }}>
            {addNote.text && <p className="muted" style={{ margin: 0 }}>{addNote.text}</p>}
            {addNote.errors.map((er, i) => <p className="error" style={{ margin: 0 }} key={i}>{er}</p>)}
          </div>
        )}
        {installed.length === 0 ? (
          <p className="muted">{t("mods.noneInstalled")}</p>
        ) : (
          <>
          <div className="update-bar">
            <span className="muted">
              {checking ? t("mods.checking") : updates && updates.length === 0 ? t("mods.upToDate") : ""}
            </span>
            <div className="row-actions">
              <button className="btn small" disabled={checking || busy !== null} onClick={checkUpdates}>
                <RefreshCw size={14} /> {checking ? t("mods.checking") : t("mods.checkUpdates")}
              </button>
              {updates && updates.length > 0 && (
                <button className="btn small primary" disabled={busy !== null} onClick={updateAll}>{t("mods.updateAll", { count: updates.length })}</button>
              )}
            </div>
          </div>
          <div className="list">
            {installed.map((m) => (
              <div className="row" key={m.projectId}>
                <div className="mod-main">
                  {m.iconUrl ? <img className="mod-icon" src={m.iconUrl} alt="" /> : <div className="mod-icon" />}
                  <div className="row-title">
                    {m.title} {m.versionId === "local" && <span className="badge">{t("mods.badge.local")}</span>} {m.dependency && <span className="badge">{t("mods.dependency")}</span>}
                    {m.kind !== "mod" && <> <span className="badge">{t(m.kind === "shader" ? "mods.badge.shader" : "mods.badge.resourcepack")}</span></>}
                    {updateFor(m.projectId) && <> <span className="badge update">{t("mods.updateAvailable")}</span></>}
                  </div>
                </div>
                <div className="row-actions">
                  {updateFor(m.projectId) && (
                    <button className="btn small primary" disabled={busy !== null} onClick={() => updateOne(m.projectId)}>
                      {busy === m.projectId ? t("mods.updating") : t("mods.update")}
                    </button>
                  )}
                  <button className="btn small danger" disabled={busy !== null} onClick={() => remove(m.projectId)}>
                    <Trash2 size={14} /> {busy === m.projectId ? t("common.removing") : t("common.remove")}
                  </button>
                </div>
              </div>
            ))}
          </div>
          </>
        )}
        </>
      )}

      {tab === "settings" && (
        <div className="stack">
          <InstanceSettingsForm instance={instance} onSaved={setInstance} />
          <GameLogs instance={instance} onSaved={setInstance} />
        </div>
      )}
    </>
  );
}
