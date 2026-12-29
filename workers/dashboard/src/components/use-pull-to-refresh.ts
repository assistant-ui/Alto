import { useEffect, useRef, type RefObject } from "react";

/** How far the finger goes for the page to follow it one pixel: the pull's give. */
const GIVE = 0.5;
/** How far the page has come down when a let-go loads it again. */
const PULL_PX = 64;
/** The most it comes down. */
const MAX_PX = 112;
/** The page going back up when the finger lets go. */
const BACK_MS = 300;

/**
 * A pull down from the top of a page, on a touch screen, that loads it again (`onRefresh`): the page follows the
 * finger, with give, and goes back up at the let-go. Drawn here rather than left to the browser: the document never
 * scrolls or bounces (tailwind.css html, body), and a home-screen web app or a web view has no pull of its own. A touch
 * something else took (an icon's drag) is never a pull, and neither is one that starts in what the page holds above
 * its ground (ground): a sheet, a dialog (App info, Add's dialogs are inline <dialog>s in it), or a list
 * of its own that can still scroll up, where a drag down is that thing's.
 */
export function usePullToRefresh(ref: RefObject<HTMLElement | null>, onRefresh: () => void) {
  const latest = useRef(onRefresh);
  latest.current = onRefresh;
  useEffect(() => {
    const page = ref.current;
    if (!page || !matchMedia("(pointer: coarse)").matches) return;
    const scroller = page.closest<HTMLElement>(".main") ?? page;
    let start: { x: number; y: number } | null = null;
    let pulled = 0;
    let pulling = false;
    const draw = (px: number, back: boolean) => {
      page.style.transition = back ? `transform ${BACK_MS}ms var(--kit-ease)` : "none";
      page.style.transform = px ? `translateY(${px}px)` : "";
    };
    /** Whether a touch at `target` is on the page's own ground: not in a dialog, nor in anything that can scroll up. */
    const ground = (target: EventTarget | null) => {
      for (let el = target instanceof Element ? target : null; el && el !== page; el = el.parentElement) {
        if (el instanceof HTMLDialogElement || el.scrollTop > 0) return false;
      }
      return true;
    };
    const onStart = (e: TouchEvent) => {
      start = e.touches.length === 1 && scroller.scrollTop <= 0 && ground(e.target) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      pulling = false;
      pulled = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      if (e.defaultPrevented || e.touches.length !== 1) return end(false);
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      // It is a pull once it goes down more than across, from the top; a move up or across is the page's own.
      if (!pulling) {
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        if (dy <= Math.abs(dx) || scroller.scrollTop > 0) return void (start = null);
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      pulled = Math.min(MAX_PX, Math.max(0, dy * GIVE));
      draw(pulled, false);
    };
    const end = (go: boolean) => {
      const load = go && pulling && pulled >= PULL_PX;
      start = null;
      if (pulling) draw(0, true);
      pulling = false;
      pulled = 0;
      if (load) latest.current();
    };
    const onEnd = () => end(true);
    const onCancel = () => end(false);
    page.addEventListener("touchstart", onStart, { passive: true });
    page.addEventListener("touchmove", onMove, { passive: false });
    page.addEventListener("touchend", onEnd);
    page.addEventListener("touchcancel", onCancel);
    return () => {
      page.removeEventListener("touchstart", onStart);
      page.removeEventListener("touchmove", onMove);
      page.removeEventListener("touchend", onEnd);
      page.removeEventListener("touchcancel", onCancel);
      page.style.transform = "";
      page.style.transition = "";
    };
  }, [ref]);
}
