import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { Monitor, Moon, Sun } from "lucide-react";
import { notifications, signOut } from "../lib/cloud";
import { useAccounts } from "../lib/accounts";
import { OPEN_SETTINGS } from "../lib/sandbox";
import { setThemePreference, useThemePreference } from "../lib/theme";
import { Avatar } from "./Avatar";
import { isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { AppIcon } from "./AppIcon";
import { SHOW_IOS_HINT } from "./PwaPrompts";
import { requestOpenUrl } from "./HomeSheets";
import { setHomeWall, useHomeWall, WALLS } from "./HomeBoard";
import type { SettingsTab } from "./SettingsDialog";

type Notice = Awaited<ReturnType<typeof notifications>>[number];

/** Opens the Settings dialog at a tab (Layout listens). */
const openSettings = (tab: SettingsTab) => window.dispatchEvent(new CustomEvent(OPEN_SETTINGS, { detail: tab }));

/**
 * appOS's own tab, first in the header: Home, from anywhere. Its menu (accounts, notifications, Settings and the rest)
 * is the avatar's, at the header's end (UserMenu), as most apps keep the person's things under their picture.
 */
export function HomeTab() {
  const navigate = useNavigate();
  const onHome = useLocation().pathname === "/";
  return (
    // Built from the same parts as an app tab (src/Layout.tsx AppTab): the .app-tab box and an .app-tab-link with
    // AppIcon + name.
    <div className={`app-tab home-tab${onHome ? " active" : ""}`}>
      <button className="app-tab-link home-tab-button" aria-current={onHome ? "page" : undefined} onClick={() => navigate("/")}>
        <AppIcon name={PRODUCT_NAME} icon="/icons/icon.svg" appKey="appos" />
        <span className="app-tab-name">{PRODUCT_NAME}</span>
      </button>
    </div>
  );
}

/** A header button's menu: open or not, closed by a press outside, the window losing focus, or Escape. */
function useHeaderMenu() {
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

  return { open, toggle: () => setOpen((o) => !o), close, ref, button, onKeyDown };
}

/**
 * The person's avatar, at the header's end: their appOS picture (or initial), and a menu under it with their
 * accounts, notifications, Settings and Sign out, on every page.
 */
export function UserMenu() {
  const { accounts } = useAccounts();
  const menu = useHeaderMenu();
  const me = accounts.find((a) => a.host === "cloud") ?? accounts[0];
  return (
    <div className="user-menu" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button
        ref={menu.button}
        className="user-menu-button"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={me ? `${me.label}: account and settings` : "Account and settings"}
        onClick={menu.toggle}
      >
        <Avatar label={me?.label ?? "?"} image={me?.image} small />
      </button>
      {menu.open && <HomeMenu anchor={menu.button.current} onDone={() => menu.close(false)} />}
    </div>
  );
}

type NavApi = { canGoBack?: boolean; canGoForward?: boolean };

/**
 * Back and forward, first in the header, as in Finder: they step through where you've been in appOS (Home, apps,
 * files). Each is dimmed when there's nowhere to go, where the browser can tell (its Navigation API).
 */
export function HeaderNav() {
  const navigate = useNavigate();
  useLocation(); // re-render on every move, so the dimming stays right
  const nav = (window as { navigation?: NavApi }).navigation;
  const canBack = nav?.canGoBack ?? true;
  const canForward = nav?.canGoForward ?? true;
  return (
    <div className="header-nav" role="group" aria-label="History">
      <button type="button" className="header-nav-button" aria-label="Back" disabled={!canBack} onClick={() => navigate(-1)}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
          <path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button type="button" className="header-nav-button" aria-label="Forward" disabled={!canForward} onClick={() => navigate(1)}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
          <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Search, in the header: finds apps and files from anywhere. It searches Home, so typing elsewhere goes to Home,
 * and the words live in Home's address (/?q=) so Home's list follows them.
 */
export function HeaderSearch() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const onHome = pathname === "/";
  const value = onHome ? (params.get("q") ?? "") : "";
  const set = (v: string) => navigate({ pathname: "/", search: v ? `?q=${encodeURIComponent(v)}` : "" }, { replace: onHome });
  return (
    <label className="header-search">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        placeholder="Search"
        aria-label="Search apps and files"
        value={value}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.preventDefault();
            set("");
          }
        }}
      />
    </label>
  );
}

/**
 * Create (+), in the header on every page: making or adding apps, apart from the person's own menu. New app (the Dev
 * page, where an app starts and runs as you build it) and Open by link (Home's sheet for an app's link; from another
 * page, Home first, then the sheet).
 */
export function CreateMenu() {
  const navigate = useNavigate();
  const menu = useHeaderMenu();
  const r = menu.open ? menu.button.current?.getBoundingClientRect() : undefined;
  const item = (label: string, action: () => void) => (
    <button
      role="menuitem"
      onClick={() => {
        menu.close(false);
        action();
      }}
    >
      {label}
    </button>
  );
  return (
    <div className="create-menu" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button
        ref={menu.button}
        type="button"
        className="create-menu-icon"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label="Create"
        title="Create"
        onClick={menu.toggle}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
          <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {menu.open && (
        <div
          className="menu home-menu create-menu-list"
          role="menu"
          aria-label="Create"
          style={{ left: Math.max(12, Math.min((r?.right ?? 192) - 180, window.innerWidth - 192)), top: (r?.bottom ?? 40) + 8 }}
        >
          {item("New app", () => navigate("/dev"))}
          {item("Open by link", () => {
            requestOpenUrl();
            if (window.location.pathname !== "/") navigate("/");
          })}
        </div>
      )}
    </div>
  );
}

/** The avatar's menu, its end under `anchor`'s. */
function HomeMenu({ anchor, onDone }: { anchor: HTMLElement | null; onDone: () => void }) {
  const { accounts, cloud } = useAccounts();
  const { canInstall } = usePwa();
  const installable = canInstall || (isIosSafari() && !isStandalone());
  // Fixed under the avatar: the header clips its overflow.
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
      style={{ left: Math.max(12, Math.min((r?.right ?? 312) - 300, window.innerWidth - 312)), top: (r?.bottom ?? 40) + 8 }}
    >
      <button
        role="menuitem"
        className="home-menu-accounts"
        aria-label="Manage accounts"
        onClick={() => {
          onDone();
          openSettings("accounts");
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
      {cloud.status === "signed-in" && <Notifications />}
      {installable &&
        item(`Install ${PRODUCT_NAME}`, () =>
          canInstall ? void promptInstall() : window.dispatchEvent(new Event(SHOW_IOS_HINT)),
        )}
      {item("Settings", () => openSettings("ai"))}
      <ThemeSwitch />
      <BackgroundSwitch />
      {cloud.status === "signed-in" && item("Sign out", () => signOut())}
      <p className="home-menu-version">
        {PRODUCT_NAME} {PRODUCT_VERSION}
      </p>
    </div>
  );
}

/** The cloud's notifications to the person: what apps sent them (appos.notify()). */
function Notifications() {
  const [notes, setNotes] = useState<Notice[] | null>(null);
  useEffect(() => {
    void notifications().then(setNotes, () => setNotes([]));
  }, []);
  return (
    <div className="home-account">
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

/** Light, dark or the device's: a row in the menu, which stays open so the change shows behind it. */
function ThemeSwitch() {
  const preference = useThemePreference();
  const options = [
    { value: "system", label: "System", Icon: Monitor },
    { value: "light", label: "Light", Icon: Sun },
    { value: "dark", label: "Dark", Icon: Moon },
  ] as const;
  return (
    <div className="home-menu-theme">
      <span id="home-menu-theme">Theme</span>
      <div role="radiogroup" aria-labelledby="home-menu-theme">
        {options.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={preference === value}
            aria-label={label}
            title={label}
            onClick={() => setThemePreference(value)}
          >
            <Icon size={14} strokeWidth={1.75} aria-hidden />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Home's background: plain, or the soft blue wallpaper (HomeBoard.tsx). The menu stays open so the page behind it changes. */
function BackgroundSwitch() {
  const wall = useHomeWall();
  const labels = { none: "None", sky: "Sky" } as const;
  return (
    <div className="home-menu-theme home-menu-walls">
      <span id="home-menu-walls">Background</span>
      <div role="radiogroup" aria-labelledby="home-menu-walls">
        {WALLS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={wall === value}
            aria-label={labels[value]}
            title={labels[value]}
            data-wall={value}
            onClick={() => setHomeWall(value)}
          />
        ))}
      </div>
    </div>
  );
}
