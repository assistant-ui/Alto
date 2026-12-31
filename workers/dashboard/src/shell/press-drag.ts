import type { PointerEvent as ReactPointerEvent } from "react";

/** How long a touch must hold still to pick an icon up. */
const LIFT_MS = 400;
const MOUSE_SLOP = 4;
const TOUCH_SLOP = 10;

/** One press on an item, from pointerdown to its end. */
export interface Press {
  id: string;
  pointerId: number;
  touch: boolean;
  phase: "pending" | "lifted" | "dragging";
  startX: number;
  startY: number;
  x: number;
  y: number;
  timer?: number;
  /** What the press began on: a touch keeps sending it its moves. */
  target: EventTarget | null;
}

interface Steps<P extends Press> {
  /** A touch held still long enough: the item is up (its menu shows). */
  lift: (p: P) => void;
  /** The item starts moving. Answer false when it can't (it isn't on the page). */
  begin: (p: P) => boolean;
  /** The pointer moved while the item is dragged. */
  drag: (p: P) => void;
  /** The press is over, in the phase it reached. `drop`: let go, not called off. */
  end: (p: P, drop: boolean) => void;
}

/**
 * The press-hold-drag rule the tab strip (useReorder), the cards of all tabs (AllTabs) and Home's icons (useHomeDrag) share: a mouse drag starts after a
 * few pixels; a touch has to hold still for LIFT_MS first, so a swipe still scrolls and a tap still opens; once an item
 * is up, a moving finger drags it instead of scrolling; and the click that ends a lift, a drag or a press for a menu
 * opens nothing: it reaches no caller. Each caller keeps its own placing and moving (`steps`), and its own fields on the press (`make`).
 */
export function pressDrag<P extends Press>(steps: Steps<P>, make: (press: Press) => P) {
  let press: P | null = null;

  /** The click that ends this press opens nothing, whatever it is on. A keyboard's (`detail` 0) never ends one, and the next press has its own. */
  function dropClick(e: MouseEvent) {
    if (!e.detail) return;
    keepClicks();
    e.preventDefault();
    e.stopPropagation();
  }
  function dropsClick() {
    window.addEventListener("click", dropClick, true);
    window.addEventListener("pointerdown", keepClicks, true);
  }
  function keepClicks() {
    window.removeEventListener("click", dropClick, true);
    window.removeEventListener("pointerdown", keepClicks, true);
  }

  function lift() {
    const p = press;
    if (!p || p.phase !== "pending") return;
    p.phase = "lifted";
    dropsClick();
    steps.lift(p);
  }

  function start(p: P) {
    if (!steps.begin(p)) return finish(false);
    p.phase = "dragging";
    dropsClick();
  }

  function onMove(e: PointerEvent) {
    const p = press;
    if (!p || e.pointerId !== p.pointerId) return;
    p.x = e.clientX;
    p.y = e.clientY;
    const dist = Math.hypot(p.x - p.startX, p.y - p.startY);
    if (p.phase === "pending") {
      // A touch that moves before the hold is a scroll; leave it alone.
      if (p.touch) {
        if (dist > TOUCH_SLOP) return finish(false);
      } else if (dist > MOUSE_SLOP) {
        start(p);
      }
    } else if (p.phase === "lifted") {
      if (dist > TOUCH_SLOP / 2) start(p);
    }
    if (press === p && p.phase === "dragging") steps.drag(p);
  }

  function onUp(e: PointerEvent) {
    if (press && e.pointerId === press.pointerId) finish(true);
  }

  /**
   * A mouse press that asks for a menu drags nothing: a Mac's Control-click, which is button 0 as a plain one is. It opens
   * nothing either: Safari ends it with a click, which can come before the menu is up.
   */
  function onMenu() {
    dropsClick();
    finish(false);
  }

  /** Once an item is up, a moving finger drags it instead of scrolling. */
  function onTouchMove(e: Event) {
    if (press && press.phase !== "pending") e.preventDefault();
  }

  function listen(on: boolean, p: P) {
    const set = on ? "addEventListener" : "removeEventListener";
    window[set]("pointermove", onMove as EventListener);
    window[set]("pointerup", onUp as EventListener);
    window[set]("pointercancel", onUp as EventListener);
    if (p.touch) p.target?.[set]("touchmove", onTouchMove, { passive: false });
    else window[set]("contextmenu", onMenu);
  }

  function finish(drop: boolean) {
    const p = press;
    if (!p) return;
    press = null;
    listen(false, p);
    clearTimeout(p.timer);
    steps.end(p, drop);
  }

  return {
    /** The press going on now, if any. */
    current: () => press,
    /** Attach to each item's pointerdown. */
    onPointerDown(id: string, e: ReactPointerEvent) {
      if (press) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const touch = e.pointerType !== "mouse";
      const p = make({ id, pointerId: e.pointerId, touch, phase: "pending", startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, target: e.target });
      press = p;
      if (touch) p.timer = window.setTimeout(lift, LIFT_MS);
      listen(true, p);
    },
    onTouchMove,
    /** Ends the press now: `drop` as if let go, else called off. */
    finish,
  };
}
