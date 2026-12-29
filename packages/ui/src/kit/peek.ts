// A closed left panel that floats over the page while the pointer rests on its toggle, till it has left both: the kit's Panels
// (panels.tsx) and Alto's own sidebar (workers/dashboard/src/shell/sidebar/nav-sidebar.tsx). An entry of its own, so Alto's shell
// loads it without the panels.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** How long the pointer rests on the toggle, moving no further than that (px), before the panel floats in, how long after it left both the panel goes, and how long that takes. */
const REST_MS = 200;
const REST_PX = 4;
const LEFT_MS = 300;
const SLIDE_MS = 300;
/** What keeps it there, wherever the pointer is: a menu or a dialog opened from it, or a drag of an edge. */
const STAYS = '[role=menu], [aria-modal="true"], dialog:modal, [data-sizing]';

/** "out": on its way out. */
export type Peek = "in" | "out" | undefined;

/** `on`: the panel is closed, and may float. `inside`: a selector of what the pointer may be on: the panel, and its toggle. `onRest`: the pointer came to the toggle, or left it. A panel just closed doesn't float back under the pointer that is there: only once that has left and comes again. */
export function usePeek(on: boolean, inside: string): { peek: Peek; onRest: (on: boolean) => void } {
  const [peek, setPeek] = useState<Peek>();
  /** Ends the rest that is on. */
  const rest = useRef<() => void>(undefined);
  // A press of the toggle ends a rest on it too.
  useEffect(() => () => rest.current?.(), [on]);
  const was = useRef(on);
  /** Whether the pointer is on the panel or its toggle, and whether it has been since the panel closed under it. */
  const near = useRef(false);
  const closed = useRef(false);
  useLayoutEffect(() => {
    if (on && !was.current) closed.current = near.current;
    was.current = on;
  }, [on]);
  useEffect(() => {
    const isIn = (e: Event) => e.target instanceof Element && !!e.target.closest(inside);
    const left = () => void (closed.current = false);
    // One comes with no move too, as the page slides under a pointer that is still: that alone doesn't say it has left.
    const onOver = (e: Event) => {
      near.current = isIn(e);
      if (e.target instanceof HTMLIFrameElement) left();
    };
    const onMove = (e: Event) => void (isIn(e) || left());
    // Out of the window.
    const onOut = (e: PointerEvent) => {
      if (e.relatedTarget) return;
      near.current = false;
      left();
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerout", onOut);
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerout", onOut);
    };
  }, [inside]);
  if (!on && peek) setPeek(undefined);
  function onRest(to: boolean) {
    rest.current?.();
    if (!to || !on || closed.current) return;
    let timer: ReturnType<typeof setTimeout>;
    let at: PointerEvent | undefined;
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => (rest.current?.(), setPeek("in")), REST_MS);
    };
    // One that only passes over it doesn't rest.
    const moved = (e: PointerEvent) => {
      if (at && Math.hypot(e.clientX - at.clientX, e.clientY - at.clientY) <= REST_PX) return;
      at = e;
      wait();
    };
    rest.current = () => {
      clearTimeout(timer);
      document.removeEventListener("pointermove", moved);
    };
    document.addEventListener("pointermove", moved);
    wait();
  }
  useEffect(() => {
    if (peek === "out") {
      const gone = setTimeout(() => setPeek(undefined), SLIDE_MS);
      return () => clearTimeout(gone);
    }
    if (!peek) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const leave = () => {
      if (document.querySelector(STAYS)) timer = setTimeout(leave, LEFT_MS);
      else setPeek("out");
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(leave, LEFT_MS);
    };
    const onOver = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(`${inside}, [role=menu]`)) clearTimeout(timer);
      else wait();
    };
    // Out of the window.
    const onOut = (e: PointerEvent) => void (e.relatedTarget || wait());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(STAYS)) setPeek("out");
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("keydown", onKey);
    };
  }, [peek, inside]);
  return { peek, onRest };
}
