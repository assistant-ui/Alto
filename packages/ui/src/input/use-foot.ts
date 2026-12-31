import { useEffect, useRef, useState, type KeyboardEvent, type RefObject, type SyntheticEvent, type TouchEvent, type WheelEvent } from "react";

/** Where the foot was this long ago is the foot for who goes down: words that come fast push it on ahead of them. */
const LATELY_MS = 300;
/** What goes sideways, over wide code, goes up or down a little, too. */
const SLIP = 8;
const UP = ["ArrowUp", "PageUp", "Home"];
const DOWN = ["ArrowDown", "PageDown", "End", " "];
const footOf = (box: Element) => box.scrollHeight - box.clientHeight;
/**
 * Whether what was pressed or turned scrolls the list: not in a menu or a dialog of a row's, which stands over the page,
 * and not in what still scrolls that way itself, such as a long code block.
 */
function scrollsList(e: SyntheticEvent, up: boolean): boolean {
  const box = e.currentTarget;
  if (e.defaultPrevented || !box.contains(e.target as Element)) return false;
  for (let at = e.target as Element; at !== box; at = at.parentElement!) {
    const { position, overflowY } = getComputedStyle(at);
    if (position === "fixed" || (/auto|scroll/.test(overflowY) && (up ? at.scrollTop > 0 : at.scrollTop < footOf(at) - 1))) return false;
  }
  return true;
}
const typing = (at: EventTarget) => (at as Element).matches("input, textarea, [contenteditable]");

/**
 * Whether a list whose newest is at its foot goes along with what comes. It does until the person goes up, from the first
 * sign of it on: the browser scrolls smoothly, and moving the list meanwhile would stop that. Only going down to the foot
 * (`edge` pixels from it, or less) takes it up again.
 */
function follow(edge: number) {
  let along = true;
  /** Where it was scrolled to last, by anyone, and how much was in it. */
  let top = 0;
  let high = 0;
  /** Where the finger was when it last went up or down, or came. */
  let finger = { x: 0, y: 0 };
  let downAt = -Infinity;
  /** Where the foot has been since LATELY_MS ago, the oldest first. */
  let feet: { at: number; foot: number }[] = [];
  /** Whether a wheel or a finger that went this far goes up or down, not sideways. */
  const upright = (x: number, y: number) => Math.abs(y) > Math.abs(x);
  const goes = (e: SyntheticEvent, up: boolean) => {
    if (!scrollsList(e, up)) return;
    if (!up) downAt = performance.now();
    else if (e.currentTarget.scrollTop > 0) along = false;
  };
  return {
    get along() {
      return along;
    },
    set along(is: boolean) {
      along = is;
    },
    /** The page itself scrolled it: that says nothing of the person. */
    moved(box: Element): void {
      top = box.scrollTop;
      high = box.scrollHeight;
      feet = [{ at: performance.now(), foot: footOf(box) }];
    },
    /** What is in it, or the room for it, changed. */
    changed(box: Element): void {
      const now = performance.now();
      high = box.scrollHeight;
      feet.push({ at: now, foot: footOf(box) });
      while (feet.length > 1 && feet[1]!.at <= now - LATELY_MS) feet.shift();
    },
    onScroll(box: Element): void {
      // By its bar, say. Not where what is in it changed: a browser then moves it so that what is in view stays there.
      if (box.scrollTop < top) {
        if (box.scrollHeight === high && footOf(box) - box.scrollTop > SLIP) along = false;
      } else if (box.scrollTop > top) {
        const now = performance.now();
        while (feet.length > 1 && feet[1]!.at <= now - LATELY_MS) feet.shift();
        const foot = now - downAt < 1000 && feet[0] ? Math.min(feet[0].foot, footOf(box)) : footOf(box);
        if (box.scrollTop >= foot - edge) along = true;
      }
      top = box.scrollTop;
      high = box.scrollHeight;
    },
    onWheel(e: WheelEvent): void {
      // With ctrl it is a pinch, which zooms.
      if (upright(e.deltaX, e.deltaY) && !e.ctrlKey) goes(e, e.deltaY < 0);
    },
    onTouchStart(e: TouchEvent): void {
      const { clientX: x, clientY: y } = e.touches[0]!;
      finger = { x, y };
    },
    onTouchMove(e: TouchEvent): void {
      const { clientX: x, clientY: y } = e.touches[0]!;
      const down = y - finger.y;
      if (Math.abs(down) <= SLIP || !upright(x - finger.x, down)) return;
      goes(e, down > 0);
      finger = { x, y };
    },
    onKeyDown(e: KeyboardEvent): void {
      if (typing(e.target)) return;
      if (UP.includes(e.key) || (e.key === " " && e.shiftKey)) goes(e, true);
      else if (DOWN.includes(e.key)) goes(e, false);
    },
  };
}

/**
 * Keeps the list `box` scrolls at its foot as what is in it changes (words that come, a picture that loads late) or its room
 * shrinks (a phone's keyboard), for as long as the person is there. The handlers go on the element that scrolls; nothing
 * has to be called as something is added. `toFoot` takes the person there, `show` to a row; where the page scrolls it in
 * another way, `moved` says so. `onKept`: it was put at its foot. `holds`: the page itself keeps what is in view in its place
 * as rows come in above it, so the browser doesn't too.
 */
export function useFoot(box: RefObject<HTMLElement | null>, edge: number, { onKept, holds }: { onKept?: () => void; holds?: true } = {}) {
  const [foot] = useState(() => follow(edge));
  const kept = useRef(onKept);
  kept.current = onKept;
  /**
   * As rows go at the top, a browser holds on to those in view: right for who is reading further up. At the foot it would
   * hold on to old ones, and where as much comes as goes the size stays the same, so nothing would tell. This alone sets
   * overflow-anchor on the box.
   */
  const anchor = () => box.current?.style.setProperty("overflow-anchor", foot.along || holds ? "none" : "auto");
  const keep = () => {
    const node = box.current;
    if (!node) return;
    foot.changed(node);
    if (!foot.along) return;
    node.scrollTop = node.scrollHeight;
    foot.moved(node);
    kept.current?.();
  };
  // The box may be drawn later than this is first called (a list that starts as a notice), or anew: it is followed from
  // the render that has it, and the one before it is let go.
  const followed = useRef<{ node: HTMLElement; end: () => void }>(undefined);
  useEffect(() => {
    const node = box.current;
    if (node === (followed.current?.node ?? null)) return;
    followed.current?.end();
    followed.current = undefined;
    if (!node) return;
    anchor();
    const sizes = new ResizeObserver(keep);
    const watch = () => {
      sizes.disconnect();
      for (const el of [node, ...node.children]) sizes.observe(el);
    };
    watch();
    const others = new MutationObserver(watch);
    others.observe(node, { childList: true });
    // A field outside the list folds for a moment as it is measured or written over, and the browser moves the list up for
    // it. Put back here, after the page's own handlers, it hasn't moved by the time its scroll event comes.
    const onInput = (e: Event) => void (!node.contains(e.target as Node) && keep());
    document.addEventListener("input", onInput);
    followed.current = { node, end: () => (sizes.disconnect(), others.disconnect(), document.removeEventListener("input", onInput)) };
  });
  useEffect(() => () => (followed.current?.end(), void (followed.current = undefined)), []);
  const settle = (is: boolean) => {
    foot.along = is;
    anchor();
  };
  const then =
    <E,>(handle: (e: E) => void) =>
    (e: E) => {
      handle(e);
      anchor();
    };
  return {
    /** Whether it goes along. */
    get along() {
      return foot.along;
    },
    set along(is: boolean) {
      settle(is);
    },
    toFoot(): void {
      settle(true);
      keep();
    },
    /** Brings `row` to the middle. It goes along from there only where that is the foot. */
    show(row: Element): void {
      const node = box.current;
      if (!node) return;
      const [at, room] = [row.getBoundingClientRect(), node.getBoundingClientRect()];
      const to = node.scrollTop + (at.top + at.bottom - room.top - room.bottom) / 2;
      settle(footOf(node) - to <= edge);
      row.scrollIntoView({ block: "center", behavior: "smooth" });
    },
    moved: () => box.current && foot.moved(box.current),
    handlers: {
      onScroll(): void {
        if (box.current) foot.onScroll(box.current);
        anchor();
      },
      onWheel: then(foot.onWheel),
      onTouchStart: foot.onTouchStart,
      onTouchMove: then(foot.onTouchMove),
      onKeyDown: then(foot.onKeyDown),
    },
  };
}
