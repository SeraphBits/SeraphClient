import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Play, Plus } from "lucide-react";
import { api, errorMessage, type Instance, type ModHit, type SupportedVersion } from "../core/api";
import { NewsFeed, PlaytimeCard, ServersCard } from "../components/HomeCards";
import { Tagline } from "../components/Tagline";
import { InstanceIcon } from "../components/InstanceIcon";
import { useAccounts } from "../core/accounts";
import { useNav } from "../core/nav";
import { useT } from "../core/i18n";
import { BRAND } from "../core/brand";
import { Logo } from "../components/Logo";
import grass from "../assets/grass.png";

const compact = new Intl.NumberFormat("en", { notation: "compact" });

export function Home() {
  const { go } = useNav();
  const t = useT();
  const { active } = useAccounts();
  const [versions, setVersions] = useState<SupportedVersion[]>([]);
  const [version, setVersion] = useState("");
  const [notice, setNotice] = useState("");
  const [instances, setInstances] = useState<Instance[]>([]);
  const [loadedInstances, setLoadedInstances] = useState(false);

  useEffect(() => {
    api.listVersions().then((v) => { setVersions(v); setVersion(v[0]?.id ?? ""); }).catch(() => {});
    api.listInstances().then((l) => { setInstances(l.instances); setLoadedInstances(true); }).catch(() => setLoadedInstances(true));
  }, []);

  const recent = useMemo(
    () => [...instances].sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 4),
    [instances],
  );

  return (
    <>
      <section className="hero">
        <div>
          <h1 className="wordmark">{BRAND.wordmark[0]} <span className="accent">{BRAND.wordmark[1]}</span></h1>
          <Tagline />
          <div className="play-row">
            <button className="btn primary play" onClick={() => setNotice(active ? t("home.noticeLaunchSoon") : t("home.noticeSignIn"))}>
              <Play size={22} fill="currentColor" /> {t("home.play")}
            </button>
            <div className="version-select">
              <img src={grass} alt="" />
              <select className="select" value={version} onChange={(e) => setVersion(e.target.value)} aria-label={t("common.minecraftVersion")}>
                {versions.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}
              </select>
            </div>
          </div>
          {notice && <p className="muted notice">{notice}</p>}
        </div>
        <Logo height={150} className="hero-art" />
      </section>

      <section className="home-section">
        <h2 className="section">{t("home.recent")}</h2>
        {loadedInstances && recent.length === 0 ? (
          <div className="card empty-card">
            <p className="muted" style={{ margin: 0 }}>{t("home.noInstances")}</p>
            <button className="btn primary" onClick={() => go("instances")}><Plus size={16} /> {t("home.createInstance")}</button>
          </div>
        ) : (
          <div className="recent-grid">
            {recent.map((i) => (
              <button key={i.id} className="card recent-card" onClick={() => go("instances", { instanceId: i.id })}>
                <InstanceIcon instance={i} size={48} />
                <div className="recent-text">
                  <div className="row-title">{i.name}</div>
                  <div className="muted">{t("common.minecraftVer", { version: i.version })}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <ModHighlights version={version} instances={instances} onGoInstances={() => go("instances")} />

      <ServersCard />
      <PlaytimeCard />
      <NewsFeed />
    </>
  );
}

const POOL_SIZE = 40;      // how many popular mods to choose from
const SHOWN = 6;           // how many are shown at once
const ROTATE_MS = 30_000;  // a new set every 30 seconds

// Kept between visits so coming back to Home does not refetch.
let poolCache: { version: string; mods: ModHit[] } | null = null;

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A fresh set of mods, avoiding the ones currently shown when the pool is big enough. */
function pickSet(pool: ModHit[], avoid: Set<string>): ModHit[] {
  const fresh = pool.filter((m) => !avoid.has(m.projectId));
  return shuffle(fresh.length >= SHOWN ? fresh : pool).slice(0, SHOWN);
}

function ModHighlights({ version, instances, onGoInstances }: { version: string; instances: Instance[]; onGoInstances: () => void }) {
  const t = useT();
  const [pool, setPool] = useState<ModHit[]>([]);
  const [shown, setShown] = useState<ModHit[]>([]);
  const [round, setRound] = useState(0);
  const [target, setTarget] = useState("");
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  busyRef.current = busy;

  // Load the pool of popular mods (cached between visits).
  useEffect(() => {
    if (!version) return;
    if (poolCache && poolCache.version === version) { setPool(poolCache.mods); return; }
    api.topMods(version, POOL_SIZE)
      .then((mods) => { poolCache = { version, mods }; setPool(mods); })
      .catch((e) => setError(errorMessage(e)));
  }, [version]);

  // Show a new random set whenever the pool loads (this also happens each time you return to Home).
  useEffect(() => {
    if (pool.length === 0) return;
    setShown(pickSet(pool, new Set()));
    setRound((r) => r + 1);
  }, [pool]);

  // Rotate every 30 seconds, unless an install is running or the window is hidden.
  useEffect(() => {
    if (pool.length <= SHOWN) return;
    const timer = setInterval(() => {
      if (busyRef.current || document.hidden) return;
      setShown((prev) => pickSet(pool, new Set(prev.map((m) => m.projectId))));
      setRound((r) => r + 1);
    }, ROTATE_MS);
    return () => clearInterval(timer);
  }, [pool]);

  // Default target: the most recently used instance.
  useEffect(() => {
    if (!target && instances.length > 0) {
      setTarget([...instances].sort((a, b) => b.lastUsed - a.lastUsed)[0].id);
    }
  }, [instances, target]);

  const loadInstalled = useCallback(async (id: string) => {
    try { setInstalledIds(new Set((await api.listInstalledMods(id)).map((m) => m.projectId))); }
    catch { setInstalledIds(new Set()); }
  }, []);
  useEffect(() => { if (target) loadInstalled(target); }, [target, loadInstalled]);

  const install = async (hit: ModHit) => {
    setBusy(hit.projectId);
    try {
      const list = await api.installMod(target, hit.projectId, hit.title, hit.iconUrl);
      setInstalledIds(new Set(list.map((m) => m.projectId)));
      api.touchInstance(target).catch(() => {});
      setError(null);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(null); }
  };

  if (error && shown.length === 0) return null; // offline: hide the section instead of showing a broken one

  return (
    <section className="home-section">
      <div className="section-head">
        <h2 className="section" style={{ margin: 0 }}>{t("home.modHighlights")}</h2>
        {instances.length > 0 ? (
          <label className="install-to muted">
            {t("home.installTo")}
            <select className="select small-select" value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t("home.installTo")}>
              {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
        ) : (
          <button className="btn small" onClick={onGoInstances}>{t("home.createToInstall")}</button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="mods-grid fade-quick" key={round}>
        {shown.map((m) => (
          <div className="card mod-card" key={m.projectId}>
            <div className="mod-main">
              {m.iconUrl ? <img className="mod-icon" src={m.iconUrl} alt="" loading="lazy" /> : <div className="mod-icon" />}
              <div className="mod-info">
                <div className="row-title">{m.title}</div>
                <div className="muted" style={{ fontSize: 12 }}>{t("common.downloads", { count: compact.format(m.downloads) })}</div>
              </div>
            </div>
            <div className="muted mod-desc">{m.description}</div>
            <button className="btn small primary" disabled={!target || installedIds.has(m.projectId) || busy !== null} onClick={() => install(m)}>
              <Download size={14} /> {installedIds.has(m.projectId) ? t("common.installed") : busy === m.projectId ? t("common.installing") : t("common.install")}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
