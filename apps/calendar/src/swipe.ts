// Swiping the calendar to the day or week before or after: the grid follows a sideways touch drag, then either slides out
// and the next one slides in from the other side, or snaps back (calendar.ts swipeStep decides). A sideways trackpad
// scroll steps too. Vertical drags stay the grid's scroll (the element is `touch-action: pan-y`), and the click that ends
// a swipe opens nothing. With reduced motion it steps without sliding.
import { useEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { swipeStep } from "./calendar";

const OUT_MS = 150;
const IN_MS = 210;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

export function useSwipe(ref: RefObject<HTMLElement | null>, onStep: (dir: 1 | -1) => void, enabled: boolean) {
  const step = useRef(onStep);
  step.current = onStep;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (f: () => void, ms: number) => {
      const t = setTimeout(() => (timers.delete(t), f()), ms);
      timers.add(t);
    };
    const set = (x: number, ms = 0) => {
      el.style.transition = ms ? `transform ${ms}ms ${EASE}` : "none";
      el.style.transform = x ? `translate3d(${x}px, 0, 0)` : "";
    };
    let busy = false;
    let swallowClick = false;
    /** Steps with the slide: out the way it went, the next one in from the other side. */
    const slide = (dir: 1 | -1, from = 0) => {
      if (reduced()) {
        set(0);
        step.current(dir);
        return;
      }
      busy = true;
      const w = el.clientWidth;
      set(from || 0);
      void el.offsetWidth;
      set(-dir * w, OUT_MS);
      later(() => {
        flushSync(() => step.current(dir));
        set(dir * w * 0.6);
        void el.offsetWidth;
        set(0, IN_MS);
        later(() => {
          set(0);
          busy = false;
        }, IN_MS);
      }, OUT_MS);
    };

    let g: { id: number; x: number; y: number; t: number; swiping: boolean } | null = null;
    const down = (e: PointerEvent) => {
      swallowClick = false;
      if (e.pointerType === "mouse" || !e.isPrimary || busy) return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, swiping: false };
    };
    const move = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!g.swiping) {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) return void (g = null); // a scroll
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
        g.swiping = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {}
      }
      // Lags the finger a touch, like it has weight.
      set(dx * 0.92);
    };
    const up = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const s = g;
      g = null;
      if (!s.swiping) return;
      swallowClick = true;
      later(() => (swallowClick = false), 400);
      const dx = e.clientX - s.x;
      const dir = e.type === "pointercancel" ? 0 : swipeStep(dx, e.timeStamp - s.t, el.clientWidth);
      if (dir) slide(dir, dx * 0.92);
      else set(0, reduced() ? 0 : 200);
    };
    const click = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
    };

    // A sideways trackpad scroll: one step per gesture (its momentum doesn't step again).
    let wheel = 0;
    let wheelLocked = false;
    let wheelIdle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      clearTimeout(wheelIdle);
      wheelIdle = setTimeout(() => ((wheel = 0), (wheelLocked = false)), 250);
      if (wheelLocked || busy) return;
      wheel += e.deltaX;
      if (Math.abs(wheel) < 60) return;
      wheelLocked = true;
      slide(wheel > 0 ? 1 : -1);
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("click", click, true);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("click", click, true);
      el.removeEventListener("wheel", onWheel);
      for (const t of timers) clearTimeout(t);
      clearTimeout(wheelIdle);
      set(0);
    };
  }, [enabled]);
}
