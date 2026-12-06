import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, errorMessage, type Settings } from "./api";
import { applyAppearance } from "./appearance";
import { setSoundEnabled } from "./sound";

interface Ctx {
  settings: Settings | null;
  error: string | null;
  update: (patch: Partial<Settings>) => Promise<Settings | null>;
}
const SettingsContext = createContext<Ctx>({ settings: null, error: null, update: async () => null });
export const useSettings = () => useContext(SettingsContext);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getSettings().then(setSettings).catch((e) => setError(errorMessage(e)));
  }, []);

  // Re-apply the look whenever one of its settings changes.
  const look = settings ? `${settings.theme}|${settings.uiScale}|${settings.animations}` : "";
  useEffect(() => {
    if (settings) applyAppearance(settings);
  }, [look]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (settings) setSoundEnabled(settings.sounds); }, [settings?.sounds]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = useCallback(async (patch: Partial<Settings>) => {
    if (!settings) return null;
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      const saved = await api.saveSettings(next);
      setSettings(saved);
      setError(null);
      return saved;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    }
  }, [settings]);

  return <SettingsContext.Provider value={{ settings, error, update }}>{children}</SettingsContext.Provider>;
}
