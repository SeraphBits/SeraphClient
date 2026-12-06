import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, errorMessage, type GameProgress, type GameStateEvent } from "./api";
import { useAchievements } from "./achievements";
import { useSettings } from "./settings";

export interface GameMessage {
  instanceId: string;
  kind: "error" | "crash";
  text: string;
  /** The last lines the game printed, only after a crash. */
  detail?: string;
}

interface Ctx {
  /** Instances that are being prepared (downloads) right now, with their progress. */
  progress: Record<string, GameProgress>;
  /** Instances whose game is running. */
  running: string[];
  message: GameMessage | null;
  launch: (instanceId: string) => Promise<void>;
  stop: (instanceId: string) => Promise<void>;
  dismiss: () => void;
}

const GameContext = createContext<Ctx>({
  progress: {}, running: [], message: null,
  launch: async () => {}, stop: async () => {}, dismiss: () => {},
});
export const useGame = () => useContext(GameContext);

function without(map: Record<string, GameProgress>, id: string) {
  const next = { ...map };
  delete next[id];
  return next;
}

/** Lives above every page, so progress and "playing" survive when you switch pages. */
export function GameProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const { refresh: checkAchievements } = useAchievements();
  const [progress, setProgress] = useState<Record<string, GameProgress>>({});
  const [running, setRunning] = useState<string[]>([]);
  const [message, setMessage] = useState<GameMessage | null>(null);

  // The listeners are set up once, so they read the latest values through refs.
  const onLaunch = useRef("keep");
  onLaunch.current = settings?.onLaunch ?? "keep";
  const achievementsRef = useRef(checkAchievements);
  achievementsRef.current = checkAchievements;

  useEffect(() => {
    api.runningInstances().then(setRunning).catch(() => {});

    const stopProgress = listen<GameProgress>("game-progress", (e) => {
      setProgress((p) => ({ ...p, [e.payload.instanceId]: e.payload }));
    });
    const stopState = listen<GameStateEvent>("game-state", (e) => {
      const s = e.payload;
      const win = getCurrentWindow();
      if (s.state === "running") {
        setRunning((r) => (r.includes(s.instanceId) ? r : [...r, s.instanceId]));
        setProgress((p) => without(p, s.instanceId));
        if (onLaunch.current === "minimize") win.minimize().catch(() => {});
        else if (onLaunch.current === "close") win.close().catch(() => {});
      } else {
        setRunning((r) => r.filter((i) => i !== s.instanceId));
        if (s.crashed) {
          setMessage({
            instanceId: s.instanceId,
            kind: "crash",
            text: s.exitCode === null ? "Minecraft closed unexpectedly." : `Minecraft closed unexpectedly (exit code ${s.exitCode}).`,
            detail: s.detail || undefined,
          });
        }
        win.unminimize().catch(() => {});
        win.setFocus().catch(() => {});
        achievementsRef.current();
      }
    });
    return () => {
      stopProgress.then((off) => off()).catch(() => {});
      stopState.then((off) => off()).catch(() => {});
    };
  }, []);

  const launch = useCallback(async (instanceId: string) => {
    setMessage(null);
    setProgress((p) => ({ ...p, [instanceId]: { instanceId, stage: "prepare", percent: 0, message: "Getting ready…" } }));
    try {
      await api.launchInstance(instanceId);
    } catch (e) {
      setMessage({ instanceId, kind: "error", text: errorMessage(e) });
    } finally {
      setProgress((p) => without(p, instanceId));
      // Ask the launcher what is really running, in case the game already closed again.
      api.runningInstances().then(setRunning).catch(() => {});
    }
  }, []);

  const stop = useCallback(async (instanceId: string) => {
    try { await api.stopInstance(instanceId); }
    catch (e) { setMessage({ instanceId, kind: "error", text: errorMessage(e) }); }
  }, []);

  const dismiss = useCallback(() => setMessage(null), []);

  return (
    <GameContext.Provider value={{ progress, running, message, launch, stop, dismiss }}>
      {children}
    </GameContext.Provider>
  );
}
