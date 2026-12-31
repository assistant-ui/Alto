import { startTransition, useEffect, useReducer } from "react";
import { onPageBack } from "../storage/on-page-away";

const drawn = new Set<() => void>();
let stop: (() => void) | undefined;

/** As a transition: a long list drawn again never keeps the person waiting. */
const next = () => startTransition(() => drawn.forEach((draw) => draw()));

function start() {
  const timer = setInterval(() => document.visibilityState === "visible" && next(), 60_000);
  const away = onPageBack(next);
  return () => (clearInterval(timer), away());
}

/** Draws the component again every minute the page is seen, and as the person comes back to it: one that says how long ago something was (alto-ui/ago) stays true on a page left open. */
export function useMinute(): void {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    drawn.add(again);
    stop ??= start();
    return () => {
      drawn.delete(again);
      if (drawn.size) return;
      stop?.();
      stop = undefined;
    };
  }, []);
}
