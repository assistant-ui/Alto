// The text of a code editor's textarea, which someone else, or an agent, may change while its person types.
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { heardBehind, typedBehind, type Behind } from "../text/lay";
import { lineHunks } from "../text/line-hunks";

/** Where `offset` in `before` is in `after`: at the same place in its line, however many lines came or went above. */
function moved(before: string, after: string, offset: number): number {
  let by = 0;
  for (const { from, to, fromB, toB } of lineHunks(before, after)) {
    if (from > offset) break;
    // Within the changed lines, the end of a last line with no break after it too.
    if (offset < to || (offset === to && from < to && before[to - 1] !== "\n")) return Math.min(fromB + offset - from, toB);
    by = toB - to;
  }
  return offset + by;
}

/** `text`: what the field shows of the `saved` text. `type`: hears what the field has once it is typed in. The rest goes on the textarea. */
export function useCodeText(saved: string, readOnly: boolean, onType: (text: string) => void) {
  // With the line ends a textarea has, or a place in a CRLF file is another one in the field.
  const file = saved.replace(/\r\n?/g, "\n");
  const area = useRef<HTMLTextAreaElement>(null);
  // While words are composed (Korean, Japanese, an accent), someone else's change waits: in Chromium a new value can end the composition, and leave its half-made syllable.
  const composes = useRef(false);
  /** What the field waits with then. `over`, `theirs`: the field and the file as that change came: what is typed since goes in the file's. */
  const behind = useRef<Behind & { over: string; theirs: string }>(undefined);
  const ended = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [, redraw] = useState(0);
  const text = composes.current && !readOnly && area.current ? area.current.value : file;

  // A change from someone else, or an agent, leaves the caret in its line, where it was: the browser would send it to the end.
  const typed = useRef(file);
  // Where it was is read here, before the new text is in the field.
  const caret = area.current && !composes.current && text !== typed.current ? [area.current.selectionStart, area.current.selectionEnd] : undefined;
  useLayoutEffect(() => {
    if (composes.current && !readOnly) {
      if (file !== typed.current) behind.current = file === text ? undefined : { ...heardBehind(behind.current ?? { box: text, text: typed.current, move: (i) => i }, file), over: text, theirs: file };
    } else {
      composes.current = false;
      behind.current = undefined;
    }
    if (caret && document.activeElement === area.current) area.current!.setSelectionRange(moved(typed.current, text, caret[0]!), moved(typed.current, text, caret[1]!));
    typed.current = file;
  }, [file, readOnly]);
  function type(field: string) {
    const was = behind.current;
    if (was) behind.current = { ...was, ...typedBehind(was, field, was.over, field, was.theirs) };
    typed.current = behind.current?.text ?? field;
    onType(typed.current);
  }
  function endComposing() {
    clearTimeout(ended.current);
    // In a moment: the last input event may come only after this, and the next syllable may begin with the same key.
    ended.current = setTimeout(() => {
      composes.current = false;
      const el = area.current;
      if (!el || !behind.current) return;
      let at = [0, 0];
      flushSync(() => {
        if (el.value !== behind.current!.box) type(el.value);
        at = [el.selectionStart, el.selectionEnd].map(behind.current!.move);
        behind.current = undefined;
        redraw((n) => n + 1);
      });
      // Also in a field that was left: the next key may come there with no click before it.
      el.setSelectionRange(at[0]!, at[1]!);
    });
  }
  // Leaving the field ends it too, should no compositionend come.
  return { area, text, type, onCompositionStart: () => (clearTimeout(ended.current), void (composes.current = true)), onCompositionEnd: endComposing, onBlur: endComposing };
}
