// The board's camera: panning, zooming, fitting boxes, gliding smoothly to an area, and wheel / trackpad pinch listeners.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { clamp, union, type Box, type Pt } from "../shared/geometry";
import { still } from "./draw";
import { useEvent } from "./use-event";

/** Where the board is in the window: a board point p is on screen at p * k + (x, y). */
export type View = { x: number; y: number; k: number };

export const K_MIN = 0.05;
export const K_MAX = 8;

/** Whether a mouse's wheel zooms, on this device: a view setting, so this browser's storage is enough for it. */
const WHEEL = "canvas:wheel-zooms";

/** A client point in the board's coordinates. */
export const boardAt = (clientX: number, clientY: number, r: DOMRect, v: View): Pt => ({
  x: (clientX - r.left - v.x) / v.k,
  y: (clientY - r.top - v.y) / v.k,
});

export function useBoardViewport(root: RefObject<HTMLDivElement | null>) {
  const [view, setViewNow] = useState<View>({ x: 0, y: 0, k: 1 });
  /** How many times the person moved the view: one that moves by itself (glide) stops for them. */
  const moves = useRef(0);
  const setView = useCallback((next: View | ((v: View) => View)) => {
    moves.current++;
    setViewNow(next);
  }, []);
  const [wheelZooms, setWheelZoomsNow] = useState(() => localStorage.getItem(WHEEL) === "1");
  const setWheelZooms = (on: boolean) => {
    setWheelZoomsNow(on);
    localStorage.setItem(WHEEL, on ? "1" : "0");
  };

  const rect = () => root.current!.getBoundingClientRect();
  const toBoard = (clientX: number, clientY: number, v = view): Pt => boardAt(clientX, clientY, rect(), v);
  /** Zooms to `k`, the board point under `at` (in the window, from the board's corner) staying under it. */
  const zoomAt = (k: number, at?: Pt) =>
    setView((v) => {
      const r = rect();
      const p = at ?? { x: r.width / 2, y: r.height / 2 };
      const next = clamp(k, K_MIN, K_MAX);
      return { k: next, x: p.x - ((p.x - v.x) / v.k) * next, y: p.y - ((p.y - v.y) / v.k) * next };
    });
  /** The view that shows all of `boxes`, clear of the bars (`room`: the pixels left free across, over and under them), no closer than `closest`; with none, the board's middle. */
  function viewOf(boxes: Box[], closest: number, room = { x: 64, top: 76, bottom: 76 }): View {
    const r = rect();
    if (!boxes.length) return { x: r.width / 2, y: r.height / 2, k: 1 };
    const box = union(boxes);
    const k = clamp(Math.min((r.width - room.x) / Math.max(box.w, 1), (r.height - room.top - room.bottom) / Math.max(box.h, 1)), K_MIN, closest);
    return { k, x: r.width / 2 - (box.x + box.w / 2) * k, y: (r.height + room.top - room.bottom) / 2 - (box.y + box.h / 2) * k };
  }
  const fit = (boxes: Box[], closest = 2) => setView(viewOf(boxes, closest));
  /** Goes to `to` in one move, unless the person moves the view meanwhile. */
  function glide(to: View) {
    if (still()) return setViewNow(to);
    const from = view;
    const mine = moves.current;
    const start = performance.now();
    const r = rect();
    const mid = (v: View) => ({ x: (r.width / 2 - v.x) / v.k, y: (r.height / 2 - v.y) / v.k });
    const a = mid(from);
    const b = mid(to);
    const step = (now: number) => {
      if (moves.current !== mine) return;
      const t = clamp((now - start) / 500, 0, 1);
      const e = 1 - (1 - t) ** 3;
      const k = from.k * (to.k / from.k) ** e;
      setViewNow({ k, x: r.width / 2 - (a.x + (b.x - a.x) * e) * k, y: r.height / 2 - (a.y + (b.y - a.y) * e) * k });
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  const onWheel = useEvent((e: WheelEvent) => {
    e.preventDefault();
    const r = rect();
    // A pinch on a trackpad comes as a wheel with Ctrl held.
    if (e.ctrlKey || e.metaKey || (wheelZooms && !e.shiftKey && Math.abs(e.deltaY) >= 4 && !e.deltaX)) zoomAt(view.k * Math.exp(-clamp(e.deltaY, -30, 30) * (e.ctrlKey ? 0.012 : 0.006)), { x: e.clientX - r.left, y: e.clientY - r.top });
    else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
  });
  // Safari's pinch on a trackpad is a gesture of its own.
  const pinchFrom = useRef(1);
  const onGesture = useEvent((e: Event) => {
    e.preventDefault();
    const g = e as Event & { scale: number; clientX: number; clientY: number };
    if (e.type === "gesturestart") return void (pinchFrom.current = view.k);
    const r = rect();
    zoomAt(pinchFrom.current * g.scale, { x: g.clientX - r.left, y: g.clientY - r.top });
  });
  useEffect(() => {
    const el = root.current!;
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGesture);
    el.addEventListener("gesturechange", onGesture);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGesture);
      el.removeEventListener("gesturechange", onGesture);
    };
  }, []);

  return { view, setView, moves, wheelZooms, setWheelZooms, rect, toBoard, zoomAt, viewOf, fit, glide };
}

/**
 * While words are written on the board, moves it so that their caret is clear of the bars: a phone's keyboard takes the
 * lower half of the window, and what is typed can go past its edge. A browser would scroll the board's own box for that,
 * which `view` doesn't know of, and stop under the tools.
 */
export function useCaretInSight(root: RefObject<HTMLDivElement | null>, writing: boolean, view: View, setView: (next: View) => void) {
  const see = useEvent(() => {
    const el = root.current;
    if (!el) return;
    el.scrollTo(0, 0);
    const { focusNode, focusOffset } = getSelection()!;
    const words = el.querySelector("[data-editing] .cv-words");
    if (!focusNode || !words?.contains(focusNode)) return;
    const at = document.createRange();
    at.selectNodeContents(words);
    at.setStart(focusNode, focusOffset);
    const next = at.getClientRects()[0];
    at.collapse(true);
    // On an empty line a caret may have no box: the line's end, which comes next, has. With no words yet, only their element.
    const caret = at.getClientRects()[0] ?? next ?? words.getBoundingClientRect();
    // The bar over the tools on a phone comes first, where there is one.
    const foot = document.querySelector(".cv-style.is-narrow, .cv-tools")?.getBoundingClientRect().top ?? innerHeight;
    const by = (from: number, to: number, low: number, high: number) => (from < low ? low - from : Math.max(low - from, Math.min(0, high - to)));
    const [x, y] = [by(caret.left, caret.right, 16, innerWidth - 16), by(caret.top, caret.bottom, 56, foot - 8)];
    // From the view that is drawn, which was measured: asked twice before the next draw, it goes no further.
    if (x || y) setView({ ...view, x: view.x + x, y: view.y + y });
  });
  useEffect(() => {
    if (!writing) return;
    const el = root.current!;
    // Once the key has moved the caret. Another key, such as Shift, leaves the board where the person moved it.
    const onKey = (e: KeyboardEvent) => /^(Arrow|Home|End|Page)/.test(e.key) && requestAnimationFrame(see);
    addEventListener("resize", see);
    el.addEventListener("keydown", onKey);
    for (const type of ["scroll", "input"]) el.addEventListener(type, see);
    return () => {
      removeEventListener("resize", see);
      el.removeEventListener("keydown", onKey);
      for (const type of ["scroll", "input"]) el.removeEventListener(type, see);
    };
  }, [writing]);
}
