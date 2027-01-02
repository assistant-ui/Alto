// What is drawn over the page's words (people's carets, comments' marks) stands where they stand.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Calls `place` after each draw, and whenever the words in `root` or their size change: always the newest draw's, with who is there now. */
export function usePlaced(root: { current: HTMLElement | null }, place: () => void) {
  const latest = useRef(place);
  latest.current = place;
  useLayoutEffect(place);
  useEffect(() => {
    if (!root.current) return;
    const again = () => latest.current();
    const rows = new MutationObserver(again);
    rows.observe(root.current, { childList: true, subtree: true, characterData: true });
    const size = new ResizeObserver(again);
    size.observe(root.current);
    return () => (rows.disconnect(), size.disconnect());
  }, [root.current]);
}

/** A fixed window's position. Ask again after the page is drawn and when it scrolls. */
export function useAnchor(anchor: (() => DOMRect | undefined) | undefined, onGone?: () => void) {
  const [box, setBox] = useState<DOMRect>();
  const place = () => {
    const next = anchor?.();
    if (anchor && !next) onGone?.();
    if (next?.left !== box?.left || next?.top !== box?.top || next?.width !== box?.width || next?.height !== box?.height) setBox(next);
  };
  return [box, place] as const;
}
