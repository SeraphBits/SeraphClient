import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";

/** Minimize / maximize / close, at the right end of the top bar. */
export function Titlebar() {
  const win = getCurrentWindow();
  return (
    <div className="win-controls">
      <button className="win-btn" aria-label="Minimize" onClick={() => win.minimize()}><Minus size={16} /></button>
      <button className="win-btn" aria-label="Maximize" onClick={() => win.toggleMaximize()}><Square size={13} /></button>
      <button className="win-btn close" aria-label="Close" onClick={() => win.close()}><X size={16} /></button>
    </div>
  );
}
