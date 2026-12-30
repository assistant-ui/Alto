import { useLayoutEffect, useState, type RefObject } from "react";

/** Put away with the keyboard in it, `self` gives that back to what had it before; `refocus`: to what instead, where that is gone, as a button is that opens out to this. */
export function useGiveBack(self: RefObject<HTMLElement | null> | undefined, refocus?: () => HTMLElement | null) {
  // As it is first drawn: what opened it may go in the same draw.
  const [had] = useState(() => {
    // On a server nothing has it, and this shows nowhere.
    if (typeof document === "undefined") return { el: null };
    const el = document.activeElement as HTMLElement | null;
    const picked = getSelection();
    // A field keeps its caret by itself; in text that is written on the page it is the page's selection.
    return { el, caret: el?.isContentEditable && picked?.rangeCount ? picked.getRangeAt(0).cloneRange() : undefined };
  });
  useLayoutEffect(() => {
    const here = self?.current;
    return () => {
      if (!here?.contains(document.activeElement)) return;
      // Once the page is drawn without it, unless the app has put the keyboard somewhere.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const back = had.el?.isConnected && had.el !== document.body;
        // Moved in the text while this was open, the caret is still there: only one that went to a field in this comes back.
        const lost = !had.el?.contains(getSelection()?.anchorNode ?? null);
        (back ? had.el : refocus?.())?.focus({ preventScroll: true });
        if (back && lost && had.caret) getSelection()?.setBaseAndExtent(had.caret.startContainer, had.caret.startOffset, had.caret.endContainer, had.caret.endOffset);
      });
    };
  }, []);
}
