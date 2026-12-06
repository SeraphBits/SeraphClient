import { useCallback, useEffect, useState, type ComponentType } from "react";
import {
  Award, Boxes, CalendarDays, Camera, Clock, Flame, Hourglass, Image, Layers, LogIn, Package, Plus, Puzzle,
  RefreshCw, Server as ServerIcon, Trash2, Trophy, Wifi, WifiOff, Gamepad2, Medal, Play,
} from "lucide-react";
import { api, errorMessage, type NewsItem, type PlayStats, type Server, type ServerStatus } from "../core/api";
import { useAchievements } from "../core/achievements";
import { useAccounts } from "../core/accounts";
import { useT } from "../core/i18n";
import { Logo } from "./Logo";
import bundledNews from "../data/news.json";
import type { MessageKey } from "../locales/en";

const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// ---------- Playtime ----------

export function PlaytimeCard() {
  const t = useT();
  const [stats, setStats] = useState<PlayStats | null>(null);
  useEffect(() => { api.getPlayStats().then(setStats).catch(() => {}); }, []);
  if (!stats) return null;

  const top = stats.instances.filter((i) => i.seconds > 0).slice(0, 3);
  return (
    <section className="home-section">
      <h2 className="section">{t("stats.title")}</h2>
      <div className="card stats-card">
        <div className="stat"><Clock size={18} /><div className="stat-value">{formatDuration(stats.totalSeconds)}</div><div className="muted">{t("stats.total")}</div></div>
        <div className="stat"><Gamepad2 size={18} /><div className="stat-value">{stats.launches}</div><div className="muted">{t("stats.launches")}</div></div>
        <div className="stat"><Flame size={18} /><div className="stat-value">{top[0]?.name ?? "—"}</div><div className="muted">{t("stats.mostPlayed")}</div></div>
        {stats.totalSeconds === 0 && <p className="muted stats-empty">{t("stats.empty")}</p>}
        {top.length > 1 && (
          <div className="stats-list">
            {top.map((i) => (
              <div className="stats-row" key={i.instanceId}>
                <span>{i.name}</span><span className="muted">{formatDuration(i.seconds)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------- Servers ----------

const REFRESH_MS = 60_000;

export function ServersCard() {
  const t = useT();
  const { active } = useAccounts();
  const [joinNote, setJoinNote] = useState<string | null>(null);
  const onJoin = () => setJoinNote(active ? t("servers.joinSoon") : t("home.noticeSignIn"));
  const [servers, setServers] = useState<Server[]>([]);
  const [status, setStatus] = useState<Record<string, ServerStatus>>({});
  const [pinging, setPinging] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);

  const ping = useCallback(async () => {
    setPinging(true);
    try {
      const list = await api.pingServers();
      setStatus(Object.fromEntries(list.map((s) => [s.id, s])));
    } catch { /* keep the old status */ }
    setPinging(false);
  }, []);

  useEffect(() => {
    api.listServers().then((l) => { setServers(l); if (l.length > 0) ping(); }).catch(() => {});
  }, [ping]);

  useEffect(() => {
    if (servers.length === 0) return;
    const timer = setInterval(() => { if (!document.hidden) ping(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [servers.length, ping]);

  const add = async () => {
    try {
      const list = await api.addServer(name, address);
      setServers(list);
      setName(""); setAddress(""); setAdding(false); setError(null);
      ping();
    } catch (e) { setError(errorMessage(e)); }
  };
  const remove = async (id: string) => {
    try { setServers(await api.removeServer(id)); } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <section className="home-section">
      <div className="section-head">
        <h2 className="section" style={{ margin: 0 }}>{t("servers.title")}</h2>
        <div className="row-actions">
          {servers.length > 0 && <button className="btn small" disabled={pinging} onClick={ping}><RefreshCw size={14} /> {t("servers.refresh")}</button>}
          <button className="btn small" onClick={() => setAdding((v) => !v)}><Plus size={14} /> {t("servers.add")}</button>
        </div>
      </div>
      {adding && (
        <div className="card server-form">
          <input className="field" placeholder={t("servers.namePlaceholder")} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          <input className="field" placeholder={t("servers.addressPlaceholder")} value={address} onChange={(e) => setAddress(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
          <button className="btn small primary" disabled={!address.trim()} onClick={add}>{t("servers.save")}</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {joinNote && <p className="muted">{joinNote}</p>}
      {servers.length === 0 ? (
        <div className="card"><p className="muted" style={{ margin: 0 }}>{t("servers.empty")}</p></div>
      ) : (
        <div className="list">
          {servers.map((s) => {
            const st = status[s.id];
            return (
              <div className="row server-row" key={s.id}>
                <div className="mod-main">
                  {st?.favicon ? <img className="mod-icon" src={st.favicon} alt="" /> : <div className="mod-icon server-fallback"><ServerIcon size={20} /></div>}
                  <div className="mod-info">
                    <div className="row-title">{s.name} <span className="muted server-addr">{s.address}</span></div>
                    <div className="muted server-motd">{st ? (st.online ? st.motd || st.version : t("servers.offline")) : t("servers.checking")}</div>
                  </div>
                </div>
                <div className="row-actions">
                  <button className="btn small primary" onClick={onJoin}><Play size={13} fill="currentColor" /> {t("servers.join")}</button>
                  {st?.online ? (
                    <span className="server-stat online"><Wifi size={14} /> {st.playersOnline}/{st.playersMax}</span>
                  ) : st ? (
                    <span className="server-stat"><WifiOff size={14} /> {t("servers.offline")}</span>
                  ) : null}
                  <button className="icon-btn" aria-label={t("common.remove")} onClick={() => remove(s.id)}><Trash2 size={15} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------- Achievements ----------

const ICONS: Record<string, ComponentType<{ size?: number | string }>> = {
  first_instance: Boxes, collector: Layers, first_mod: Puzzle, ten_mods: Package, first_pack: Image, signed_in: LogIn,
  first_server: ServerIcon, first_screenshot: Camera, shutterbug: Camera, first_launch: Gamepad2, regular: Medal,
  five_instances: Layers, builder: Boxes, mod_hoarder: Package, mod_master: Puzzle, first_resourcepack: Image, first_shader: Image,
  pack_collector: Layers, server_hopper: ServerIcon, photographer: Camera, ten_launches: Gamepad2, hundred_launches: Medal,
  five_hours: Hourglass, hundred_hours: Trophy,
  one_hour: Hourglass, ten_hours: Clock, fifty_hours: Trophy,
};

export function AchievementsPanel() {
  const t = useT();
  const { list } = useAchievements();
  if (list.length === 0) return null;
  const done = list.filter((a) => a.unlockedAt > 0).length;
  return (
    <>
      <h1 className="page-title">{t("nav.achievements")}</h1>
      <p className="muted" style={{ marginTop: -16, marginBottom: 20 }}>{t("ach.count", { done, total: list.length })}</p>
      <div className="ach-grid">
        {list.map((a) => {
          const Icon = ICONS[a.id] ?? Award;
          const unlocked = a.unlockedAt > 0;
          const pct = Math.min(100, Math.round((a.progress / a.target) * 100));
          return (
            <div className={`card ach${unlocked ? " unlocked" : ""}`} key={a.id}>
              <div className="ach-icon"><Icon size={20} /></div>
              <div className="ach-text">
                <div className="row-title">{t(`ach.${a.id}.title` as MessageKey)}</div>
                <div className="muted ach-desc">{t(`ach.${a.id}.desc` as MessageKey)}</div>
                {!unlocked && <div className="ach-bar"><div style={{ width: `${pct}%` }} /></div>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

// ---------- News ----------

export function NewsFeed() {
  const t = useT();
  const [items, setItems] = useState<NewsItem[]>(bundledNews as NewsItem[]);
  useEffect(() => { api.fetchNews().then(setItems).catch(() => {}); }, []);
  return (
    <section className="home-section">
      <h2 className="section">{t("home.news")}</h2>
      {items.map((n) => (
        <article className="card news-card" key={n.id}>
          <div className="news-thumb"><Logo height={50} /></div>
          <div>
            <span className="badge">{n.tag}</span>
            <div className="news-title">{n.title}</div>
            <p className="muted" style={{ margin: 0, maxWidth: 560 }}>{n.body}</p>
            <p className="muted news-date"><CalendarDays size={14} /> {dateFormat.format(new Date(n.date))}</p>
          </div>
        </article>
      ))}
    </section>
  );
}
