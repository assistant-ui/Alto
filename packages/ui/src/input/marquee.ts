// Picking several things at once, as on a desktop and as aiellie.apps' Apps does: on Alto's
// Home and in Browse. A drag that starts on the
// ground draws a band, and the things it touches are picked; Shift or ⌘ with a press on one takes it in or lets it go.
// A touch scrolls instead.
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { MAC, shortcutKey } from "./keys";

/** How far the mouse moves before a press on the ground is a drag. */
const SLOP = 4;

/** Whether a press is one that picks: with Shift, or with ⌘ (Ctrl where there is no ⌘). */
export const chooses = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => e.shiftKey || (MAC ? e.metaKey : e.ctrlKey);
/** Whether a key press is ⌘A (Ctrl+A where there is no ⌘). */
export const choosesAll = (e: KeyboardEvent) => shortcutKey(e) === "a" && (MAC ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey;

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
  useLayoutEffect(() => () => stop.current?.(), []);

  /** Attach to the ground's pointerdown, for presses that land on the ground itself. */
  function onPointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    stop.current?.();
    const { pointerId, clientX: x0, clientY: y0 } = e;
    const turns = chooses(e);
    const before = turns ? latest.current.picked : [];
    const kept = new Set(before);
    let lastHits: string[] | undefined;
    let dragging = false;
    let x = x0;
    let y = y0;
    // Where it started goes with the thing pressed beside, so a scroll under the drag widens the band and moves no start.
    let beside: HTMLElement | undefined;
    for (const box of latest.current.boxes()) {
      const r = box.getBoundingClientRect();
      // One that isn't drawn says nothing of where things went.
      if (!r.height) continue;
      beside = box;
      if (r.bottom > y0) break;
    }
    const was = beside?.getBoundingClientRect();
    let from = { x: x0, y: y0 };
    let frame: number | undefined;
    const pick = (show: boolean) => {
      // Drawn again meanwhile, it is found by its id. Gone, it leaves the start where it last was.
      if (beside && !beside.isConnected) {
        const { id } = beside.dataset;
        beside = [...latest.current.boxes()].find((box) => box.dataset.id === id) ?? beside;
      }
      const now = beside?.getBoundingClientRect();
      if (now?.height) {
        from = { x: x0 + now.left - was!.left, y: y0 + now.top - was!.top };
      }
      const at: Marquee = { left: Math.min(from.x, x), top: Math.min(from.y, y), width: Math.abs(x - from.x), height: Math.abs(y - from.y) };
      const ids: string[] = [];
      for (const box of latest.current.boxes()) {
        const r = box.getBoundingClientRect();
        if (r.right > at.left && r.left < at.left + at.width && r.bottom > at.top && r.top < at.top + at.height) ids.push(box.dataset.id!);
      }
      if (show) setRect((prev) => prev && prev.left === at.left && prev.top === at.top && prev.width === at.width && prev.height === at.height ? prev : at);
      if (lastHits && lastHits.length === ids.length && lastHits.every((id, i) => id === ids[i])) return;
      lastHits = ids;
      if (!turns) return latest.current.onPick(ids);
      const hits = new Set(ids);
      latest.current.onPick([...before.filter((id) => !hits.has(id)), ...ids.filter((id) => !kept.has(id))]);
    };
    const schedule = () => {
      if (!dragging) return;
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        pick(true);
      });
    };
    const track = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return false;
      // A panel separator's hit area extends into the page beside it.
      if (!dragging && document.querySelector('[data-separator="active"]')) {
        end();
        return false;
      }
      x = ev.clientX;
      y = ev.clientY;
      dragging ||= Math.hypot(x - x0, y - y0) >= SLOP;
      return true;
    };
    const move = (ev: PointerEvent) => {
      if (!track(ev)) return;
      if (!dragging) return;
      // The drag picks things, not the page's text.
      ev.preventDefault();
      const selection = getSelection();
      if (selection?.rangeCount) selection.removeAllRanges();
      schedule();
    };
    // It may start on what can be dragged itself (a row in Browse, beside its name): the band is the drag then.
    const still = (d: DragEvent) => (d.preventDefault(), d.stopPropagation());
    const end = () => {
      stop.current = undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("dragstart", still, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setRect(null);
    };
    const up = (ev: PointerEvent) => {
      if (!track(ev)) return;
      end();
      if (dragging) {
        pick(false);
        // Where the drag ended is no click.
        const swallow = (c: MouseEvent) => c.stopPropagation();
        window.addEventListener("click", swallow, true);
        setTimeout(() => window.removeEventListener("click", swallow, true));
      }
      // A click on the ground with nothing picked changes nothing: no new empty list, which would draw the page again.
      if (!dragging && !turns && latest.current.picked.length) latest.current.onPick([]);
    };
    const cancel = (ev?: PointerEvent) => {
      if (ev && ev.pointerId !== pointerId) return;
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
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    window.addEventListener("dragstart", still, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  }

  return { rect, onPointerDown };
}
