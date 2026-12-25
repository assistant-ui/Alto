import { useState } from "react";

/** What it was before its last change, and how many it has had. */
export function useChange<T>(value: T): { now: T; was?: T; n: number } {
  const [change, setChange] = useState<{ now: T; was?: T; n: number }>({ now: value, n: 0 });
  if (change.now === value) return change;
  const next = { now: value, was: change.now, n: change.n + 1 };
  setChange(next);
  return next;
}
