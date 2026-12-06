import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Settings } from "./api";

export type Theme = "dark" | "light";
const THEME_KEY = "seraph-theme";

function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage unavailable: the setting still applies */ }
}

/** Runs before the first paint so a light-theme user never sees a dark flash while settings load. */
export function initTheme() {
  let theme: Theme = "dark";
  try { if (localStorage.getItem(THEME_KEY) === "light") theme = "light"; } catch { /* ignore */ }
  document.documentElement.dataset.theme = theme;
}

/** Apply the look settings (theme, interface size, animations) to the whole launcher. */
export function applyAppearance(s: Pick<Settings, "theme" | "uiScale" | "animations">) {
  document.documentElement.dataset.motion = s.animations ? "on" : "off";
  setTheme(s.theme === "light" ? "light" : "dark");
  getCurrentWebview().setZoom(s.uiScale / 100).catch(() => {});
}
