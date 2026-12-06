import { useEffect, useRef } from "react";
import { Topbar } from "./components/Topbar";
import { Backdrop } from "./components/Backdrop";
import { TermsGate } from "./components/TermsGate";
import { getPage } from "./core/registry";
import { useNav } from "./core/nav";
import { useAchievements } from "./core/achievements";
import { playSound } from "./core/sound";
import { UpdateBanner } from "./components/UpdateBanner";
import { useSettings } from "./core/settings";
import { useT } from "./core/i18n";
import { api } from "./core/api";
import type { MessageKey } from "./locales/en";

export default function App() {
  const { page } = useNav();
  const Page = getPage(page)?.component;
  const contentRef = useRef<HTMLElement>(null);

  const { refresh: checkAchievements } = useAchievements();
  const t = useT();
  const { settings } = useSettings();
  const presenceOn = settings?.discordPresence ?? false;

  // Discord Rich Presence: say what you are doing in the launcher (only while the setting is on).
  useEffect(() => {
    const key = (`presence.${page}`) as MessageKey;
    api.setPresence(t("presence.title"), t(key) === key ? t("presence.default") : t(key)).catch(() => {});
  }, [page, presenceOn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every page opens scrolled to the top, and achievements are re-checked after what you just did.
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
    checkAchievements();
  }, [page, checkAchievements]);

  // A soft tick on buttons, links and choices (the Sounds setting turns it off).
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest("button, a, select, [role=radio], [role=switch]");
      if (el && !el.hasAttribute("disabled")) playSound("click");
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <>
      <Backdrop playing={page === "home"} />
      <TermsGate />
      <div className="app">
        <Topbar />
        <main ref={contentRef} className="content">
          <UpdateBanner />
          <div className="page-anim" key={page}>
            {Page ? <Page /> : <p className="muted">This page is not available.</p>}
          </div>
        </main>
      </div>
    </>
  );
}
