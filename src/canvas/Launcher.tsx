import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { HomeMenu } from "../components/HomeTab";
import { Dashboard } from "../pages/Dashboard";
import { PRODUCT_NAME } from "../name";

// Home on the canvas: a launcher over it (Cmd+K or the appOS button), with
// a search field over Home itself, so apps, built-ins and Recent files work
// exactly as on Home. What it opens isn't placed at once: the canvas
// arms its place tool, and the window opens where it is drawn.

interface Point {
  x: number;
  y: number;
}

let open = false;
/** How the next new window is placed (world coordinates), and until when. */
let placement: { at?: Point; draw: boolean; until: number } | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Opens the launcher; what it opens is drawn on the canvas. */
export function openLauncher() {
  placement = { draw: true, until: Date.now() + 60_000 };
  open = true;
  emit();
}

export function closeLauncher() {
  if (!open) return;
  open = false;
  // The pick's tab is placed right after; anything later goes the usual way.
  if (placement) placement.until = Math.min(placement.until, Date.now() + 1500);
  emit();
}

/** The next new window (opened right now, not from the launcher) centres on `at`. */
export function placeNextWindow(at: Point) {
  placement = { at, draw: false, until: Date.now() + 1500 };
}

/** The next new window (opened right now) is drawn on the canvas (App Store's Open). */
export function drawNextWindow() {
  placement = { draw: true, until: Date.now() + 1500 };
}

/** How a new window should be placed, once. */
export function takePlacement(): { at?: Point; draw: boolean } | undefined {
  const p = placement;
  placement = undefined;
  return p && p.until > Date.now() ? p : undefined;
}

export const useLauncherOpen = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => open,
    () => open,
  );

/** The items arrow keys move between: Home's Recent files / Apps button, the apps, and the files. */
const NAV = ".home .home-view, .home .app-grid .app-icon, .home .file-row-open";

export function Launcher() {
  const isOpen = useLauncherOpen();
  const location = useLocation();
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  // A pick navigates: the launcher is done.
  const navKey = useRef(location.key);
  useEffect(() => {
    if (navKey.current !== location.key) closeLauncher();
    navKey.current = location.key;
  }, [location.key]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setMenu(false);
    input.current?.focus();
    // An app frame under it can't take the keyboard while it's open.
    const keep = () => {
      if (document.activeElement?.tagName === "IFRAME") input.current?.focus();
    };
    window.addEventListener("blur", keep);
    return () => window.removeEventListener("blur", keep);
  }, [isOpen]);

  // The appOS menu closes on a press outside it.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: Event) => {
      const t = e.target as Node;
      if (!panel.current?.querySelector(".home-menu")?.contains(t) && !menuButton.current?.contains(t)) setMenu(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menu]);

  if (!isOpen) return null;

  const items = () => [...(panel.current?.querySelectorAll<HTMLElement>(NAV) ?? [])];

  // Keyboard first: type to filter, arrows move (by position, so up and down
  // follow the grid), Enter opens, Escape closes.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      // A sheet or menu of Home's own closes first.
      if (document.querySelector("dialog[open], .menu[role=menu]:not(.home-menu)")) return;
      if (menu) return setMenu(false);
      e.preventDefault();
      closeLauncher();
      return;
    }
    if (menu) return;
    const all = items();
    const active = document.activeElement as HTMLElement | null;
    const at = active ? all.indexOf(active) : -1;
    if (e.target === input.current) {
      if (e.key === "Enter") {
        e.preventDefault();
        // The first match, not the Recent files / Apps button.
        (all.find((el) => !el.classList.contains("home-view")) ?? all[0])?.click();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        all[0]?.focus();
      }
      return;
    }
    if (at < 0 || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "ArrowLeft") return void (at === 0 ? input.current?.focus() : all[at - 1].focus());
    if (e.key === "ArrowRight") return void all[Math.min(all.length - 1, at + 1)].focus();
    const from = all[at].getBoundingClientRect();
    const down = e.key === "ArrowDown";
    let best: HTMLElement | undefined;
    let bestScore = Infinity;
    for (const el of all) {
      const r = el.getBoundingClientRect();
      const dy = down ? r.top - from.top : from.top - r.top;
      if (dy < 4) continue;
      const score = dy * 4 + Math.abs(r.left + r.width / 2 - (from.left + from.width / 2));
      if (score < bestScore) [best, bestScore] = [el, score];
    }
    if (best) best.focus();
    else if (!down) input.current?.focus();
  };

  return createPortal(
    <div
      className="canvas-launcher-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeLauncher();
      }}
    >
      <div ref={panel} className="canvas-launcher" role="dialog" aria-label="Launcher" aria-modal onKeyDown={onKeyDown}>
        <div className="canvas-launcher-head">
          <svg className="canvas-launcher-search-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden>
            <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            ref={input}
            className="canvas-launcher-search"
            type="search"
            placeholder="Search apps and files"
            aria-label="Search apps and files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            ref={menuButton}
            className="canvas-launcher-menu-button"
            aria-label={`${PRODUCT_NAME} menu`}
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            <AppIcon name={PRODUCT_NAME} icon="/icons/icon.svg" appKey="appos" />
            <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden>
              <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        <div className="canvas-launcher-body">
          <Dashboard query={query} />
        </div>
        {menu && <HomeMenu anchor={menuButton.current} onDone={() => setMenu(false)} />}
      </div>
    </div>,
    document.body,
  );
}
