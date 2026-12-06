import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Trophy } from "lucide-react";
import { api, type Achievement } from "./api";
import { useT } from "./i18n";
import { playSound } from "./sound";
import type { MessageKey } from "../locales/en";

interface Ctx {
  list: Achievement[];
  /** Re-check progress now (the launcher also does this on its own). Newly reached ones pop up. */
  refresh: () => void;
}
const AchievementsContext = createContext<Ctx>({ list: [], refresh: () => {} });
export const useAchievements = () => useContext(AchievementsContext);

const TOAST_MS = 5500;

export function AchievementsProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [list, setList] = useState<Achievement[]>([]);
  const [queue, setQueue] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    api.checkAchievements()
      .then((state) => {
        setList(state.list);
        if (state.newly.length > 0) setQueue((q) => [...q, ...state.newly]);
      })
      .catch(() => {})
      .finally(() => { busy.current = false; });
  }, []);

  // Check on start, when the launcher regains focus, and once a minute.
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 60_000);
    return () => { window.removeEventListener("focus", refresh); clearInterval(timer); };
  }, [refresh]);

  // Show one pop-up at a time.
  useEffect(() => {
    if (current || queue.length === 0) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    setCurrent(next);
    playSound("success");
    const timer = setTimeout(() => setCurrent(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [queue, current]);

  return (
    <AchievementsContext.Provider value={{ list, refresh }}>
      {children}
      {current && (
        <div className="toast" role="status" key={current} onClick={() => setCurrent(null)}>
          <div className="toast-icon"><Trophy size={22} /></div>
          <div>
            <div className="toast-kicker">{t("ach.unlocked")}</div>
            <div className="toast-title">{t(`ach.${current}.title` as MessageKey)}</div>
            <div className="muted toast-desc">{t(`ach.${current}.desc` as MessageKey)}</div>
          </div>
        </div>
      )}
    </AchievementsContext.Provider>
  );
}
