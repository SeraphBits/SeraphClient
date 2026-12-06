import { useEffect, useState } from "react";
import { api, errorMessage, type Instance, type InstanceSettings } from "../core/api";
import { useT } from "../core/i18n";

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

/** Overrides for one instance. A switch that is off means "use the global setting". */
export function InstanceSettingsForm({ instance, onSaved }: { instance: Instance; onSaved: (i: Instance) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<InstanceSettings>(instance.settings);
  const [maxRamMb, setMaxRamMb] = useState(16384);
  const [status, setStatus] = useState<"idle" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api.getSystemInfo().then((i) => setMaxRamMb(i.maxRamMb)).catch(() => {}); }, []);

  const set = (patch: Partial<InstanceSettings>) => { setDraft((d) => ({ ...d, ...patch })); setStatus("idle"); };

  const save = async () => {
    try {
      // The log retention is changed in the Game logs card, so always keep its latest saved value.
      const updated = await api.updateInstanceSettings(instance.id, { ...draft, logRetentionDays: instance.settings.logRetentionDays });
      setDraft(updated.settings);
      onSaved(updated);
      setStatus("saved"); setError(null);
    } catch (e) { setError(errorMessage(e)); setStatus("error"); }
  };

  const ram = draft.ramMb ?? Math.min(4096, maxRamMb);
  const hasSize = draft.width !== null && draft.height !== null;

  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>{t("instances.settingsHelp")}</p>

      <div className="setting">
        <div className="setting-label">{t("instances.customMemory")}</div>
        <div className="setting-control">
          {draft.ramMb !== null && (<>
            <input className="slider" type="range" min={1024} max={maxRamMb} step={512} value={Math.min(ram, maxRamMb)}
                   onChange={(e) => set({ ramMb: Number(e.target.value) })} aria-label={t("instances.customMemory")} />
            <span className="ram-value">{(Math.min(ram, maxRamMb) / 1024).toFixed(1)} GB</span>
          </>)}
          <Switch checked={draft.ramMb !== null} label={t("instances.customMemory")} onChange={(v) => set({ ramMb: v ? ram : null })} />
        </div>
      </div>

      <div className="setting">
        <div className="setting-label">{t("instances.customJava")}</div>
        <div className="setting-control">
          {draft.javaPath !== null && (
            <input className="field" style={{ width: 260 }} value={draft.javaPath} onChange={(e) => set({ javaPath: e.target.value })} />
          )}
          <Switch checked={draft.javaPath !== null} label={t("instances.customJava")} onChange={(v) => set({ javaPath: v ? "" : null })} />
        </div>
      </div>

      <div className="setting">
        <div className="setting-label">{t("instances.customJvm")}</div>
        <div className="setting-control">
          {draft.jvmArgs !== null && (
            <input className="field" style={{ width: 260 }} spellCheck={false} placeholder="-XX:…" value={draft.jvmArgs} onChange={(e) => set({ jvmArgs: e.target.value })} />
          )}
          <Switch checked={draft.jvmArgs !== null} label={t("instances.customJvm")} onChange={(v) => set({ jvmArgs: v ? "" : null })} />
        </div>
      </div>

      <div className="setting">
        <div className="setting-label">{t("instances.customResolution")}</div>
        <div className="setting-control">
          {hasSize && (
            <div className="field-row">
              <input className="field num" type="number" min={320} max={7680} aria-label={t("instances.width")} value={draft.width ?? 1280}
                     onChange={(e) => set({ width: Number(e.target.value) })} />
              <span className="muted">×</span>
              <input className="field num" type="number" min={240} max={4320} aria-label={t("instances.height")} value={draft.height ?? 720}
                     onChange={(e) => set({ height: Number(e.target.value) })} />
            </div>
          )}
          <Switch checked={hasSize} label={t("instances.customResolution")}
                  onChange={(v) => set(v ? { width: 1280, height: 720 } : { width: null, height: null })} />
        </div>
      </div>

      <div className="setting">
        <div className="setting-label">{t("instances.customFullscreen")}</div>
        <div className="setting-control">
          {draft.fullscreen !== null && (<>
            <span className="muted">{t("instances.fullscreen")}</span>
            <Switch checked={draft.fullscreen} label={t("instances.fullscreen")} onChange={(v) => set({ fullscreen: v })} />
          </>)}
          <button className={`btn small${draft.fullscreen !== null ? " danger" : ""}`}
                  onClick={() => set({ fullscreen: draft.fullscreen === null ? false : null })}>
            {draft.fullscreen === null ? t("instances.customFullscreen") : t("common.reset")}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 8 }}>
        <button className="btn primary" onClick={save}>{t("instances.save")}</button>
        {status === "saved" && <span className="muted">{t("instances.saved")}</span>}
        {error && <span className="error">{error}</span>}
      </div>
    </div>
  );
}
