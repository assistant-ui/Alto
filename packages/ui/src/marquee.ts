// Picking several things at once, as on a desktop and as aiellie.apps' Apps does (apps/apps/src/select.ts): on Alto's
// Home (workers/dashboard/src/pages/Dashboard.tsx) and in Browse (apps/browse/src/pane.tsx). A drag that starts on the
// ground draws a band, and the things it touches are picked; Shift or ⌘ with a press on one takes it in or lets it go.
// A touch scrolls instead.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/** How far the mouse moves before a press on the ground is a drag. */
const SLOP = 4;
const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);

/** Whether a press is one that picks: with Shift, or with ⌘ (Ctrl where there is no ⌘). */
export const chooses = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => e.shiftKey || (MAC ? e.metaKey : e.ctrlKey);
/** Whether a key press is ⌘A (Ctrl+A where there is no ⌘). */
export const choosesAll = (e: KeyboardEvent) => e.key.toLowerCase() === "a" && (MAC ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey;

/** The band being dragged, in the window. */
export interface Marquee {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A mouse drag that starts on the ground draws a band, and every one of `boxes` it touches is picked, by its `data-id`.
 * `onPick` gets their ids as the band changes, and none for a click that never became a drag, which lets go of what was
 * picked. With Shift or ⌘ held the band turns what it touches: of `picked`, the ones it touches are let go, and the
 * others it touches are taken in. Escape calls it off.
 */
export function useMarquee(picked: string[], onPick: (ids: string[]) => void, boxes: () => Iterable<HTMLElement>) {
  const latest = useRef({ picked, onPick, boxes });
  latest.current = { picked, onPick, boxes };
  const [rect, setRect] = useState<Marquee | null>(null);
  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stop.current?.(), []);

  /** Attach to the ground's pointerdown, for presses that land on the ground itself. */
  function onPointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    stop.current?.();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const turns = chooses(e);
    const before = turns ? latest.current.picked : [];
    let dragging = false;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < SLOP) return;
      dragging = true;
      // The drag picks things, not the page's text.
      ev.preventDefault();
      getSelection()?.removeAllRanges();
      const at: Marquee = { left: Math.min(x0, ev.clientX), top: Math.min(y0, ev.clientY), width: Math.abs(ev.clientX - x0), height: Math.abs(ev.clientY - y0) };
      setRect(at);
      const ids: string[] = [];
      for (const box of latest.current.boxes()) {
        const r = box.getBoundingClientRect();
        if (r.right > at.left && r.left < at.left + at.width && r.bottom > at.top && r.top < at.top + at.height) ids.push(box.dataset.id!);
      }
      latest.current.onPick(turns ? [...before.filter((id) => !ids.includes(id)), ...ids.filter((id) => !before.includes(id))] : ids);
    };
    // It may start on what can be dragged itself (a row in Browse, beside its name): the band is the drag then.
    const still = (d: DragEvent) => (d.preventDefault(), d.stopPropagation());
    const end = () => {
      stop.current = undefined;
      window.removeEventListener("dragstart", still, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setRect(null);
    };
    const up = () => {
      end();
      // Where the drag ended is no click.
      if (dragging) {
        const swallow = (c: MouseEvent) => c.stopPropagation();
        window.addEventListener("click", swallow, true);
        setTimeout(() => window.removeEventListener("click", swallow, true));
      }
      // A click on the ground with nothing picked changes nothing: no new empty list, which would draw the page again.
      if (!dragging && !turns && latest.current.picked.length) latest.current.onPick([]);
    };
    const cancel = () => {
      end();
      if (dragging) latest.current.onPick(before);
    };
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !dragging) return;
      // The band's alone: the page's own Escape would let go of what `before` just put back.
      k.stopPropagation();
      cancel();
    };
    stop.current = end;
    window.addEventListener("dragstart", still, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  }

  return { rect, onPointerDown };
}
