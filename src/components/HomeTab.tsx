import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { notifications, signIn, signOut, useAccount, type AccountUser } from "../lib/cloud";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { AppIcon } from "./AppIcon";
import { SHOW_IOS_HINT } from "./PwaPrompts";
import { OPEN_URL } from "./HomeSheets";
import { getLayoutMode, needsMenuSwitch, setLayoutMode } from "../canvas/layoutMode";

type Notice = Awaited<ReturnType<typeof notifications>>[number];

/**
 * appOS's own tab, first in the header: Home from anywhere else; on Home, a
 * menu with Install appOS (Chromium's install dialog, or the iOS hint), the
 * person's assistant-ui account (Sign in, or who is signed in, their appOS
 * ID, the notifications apps sent them, Sign out) and Dev.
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

/** appOS's menu, under `anchor` (also the canvas launcher's, src/canvas/Launcher.tsx). */
export function HomeMenu({ anchor, onDone }: { anchor: HTMLElement | null; onDone: () => void }) {
  const account = useAccount();
  const navigate = useNavigate();
  const { canInstall } = usePwa();
  const installable = canInstall || (isIosSafari() && !isStandalone());
  const user = account.status === "signed-in" ? account.user : null;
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
      {user && <AccountSection user={user} />}
      {installable &&
        item(`Install ${PRODUCT_NAME}`, () =>
          canInstall ? void promptInstall() : window.dispatchEvent(new Event(SHOW_IOS_HINT)),
        )}
      {account.status === "signed-out" && item("Sign in with assistant-ui", () => signIn())}
      {item("Settings", () => navigate("/settings"))}
      {item("Dev", () => navigate("/dev"))}
      {item("Open by URL…", () => window.dispatchEvent(new Event(OPEN_URL)))}
      {/* Older appOS Desktop builds have no View menu to switch layouts. */}
      {needsMenuSwitch() &&
        item(`Layout: ${getLayoutMode() === "canvas" ? "Canvas" : "Tabs"}`, () =>
          setLayoutMode(getLayoutMode() === "canvas" ? "tabs" : "canvas"),
        )}
      {user && (
        <>
          <hr />
          {item("Sign out", () => signOut())}
        </>
      )}
      <p className="home-menu-version" data-testid="appos-version">
        {PRODUCT_NAME} {PRODUCT_VERSION}
      </p>
    </div>
  );
}

/** The person's picture, or their initial when there is none or it fails to load. */
function Avatar({ user }: { user: AccountUser }) {
  const label = user.name ?? user.email ?? "?";
  const [failed, setFailed] = useState<string | null>(null);
  const image = user.image && failed !== user.image ? user.image : null;
  return (
    <span className="avatar" aria-hidden data-testid="avatar">
      {image ? (
        // Google's avatars refuse requests that carry a referrer.
        <img src={image} alt="" referrerPolicy="no-referrer" onError={() => setFailed(image)} />
      ) : (
        label.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

function AccountSection({ user }: { user: AccountUser }) {
  const [notes, setNotes] = useState<Notice[] | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void notifications().then(setNotes, () => setNotes([]));
  }, []);
  const label = user.name ?? user.email ?? "Account";
  return (
    <div className="home-account">
      <div className="home-account-head">
        <Avatar user={user} />
        <div>
          <p className="account-name" data-testid="account-name">
            {label}
          </p>
          {user.email && user.name && <p className="account-email">{user.email}</p>}
        </div>
      </div>
      <p className="account-label">Your appOS ID</p>
      <p className="account-id">
        <code data-testid="appos-id">{user.id}</code>
        <button
          role="menuitem"
          className="ghost"
          onClick={() => void navigator.clipboard.writeText(user.id).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </p>
      <p className="account-label">Notifications</p>
      {notes === null ? (
        <p className="account-empty">Loading…</p>
      ) : notes.length === 0 ? (
        <p className="account-empty">None yet.</p>
      ) : (
        <ul className="account-notes">
          {notes.slice(0, 8).map((n) => (
            <li key={`${n.at}-${n.title}`}>
              <strong>{n.title}</strong>
              {n.body && <span>{n.body}</span>}
            </li>
          ))}
        </ul>
      )}
      <hr />
    </div>
  );
}
