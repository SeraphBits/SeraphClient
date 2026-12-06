import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Play, Plus } from "lucide-react";
import { api, errorMessage, type Instance, type ModHit } from "../core/api";
import { NewsFeed, PlaytimeCard, ServersCard } from "../components/HomeCards";
import { Tagline } from "../components/Tagline";
import { InstanceIcon } from "../components/InstanceIcon";
import { useAccounts } from "../core/accounts";
import { useNav } from "../core/nav";
import { useGame } from "../core/game";
import { useT } from "../core/i18n";
import { BRAND } from "../core/brand";
import { Logo } from "../components/Logo";

const compact = new Intl.NumberFormat("en", { notation: "compact" });
const PLAY_KEY = "seraph-play-instance";

export function Home() {
  const { go } = useNav();
  const t = useT();
  const { active } = useAccounts();
  const game = useGame();
  const [notice, setNotice] = useState("");
  const [instances, setInstances] = useState<Instance[]>([]);
  const [loadedInstances, setLoadedInstances] = useState(false);
  const [pickedId, setPickedId] = useState<string>(() => {
    try { return localStorage.getItem(PLAY_KEY) ?? ""; } catch { return ""; }
  });

  useEffect(() => {
    api.listInstances().then((l) => { setInstances(l.instances); setLoadedInstances(true); }).catch(() => setLoadedInstances(true));
  }, []);

  const recent = useMemo(
    () => [...instances].sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 4),
    [instances],
  );

  // The instance Play launches (and the one mods are installed into): the one you picked,
  // otherwise the one you used last. The choice is remembered when you leave Home.
  const selected = instances.find((i) => i.id === pickedId) ?? recent[0] ?? null;
  const pick = (id: string) => {
    setPickedId(id);
    try { localStorage.setItem(PLAY_KEY, id); } catch { /* the choice is just not remembered */ }
  };

  const isRunning = selected ? game.running.includes(selected.id) : false;
  const preparing = selected ? game.progress[selected.id] : undefined;
  const play = () => {
    if (!selected) return;
    if (!active) { setNotice(t("home.noticeSignIn")); return; }
    setNotice("");
    void game.launch(selected.id);
  };

  return (
    <>
      <section className="hero">
        <div>
          <h1 className="wordmark">{BRAND.wordmark[0]} <span className="accent">{BRAND.wordmark[1]}</span></h1>
          <Tagline />
          <div className="play-row">
            {selected ? (
              <>
                <button className="btn primary play" onClick={play} disabled={isRunning || !!preparing}>
                  <Play size={22} fill="currentColor" /> {isRunning ? t("home.playing") : preparing ? t("home.launching") : t("home.play")}
                </button>
                {isRunning && <button className="btn" onClick={() => void game.stop(selected.id)}>{t("home.stop")}</button>}
                <div className="instance-select">
                  <InstanceIcon instance={selected} size={30} />
                  <select className="select" value={selected.id} onChange={(e) => pick(e.target.value)} aria-label={t("home.instanceToLaunch")}>
                    {instances.map((i) => <option key={i.id} value={i.id}>{i.name} · {i.version}</option>)}
                  </select>
                </div>
              </>
            ) : (
              loadedInstances && (
                <button className="btn primary play" onClick={() => go("instances")}>
                  <Plus size={22} /> {t("home.createInstance")}
                </button>
              )
            )}
          </div>
          {preparing && (
            <div className="launch-progress" role="status">
              <div className="launch-text">{preparing.message}</div>
              <div className="launch-bar"><div className="launch-fill" style={{ width: `${preparing.percent}%` }} /></div>
            </div>
          )}
          {game.message && (
            <div className="launch-error" role="alert">
              <p className="error">{game.message.text}</p>
              {game.message.detail && <pre className="log-box">{game.message.detail}</pre>}
              <button className="btn small" onClick={game.dismiss}>{t("common.close")}</button>
            </div>
          )}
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

      <ModHighlights instance={selected} onGoInstances={() => go("instances")} />

      <ServersCard />
      <PlaytimeCard />
      <NewsFeed />
    </>
  );
}

const POOL_SIZE = 40;      // how many popular mods to choose from
const SHOWN = 8;           // how many are shown at once (two full rows of four)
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

function ModHighlights({ instance, onGoInstances }: { instance: Instance | null; onGoInstances: () => void }) {
  const t = useT();
  // Mods are chosen for, and installed into, the instance that Play launches, so the versions always match.
  const version = instance?.version ?? "";
  const target = instance?.id ?? "";
  const [pool, setPool] = useState<ModHit[]>([]);
  const [shown, setShown] = useState<ModHit[]>([]);
  const [round, setRound] = useState(0);
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  busyRef.current = busy;

  // Load the pool of popular mods (cached between visits).
  useEffect(() => {
    setPool([]); setShown([]);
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
        {instance ? (
          <span className="install-to muted">{t("home.modsFor", { name: instance.name, version: instance.version })}</span>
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
