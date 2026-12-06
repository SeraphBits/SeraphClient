import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { api, errorMessage } from "./api";

export type UpdateStatus = "idle" | "checking" | "uptodate" | "available" | "downloading" | "ready" | "error" | "notconfigured";

interface Ctx {
  status: UpdateStatus;
  version: string;
  progress: number; // 0..100
  error: string | null;
  checkNow: () => Promise<void>;
  install: () => Promise<void>;
  restart: () => Promise<void>;
}
const UpdaterContext = createContext<Ctx | null>(null);
export function useUpdater(): Ctx {
  const c = useContext(UpdaterContext);
  if (!c) throw new Error("useUpdater outside provider");
  return c;
}

export function UpdaterProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [version, setVersion] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const update = useRef<Update | null>(null);

  const checkNow = useCallback(async () => {
    setError(null);
    let configured = false;
    try { configured = await api.updatesConfigured(); } catch { /* treated as not configured */ }
    if (!configured) { setStatus("notconfigured"); return; }
    setStatus("checking");
    try {
      const found = await check();
      if (found) { update.current = found; setVersion(found.version); setStatus("available"); }
      else setStatus("uptodate");
    } catch (e) { setError(errorMessage(e)); setStatus("error"); }
  }, []);

  const install = useCallback(async () => {
    const u = update.current;
    if (!u) return;
    setStatus("downloading"); setProgress(0);
    let total = 0, done = 0;
    try {
      await u.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        else if (ev.event === "Progress") { done += ev.data.chunkLength; if (total > 0) setProgress(Math.min(100, Math.round((done / total) * 100))); }
        else if (ev.event === "Finished") setProgress(100);
      });
      setStatus("ready");
    } catch (e) { setError(errorMessage(e)); setStatus("error"); }
  }, []);

  const restart = useCallback(async () => { await relaunch(); }, []);

  // Quietly look for an update shortly after start, then every 6 hours.
  useEffect(() => {
    const first = setTimeout(() => { void checkNow(); }, 12_000);
    const timer = setInterval(() => { if (!document.hidden) void checkNow(); }, 6 * 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [checkNow]);

  return <UpdaterContext.Provider value={{ status, version, progress, error, checkNow, install, restart }}>{children}</UpdaterContext.Provider>;
}
