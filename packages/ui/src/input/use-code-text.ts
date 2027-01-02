// The text of a code editor's textarea, which someone else, or an agent, may change while its person types.
import { useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { carriedSelection, heardWaiting, typedWaiting, type Waiting } from "../text/lay";
import { commitFirst, composing } from "./keys";
import { BOX, ownUndo } from "./own-undo";
import { textareaFocus } from "./textarea-focus";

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
  const [place] = useState(() => textareaFocus(() => area.current));
  // While words are composed (Korean, Japanese, an accent), someone else's change waits: in Chromium a new value can end the composition, and leave its half-made syllable.
  const composes = useRef(false);
  /** What the field waits with then. */
  const behind = useRef<Waiting>(undefined);
  const ended = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [, redraw] = useState(0);
  const text = composes.current && !readOnly && area.current ? area.current.value : file;

  // A change from someone else, or an agent, leaves the caret by the words it was at: the browser would send it to the end.
  const typed = useRef(file);
  // Where it was is read here, before the new text is in the field.
  const caret: [number, number] | undefined = area.current && !composes.current && text !== typed.current ? place.selection(area.current) : undefined;
  const top = caret && area.current?.scrollTop;
  useLayoutEffect(() => {
    if (composes.current && !readOnly) {
      if (file !== typed.current) behind.current = file === text ? undefined : heardWaiting(behind.current, text, typed.current, file);
    } else {
      composes.current = false;
      behind.current = undefined;
    }
    // The textarea may have gone with the change.
    if (caret && area.current) {
      area.current.setSelectionRange(...carriedSelection(typed.current, text, ...caret));
      place.track(top);
    }
    typed.current = file;
  }, [file, readOnly]);
  const undo = useRef<ReturnType<typeof ownUndo<HTMLTextAreaElement>>>(undefined);
  useLayoutEffect(() => undo.current?.heard());
  function type(field: string) {
    place.track();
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
        if (el.value !== box) {
          el.setSelectionRange(...carriedSelection(box, (typed.current = el.value), start, end));
          place.track();
        }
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
      place.track();
    });
  }
  // Restore before an editor handles Tab or Enter.
  const { onKeyDown, ...handlers } = place.handlers;
  return {
    area, text, type, forget: () => undo.current?.forget(),
    ...handlers,
    onKeyDownCapture: onKeyDown,
    onFocus: (e?: FocusEvent<HTMLTextAreaElement>) => {
      // Import also starts an Undo step without focusing the field.
      if (e) handlers.onFocus(e);
      undo.current = ownUndo(area.current!, BOX);
    },
    onCompositionStart: () => (clearTimeout(ended.current), void (composes.current = true)),
    onCompositionEnd: endComposing,
    onBlur: () => {
      handlers.onBlur();
      // Leaving the field ends it too, should no compositionend come.
      endComposing();
    },
  };
}
