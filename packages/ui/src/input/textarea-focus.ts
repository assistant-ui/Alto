import type { FocusEvent, UIEvent } from "react";
import { kept } from "../text/rebase";
import { atCaret } from "./own-undo";

type Field = HTMLTextAreaElement | HTMLInputElement;

/** Keep the caret's line in place across a text change, or the first visible line when reading elsewhere. */
export function keepView(t: HTMLTextAreaElement, was: string, top: number, end: number, to: number | undefined) {
  atCaret(t, to ?? 0, (spot, copy) => {
    const y = (text: string, at: number) => {
      copy.replaceChildren(text.slice(0, at), spot);
      return spot.offsetTop;
    };
    if (to !== undefined) {
      const now = spot.offsetTop;
      const before = y(was, end);
      if (before + spot.offsetHeight > top && before < top + t.clientHeight) {
        t.scrollTop = top + now - before;
        return;
      }
    }
    // Search by offset so a wrapped line can be the first one in view.
    let low = 0;
    let high = was.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (y(was, mid) + spot.offsetHeight <= top) low = mid + 1;
      else high = mid;
    }
    const at = kept(was, t.value, low, low)![0];
    t.scrollTop = top + y(t.value, at) - y(was, low);
  });
}

/** Keep a text field's selection and view across Tab. Call track after typing or setting the selection in code.
 * revealOnTab also brings a caret outside the view back into sight when the browser kept the selection. */
export function textareaFocus(editor: () => Field | null, options: { onCaret?: (start: number) => void; revealOnTab?: boolean } = {}) {
  let pointer = false;
  let pending: (() => void) | undefined;

  function keepTop(t: HTMLTextAreaElement, top: number) {
    if (t.scrollTop !== top) t.scrollTop = top;
    if (document.activeElement !== t) return;

    // Firefox can reveal the restored caret after this turn. A scroll event alone can't
    // distinguish that from the reader scrolling, so yield to input before the frame.
    const { value, selectionStart, selectionEnd, scrollTop } = t;
    const input = new AbortController();
    for (const event of ["wheel", "touchmove", "pointerdown", "keydown", "beforeinput", "blur"]) {
      t.addEventListener(event, () => input.abort(), { signal: input.signal, passive: true });
    }
    t.addEventListener("pointermove", (e) => {
      if (e.buttons) input.abort();
    }, { signal: input.signal });
    requestAnimationFrame(() => {
      if (input.signal.aborted) return;
      input.abort();
      if (editor() !== t || document.activeElement !== t || t.scrollTop === scrollTop) return;
      if (t.value !== value || t.selectionStart !== selectionStart || t.selectionEnd !== selectionEnd) return;
      // Leave a scroll already in progress alone unless it brought the caret into view.
      atCaret(t, selectionEnd, ({ offsetTop: y, offsetHeight: h }) => {
        const visible = (at: number) => y + h > at && y < at + t.clientHeight;
        if (!visible(scrollTop) && visible(t.scrollTop)) t.scrollTop = scrollTop;
      });
    });
  }

  function view(end?: number) {
    const t = editor();
    if (t instanceof HTMLTextAreaElement) return { was: t.value, top: t.scrollTop, end: end ?? t.selectionEnd };
  }

  /** Pass the view from before an edit and the new selection, unless the field already has it.
   * While away, remember the new range for Tab without changing the browser's selection. */
  function track(before?: ReturnType<typeof view>, range?: [number, number], change: {
    direction?: "forward" | "backward" | "none";
    lost?: boolean;
    away?: "remember" | "ignore";
  } = {}) {
    const t = editor();
    let top: number | undefined;
    if (before && t instanceof HTMLTextAreaElement && before.was !== t.value) {
      const to = range ? range[change.direction === "backward" ? 0 : 1] : t.selectionEnd;
      keepView(t, before.was, before.top, before.end, change.lost ? undefined : to);
      top = t.scrollTop;
    }
    if (change.away) {
      if (change.away === "remember" && range) {
        place.range = range;
        place.moved = true;
        options.onCaret?.(range[0]);
      }
      return;
    }
    pending = undefined;
    if (!t || t.selectionStart === null || t.selectionEnd === null) return;
    if (range && (change.direction || t.selectionStart !== range[0] || t.selectionEnd !== range[1])) {
      t.setSelectionRange(...range, change.direction);
    }
    if (change.lost && document.activeElement === t) t.blur();
    place.range = [t.selectionStart, t.selectionEnd];
    options.onCaret?.(t.selectionStart);
    if (top !== undefined && t instanceof HTMLTextAreaElement) keepTop(t, top);
  }

  function onFocus(e: FocusEvent<Field>) {
    const t = editor();
    if (!t || t.selectionStart === null || t.selectionEnd === null) return;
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
      if ((!reset && !reveal) || t instanceof HTMLInputElement) return;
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
    // A controlled field can render new text before the focus frame restores the selection.
    selection: (t: HTMLTextAreaElement): [number, number] => pending && t.selectionEnd === 0 ? place.range : [t.selectionStart, t.selectionEnd],
    view,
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
        const t = editor();
        pointer = !t || document.activeElement !== t;
      },
      onPointerCancel: () => void (pointer = false),
      onScroll: (e: UIEvent<Field>) => void (place.top = e.currentTarget.scrollTop),
      onSelect: () => !pending && document.activeElement === editor() && track(),
    },
  };
  return place;
}
