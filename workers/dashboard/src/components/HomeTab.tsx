import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { notifications } from "../lib/cloud";
import { useAccounts } from "../lib/accounts";
import { listApps, type AppSummary } from "../lib/apps";
import { allGrants, requestPermission } from "../lib/permissions";
import { shownName } from "../lib/shown-name";
import { Avatar } from "./Avatar";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { AppIcon } from "./AppIcon";
import { SHOW_IOS_HINT } from "./PwaPrompts";
import { OPEN_URL } from "./HomeSheets";

type Notice = Awaited<ReturnType<typeof notifications>>[number];

/**
 * appOS's own tab, first in the header: Home from anywhere else; on Home, a
 * menu with Manage accounts (the accounts the shell is signed in to), the
 * notifications apps sent, Install appOS (Chromium's install dialog, or the
 * iOS hint), Settings, Dev and Open by URL.
 */
export function HomeTab() {
  const navigate = useNavigate();
  const onHome = useLocation().pathname === "/";
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!onHome) setOpen(false);
  }, [onHome]);

  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const onDown = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onBlur = () => setOpen(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [open]);

  const toggle = () => (onHome ? setOpen((o) => !o) : navigate("/"));

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  // Arrow keys move between the items, Escape closes.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") return void close();
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(".home-menu [role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + step + items.length) % items.length;
    items[next]?.focus();
  };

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
export function HomeMenu({ anchor, onDone }: { anchor: HTMLElement | null; onDone: () => void }) {
  const { accounts, cloud } = useAccounts();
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
      <button
        role="menuitem"
        className="home-menu-accounts"
        aria-label="Manage accounts"
        onClick={() => {
          onDone();
          navigate("/accounts");
        }}
      >
        {accounts.length > 0 && (
          <span className="avatar-stack" aria-hidden>
            {accounts.slice(0, 3).map((a) => (
              <Avatar key={a.host} label={a.label} image={a.image} small />
            ))}
          </span>
        )}
        <span className="home-menu-accounts-text">
          Manage accounts
          <small>
            {accounts.length === 0 ? "Not signed in" : accounts.length === 1 ? accounts[0].label : `${accounts.length} accounts`}
          </small>
        </span>
      </button>
      {cloud.status === "signed-in" && <Notifications onDone={onDone} />}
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

/**
 * The cloud's notifications to the person: what apps sent them (appos.notify()). An app that may push them
 * (appos.notifications) and was never asked is asked from its newest notice here (src/lib/push.ts).
 */
function Notifications({ onDone }: { onDone: () => void }) {
  const [notes, setNotes] = useState<Notice[] | null>(null);
  const [unasked, setUnasked] = useState<AppSummary[]>([]);
  useEffect(() => {
    void notifications().then(setNotes, () => setNotes([]));
    void Promise.all([listApps(), allGrants()]).then(
      ([apps, grants]) => setUnasked(apps.filter((a) => a.notifications && !grants[a.bundleId]?.notifications)),
      () => {},
    );
  }, []);
  const asked = new Set<string>();
  return (
    <div className="home-account">
      <p className="account-label">Notifications</p>
      {notes === null ? (
        <p className="account-empty">Loading…</p>
      ) : notes.length === 0 ? (
        <p className="account-empty">None yet.</p>
      ) : (
        <ul className="account-notes">
          {notes.slice(0, 8).map((n) => {
            const app = asked.has(n.app) ? undefined : unasked.find((a) => a.bundleId === n.app);
            if (app) asked.add(n.app);
            return (
              <li key={`${n.at}-${n.title}`}>
                <strong>{n.title}</strong>
                {n.body && <span>{n.body}</span>}
                {app && (
                  <button
                    role="menuitem"
                    onClick={() => {
                      onDone();
                      void requestPermission(app, "notifications");
                    }}
                  >
                    Allow notifications from {shownName(app.name)}…
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <hr />
    </div>
  );
}
