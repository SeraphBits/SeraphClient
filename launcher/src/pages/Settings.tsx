import { useEffect, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { open as pickPath } from "@tauri-apps/plugin-dialog";
import { api, errorMessage, type OnLaunch, type StorageInfo } from "../core/api";
import { useSettings } from "../core/settings";
import { useT } from "../core/i18n";

/** Conservative G1 options. Seraph only claims a benefit once the benchmarks show one. */
const RECOMMENDED_JVM = "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=100";
const ON_LAUNCH: OnLaunch[] = ["keep", "minimize", "close"];
const THEMES = [{ id: "dark", icon: Moon }, { id: "light", icon: Sun }] as const;

const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;

function Row({ label, help, note, children }: { label: string; help?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="setting">
      <div>
        <div className="setting-label">{label}</div>
        {help && <div className="setting-help">{help}</div>}
        {note}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Settings() {
  const t = useT();
  const { settings, error, update } = useSettings();
  const [maxRamMb, setMaxRamMb] = useState(16384);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [autostart, setAutostart] = useState(false);
  const [jvmDraft, setJvmDraft] = useState("");
  const [jvmRemoved, setJvmRemoved] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    api.getSystemInfo().then((i) => setMaxRamMb(i.maxRamMb)).catch(() => {});
    api.getStorageInfo().then(setStorage).catch(() => {});
    api.getAutostart().then(setAutostart).catch(() => {});
  }, []);

  useEffect(() => { if (settings) setJvmDraft(settings.jvmArgs); }, [settings?.jvmArgs]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!settings) return <p className="muted">{t("common.loading")}</p>;

  const ramMb = Math.min(settings.ramMb, maxRamMb);
  const tooHigh = ramMb > maxRamMb * 0.75;
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); setLocalError(null); } catch (e) { setLocalError(errorMessage(e)); }
  };

  const commitJvm = async (value: string) => {
    const wanted = value.trim().split(/\s+/).filter(Boolean).join(" ");
    const saved = await update({ jvmArgs: wanted });
    setJvmRemoved(!!saved && saved.jvmArgs !== wanted);
    if (saved) setJvmDraft(saved.jvmArgs);
  };

  const chooseFolder = () => run(async () => {
    const dir = await pickPath({ directory: true, multiple: false });
    if (typeof dir === "string") await update({ instancesDir: dir });
  });

  return (
    <>
      <h1 className="page-title">{t("settings.title")}</h1>
      {(error || localError) && <p className="error">{error ?? localError}</p>}
      <div className="stack">
        <div className="card">
          <h2 className="section">{t("settings.game")}</h2>

          <Row label={t("settings.memory")} help={t("settings.memoryHelp")}
               note={tooHigh && <p className="warn">{t("settings.memoryHigh")}</p>}>
            <input className="slider" type="range" min={1024} max={maxRamMb} step={512} value={ramMb}
                   onChange={(e) => update({ ramMb: Number(e.target.value) })} aria-label={t("settings.memory")} />
            <span className="ram-value">{(ramMb / 1024).toFixed(1)} GB</span>
          </Row>

          <Row label={t("settings.java")} help={t("settings.javaHelp")}>
            <input className="field" style={{ width: 280 }} placeholder={t("settings.automatic")} value={settings.javaPath ?? ""}
                   onChange={(e) => update({ javaPath: e.target.value || null })} />
          </Row>

          <Row label={t("settings.jvm")} help={t("settings.jvmHelp")}
               note={jvmRemoved && <p className="warn">{t("settings.jvmRemoved")}</p>}>
            <input className="field" style={{ width: 280 }} spellCheck={false} placeholder="-XX:…" value={jvmDraft}
                   onChange={(e) => setJvmDraft(e.target.value)} onBlur={() => commitJvm(jvmDraft)}
                   onKeyDown={(e) => e.key === "Enter" && commitJvm(jvmDraft)} />
            <button className="btn small" onClick={() => { setJvmDraft(RECOMMENDED_JVM); commitJvm(RECOMMENDED_JVM); }}>{t("settings.jvmPreset")}</button>
          </Row>

          <Row label={t("settings.folder")} help={t("settings.folderHelp")}>
            <input className="field" style={{ width: 220 }} readOnly value={settings.instancesDir ?? t("settings.folderDefault")} title={settings.instancesDir ?? ""} />
            <button className="btn small" onClick={chooseFolder}>{t("common.browse")}</button>
            <button className="btn small" onClick={() => run(api.openInstancesFolder)}>{t("common.open")}</button>
            {settings.instancesDir && <button className="btn small" onClick={() => update({ instancesDir: null })}>{t("common.reset")}</button>}
          </Row>
        </div>

        <div className="card">
          <h2 className="section">{t("settings.launcher")}</h2>

          <Row label={t("settings.autostart")} help={t("settings.autostartHelp")}>
            <Switch checked={autostart} label={t("settings.autostart")}
                    onChange={(v) => run(async () => setAutostart(await api.setAutostart(v)))} />
          </Row>

          <Row label={t("settings.onLaunch")} help={t("settings.onLaunchHelp")}>
            <select className="select" value={settings.onLaunch} onChange={(e) => update({ onLaunch: e.target.value as OnLaunch })} aria-label={t("settings.onLaunch")}>
              {ON_LAUNCH.map((o) => <option key={o} value={o}>{t(`settings.onLaunch.${o}`)}</option>)}
            </select>
          </Row>

          <Row label={t("settings.discord")} help={t("settings.discordHelp")}>
            <Switch checked={settings.discordPresence} label={t("settings.discord")}
                    onChange={(v) => update({ discordPresence: v })} />
          </Row>

          <Row label={t("settings.hwAccel")} help={t("settings.hwAccelHelp")}>
            <Switch checked={settings.hardwareAcceleration} label={t("settings.hwAccel")}
                    onChange={(v) => update({ hardwareAcceleration: v })} />
          </Row>
        </div>

        <div className="card">
          <h2 className="section">{t("settings.appearance")}</h2>

          <Row label={t("settings.theme")} help={t("settings.themeHelp")}>
            <div className="segmented" role="radiogroup" aria-label={t("settings.theme")}>
              {THEMES.map(({ id, icon: Icon }) => (
                <button key={id} role="radio" aria-checked={settings.theme === id} className={`seg-btn${settings.theme === id ? " active" : ""}`}
                        onClick={() => update({ theme: id })}>
                  <Icon size={15} /> {t(`settings.theme.${id}`)}
                </button>
              ))}
            </div>
          </Row>

          <Row label={t("settings.scale")} help={t("settings.scaleHelp")}>
            <input className="slider" type="range" min={90} max={125} step={5} value={settings.uiScale}
                   onChange={(e) => update({ uiScale: Number(e.target.value) })} aria-label={t("settings.scale")} />
            <span className="ram-value">{settings.uiScale}%</span>
          </Row>

          <Row label={t("settings.animations")} help={t("settings.animationsHelp")}>
            <Switch checked={settings.animations} onChange={(v) => update({ animations: v })} label={t("settings.animations")} />
          </Row>

          <Row label={t("settings.sounds")} help={t("settings.soundsHelp")}>
            <Switch checked={settings.sounds} onChange={(v) => update({ sounds: v })} label={t("settings.sounds")} />
          </Row>
        </div>

        <div className="card">
          <h2 className="section">{t("settings.storage")}</h2>
          <Row label={t("settings.cache")} help={t("settings.cacheHelp")}>
            <span className="ram-value">{storage ? formatBytes(storage.cacheBytes) : "…"}</span>
            <button className="btn small" disabled={!storage || storage.cacheBytes === 0}
                    onClick={() => run(async () => setStorage(await api.clearCache()))}>{t("settings.clearCache")}</button>
          </Row>
          <Row label={t("settings.dataFolder")} help={t("settings.dataFolderHelp")}>
            <span className="ram-value">{storage ? formatBytes(storage.dataBytes) : "…"}</span>
            <button className="btn small" onClick={() => run(api.openDataFolder)}>{t("settings.openFolder")}</button>
          </Row>
        </div>

      </div>
    </>
  );
}
