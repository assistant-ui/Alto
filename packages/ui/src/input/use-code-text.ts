// The text of a code editor's textarea, which someone else, or an agent, may change while its person types.
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { carried, heardWaiting, typedWaiting, type Waiting } from "../text/lay";
import { lineHunks } from "../text/line-hunks";
import { stretch } from "../text/rebase";
import { commitFirst, composing } from "./keys";
import { BOX, ownUndo } from "./own-undo";

/** The word `at` is in or beside, where `text` has it once. */
function onlyWord(text: string, at: number): string | undefined {
  const words = [...text.matchAll(/[\p{L}\p{M}\p{N}_$]+/gu)];
  const word = words.find((w) => w.index <= at && at <= w.index + w[0].length)?.[0];
  return words.filter((w) => w[0] === word).length === 1 ? word : undefined;
}

/**
 * Where a selection's two ends in `before` are in `after`: at the same place in their lines, however many lines came or
 * went above. Where the lines an end is in read as if one piece was put in or taken out before it, it goes with its word,
 * if they had that word once and have it once. Both ends go so, or neither. That is a guess from the two texts: several
 * changes that came at once can read as one piece, and the word be another.
 */
function moved(before: string, after: string, ends: number[]): number[] {
  const hunks = lineHunks(before, after);
  const places = ends.map((offset): [inLine: number, withWord?: number] => {
    let by = 0;
    for (const { from, to, fromB, toB } of hunks) {
      if (from > offset) break;
      // Within the changed lines, the end of a last line with no break after it too.
      if (offset < to || (offset === to && from < to && before[to - 1] !== "\n")) {
        const [was, now, at] = [before.slice(from, to), after.slice(fromB, toB), offset - from];
        const piece = stretch(was, now);
        const there = at - piece.to + piece.toB;
        const one = (piece.from === piece.to || piece.from === piece.toB) && at > piece.from && at >= piece.to;
        const word = one ? onlyWord(was, at) : undefined;
        return [Math.min(fromB + at, toB), word && word === onlyWord(now, there) ? fromB + there : undefined];
      }
      by = toB - to;
    }
    return [offset + by, offset + by];
  });
  return places.map(([inLine, withWord]) => (places.every((p) => p[1] !== undefined) ? withWord! : inLine));
}

/** Types `more` at the caret of a textarea: by the browser's own editing where it has it, which keeps the caret in view, and always by an input event, so it is typed for all who listen. */
function insert(el: HTMLTextAreaElement, more: string) {
  if (document.execCommand("insertText", false, more)) return;
  el.setRangeText(more, el.selectionStart, el.selectionEnd, "end");
  el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
}

/**
 * What Tab types at `at` in the file `name`: a tab where more of its lines begin with one than with spaces, else two
 * spaces. Where no line is indented yet its name tells (Go, a Makefile). In a Makefile a recipe takes nothing but a tab:
 * only a line that begins with spaces already goes on with them.
 */
function indentOf(name: string, text: string, at: number) {
  const [make, go] = [/(^|\/)(GNU)?makefile$|\.mk$/i.test(name), /\.go$/i.test(name)];
  if (make) return /^ /.test(text.slice(text.lastIndexOf("\n", at - 1) + 1, at)) ? "  " : "\t";
  const [tabs, spaces] = [/^\t/gm, /^ {2}/gm].map((line) => text.match(line)?.length ?? 0);
  return tabs! > spaces! || (go && !spaces) ? "\t" : "  ";
}

/** The keys that type something else in code, for the onKeyDown of a textarea with the file `name`: Tab goes one step in, as the file's lines do, not to the next field, and after Enter the new line starts where this one does. Not while an input method composes, whose keys they are then. */
export function codeKey(e: KeyboardEvent<HTMLTextAreaElement>, name: string) {
  const el = e.currentTarget;
  if ((e.key !== "Tab" && e.key !== "Enter") || el.readOnly || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || composing(e) || commitFirst(e)) return;
  e.preventDefault();
  insert(el, e.key === "Tab" ? indentOf(name, el.value, el.selectionStart) : `\n${/^[ \t]*/.exec(el.value.slice(el.value.lastIndexOf("\n", el.selectionStart - 1) + 1, el.selectionStart))![0]}`);
}

/**
 * `text`: what the field shows of the `saved` text. `type`: hears what the field has once it is typed in. `forget`: what was
 * typed is given up for somebody else's text, so nothing of it is left to undo. The rest goes on the textarea.
 */
export function useCodeText(saved: string, readOnly: boolean, onType: (text: string) => void) {
  // With the line ends a textarea has, or a place in a CRLF file is another one in the field.
  const file = saved.replace(/\r\n?/g, "\n");
  const area = useRef<HTMLTextAreaElement>(null);
  // While words are composed (Korean, Japanese, an accent), someone else's change waits: in Chromium a new value can end the composition, and leave its half-made syllable.
  const composes = useRef(false);
  /** What the field waits with then. */
  const behind = useRef<Waiting>(undefined);
  const ended = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [, redraw] = useState(0);
  const text = composes.current && !readOnly && area.current ? area.current.value : file;

  // A change from someone else, or an agent, leaves the caret in its line, where it was: the browser would send it to the end.
  const typed = useRef(file);
  // Where it was is read here, before the new text is in the field.
  const caret = area.current && !composes.current && text !== typed.current ? [area.current.selectionStart, area.current.selectionEnd] : undefined;
  useLayoutEffect(() => {
    if (composes.current && !readOnly) {
      if (file !== typed.current) behind.current = file === text ? undefined : heardWaiting(behind.current, text, typed.current, file);
    } else {
      composes.current = false;
      behind.current = undefined;
    }
    if (caret) {
      const [start, end] = moved(typed.current, text, caret);
      area.current!.setSelectionRange(start!, end!);
    }
    typed.current = file;
  }, [file, readOnly]);
  const undo = useRef<ReturnType<typeof ownUndo<HTMLTextAreaElement>>>(undefined);
  useLayoutEffect(() => undo.current?.heard());
  function type(field: string) {
    if (behind.current) behind.current = typedWaiting(behind.current, field);
    typed.current = behind.current?.text ?? field;
    onType(typed.current);
  }
  function endComposing() {
    if (!composes.current) return;
    clearTimeout(ended.current);
    // In a moment: the last input event may come only after this, and the next syllable may begin with the same key.
    ended.current = setTimeout(() => {
      composes.current = false;
      const el = area.current;
      if (!el) return;
      if (!behind.current) {
        // The saved text is drawn again: it may have refused what was composed.
        const [box, start, end] = [el.value, el.selectionStart, el.selectionEnd];
        flushSync(() => redraw((n) => n + 1));
        if (el.value !== box) el.setSelectionRange(carried(box, (typed.current = el.value), start), carried(box, el.value, end));
        return;
      }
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
  return { area, text, type, forget: () => undo.current?.forget(), onFocus: () => void (undo.current = ownUndo(area.current!, BOX)), onCompositionStart: () => (clearTimeout(ended.current), void (composes.current = true)), onCompositionEnd: endComposing, onBlur: endComposing };
}
