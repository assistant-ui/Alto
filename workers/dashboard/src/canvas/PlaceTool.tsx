import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AppIcon } from "../components/AppIcon";
import { getApp } from "../lib/apps";
import { getLiveFile, liveFileTitle } from "../lib/live-files";
import { isBrowserId, isStartId, isStoreId, isTerminalId, startAppId } from "../terminal/bridge";
import type { Camera, Rect } from "./geometry";

// Placing a new window: the app picked in the launcher (or the App Store)
// isn't opened at once. A crosshair takes over the canvas: press, drag and
// let go, and the window opens in that rectangle (world coordinates, title
// bar included). A click, or a drag too small for a window, opens it at its
// default size centred on the click. Shift keeps the default's proportions.
// Escape or a right-click cancels. The camera never moves.

/** The smallest drawn window (world units, title bar included). */
const MIN_PLACE = { w: 240, h: 160 };

interface Label {
  name: string;
  icon?: string;
  appKey: string;
}

const BUILTIN = (id: string): Label | undefined =>
  isTerminalId(id)
    ? { name: "Terminal", icon: "/icons/terminal.svg", appKey: "terminal" }
    : isBrowserId(id)
      ? { name: "Browser", icon: "/icons/browser.svg", appKey: "browser" }
      : isStoreId(id)
        ? { name: "App Store", icon: "/icons/store.svg", appKey: "store" }
        : undefined;

/** The name and icon of what `id` opens, before it runs. */
function useLabel(id: string): Label {
  const [label, setLabel] = useState<Label>(() => BUILTIN(id) ?? { name: "the app", appKey: id });
  useEffect(() => {
    const builtin = BUILTIN(id);
    if (builtin) return setLabel(builtin);
    let live = true;
    void (async () => {
      const g = await getLiveFile(id);
      // A start page is its app's (src/start).
      const app = await getApp(g?.app ?? (isStartId(id) ? startAppId(id) : id));
      if (!live || !app) return;
      setLabel({ name: g ? liveFileTitle(g, app) : app.name, icon: app.icon, appKey: app.key });
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [id]);
  return label;
}

interface Point {
  x: number;
  y: number;
}

export function PlaceTool({
  id,
  camera,
  size,
  onPlace,
  onCancel,
}: {
  id: string;
  camera: Camera;
  /** The window's default size (world units, title bar included). */
  size: { w: number; h: number };
  /** The window's outer rect (world units, title bar included). */
  onPlace: (r: Rect) => void;
  onCancel: () => void;
}) {
  const label = useLabel(id);
  const el = useRef<HTMLDivElement>(null);
  const start = useRef<{ pointer: number; at: Point }>(undefined);
  const [drawn, setDrawn] = useState<Rect>();
  const [cursor, setCursor] = useState<Point>();

  // Escape cancels, before anything else on the page sees it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [onCancel]);

  const toWorld = (e: { clientX: number; clientY: number }): Point => {
    const box = el.current!.getBoundingClientRect();
    return { x: (e.clientX - box.left - camera.x) / camera.z, y: (e.clientY - box.top - camera.y) / camera.z };
  };
  const rectTo = (a: Point, b: Point, keepRatio: boolean): Rect => {
    let w = Math.abs(b.x - a.x);
    let h = Math.abs(b.y - a.y);
    if (keepRatio) {
      const ratio = size.w / size.h;
      if (w / ratio > h) h = w / ratio;
      else w = h * ratio;
    }
    return { x: b.x < a.x ? a.x - w : a.x, y: b.y < a.y ? a.y - h : a.y, w, h };
  };
  const big = (r: Rect) => r.w >= MIN_PLACE.w && r.h >= MIN_PLACE.h;

  const down = (e: ReactPointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button === 2) return onCancel();
    if (e.button !== 0 || start.current) return;
    el.current!.setPointerCapture(e.pointerId);
    start.current = { pointer: e.pointerId, at: toWorld(e) };
    setDrawn({ ...start.current.at, w: 0, h: 0 });
  };
  const move = (e: ReactPointerEvent) => {
    const box = el.current!.getBoundingClientRect();
    setCursor({ x: e.clientX - box.left, y: e.clientY - box.top });
    const s = start.current;
    if (s?.pointer !== e.pointerId) return;
    setDrawn(rectTo(s.at, toWorld(e), e.shiftKey));
  };
  const up = (e: ReactPointerEvent) => {
    const s = start.current;
    if (s?.pointer !== e.pointerId) return;
    start.current = undefined;
    const r = rectTo(s.at, toWorld(e), e.shiftKey);
    setDrawn(undefined);
    const placed = big(r)
      ? r
      : { x: s.at.x - size.w / 2, y: s.at.y - size.h / 2, w: size.w, h: size.h };
    onPlace({ x: Math.round(placed.x), y: Math.round(placed.y), w: Math.round(placed.w), h: Math.round(placed.h) });
  };

  const screen = drawn && {
    left: drawn.x * camera.z + camera.x,
    top: drawn.y * camera.z + camera.y,
    width: drawn.w * camera.z,
    height: drawn.h * camera.z,
  };
  const dragging = !!drawn && drawn.w * camera.z + drawn.h * camera.z > 4;

  return (
    <div
      ref={el}
      className="canvas-place"
      data-testid="place-tool"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        start.current = undefined;
        setDrawn(undefined);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="canvas-place-pill" role="status" onPointerDown={(e) => e.stopPropagation()}>
        <AppIcon name={label.name} icon={label.icon} appKey={label.appKey} />
        <span>
          Draw where <b>{label.name}</b> should go
        </span>
        <span className="canvas-place-sep" aria-hidden>
          ·
        </span>
        <button type="button" onClick={onCancel}>
          Esc to cancel
        </button>
      </div>
      {dragging && screen && drawn && (
        <div className={`canvas-place-preview${big(drawn) ? "" : " small"}`} style={screen} data-testid="place-preview">
          <AppIcon name={label.name} icon={label.icon} appKey={label.appKey} />
          <span className="canvas-place-name">{label.name}</span>
          <span className="canvas-place-size">
            {big(drawn) ? `${Math.round(drawn.w)} × ${Math.round(drawn.h)}` : "Default size"}
          </span>
        </div>
      )}
      {!dragging && cursor && (
        <div className="canvas-place-ghost" style={{ left: cursor.x + 14, top: cursor.y + 14 }} aria-hidden>
          <AppIcon name={label.name} icon={label.icon} appKey={label.appKey} />
        </div>
      )}
    </div>
  );
}
