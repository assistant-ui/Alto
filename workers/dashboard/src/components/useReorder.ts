import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";

/** How long a touch must hold still to pick an icon up. */
const LIFT_MS = 400;
const MOUSE_SLOP = 4;
const TOUCH_SLOP = 10;
/** Time for a dropped icon to glide into its slot. Matches the CSS. */
const SETTLE_MS = 180;
/** Time for the other icons to slide to a new preview slot. Matches the CSS. */
const SLIDE_MS = 200;
/** With drop-into: how long the icon waits in a new slot before the others slide. */
const SHIFT_MS = 150;
/** How long the icon must rest over another icon's middle to drop into it. */
const INTO_MS = 550;
/** The middle of an icon, as a fraction of its cell on each side of the centre. */
const MIDDLE = 0.15;

type Phase = "pending" | "lifted" | "dragging" | "settling";

interface Slot {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Gesture {
  id: string;
  pointerId: number;
  touch: boolean;
  phase: Phase;
  startX: number;
  startY: number;
  x: number;
  y: number;
  timer?: number;
  /** Grid children, in DOM order, captured when the drag starts. */
  lis: HTMLElement[];
  /** Their positions relative to the grid, untransformed. */
  slots: Slot[];
  from: number;
  to: number;
  grabX: number;
  grabY: number;
  /** Strip mode: the strip's scrollLeft when the drag began. */
  scroll0: number;
  /**
   * Screen pixels per CSS pixel of the grid: not 1 inside a scaled
   * container (a canvas window). Positions are measured on screen; moves
   * are set in the grid's own pixels, so they are divided by this.
   */
  scale: number;
  /** Strip mode: the auto-scroll animation frame. */
  raf?: number;
  /**
   * Drop-into: the slot the icon is over but the others haven't slid for
   * yet. They slide once it rests there (SHIFT_MS, while `shiftTimer` runs),
   * or never while it's over an icon's middle. A drop lands here either way.
   */
  pending?: number;
  shiftTimer?: number;
  /** Drop-into: the icon under the dragged one's middle, and the one it will drop into. */
  candidate?: number;
  intoTimer?: number;
  into?: number;
  /** Outside `outside()`: a drop there calls onDropOutside. */
  out?: boolean;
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
  /**
   * "x": a one-row strip of items with different widths (tabs). The item
   * only moves sideways, stays inside the strip, the strip auto-scrolls near
   * its edges, and the drop glides into place (FLIP). Default: a grid of
   * equal cells.
   */
  axis?: "x";
  /**
   * Grid mode: resting the icon over the middle of another (INTO_MS) and
   * dropping it there calls this instead of reordering (folders).
   */
  onDropInto?: (item: T, target: T) => void;
  canDropInto?: (item: T, target: T) => boolean;
  /** Grid mode: a drop outside this element (a folder's sheet) calls onDropOutside. */
  outside?: () => HTMLElement | null;
  onDropOutside?: (item: T) => void;
}

/** A move of (dx, dy) screen pixels, in the grid's own pixels. */
const shift = (s: Gesture, dx: number, dy: number) => `translate(${dx / s.scale}px, ${dy / s.scale}px)`;

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Strip mode: how close to an edge auto-scroll starts, and its top speed. */
const EDGE_PX = 32;
const SCROLL_PX = 12;

/**
 * Drag-to-reorder for a grid of `<li data-id>` items.
 *
 * Mouse drags start after a few pixels of movement. Touch has to hold still
 * for LIFT_MS first, so a swipe still scrolls and a tap still opens. During
 * a drag the DOM order never changes: every item is moved with a transform
 * into its preview slot, and the new order is committed on drop.
 */
export function useReorder<T>(options: ReorderOptions<T>) {
  const opts = useRef(options);
  opts.current = options;
  const gridRef = useRef<HTMLUListElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);

  const [api] = useState(() => {
    const item = (id: string) => opts.current.items.find((i) => opts.current.getId(i) === id);
    /** The item in grid cell `i`. Cells and items differ when an item renders nothing. */
    const itemAt = (s: Gesture, i: number) => item(s.lis[i]?.dataset.id ?? "");

    function lift() {
      const s = gesture.current;
      if (!s || s.phase !== "pending") return;
      s.phase = "lifted";
      suppressClick.current = true;
      liOf(s.id)?.classList.add("is-lifted");
      const found = item(s.id);
      if (found) opts.current.onLift(found, s.x, s.y);
    }

    function liOf(id: string) {
      return gridRef.current?.querySelector<HTMLElement>(`:scope > li[data-id="${CSS.escape(id)}"]`);
    }

    function begin(s: Gesture) {
      const grid = gridRef.current;
      if (!grid) return end(false);
      const g = grid.getBoundingClientRect();
      // Only this grid's items: pinned tiles (Home's built-in apps) stay put.
      s.lis = ([...grid.children] as HTMLElement[]).filter((li) => li.dataset.id && item(li.dataset.id));
      s.slots = s.lis.map((li) => {
        const r = li.getBoundingClientRect();
        return { x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height };
      });
      s.from = s.to = s.lis.findIndex((li) => li.dataset.id === s.id);
      if (s.from < 0) return end(false);
      s.grabX = s.startX - g.left - s.slots[s.from].x;
      s.grabY = s.startY - g.top - s.slots[s.from].y;
      s.scroll0 = grid.scrollLeft;
      s.scale = (grid.offsetWidth && g.width / grid.offsetWidth) || 1;
      s.phase = "dragging";
      suppressClick.current = true;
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
      if (opts.current.axis === "x") autoScroll(s);
    }

    /** Strip mode: scrolls the strip while the pointer is near an edge. */
    function autoScroll(s: Gesture) {
      const step = () => {
        const grid = gridRef.current;
        if (!grid || gesture.current !== s || s.phase !== "dragging") return;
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

    /** Strip mode: x of every item when the items are laid out in `order`. */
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

    function updateStrip(s: Gesture) {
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

    function update(s: Gesture) {
      if (opts.current.axis === "x") return updateStrip(s);
      const g = gridRef.current!.getBoundingClientRect();
      const self = s.slots[s.from];
      const left = s.x - g.left - s.grabX;
      const top = s.y - g.top - s.grabY;
      s.lis[s.from].style.transform = shift(s, left - self.x, top - self.y);

      // Outside the folder's sheet: dropping takes it out.
      const box = opts.current.outside?.()?.getBoundingClientRect();
      const out = !!box && (s.x < box.left || s.x > box.right || s.y < box.top || s.y > box.bottom);
      if (out !== !!s.out) {
        s.out = out;
        s.lis[s.from].classList.toggle("is-leaving", out);
      }

      // The slot nearest the icon's centre is where it would land. The same
      // slot is shown while dragging and committed on drop, in either direction.
      const cx = left + self.w / 2;
      const cy = top + self.h / 2;
      const best = nearest(s, cx, cy);
      const o = opts.current;
      if (!o.onDropInto) {
        if (best !== s.to) slideTo(s, best);
        return;
      }
      // Over another icon's middle: hold still to drop into it; nothing slides.
      const shown = orderFor(s)[best];
      const slot = s.slots[best];
      const moved = itemAt(s, s.from);
      const target = itemAt(s, shown);
      const middle =
        !out &&
        shown !== s.from &&
        moved !== undefined &&
        target !== undefined &&
        Math.abs(slot.x + slot.w / 2 - cx) < slot.w * MIDDLE &&
        Math.abs(slot.y + slot.h / 2 - cy) < slot.h * MIDDLE &&
        (o.canDropInto?.(moved, target) ?? true);
      if (middle) {
        // Nothing slides, but a drop before the hold completes still lands
        // in this slot (a quick drag reorders).
        cancelShift(s);
        if (best !== s.to) s.pending = best;
        if (s.candidate !== shown) {
          setInto(s, undefined);
          s.candidate = shown;
          s.intoTimer = window.setTimeout(() => gesture.current === s && setInto(s, shown), INTO_MS);
        }
        return;
      }
      if (s.candidate !== undefined) {
        s.candidate = undefined;
        setInto(s, undefined);
      }
      // A new slot: the others slide once the icon rests there a moment, so
      // it can reach an icon's middle before that icon moves away. Leaving a
      // middle starts the wait again, so passing over an icon never cancels it.
      if (best === s.to) {
        cancelShift(s);
      } else if (s.pending !== best || s.shiftTimer === undefined) {
        cancelShift(s);
        s.pending = best;
        s.shiftTimer = window.setTimeout(() => {
          if (gesture.current !== s || s.pending !== best) return;
          s.shiftTimer = undefined;
          s.pending = undefined;
          slideTo(s, best);
        }, SHIFT_MS);
      }
    }

    /** Grid mode: the slot whose centre is nearest to (cx, cy). */
    function nearest(s: Gesture, cx: number, cy: number) {
      let best = s.to;
      let bestDist = Infinity;
      s.slots.forEach((slot, i) => {
        const d = (slot.x + slot.w / 2 - cx) ** 2 + (slot.y + slot.h / 2 - cy) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      });
      return best;
    }

    function cancelShift(s: Gesture) {
      clearTimeout(s.shiftTimer);
      s.shiftTimer = undefined;
      s.pending = undefined;
    }

    /** Shows the icon in slot `to`: the others slide out of its way. */
    function slideTo(s: Gesture, to: number) {
      s.to = to;
      layout(s);
    }

    /** Marks (or clears) the icon the dragged one would drop into. */
    function setInto(s: Gesture, i: number | undefined) {
      clearTimeout(s.intoTimer);
      if (s.into !== undefined) s.lis[s.into]?.classList.remove("is-drop-target");
      s.into = i;
      if (i !== undefined) s.lis[i]?.classList.add("is-drop-target");
    }

    /** Slides every other item into its preview slot: the order `orderFor` gives. */
    function layout(s: Gesture) {
      orderFor(s).forEach((i, j) => {
        if (i === s.from) return;
        const li = s.lis[i];
        const dx = s.slots[j].x - s.slots[i].x;
        const dy = s.slots[j].y - s.slots[i].y;
        li.style.transform = dx || dy ? shift(s, dx, dy) : "";
      });
    }

    function onMove(e: PointerEvent) {
      const s = gesture.current;
      if (!s || e.pointerId !== s.pointerId) return;
      s.x = e.clientX;
      s.y = e.clientY;
      const dist = Math.hypot(s.x - s.startX, s.y - s.startY);
      if (s.phase === "pending") {
        // A touch that moves before the hold is a scroll; leave it alone.
        if (s.touch) {
          if (dist > TOUCH_SLOP) end(false);
        } else if (dist > MOUSE_SLOP) {
          begin(s);
        }
      } else if (s.phase === "lifted") {
        if (dist > TOUCH_SLOP / 2) begin(s);
      } else if (s.phase === "dragging") {
        update(s);
      }
    }

    function onUp(e: PointerEvent) {
      const s = gesture.current;
      if (s && e.pointerId === s.pointerId) end(true);
    }

    function listen(on: boolean) {
      if (on) {
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      } else {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      }
    }

    function end(drop: boolean) {
      const s = gesture.current;
      if (!s) return;
      listen(false);
      clearTimeout(s.timer);
      clearTimeout(s.shiftTimer);
      if (s.raf) cancelAnimationFrame(s.raf);
      if (s.phase === "dragging" && drop && opts.current.axis === "x") return flipDrop(s);
      if (s.phase === "dragging" && drop && (s.into !== undefined || s.out)) {
        const moved = itemAt(s, s.from);
        const target = s.into !== undefined ? itemAt(s, s.into) : undefined;
        setInto(s, undefined);
        reset(s);
        gesture.current = null;
        if (moved !== undefined) {
          flushSync(() => (target !== undefined ? opts.current.onDropInto?.(moved, target) : opts.current.onDropOutside?.(moved)));
        }
        return;
      }
      if (s.phase === "dragging" && drop && s.pending !== undefined) {
        // Dropped before the others slid: they slide now, as it lands.
        const to = s.pending;
        cancelShift(s);
        slideTo(s, to);
      }
      if (s.phase !== "dragging" || !drop) {
        if (s.phase === "dragging") reset(s);
        liOf(s.id)?.classList.remove("is-lifted");
        gesture.current = null;
        return;
      }
      // Glide into the slot, then commit the order.
      s.phase = "settling";
      const li = s.lis[s.from];
      const self = s.slots[s.from];
      const target = s.slots[s.to];
      li.classList.add("is-settling");
      li.style.transform = shift(s, target.x - self.x, target.y - self.y);
      // Wait for the others too: they may still be sliding to the same order.
      window.setTimeout(() => finish(s), Math.max(SETTLE_MS, SLIDE_MS));
    }

    /**
     * Strip mode drop: commit the new order at once, then FLIP. Every item is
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
      clearTimeout(s.intoTimer);
      for (const li of s.lis) {
        li.style.transform = "";
        li.classList.remove("is-dragging", "is-settling", "is-lifted", "is-drop-target", "is-leaving");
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
      gesture.current = null;
      if (s.from === s.to || order.some((i) => i === undefined)) return;
      let k = 0;
      const next = items.map((i) => (cells.has(getId(i)) ? order[k++]! : i));
      flushSync(() => opts.current.onReorder(next));
    }

    return {
      gridRef,
      /** Attach to each item's pointerdown. */
      onPointerDown(id: string, e: ReactPointerEvent) {
        suppressClick.current = false;
        if (gesture.current) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        const touch = e.pointerType !== "mouse";
        gesture.current = {
          id,
          pointerId: e.pointerId,
          touch,
          phase: "pending",
          startX: e.clientX,
          startY: e.clientY,
          x: e.clientX,
          y: e.clientY,
          lis: [],
          slots: [],
          from: -1,
          to: -1,
          grabX: 0,
          grabY: 0,
          scroll0: 0,
          scale: 1,
        };
        if (touch) gesture.current.timer = window.setTimeout(lift, LIFT_MS);
        listen(true);
      },
      /** True once for a click that ends a lift or a drag; skip opening. */
      consumeClick() {
        const v = suppressClick.current;
        suppressClick.current = false;
        return v;
      },
      /** A touch is down on an icon, so the native long-press menu is ours. */
      touchActive() {
        return !!gesture.current?.touch;
      },
      /** Dragging or settling; hold off on replacing the list. */
      busy() {
        const p = gesture.current?.phase;
        return p === "dragging" || p === "settling";
      },
      dispose() {
        const s = gesture.current;
        if (!s) return;
        listen(false);
        clearTimeout(s.timer);
        if (s.raf) cancelAnimationFrame(s.raf);
        reset(s);
        gesture.current = null;
      },
    };
  });

  // Once an icon is up, a moving finger drags it instead of scrolling. This
  // listener has to exist before the touch starts, or the browser will have
  // already decided to scroll.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const onTouchMove = (e: TouchEvent) => {
      const p = gesture.current?.phase;
      if (p === "lifted" || p === "dragging" || p === "settling") e.preventDefault();
    };
    grid.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => grid.removeEventListener("touchmove", onTouchMove);
  });

  useEffect(() => () => api.dispose(), [api]);

  return api;
}
