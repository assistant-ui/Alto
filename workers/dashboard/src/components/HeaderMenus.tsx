import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { notifications, signIn, signOut } from "../lib/cloud";
import { useAccounts } from "../lib/accounts";
import { listApps, type AppSummary } from "../lib/apps";
import { allGrants, requestPermission } from "../lib/permissions";
import { shownName } from "../lib/shown-name";
import { openWhenReady } from "../lib/opening";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { openRemoteApp } from "../lib/remote-apps";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { Avatar } from "./Avatar";
import { OpenUrlSheet } from "./HomeSheets";
import { SHOW_IOS_HINT } from "./PwaPrompts";

type Notice = Awaited<ReturnType<typeof notifications>>[number];

/** Last in the header, across from appOS's tab: New, and the person's avatar with its menu. */
export function HeaderMenus() {
  return (
    <div className="header-menus">
      <NewMenu />
      <AccountMenu />
    </div>
  );
}

/**
 * A header button's dropdown menu: closes on a press outside or when the
 * window loses focus (a press in an app's frame); arrow keys, Home and End
 * move between its items, Escape closes it and gives focus back to the button.
 */
function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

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

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") {
      setOpen(false);
      return void button.current?.focus();
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menu] [role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + step + items.length) % items.length;
    items[next]?.focus();
  };

  /** The menu, fixed under the button and flush with its right edge: the header clips its overflow. */
  const list = (label: string, children: ReactNode) => {
    const r = button.current?.getBoundingClientRect();
    return (
      <div
        className="menu header-menu"
        role="menu"
        aria-label={label}
        style={{ right: Math.max(12, window.innerWidth - (r?.right ?? window.innerWidth)), top: (r?.bottom ?? 40) + 8 }}
      >
        {children}
      </div>
    );
  };

  /** An item that closes the menu, then acts. */
  const item = (label: ReactNode, action: () => void) => (
    <button
      role="menuitem"
      onClick={() => {
        setOpen(false);
        action();
      }}
    >
      {label}
    </button>
  );

  return { open, setOpen, ref, button, onKeyDown, list, item };
}

/** New: Dev (the person's own apps, and new ones) and Open by URL (an app from its address). */
function NewMenu() {
  const navigate = useNavigate();
  const menu = useMenu();
  const [openUrl, setOpenUrl] = useState(false);
  const go = (id: string) => openWhenReady(id, () => navigate(`/apps/${id}`));

  return (
    <div ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button
        ref={menu.button}
        className="ghost header-new"
        aria-label="New"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={() => menu.setOpen((o) => !o)}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d="M6 1.5v9M1.5 6h9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <span>New</span>
      </button>
      {menu.open &&
        menu.list(
          "New",
          <>
            {menu.item("Dev", () => navigate("/dev"))}
            {menu.item("Open by URL…", () => setOpenUrl(true))}
          </>,
        )}
      {openUrl && <OpenUrlSheet onClose={() => setOpenUrl(false)} onOpen={async (url) => go((await openRemoteApp(url)).id)} />}
    </div>
  );
}

/**
 * The person's avatar (the first signed-in account's face, or a blank one) and
 * appOS's menu: Manage accounts (the accounts the shell is signed in to), the
 * notifications apps sent, Install appOS (Chromium's install dialog, or the
 * iOS hint), Settings, and Sign in or Sign out of the appOS Cloud (where it has a sign-in).
 */
function AccountMenu() {
  const { accounts, cloud } = useAccounts();
  const navigate = useNavigate();
  const menu = useMenu();
  const { canInstall } = usePwa();
  const installable = canInstall || (isIosSafari() && !isStandalone());
  const first = accounts[0];

  return (
    <div ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button
        ref={menu.button}
        className="header-avatar"
        aria-label={first ? `${PRODUCT_NAME} menu: ${first.label}` : `${PRODUCT_NAME} menu: not signed in`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={() => menu.setOpen((o) => !o)}
      >
        {first ? (
          <Avatar label={first.label} image={first.image} />
        ) : (
          <span className="avatar avatar-blank" aria-hidden>
            <svg viewBox="0 0 16 16" width="16" height="16">
              <circle cx="8" cy="5.5" r="2.75" fill="currentColor" />
              <path d="M2.5 14c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5z" fill="currentColor" />
            </svg>
          </span>
        )}
      </button>
      {menu.open &&
        menu.list(
          PRODUCT_NAME,
          <>
            {menu.item(
              <>
                {accounts.length > 0 && (
                  <span className="avatar-stack" aria-hidden>
                    {accounts.slice(0, 3).map((a) => (
                      <Avatar key={a.host} label={a.label} image={a.image} small />
                    ))}
                  </span>
                )}
                <span className="header-menu-accounts">
                  Manage accounts
                  <small>
                    {accounts.length === 0 ? "Not signed in" : accounts.length === 1 ? accounts[0].label : `${accounts.length} accounts`}
                  </small>
                </span>
              </>,
              () => navigate("/accounts"),
            )}
            {cloud.status === "signed-in" && <Notifications onDone={() => menu.setOpen(false)} />}
            {installable &&
              menu.item(`Install ${PRODUCT_NAME}`, () =>
                canInstall ? void promptInstall() : window.dispatchEvent(new Event(SHOW_IOS_HINT)),
              )}
            {menu.item("Settings", () => navigate("/settings"))}
            {cloud.status === "signed-out" && menu.item("Sign in", () => signIn())}
            {cloud.status === "signed-in" && menu.item("Sign out", signOut)}
            <p className="header-menu-version">
              {PRODUCT_NAME} {PRODUCT_VERSION}
            </p>
          </>,
        )}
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
    <div className="header-menu-notes">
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
