import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { AppIcon } from "./AppIcon";
import { useLongPress, type AppsItem } from "./HomeSheets";

/**
 * Home's apps as a board with a Dock (Dashboard.tsx). The apps sit in one grid, with no gaps, and you can drag one to
 * another place in it: the rest close up around it. At the foot of the window is the Dock, a glass bar of the apps
 * you pin: drag an app onto it (or use the app's menu) and it leaves the grid; drag it back out and it returns. Home
 * is plain, or a soft blue wallpaper, picked in the avatar's menu with Theme. All of it is kept on this device only
 * (localStorage), like the order of your tabs.
 *
 * Dragging is for a mouse or pen. On a touch screen a long press still opens the app's menu, which pins it.
 */

export const WALLS = ["none", "sky"] as const;
type Wall = (typeof WALLS)[number];
interface Board {
  /** The grid's order, by app key; an app not in it yet comes after, where it always was. */
  order: string[];
  dock: string[];
  wall: Wall;
}
const KEY = "appos:home-board";
const listeners = new Set<() => void>();

/**
 * How many columns the grid has room for, from its width and the narrowest a column may be (.home-grid in
 * styles.css: 118px, 88px on a phone). Not read off the grid itself, which counts a column an app was put in
 * even when it no longer fits.
 */
const columns = (el: HTMLElement) => Math.max(1, Math.floor(el.clientWidth / (matchMedia("(max-width: 560px)").matches ? 88 : 118)));

function load(): Board {
  // Nothing kept yet: the App Store starts in the Dock.
  const fresh: Board = { order: [], dock: ["store"], wall: "none" };
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? "") as Partial<Board>;
    return {
      order: Array.isArray(b.order) ? b.order : [],
      dock: Array.isArray(b.dock) ? b.dock : fresh.dock,
      wall: WALLS.includes(b.wall as Wall) ? (b.wall as Wall) : fresh.wall,
    };
  } catch {
    return fresh;
  }
}

function write(next: Board) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage is full or off: the change lasts until the page goes.
  }
}

/** The wallpaper, picked in the avatar's menu. A drag keeps whatever is chosen now, so it cannot write an older one back. */
export function setHomeWall(wall: Wall) {
  write({ ...load(), wall });
  for (const tell of listeners) tell();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

export const useHomeWall = () => useSyncExternalStore(subscribe, () => load().wall, () => "none" as const);

/** The Dock's keys, to read and change from an app's menu. */
export function useHomeBoard() {
  const [board, setBoard] = useState(load);
  useEffect(() => subscribe(() => setBoard(load())), []);
  const save = (next: Board) => {
    const full = { ...next, wall: load().wall };
    setBoard(full);
    write(full);
  };
  return {
    board,
    save,
    inDock: (key: string) => board.dock.includes(key),
    toggleDock: (key: string) =>
      save({ ...board, dock: board.dock.includes(key) ? board.dock.filter((k) => k !== key) : [...board.dock, key] }),
  };
}

export function HomeBoard({
  items,
  state,
  onDockMenu,
}: {
  items: AppsItem[];
  state: ReturnType<typeof useHomeBoard>;
  /** A right-click on a Dock icon. */
  onDockMenu: (item: AppsItem, x: number, y: number) => void;
}) {
  const { board, save } = state;
  const grid = useRef<HTMLUListElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const longPress = useLongPress();
  // The click that ends a drag opens nothing.
  const dragged = useRef(false);
  const [drag, setDrag] = useState<{ key: string; dx: number; dy: number; overDock: boolean } | null>(null);

  const docked = board.dock.map((k) => items.find((a) => a.key === k)).filter((a): a is AppsItem => !!a);
  // The grid: everything not in the Dock, in the kept order, then the rest as they come.
  const at = (key: string) => {
    const i = board.order.indexOf(key);
    return i < 0 ? Infinity : i;
  };
  const shown = items.filter((a) => !board.dock.includes(a.key)).sort((a, b) => at(a.key) - at(b.key));

  const overDock = (x: number, y: number) => {
    const r = dock.current?.getBoundingClientRect();
    return !!r && x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 12 && y <= r.bottom + 12;
  };

  /** The place in the grid under a point: which app it would go before. */
  const placeAt = (x: number, y: number, count: number) => {
    const el = grid.current;
    if (!el) return count;
    const r = el.getBoundingClientRect();
    const n = columns(el);
    const rowGap = parseFloat(getComputedStyle(el).rowGap || "0");
    const rowH = (el.firstElementChild?.getBoundingClientRect().height ?? 96) + rowGap;
    const col = Math.max(0, Math.min(n - 1, Math.floor(((x - r.left) / r.width) * n)));
    const row = Math.max(0, Math.floor((y - r.top) / rowH));
    return Math.min(count, row * n + col);
  };

  function startDrag(a: AppsItem, from: "grid" | "dock", e: React.PointerEvent) {
    dragged.current = false;
    if (e.pointerType === "touch" || e.button !== 0) return;
    const key = a.key;
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - start.x;
      const dy = m.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      // A drag, not an open: what the press started for the app goes.
      if (!moved) a.unpress?.();
      moved = true;
      setDrag({ key, dx, dy, overDock: overDock(m.clientX, m.clientY) });
    };
    const up = (u: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDrag(null);
      if (!moved) return;
      dragged.current = true;
      window.setTimeout(() => (dragged.current = false), 0);
      if (u.type === "pointercancel") return;
      if (overDock(u.clientX, u.clientY)) {
        // Onto the Dock: where it was dropped along the bar.
        const r = dock.current!.getBoundingClientRect();
        const rest = board.dock.filter((k) => k !== key);
        const slot = Math.max(0, Math.min(rest.length, Math.round(((u.clientX - r.left) / r.width) * (rest.length + (from === "dock" ? 1 : 0)))));
        save({ ...board, dock: [...rest.slice(0, slot), key, ...rest.slice(slot)] });
        return;
      }
      // Onto the grid: before the app that is there, the others closing up.
      const keys = shown.map((s) => s.key).filter((k) => k !== key);
      keys.splice(placeAt(u.clientX, u.clientY, keys.length), 0, key);
      save({ ...board, order: keys, dock: board.dock.filter((k) => k !== key) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  const lift = (key: string): CSSProperties | undefined =>
    drag?.key === key ? { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(${drag.overDock ? 0.92 : 1.06})` } : undefined;

  /** What a tile and a Dock icon share: a click opens, unless it ended a drag or a long press; a press or a hover starts the app's frame (src/lib/opening.ts). */
  const tile = (a: AppsItem, from: "grid" | "dock", menu?: (x: number, y: number) => void) => {
    const lp = longPress.handlers(menu);
    return {
      onClick: (e: React.MouseEvent) => {
        const held = longPress.swallowClick();
        if (held || dragged.current) {
          dragged.current = false;
          return e.preventDefault();
        }
        a.open();
      },
      onPointerMove: (e: React.PointerEvent) => {
        lp.onPointerMove(e);
        if (e.pointerType === "mouse" && e.buttons === 0) a.hover?.();
      },
      onPointerLeave: (e: React.PointerEvent) => {
        if (e.pointerType === "mouse" && e.buttons === 0) a.unhover?.();
      },
      onPointerDown: (e: React.PointerEvent) => {
        if (e.button === 0) a.press?.();
        lp.onPointerDown(e);
        startDrag(a, from, e);
      },
      onPointerUp: lp.onPointerUp,
      onPointerCancel: () => {
        lp.onPointerCancel();
        a.unhover?.();
        a.unpress?.();
      },
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
    };
  };

  return (
    <>
      <ul ref={grid} className="app-grid home-grid home-board" aria-label="Apps" data-dragging={drag ? true : undefined}>
        {shown.map((a) => (
          <li key={a.key} data-id={a.key} data-drag={drag?.key === a.key || undefined} style={lift(a.key)}>
            <button
              type="button"
              className="app-icon"
              aria-description={a.update ? "Update available" : undefined}
              {...tile(a, "grid", a.menu)}
              onContextMenu={(e) => {
                if (!a.menu) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                a.menu(e.clientX || r.left + r.width / 2, e.clientY || r.bottom);
              }}
            >
              <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />
              {a.update && <span className="update-badge" aria-hidden="true" title={`Update available: ${a.update}`} />}
              <span className="app-label">{a.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <div ref={dock} className="home-dock" role="toolbar" aria-label="Dock" data-over={drag?.overDock || undefined}>
        {docked.map((a) => (
          <button
            key={a.key}
            type="button"
            className="home-dock-app"
            aria-label={`${a.name}, in the Dock`}
            data-drag={drag?.key === a.key || undefined}
            style={lift(a.key)}
            {...tile(a, "dock", (x, y) => onDockMenu(a, x, y))}
            onContextMenu={(e) => {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              onDockMenu(a, e.clientX || r.left + r.width / 2, e.clientY || r.top);
            }}
          >
            <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />
            <span className="home-dock-label" aria-hidden>
              {a.name}
            </span>
          </button>
        ))}
        {docked.length === 0 && <span className="home-dock-empty">Drag an app here</span>}
      </div>
    </>
  );
}
