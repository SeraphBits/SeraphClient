import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/tokens.css";
import { initTheme } from "./core/appearance";
import "./styles/global.css";
import "./pages"; // registers all pages
import App from "./App";
import { SettingsProvider } from "./core/settings";
import { AccountsProvider } from "./core/accounts";
import { NavProvider } from "./core/nav";
import { I18nProvider } from "./core/i18n";
import { AchievementsProvider } from "./core/achievements";
import { GameProvider } from "./core/game";
import { ModUpdatesProvider } from "./core/modUpdates";
import { UpdaterProvider } from "./core/updater";
import { FriendsProvider } from "./core/friends";

initTheme();

// Hide the browser right-click menu (Refresh, Save as, Inspect...) so Seraph feels like a native app.
document.addEventListener("contextmenu", (e) => e.preventDefault());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <SettingsProvider>
      <I18nProvider>
        <AccountsProvider>
          <AchievementsProvider>
            <GameProvider>
              <ModUpdatesProvider>
                <UpdaterProvider>
                  <FriendsProvider>
                    <NavProvider>
                      <App />
                    </NavProvider>
                  </FriendsProvider>
                </UpdaterProvider>
              </ModUpdatesProvider>
            </GameProvider>
          </AchievementsProvider>
        </AccountsProvider>
      </I18nProvider>
    </SettingsProvider>
  </React.StrictMode>,
);
