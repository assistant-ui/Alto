import type { FocusEvent, UIEvent } from "react";
import { atCaret } from "./own-undo";

/** Keep a textarea's selection and view across Tab. Call track after typing or setting the selection in code.
 * revealOnTab also brings a caret outside the view back into sight when the browser kept the selection. */
export function textareaFocus(editor: () => HTMLTextAreaElement | null, options: { onCaret?: (start: number) => void; revealOnTab?: boolean } = {}) {
  let pointer = false;
  let pending: (() => void) | undefined;

  function track() {
    pending = undefined;
    const t = editor();
    if (!t) return;
    place.range = [t.selectionStart, t.selectionEnd];
    options.onCaret?.(t.selectionStart);
  }

  function onFocus(e: FocusEvent<HTMLTextAreaElement>) {
    const t = editor();
    if (!t) return;
    const changed = place.moved;
    place.moved = false;
    const clicked = pointer;
    pointer = false;
    // A click picks its own place.
    if (clicked) return;
    // Without a previous control it's another window's return, which keeps the view, or Safari's Tab, which skips buttons and resets the caret.
    const reveal = options.revealOnTab && (changed || !!e.relatedTarget);
    const range = place.range;
    const before = place.top;
    if (changed) t.setSelectionRange(...range);
    // WebKit can put the caret at the start after focus. Leave any other new selection alone.
    const restore = () => {
      if (pending !== restore) return;
      pending = undefined;
      if (editor() !== t || document.activeElement !== t) return;
      const reset = t.selectionEnd === 0 && range[1] !== 0;
      if (reset) t.setSelectionRange(...range);
      track();
      if (!reset && !reveal) return;
      if (t.selectionStart !== range[0] || t.selectionEnd !== range[1]) return;
      t.scrollTop = before;
      atCaret(t, t.selectionEnd, ({ offsetTop: y, offsetHeight: h }) => {
        if (y < t.scrollTop || y + h > t.scrollTop + t.clientHeight) t.scrollTop = y - t.clientHeight / 2;
      });
    };
    pending = restore;
    requestAnimationFrame(restore);
  }

  const restore = () => pending?.();
  const place = {
    range: [0, 0] as [number, number],
    /** An edit while away moved the saved range and left the browser's at the end. */
    moved: false,
    top: 0,
    track,
    /** A key or a change to the text can come before the next frame. */
    restore,
    handlers: {
      onFocus,
      onKeyDown: restore,
      // A selection made just before blur may have no select event while the box still has focus.
      onBlur: () => {
        if (!pending || editor()?.selectionEnd) track();
        else pending = undefined;
      },
      onPointerDown: () => {
        pending = undefined;
        pointer = document.activeElement !== editor();
      },
      onPointerCancel: () => void (pointer = false),
      onScroll: (e: UIEvent<HTMLTextAreaElement>) => void (place.top = e.currentTarget.scrollTop),
      onSelect: () => !pending && document.activeElement === editor() && track(),
    },
  };
  return place;
}
