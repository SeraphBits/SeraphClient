import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpCircle } from "lucide-react";
import { api } from "./api";
import { useT } from "./i18n";

interface Ctx {
  /** Mods with an update, per instance id. */
  counts: Record<string, number>;
  total: number;
  /** Used by an instance page after it checked or updated, so badges stay right. */
  setCount: (instanceId: string, n: number) => void;
  refresh: () => void;
}
const ModUpdatesContext = createContext<Ctx>({ counts: {}, total: 0, setCount: () => {}, refresh: () => {} });
export const useModUpdates = () => useContext(ModUpdatesContext);

const FIRST_CHECK_MS = 8_000;
const EVERY_MS = 3 * 60 * 60 * 1000;
const TOAST_MS = 7000;

export function ModUpdatesProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<number | null>(null);
  const busy = useRef(false);
  const announced = useRef(0);

  const total = Object.values<number>(counts).reduce((a, b) => a + b, 0);

  const setCount = useCallback((id: string, n: number) => setCounts((c) => (c[id] === n ? c : { ...c, [id]: n })), []);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const { instances } = await api.listInstances();
      const next: Record<string, number> = {};
      for (const i of instances) {
        try { next[i.id] = (await api.checkModUpdates(i.id)).length; }
        catch { /* offline or no mods: skip this instance */ }
        await new Promise((r) => setTimeout(r, 600)); // be gentle with Modrinth
      }
      setCounts(next);
      const sum = Object.values(next).reduce((a, b) => a + b, 0);
      if (sum > announced.current) setToast(sum);
      announced.current = sum;
    } catch { /* ignore */ }
    busy.current = false;
  }, []);

  useEffect(() => {
    const first = setTimeout(refresh, FIRST_CHECK_MS);
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, EVERY_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [refresh]);

  useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <ModUpdatesContext.Provider value={{ counts, total, setCount, refresh }}>
      {children}
      {toast !== null && (
        <div className="toast toast-left" role="status" onClick={() => setToast(null)}>
          <div className="toast-icon"><ArrowUpCircle size={22} /></div>
          <div>
            <div className="toast-kicker">{t("modUpdates.kicker")}</div>
            <div className="toast-title">{t("modUpdates.title", { count: toast })}</div>
            <div className="muted toast-desc">{t("modUpdates.desc")}</div>
          </div>
        </div>
      )}
    </ModUpdatesContext.Provider>
  );
}
