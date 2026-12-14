import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { AppIcon } from "./AppIcon";
import { SHOW_IOS_HINT } from "./PwaPrompts";
import { OPEN_URL } from "./HomeSheets";
import { useMenu } from "./useMenu";

/**
 * appOS's own tab, first in the header: Home from anywhere else; on Home, a
 * menu with Install appOS (Chromium's install dialog, or the iOS hint),
 * Settings, Dev and Open by URL. Accounts are in the avatar's menu
 * (src/components/AccountMenu.tsx).
 */
export function HomeTab() {
  const navigate = useNavigate();
  const onHome = useLocation().pathname === "/";
  const { open, setOpen, ref, button, close, onKeyDown } = useMenu();

  useEffect(() => {
    if (!onHome) setOpen(false);
  }, [onHome]);

  const toggle = () => (onHome ? setOpen((o) => !o) : navigate("/"));

  return (
    // Built from the same parts as an app tab (src/Layout.tsx AppTab): the
    // .app-tab box, an .app-tab-link with AppIcon + name, and the trailing
    // .app-tab-close slot, which holds a chevron here instead of a ×.
    <div className={`app-tab home-tab${onHome ? " active" : ""}`} ref={ref} onKeyDown={onKeyDown}>
      <button
        ref={button}
        className="app-tab-link home-tab-button"
        aria-haspopup={onHome ? "menu" : undefined}
        aria-expanded={onHome ? open : undefined}
        aria-current={onHome ? "page" : undefined}
        onClick={toggle}
      >
        <AppIcon name={PRODUCT_NAME} icon="/icons/icon.svg" appKey="appos" />
        <span className="app-tab-name">{PRODUCT_NAME}</span>
      </button>
      <button className="app-tab-close home-tab-chevron" tabIndex={-1} aria-hidden onClick={toggle}>
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden>
          <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && <HomeMenu anchor={button.current} onDone={() => close(false)} />}
    </div>
  );
}

/** appOS's menu, under `anchor`. */
function HomeMenu({ anchor, onDone }: { anchor: HTMLElement | null; onDone: () => void }) {
  const navigate = useNavigate();
  const { canInstall } = usePwa();
  const installable = canInstall || (isIosSafari() && !isStandalone());
  // Fixed under the tab: the header clips its overflow.
  const r = anchor?.getBoundingClientRect();
  const item = (label: string, action: () => void) => (
    <button
      role="menuitem"
      onClick={() => {
        onDone();
        action();
      }}
    >
      {label}
    </button>
  );
  return (
    <div
      className="menu home-menu"
      role="menu"
      aria-label={PRODUCT_NAME}
      style={{ left: Math.max(12, Math.min(r?.left ?? 12, window.innerWidth - 312)), top: (r?.bottom ?? 40) + 8 }}
    >
      {installable &&
        item(`Install ${PRODUCT_NAME}`, () =>
          canInstall ? void promptInstall() : window.dispatchEvent(new Event(SHOW_IOS_HINT)),
        )}
      {item("Settings", () => navigate("/settings"))}
      {item("Dev", () => navigate("/dev"))}
      {item("Open by URL…", () => window.dispatchEvent(new Event(OPEN_URL)))}
      <p className="home-menu-version">
        {PRODUCT_NAME} {PRODUCT_VERSION}
      </p>
    </div>
  );
}
