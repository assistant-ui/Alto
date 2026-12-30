import { shortcutKey } from "alto-ui/keys";
import { type MouseEvent, type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import type { TimelinePoint } from "./build-timeline";
import { edgeScrollSpeed } from "./edge-scroll";

/** A drag replaces the selection, or, with Cmd/Ctrl held, adds to it or (started on a selected point) takes away. */
type DragMode = "replace" | "add" | "remove";

/**
 * Selecting points for copying. Dragging across points (or shift-clicking) selects them; a drag can start anywhere in
 * the list, not only on a point: it starts from the point nearest the pointer. A click that never left its point jumps
 * to it instead.
 *
 * Held near the top or bottom of the scroller (or past it), a drag scrolls it, faster the closer it gets, so it can reach
 * points out of view without a wheel; scrolling some other way mid-drag extends the selection too.
 *
 * Like selecting files in the Finder, Cmd/Ctrl+click toggles one point, and Cmd/Ctrl+drag adds the points it crosses,
 * or takes them away when it starts on a selected point. Option/Alt keeps a drag to the lane it started on, and
 * Option/Alt+click selects every point of that subject and the subjects under it, with Cmd/Ctrl adding them.
 *
 * On a touch screen, holding a point selects it, and while any are selected, tapping a point adds or removes it.
 * Escape clears the selection and Ctrl/Cmd+C calls `onCopy`. Points are found in `list` by their `data-point-index`,
 * their place in `points`; `parentOf` maps a subject to the one it sits under.
 */
export function usePointSelection(
  points: readonly TimelinePoint[],
  parentOf: ReadonlyMap<string, string>,
  list: RefObject<HTMLElement | null>,
  onJump: (point: TimelinePoint) => void,
  onCopy: () => void,
) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // A point reworded or removed under the selection leaves it: the count and the copy hold only points still there.
  useEffect(() => {
    const live = new Set(points.map((point) => point.key));
    setSelected((prev) => ([...prev].every((key) => live.has(key)) ? prev : new Set([...prev].filter((key) => live.has(key)))));
  }, [points]);
  const selectedRef = useRef(false);
  selectedRef.current = selected.size > 0;
  /** Where a shift-click range starts: a point's key, so it stays with the point when points before it come and go. */
  const anchor = useRef<string | null>(null);
  const drag = useRef<{
    /** The point it started from, by key: points before it can come and go mid-drag (see dragFrom). */
    fromKey: string;
    /** Its index when the drag started, for when that point is gone. */
    from: number;
    moved: boolean;
    empty: boolean;
    y: number;
    mode: DragMode;
    /** The selection when the drag started, which an adding or removing drag changes. */
    base: ReadonlySet<string>;
    /** Set when the drag keeps to one lane: that subject's id. */
    lane?: string;
    /** Where the pointer is now, which scrolling under it changes the point nearest to. */
    pointerY: number;
  } | null>(null);
  /** A finger on a point: held long enough, it selects the point; moved, it was a scroll. */
  const press = useRef<{ timer: number; x: number; y: number; held: boolean } | null>(null);

  const onCopyRef = useRef(onCopy);
  onCopyRef.current = onCopy;

  /** The points from `a` to `b`, on `lane` only when it is given, combined with `base` as `mode` says. */
  const selectRange = (a: number, b: number, mode: DragMode = "replace", base: ReadonlySet<string> = new Set(), lane?: string) => {
    const range = points.slice(Math.min(a, b), Math.max(a, b) + 1).filter((point) => !lane || point.subjectId === lane);
    const next = new Set(mode === "replace" ? [] : base);
    for (const point of range) {
      if (mode === "remove") next.delete(point.key);
      else next.add(point.key);
    }
    setSelected(next);
  };
  /** Every point of a subject and of the subjects under it, added to `base` or in place of it. */
  const selectSubject = (index: number, base?: ReadonlySet<string>) => {
    const subject = points[index]!.subjectId;
    const keys = points.filter((p) => p.subjectId === subject || parentOf.get(p.subjectId) === subject).map((p) => p.key);
    setSelected(new Set([...(base ?? []), ...keys]));
    anchor.current = points[index]!.key;
  };
  function cancelPress() {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }
  const toggle = (index: number) => {
    const key = points[index]!.key;
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
    anchor.current = key;
  };
  const clear = () => {
    setSelected(new Set());
    anchor.current = null;
  };

  /** The index of the point nearest a height on screen, or null when there are none. */
  const nearestPoint = (y: number) => {
    let best: number | null = null;
    let bestDistance = Infinity;
    for (const element of list.current?.querySelectorAll<HTMLElement>("[data-point-index]") ?? []) {
      const rect = element.getBoundingClientRect();
      const distance = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = Number(element.dataset.pointIndex);
      }
    }
    return best;
  };

  // While dragging, the selection runs from where it started to the point nearest the pointer, so gaps between points
  // and the room above and below them still extend it. A drag from empty space waits for the mouse to really move.
  const onDragMove = (event: globalThis.PointerEvent) => {
    if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 8) cancelPress();
    if (!drag.current) return;
    drag.current.pointerY = event.clientY;
    extendDrag();
  };
  /** Where a drag started in `points` as they are now. */
  const dragFrom = (current: NonNullable<typeof drag.current>) => {
    const index = points.findIndex((point) => point.key === current.fromKey);
    return index === -1 ? Math.min(current.from, points.length - 1) : index;
  };
  /** Runs the drag's selection to the point nearest the pointer; `scrolled` counts as moving, as the points moved under it. */
  const extendDrag = (scrolled = false) => {
    const current = drag.current;
    if (!current) return;
    const index = nearestPoint(current.pointerY);
    if (index === null) return;
    const from = dragFrom(current);
    if (!current.moved && !scrolled && (current.empty ? Math.abs(current.pointerY - current.y) < 4 : index === from)) return;
    current.moved = true;
    selectRange(from, index, current.mode, current.base, current.lane);
  };
  const moveRef = useRef(onDragMove);
  moveRef.current = onDragMove;
  const extendRef = useRef(extendDrag);
  extendRef.current = extendDrag;

  // Each frame of a drag, scroll when the pointer is held near an edge, and whenever the list has scrolled (this way or
  // by the wheel), extend the selection to what is under the pointer now. A trackpad can't scroll while it holds a click.
  const startEdgeScroll = () => {
    const scroller = scrollParent(list.current);
    if (!scroller) return;
    const current = drag.current;
    let last = scroller.scrollTop;
    const frame = () => {
      if (!current || drag.current !== current) return;
      const rect = scroller.getBoundingClientRect();
      // Only a drag that is under way: a click on a point near the edge stays a click.
      const speed = current.moved ? edgeScrollSpeed(current.pointerY, rect.top, rect.bottom) : 0;
      if (speed) scroller.scrollTop += speed;
      // A press that hasn't moved yet only counts the scroll once it adds up to more than a nudge.
      if (Math.abs(scroller.scrollTop - last) >= (current.moved ? 1 : 4)) {
        extendRef.current(true);
        last = scroller.scrollTop;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  // A drag ends wherever the mouse is let go; one that never left its point was a click, and a click on empty space
  // clears the selection. The window's listeners are added once and call this render's handlers.
  const onUp = () => {
    // The press stays until its click, which needs to know whether it was held.
    if (press.current) clearTimeout(press.current.timer);
    const current = drag.current;
    drag.current = null;
    if (!current || current.moved) return;
    const from = dragFrom(current);
    if (from === -1) return;
    // A click that never left its point, or the empty space it started in.
    if (current.lane !== undefined) return selectSubject(from, current.mode === "replace" ? undefined : current.base);
    if (current.mode !== "replace") return current.empty ? undefined : toggle(from);
    setSelected(new Set());
    if (!current.empty) onJump(points[from]!);
  };
  const upRef = useRef(onUp);
  upRef.current = onUp;
  const cancelRef = useRef(cancelPress);
  cancelRef.current = cancelPress;
  useEffect(() => {
    const move = (event: globalThis.PointerEvent) => moveRef.current(event);
    const up = () => upRef.current();
    const cancel = () => cancelRef.current();
    const key = (event: KeyboardEvent) => {
      // Not an Escape a dialog, menu or hover card already took to close itself (Radix marks it handled).
      if (event.key === "Escape") return event.defaultPrevented ? undefined : clear();
      // Ctrl/Cmd+C copies the selected points, unless the keys are meant for a text field or selected text.
      const target = event.target as HTMLElement | null;
      const typing = !!target?.closest("input, textarea, [contenteditable='true']");
      if ((event.metaKey || event.ctrlKey) && shortcutKey(event) === "c" && !typing && !window.getSelection()?.toString()) {
        if (!selectedRef.current) return;
        event.preventDefault();
        onCopyRef.current();
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      // A drag cut short by unmounting ends here, and its edge-scroll loop with it.
      drag.current = null;
    };
  }, []);

  const onPointDown = (index: number, event: PointerEvent) => {
    if (event.button !== 0) return;
    if (event.pointerType !== "mouse") {
      cancelPress();
      const timer = window.setTimeout(() => {
        if (!press.current) return;
        press.current.held = true;
        toggle(index);
        navigator.vibrate?.(10);
      }, 450);
      press.current = { timer, x: event.clientX, y: event.clientY, held: false };
      return;
    }
    event.preventDefault();
    const from = anchor.current === null ? -1 : points.findIndex((point) => point.key === anchor.current);
    if (event.shiftKey && from !== -1) return selectRange(from, index);
    anchor.current = points[index]!.key;
    drag.current = {
      fromKey: points[index]!.key,
      from: index,
      moved: false,
      empty: false,
      y: event.clientY,
      pointerY: event.clientY,
      ...dragKind(event, selected.has(points[index]!.key), index),
    };
    startEdgeScroll();
  };
  /** What a drag starting here does, from the keys held: see DragMode, and Option/Alt for keeping to the lane. */
  const dragKind = (event: PointerEvent, onSelected: boolean, index: number) => {
    const adding = event.metaKey || event.ctrlKey;
    return {
      mode: (adding ? (onSelected ? "remove" : "add") : "replace") as DragMode,
      base: selected,
      ...(event.altKey ? { lane: points[index]!.subjectId } : {}),
    };
  };
  // Mouse clicks are handled on pointer up so that drags can select; this is Enter or Space, or a tap.
  const onPointClick = (index: number, event: MouseEvent) => {
    if (event.detail === 0) return onJump(points[index]!);
    const current = press.current;
    press.current = null;
    if (!current || current.held) return;
    if (selected.size > 0) toggle(index);
    else onJump(points[index]!);
  };
  // Pressing anywhere else in the timeline that isn't a button starts a drag from the nearest point.
  const onEmptyDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.pointerType !== "mouse" || drag.current) return;
    // Portalled content, like a point's earlier versions, bubbles here too, but its text is for selecting.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if ((event.target as Element).closest("button, a, input, textarea, [role='button']")) return;
    const index = nearestPoint(event.clientY);
    if (index === null) return;
    event.preventDefault();
    anchor.current = points[index]!.key;
    drag.current = { fromKey: points[index]!.key, from: index, moved: false, empty: true, y: event.clientY, pointerY: event.clientY, ...dragKind(event, false, index) };
    startEdgeScroll();
  };

  return { selected, clear, onPointDown, onPointClick, onEmptyDown };
}

/** The nearest element around `element` that scrolls vertically, or null when none does. */
function scrollParent(element: Element | null): HTMLElement | null {
  for (let el = element?.parentElement ?? null; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}
