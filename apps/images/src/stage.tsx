// The picture on its ground, as large as somebody wants it: whole to start with. Two fingers or a wheel move it, a pinch
// zooms, and with no tool in hand a drag moves it too. With a tool in hand one finger or the mouse is that tool's, and
// Space held down gives the drag back. What a tool is told is in the original's pixels, whatever is cropped or turned.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Pressed, type ReactNode } from "react";
import { at, inverse, type Matrix, type Size } from "../shared/picture";

const LEAST = 0.02;
const MOST = 32;
/** The largest a small picture is made to begin with. */
const WHOLE_MOST = 2;

/** Where the picture is: `fit` for whole and in the middle. `x` and `y`: how far its middle is from there. */
type Spot = { scale: number; x: number; y: number };
/** Where it is in the stage, in the page's pixels. */
export type Frame = { scale: number; left: number; top: number; width: number; height: number };

export type Zoom = { scale: number; fit: boolean; whole: () => void; to: (scale: number) => void; step: (way: 1 | -1) => void };

const STEPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

/** The stage's room for a picture of `size`, and what is seen of it. `asked`: with a field to write in at its foot, which is taller than the tools. */
export function useStage(size: Size | undefined, asked: boolean) {
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size>();
  const [spot, setSpot] = useState<Spot>();
  const measured = useCallback((node: HTMLDivElement | null) => {
    stage.current = node;
    if (!node) return;
    const read = () => setRoom({ w: node.clientWidth, h: node.clientHeight });
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(node);
    return () => {
      stage.current = null;
      sizes.disconnect();
    };
  }, []);

  const narrow = !!room && room.w <= 720;
  // Clear of the bar and of the tools.
  const [side, top, foot] = narrow ? [12, 56, asked ? 156 : 76] : [40, 64, asked ? 168 : 88];
  const whole = room && size ? Math.max(LEAST, Math.min(WHOLE_MOST, (room.w - side * 2) / size.w, (room.h - top - foot) / size.h)) : 1;
  const middle = room ? { x: room.w / 2, y: top + (room.h - top - foot) / 2 } : { x: 0, y: 0 };
  const scale = spot?.scale ?? whole;
  const frame: Frame | undefined = room && size && { scale, left: middle.x + (spot?.x ?? 0) - (size.w * scale) / 2, top: middle.y + (spot?.y ?? 0) - (size.h * scale) / 2, width: size.w * scale, height: size.h * scale };

  const now = { room, size, whole, middle, spot: spot ?? { scale: whole, x: 0, y: 0 } };
  const latest = useRef(now);
  latest.current = now;
  const moveTo = useCallback((next: Spot) => {
    const { room, size } = latest.current;
    if (!room || !size) return;
    // Some of it always stays in sight.
    const far = (long: number, wide: number) => Math.max(0, (long + wide) / 2 - 64);
    const [x, y] = [far(size.w * next.scale, room.w), far(size.h * next.scale, room.h)];
    const to = { scale: next.scale, x: Math.min(x, Math.max(-x, next.x)), y: Math.min(y, Math.max(-y, next.y)) };
    latest.current = { ...latest.current, spot: to };
    setSpot(to);
  }, []);
  /** Zooms, with what is at a point of the stage staying there. Without one that is the middle. */
  const zoomTo = useCallback(
    (to: number, px?: number, py?: number) => {
      const { room, middle, spot } = latest.current;
      if (!room) return;
      const scale = Math.min(MOST, Math.max(LEAST, to));
      const [x, y] = [(px ?? middle.x) - middle.x, (py ?? middle.y) - middle.y];
      moveTo({ scale, x: x - ((x - spot.x) * scale) / spot.scale, y: y - ((y - spot.y) * scale) / spot.scale });
    },
    [moveTo],
  );
  const zoom: Zoom = useMemo(
    () => ({
      scale,
      fit: !spot,
      whole: () => setSpot(undefined),
      to: (next) => zoomTo(next),
      step: (way) => {
        const { scale } = latest.current.spot;
        zoomTo((way > 0 ? STEPS.find((s) => s > scale * 1.01) : STEPS.findLast((s) => s < scale * 0.99)) ?? scale);
      },
    }),
    [scale, spot, zoomTo],
  );
  return { ref: measured, stage, frame, room, zoom, latest, moveTo, zoomTo, whole: () => setSpot(undefined) };
}

/** A press on the picture: `x`, `y` in the original's pixels. `on`: what was pressed. */
export type Press = { x: number; y: number; on: Element; shift: boolean; client: { x: number; y: number } };
/** What follows a press. `moved`: whether it went anywhere before it ended. `stop`: it was no press after all, but the first of two fingers. */
export type Hand = { move?: (to: Press) => void; done?: (to: Press, moved: boolean) => void; stop?: () => void };

export function Stage({ stage: { ref, stage, frame, latest, moveTo, zoomTo, whole }, matrix, press, cursor, children, over }: {
  stage: ReturnType<typeof useStage>;
  matrix: Matrix;
  /** A tool's: undefined for a press it has no use for, which then moves the picture. */
  press?: (at: Press) => Hand | undefined;
  /** How the pointer looks over the picture with a tool in hand: a ring as wide as a brush (in the page's pixels), or a cursor's name. */
  cursor?: number | string;
  /** On the picture, in its frame. */
  children: ReactNode;
  /** Over the stage, not in the frame. */
  over?: ReactNode;
}) {
  const back = useMemo(() => inverse(matrix), [matrix]);
  const space = useRef(false);
  const [held, setHeld] = useState(false);
  const [dragging, setDragging] = useState(false);
  const ring = useRef<HTMLDivElement>(null);

  const told = useRef({ back, frame, press });
  told.current = { back, frame, press };
  const pressOf = (e: { clientX: number; clientY: number; target?: EventTarget | null; shiftKey: boolean }): Press => {
    const box = stage.current!.getBoundingClientRect();
    const { back, frame } = told.current;
    const [x, y] = at(back, (e.clientX - box.left - frame!.left) / frame!.scale, (e.clientY - box.top - frame!.top) / frame!.scale);
    return { x, y, on: e.target as Element, shift: e.shiftKey, client: { x: e.clientX - box.left, y: e.clientY - box.top } };
  };

  useEffect(() => {
    const self = stage.current!;
    // React's own wheel handler can't keep the page from zooming.
    const onWheel = (e: WheelEvent) => {
      if (!told.current.frame || (e.target as Element).closest("[data-scrolls]")) return;
      e.preventDefault();
      const box = self.getBoundingClientRect();
      const { spot } = latest.current;
      const unit = e.deltaMode === 1 ? 16 : 1;
      // A pinch on a trackpad comes as a wheel with Ctrl.
      if (e.ctrlKey || e.metaKey) zoomTo(spot.scale * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.01), e.clientX - box.left, e.clientY - box.top);
      else moveTo({ ...spot, x: spot.x - (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit, y: spot.y - (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit });
    };
    self.addEventListener("wheel", onWheel, { passive: false });
    const key = (e: KeyboardEvent) => {
      if (e.key !== " " || (e.target as Element).closest?.("input, textarea, button, [role='slider'], [contenteditable]")) return;
      e.preventDefault();
      space.current = e.type === "keydown";
      setHeld(space.current);
    };
    addEventListener("keydown", key);
    addEventListener("keyup", key);
    return () => {
      self.removeEventListener("wheel", onWheel);
      removeEventListener("keydown", key);
      removeEventListener("keyup", key);
    };
  }, [stage, latest, moveTo, zoomTo]);

  /** What the fingers and the mouse that are down do together. */
  const down = useRef(new Map<number, { x: number; y: number }>());
  const pen = useRef<number>(undefined);
  const hand = useRef<{ hand?: Hand; from: { x: number; y: number }; moved: boolean; spot: Spot } | undefined>(undefined);
  const pinch = useRef<{ long: number; x: number; y: number; spot: Spot } | undefined>(undefined);
  const both = () => {
    const [a, b] = [...down.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { long: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: Pressed<HTMLDivElement>) => {
    if (!frame || (e.button !== 0 && e.button !== 1) || (e.target as Element).closest("[data-own]")) return;
    // A palm beside a pen isn't a second finger: the pen goes on, and what a palm began before it came is let go.
    if (e.pointerType === "touch" && down.current.has(pen.current!)) return;
    if (e.pointerType === "pen") {
      pen.current = e.pointerId;
      hand.current?.hand?.stop?.();
      hand.current = pinch.current = undefined;
      down.current.clear();
    }
    // Whoever is writing on the picture is done, and nothing under the press is selected.
    if (e.pointerType === "mouse") e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    e.currentTarget.setPointerCapture(e.pointerId);
    down.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (down.current.size === 2) {
      hand.current?.hand?.stop?.();
      hand.current = undefined;
      pinch.current = { ...both(), spot: latest.current.spot };
      return;
    }
    if (down.current.size > 2) return;
    const taken = e.button === 0 && !space.current ? press?.(pressOf(e)) : undefined;
    hand.current = { hand: taken, from: { x: e.clientX, y: e.clientY }, moved: false, spot: latest.current.spot };
    if (!taken) setDragging(true);
  };
  const onPointerMove = (e: Pressed<HTMLDivElement>) => {
    if (ring.current) {
      const box = e.currentTarget.getBoundingClientRect();
      ring.current.style.translate = `${e.clientX - box.left}px ${e.clientY - box.top}px`;
      ring.current.hidden = e.pointerType === "touch" || !!(e.target as Element).closest("[data-own]");
    }
    if (!down.current.has(e.pointerId)) return;
    down.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && down.current.size >= 2) {
      const [was, is] = [pinch.current, both()];
      const box = e.currentTarget.getBoundingClientRect();
      const { middle } = latest.current;
      const scale = Math.min(MOST, Math.max(LEAST, (was.spot.scale * is.long) / Math.max(1, was.long)));
      const [px, py] = [was.x - box.left - middle.x, was.y - box.top - middle.y];
      return moveTo({ scale, x: is.x - box.left - middle.x - ((px - was.spot.x) * scale) / was.spot.scale, y: is.y - box.top - middle.y - ((py - was.spot.y) * scale) / was.spot.scale });
    }
    const one = hand.current;
    if (!one) return;
    if (!one.moved && Math.hypot(e.clientX - one.from.x, e.clientY - one.from.y) < 3) return;
    one.moved = true;
    if (!one.hand) return moveTo({ ...one.spot, x: one.spot.x + e.clientX - one.from.x, y: one.spot.y + e.clientY - one.from.y });
    const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const each of all.length ? all : [e.nativeEvent]) one.hand.move?.(pressOf({ clientX: each.clientX, clientY: each.clientY, target: e.target, shiftKey: e.shiftKey }));
  };
  const onPointerUp = (e: Pressed<HTMLDivElement>) => {
    if (!down.current.delete(e.pointerId)) return;
    if (down.current.size < 2) pinch.current = undefined;
    const one = hand.current;
    hand.current = undefined;
    setDragging(false);
    if (!one?.hand) return;
    if (e.type === "pointercancel") one.hand.stop?.();
    else one.hand.done?.(pressOf(e), one.moved);
  };

  const wide = typeof cursor === "number" ? cursor : undefined;
  return (
    <div
      ref={ref}
      className="stage"
      data-refocus
      tabIndex={-1}
      data-grab={held || !press || undefined}
      data-dragging={dragging || undefined}
      style={{ cursor: held || !press ? undefined : wide === undefined ? (cursor as string) : "none" }}
      onPointerDown={onPointerDown}
      // A finger's tap comes once more, as a mouse's. That one leaves the focus in the field the tap has opened.
      onMouseDown={(e) => !(e.target as Element).closest("[data-own]") && e.preventDefault()}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => ring.current && (ring.current.hidden = true)}
      onDoubleClick={(e) => {
        if (press || !frame || (e.target as Element).closest("[data-own]")) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (Math.abs(frame.scale - 1) < 0.01 || !latest.current.whole || frame.scale !== latest.current.whole) whole();
        else zoomTo(latest.current.whole < 1 ? 1 : latest.current.whole * 2, e.clientX - box.left, e.clientY - box.top);
      }}
    >
      {frame && (
        <div className="sheet" style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}>
          {children}
        </div>
      )}
      {over}
      {wide !== undefined && !held && <div ref={ring} className="ring" hidden style={{ width: wide, height: wide }} />}
    </div>
  );
}

/** A number that an effect should follow only every so often, as the picture's sharpness follows the zoom. */
export function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useLayoutEffect(() => {
    if (Object.is(settled, value)) return;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms, settled]);
  return settled;
}
