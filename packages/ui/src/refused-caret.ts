// The caret of a field whose page may refuse what is typed in it (a file that is full).
import { useEffect, type RefObject } from "react";

/**
 * Keeps the caret, or what was selected, where it was when a change to a controlled field isn't taken: React then sets
 * the words from before again, which puts the caret at their end, and the next key would write or delete there. One that
 * is taken, and a field that keeps its own words, stay as they are.
 */
export function useRefusedCaret(field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>): void {
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    let was: Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd" | "selectionDirection"> | undefined;
    // A key too: a field that writes on Tab itself (sandbox/code-field) hears no beforeinput for it.
    const before = () => void (was = { value: el.value, selectionStart: el.selectionStart!, selectionEnd: el.selectionEnd!, selectionDirection: el.selectionDirection! });
    const input = () => {
      const then = was;
      if (!then || el.value === then.value) return;
      const back = () => el.value === then.value && el.setSelectionRange(then.selectionStart, then.selectionEnd, then.selectionDirection);
      // At the window the event has been through React, which sets the field's words before it lets go of the event, or,
      // where a key's own handler made this one, of the key: right after either.
      window.addEventListener("input", () => queueMicrotask(back), { once: true });
    };
    el.addEventListener("keydown", before);
    el.addEventListener("beforeinput", before);
    el.addEventListener("input", input);
    return () => {
      el.removeEventListener("keydown", before);
      el.removeEventListener("beforeinput", before);
      el.removeEventListener("input", input);
    };
  }, []);
}
