import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { pressDrag, type Press } from "./press-drag";
/** Time for a dropped tab to glide into its place. */
const SETTLE_MS = 180;

interface Slot {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Gesture extends Press {
  /** Grid children, in DOM order, captured when the drag starts. */
  lis: HTMLElement[];
  /** Their positions relative to the grid, untransformed. */
  slots: Slot[];
  from: number;
  to: number;
  grabX: number;
  grabY: number;
  /** The strip's scrollLeft when the drag began. */
  scroll0: number;
  /**
   * Screen pixels per CSS pixel of the grid: not 1 inside a scaled
   * container. Positions are measured on screen; moves
   * are set in the grid's own pixels, so they are divided by this.
   */
  scale: number;
  /** The auto-scroll animation frame. */
  raf?: number;
}

interface ReorderOptions<T> {
  items: T[];
  getId: (item: T) => string;
  /** A touch held still long enough: the icon is up, show its menu. */
  onLift: (item: T, x: number, y: number) => void;
  /** The icon started moving; hide anything the lift showed. */
  onDragStart: () => void;
  /** Dropped somewhere new. Called inside flushSync, so update state here. */
  onReorder: (items: T[]) => void;
}

/** A move of (dx, dy) screen pixels, in the grid's own pixels. */
const shift = (s: Gesture, dx: number, dy: number) => `translate(${dx / s.scale}px, ${dy / s.scale}px)`;

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** How close to an edge auto-scroll starts, and its top speed. */
const EDGE_PX = 32;
const SCROLL_PX = 12;

/**
 * Drag-to-reorder for a one-row strip of `<li data-id>` items with different widths (the tab strip). An item moves only
 * sideways and stays inside the strip, the strip auto-scrolls near its edges, and the drop glides into place (FLIP).
 *
 * The press itself (a mouse's few pixels, a touch's hold) is pressDrag's, as
 * Home's icons'. During a drag the DOM order never changes: every item is moved with a transform
 * into its preview slot, and the new order is committed on drop.
 */
export function useReorder<T>(options: ReorderOptions<T>) {
  const opts = useRef(options);
  opts.current = options;
  const gridRef = useRef<HTMLUListElement>(null);

  const [api] = useState(() => {
    const item = (id: string) => opts.current.items.find((i) => opts.current.getId(i) === id);
    /** The item in grid cell `i`. Cells and items differ when an item renders nothing. */
    const itemAt = (s: Gesture, i: number) => item(s.lis[i]?.dataset.id ?? "");

    function lift(s: Gesture) {
      liOf(s.id)?.classList.add("is-lifted");
      const found = item(s.id);
      if (found) opts.current.onLift(found, s.x, s.y);
    }

    function liOf(id: string) {
      return gridRef.current?.querySelector<HTMLElement>(`:scope > li[data-id="${CSS.escape(id)}"]`);
    }

    function begin(s: Gesture) {
      const grid = gridRef.current;
      if (!grid) return false;
      const g = grid.getBoundingClientRect();
      // Only this grid's items: pinned tiles (Home's built-in apps) stay put.
      s.lis = ([...grid.children] as HTMLElement[]).filter((li) => li.dataset.id && item(li.dataset.id));
      s.slots = s.lis.map((li) => {
        const r = li.getBoundingClientRect();
        return { x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height };
      });
      s.from = s.to = s.lis.findIndex((li) => li.dataset.id === s.id);
      if (s.from < 0) return false;
      s.grabX = s.startX - g.left - s.slots[s.from].x;
      s.grabY = s.startY - g.top - s.slots[s.from].y;
      s.scroll0 = grid.scrollLeft;
      s.scale = (grid.offsetWidth && g.width / grid.offsetWidth) || 1;
      // Keep getting moves when the pointer crosses an iframe (an open app).
      try {
        s.lis[s.from].setPointerCapture(s.pointerId);
      } catch {
        // The pointer is already gone.
      }
      grid.classList.add("reordering");
      s.lis[s.from].classList.add("is-dragging");
      s.lis[s.from].classList.remove("is-lifted");
      document.documentElement.classList.add("app-reordering");
      opts.current.onDragStart();
      update(s);
      autoScroll(s);
      return true;
    }

    /** Scrolls the strip while the pointer is near an edge. */
    function autoScroll(s: Gesture) {
      const step = () => {
        const grid = gridRef.current;
        if (!grid || press.current() !== s || s.phase !== "dragging") return;
        const g = grid.getBoundingClientRect();
        const left = s.x - g.left;
        const right = g.right - s.x;
        let v = 0;
        if (left < EDGE_PX) v = -SCROLL_PX * (1 - Math.max(0, left) / EDGE_PX);
        else if (right < EDGE_PX) v = SCROLL_PX * (1 - Math.max(0, right) / EDGE_PX);
        if (v) {
          const before = grid.scrollLeft;
          grid.scrollLeft += v;
          if (grid.scrollLeft !== before) update(s);
        }
        s.raf = requestAnimationFrame(step);
      };
      s.raf = requestAnimationFrame(step);
    }

    /** The x of every item when the items are laid out in `order`. */
    function packed(s: Gesture, order: number[]): number[] {
      const first = s.slots[0];
      const gap = s.slots.length > 1 ? s.slots[1].x - first.x - first.w : 0;
      const xs: number[] = [];
      let cursor = first.x;
      for (const i of order) {
        xs[i] = cursor;
        cursor += s.slots[i].w + gap;
      }
      return xs;
    }

    function orderFor(s: Gesture, to = s.to): number[] {
      const order = s.lis.map((_, i) => i).filter((i) => i !== s.from);
      order.splice(to, 0, s.from);
      return order;
    }

    function update(s: Gesture) {
      const grid = gridRef.current!;
      const g = grid.getBoundingClientRect();
      const self = s.slots[s.from];
      // Content coordinates: the strip may have scrolled since the drag began.
      const scrolled = (grid.scrollLeft - s.scroll0) * s.scale;
      const last = s.slots[s.slots.length - 1];
      const visibleLeft = scrolled + grid.clientLeft * s.scale;
      const visibleRight = scrolled + (grid.clientLeft + grid.clientWidth) * s.scale;
      const min = Math.max(s.slots[0].x, Math.min(visibleLeft, last.x + last.w - self.w));
      const max = Math.min(last.x + last.w - self.w, Math.max(visibleRight - self.w, s.slots[0].x));
      const left = Math.min(max, Math.max(min, s.x - g.left - s.grabX + scrolled));
      s.lis[s.from].style.transform = shift(s, left - self.x, 0);

      // Its slot: the one whose packed position is nearest to where it is.
      // (Comparing centres breaks when widths differ.)
      let to = s.to;
      let best = Infinity;
      for (let t = 0; t < s.lis.length; t++) {
        const d = Math.abs(packed(s, orderFor(s, t))[s.from] - left);
        if (d < best) {
          best = d;
          to = t;
        }
      }
      if (to !== s.to) {
        s.to = to;
        const xs = packed(s, orderFor(s));
        s.lis.forEach((li, i) => {
          if (i === s.from) return;
          const dx = xs[i] - s.slots[i].x;
          li.style.transform = dx ? shift(s, dx, 0) : "";
        });
      }
    }

    function end(s: Gesture, drop: boolean) {
      if (s.raf) cancelAnimationFrame(s.raf);
      if (s.phase === "dragging" && drop) return flipDrop(s);
      if (s.phase === "dragging") reset(s);
      liOf(s.id)?.classList.remove("is-lifted");
    }

    /**
     * A drop: commit the new order at once, then FLIP. Every item is
     * measured where it shows now (the dragged one under the pointer), the
     * DOM is reordered, each is measured again and moved back by the
     * difference, then all glide to zero. Nothing jumps whatever the widths.
     */
    function flipDrop(s: Gesture) {
      const before = new Map(s.lis.map((li) => [li, li.getBoundingClientRect().left]));
      const dragged = s.lis[s.from];
      finish(s);
      if (reducedMotion()) return;
      const moved: HTMLElement[] = [];
      for (const li of s.lis) {
        const dx = before.get(li)! - li.getBoundingClientRect().left;
        if (Math.abs(dx) < 0.5) continue;
        li.style.transition = "none";
        li.style.transform = shift(s, dx, 0);
        moved.push(li);
      }
      if (moved.length === 0) return;
      dragged.classList.add("is-settling");
      void dragged.offsetWidth; // apply the inverted positions before animating
      for (const li of moved) {
        li.style.transition = `transform ${SETTLE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
        li.style.transform = "";
      }
      window.setTimeout(() => {
        for (const li of moved) li.style.transition = "";
        dragged.classList.remove("is-settling");
      }, SETTLE_MS + 40);
    }

    function reset(s: Gesture) {
      gridRef.current?.classList.remove("reordering");
      document.documentElement.classList.remove("app-reordering");
      for (const li of s.lis) {
        li.style.transform = "";
        li.classList.remove("is-dragging", "is-settling", "is-lifted");
      }
    }

    function finish(s: Gesture) {
      const { items, getId } = opts.current;
      // The previewed order of the cells. Items that render no cell keep
      // their places; the cells' items fill theirs in the new order.
      const order = orderFor(s).map((i) => itemAt(s, i));
      const cells = new Set(s.lis.map((li) => li.dataset.id));
      // Transforms and DOM order change in one task, so nothing flashes.
      reset(s);
      if (s.from === s.to || order.some((i) => i === undefined)) return;
      let k = 0;
      const next = items.map((i) => (cells.has(getId(i)) ? order[k++]! : i));
      flushSync(() => opts.current.onReorder(next));
    }

    const press = pressDrag<Gesture>({ lift, begin, drag: update, end }, (p) => ({ ...p, lis: [], slots: [], from: -1, to: -1, grabX: 0, grabY: 0, scroll0: 0, scale: 1 }));

    return {
      gridRef,
      /** Attach to each item's pointerdown. */
      onPointerDown: press.onPointerDown,
      consumeClick: press.consumeClick,
      onTouchMove: press.onTouchMove,
      /** A touch is down on an icon, so the native long-press menu is ours. */
      touchActive() {
        return !!press.current()?.touch;
      },
      dispose: () => press.finish(false),
    };
  });

  // Once an icon is up, a moving finger drags it instead of scrolling. This
  // listener has to exist before the touch starts, or the browser will have
  // already decided to scroll.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const onTouchMove = api.onTouchMove;
    grid.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => grid.removeEventListener("touchmove", onTouchMove);
  });

  useEffect(() => () => api.dispose(), [api]);

  return api;
}
