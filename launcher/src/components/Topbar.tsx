import { getPages } from "../core/registry";
import { useNav } from "../core/nav";
import { useT } from "../core/i18n";
import { Logo } from "./Logo";
import { Titlebar } from "./Titlebar";
import { AccountMenu } from "./AccountMenu";
import { BRAND } from "../core/brand";
import { useModUpdates } from "../core/modUpdates";
import { useFriends } from "../core/friends";

/** Brand, page navigation, account and window buttons in one bar across the top. */
export function Topbar() {
  const { page, go } = useNav();
  const t = useT();
  const { total: modUpdates } = useModUpdates();
  const { pending, unread } = useFriends();
  const friendBadge = pending + unread;
  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <Logo height={30} />
        <span className="brand-name">{BRAND.wordmark.join(" ")}</span>
      </div>
      <nav className="nav">
        {getPages().map((p) => (
          <button key={p.id} className={`nav-item${p.id === page ? " active" : ""}`} onClick={() => go(p.id)} title={t(p.label)}>
            <p.icon size={18} />
            <span className="nav-label">{t(p.label)}</span>
            {p.id === "friends" && friendBadge > 0 && <span className="nav-badge">{friendBadge}</span>}
            {p.id === "instances" && modUpdates > 0 && <span className="nav-badge" title={t("modUpdates.title", { count: modUpdates })}>{modUpdates}</span>}
          </button>
        ))}
      </nav>
      <div className="topbar-spacer" data-tauri-drag-region />
      <AccountMenu />
      <Titlebar />
    </header>
  );
}
