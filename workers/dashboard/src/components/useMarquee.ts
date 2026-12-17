import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/** How far the mouse moves before a press on the ground is a drag. */
const SLOP = 4;

/** The rectangle being dragged, in the window. */
export interface Marquee {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Home's drag to select: a mouse drag that starts on the ground draws a rectangle, and every icon it touches (`<li
 * data-id>` in an .app-grid, by its tile) is picked. `onPick` gets their ids as the rectangle changes, and none for a
 * click that never became a drag, which clears what was picked. A touch scrolls instead, so this is the mouse's alone.
 */
export function useMarquee(onPick: (ids: string[]) => void) {
  const pick = useRef(onPick);
  pick.current = onPick;
  const [rect, setRect] = useState<Marquee | null>(null);
  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stop.current?.(), []);

  /** Attach to the ground's pointerdown, for presses that land on the ground itself. */
  function onPointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    stop.current?.();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let dragging = false;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < SLOP) return;
      dragging = true;
      // The drag picks icons, not the page's text.
      ev.preventDefault();
      getSelection()?.removeAllRanges();
      const at: Marquee = { left: Math.min(x0, ev.clientX), top: Math.min(y0, ev.clientY), width: Math.abs(ev.clientX - x0), height: Math.abs(ev.clientY - y0) };
      setRect(at);
      const ids: string[] = [];
      for (const li of document.querySelectorAll<HTMLElement>(".app-grid > li[data-id]")) {
        const r = (li.querySelector(".icon-tile") ?? li).getBoundingClientRect();
        if (r.right > at.left && r.left < at.left + at.width && r.bottom > at.top && r.top < at.top + at.height) ids.push(li.dataset.id!);
      }
      pick.current(ids);
    };
    const end = () => {
      stop.current = undefined;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setRect(null);
      if (!dragging) pick.current([]);
    };
    stop.current = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  return { rect, onPointerDown };
}
