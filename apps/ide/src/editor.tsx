// The editor: a file's text in color beside its line numbers, with a see-through textarea laid exactly over it, all in
// one scroller. The textarea does the typing, the selection and Undo; what shows is the colored copy under it. The two
// share every measure (styles.css), or the caret drifts from the text.
import { highlighterFor } from "alto-ui/highlight";
import { commitFirst, composing } from "alto-ui/keys";
import { lineHunks } from "alto-ui/line-hunks";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

/** Past this many characters a file shows in ink alone: coloring it again at every key would lag behind the typing. */
export const MAX_COLORED = 100_000;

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

export function Editor({ path, text, readOnly, onType }: { path: string; text: string; readOnly: boolean; onType: (text: string) => void }) {
  // The file's highlighter, once its grammar is in. A file of a language with none stays in ink.
  const [color, setColor] = useState<(text: string) => string>();
  useEffect(() => {
    let current = true;
    highlighterFor(path).then((found) => current && setColor(() => found), () => {});
    return () => void (current = false);
  }, [path]);
  const colored = useMemo(() => (color && text.length <= MAX_COLORED ? color(text) : undefined), [color, text]);
  const numbers = useMemo(() => Array.from({ length: text.split("\n").length }, (_, i) => i + 1).join("\n"), [text]);

  // A change from someone else, or an agent, leaves the caret in its line, where it was: the browser would send it to the end.
  const area = useRef<HTMLTextAreaElement>(null);
  const typed = useRef(text);
  // Where it was is read here, before the new text is in the field.
  const caret = area.current && text !== typed.current ? [area.current.selectionStart, area.current.selectionEnd] : undefined;
  useLayoutEffect(() => {
    if (caret && document.activeElement === area.current) area.current!.setSelectionRange(moved(typed.current, text, caret[0]!), moved(typed.current, text, caret[1]!));
    typed.current = text;
  }, [text]);

  /** Types `more` at the caret: through the browser's own editing where it has it, so Undo takes it back. */
  function insert(el: HTMLTextAreaElement, more: string) {
    if (document.execCommand("insertText", false, more)) return;
    el.setRangeText(more, el.selectionStart, el.selectionEnd, "end");
    typed.current = el.value;
    onType(el.value);
  }

  return (
    <div className="editor" role="tabpanel" aria-label={path}>
      <div className="editor-rows">
        {/* The numbers stay at the edge while a long line is scrolled along. */}
        <div className="editor-numbers" aria-hidden>
          {numbers}
        </div>
        <div className="editor-text">
          {/* A last line break has a line after it in a textarea, and none in a <pre>, so the copy ends with one more. */}
          {colored === undefined ? <pre aria-hidden>{`${text}\n`}</pre> : <pre aria-hidden dangerouslySetInnerHTML={{ __html: `${colored}\n` }} />}
          <textarea
            ref={area}
            aria-label={path}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            value={text}
            onChange={(e) => {
              typed.current = e.target.value;
              onType(e.target.value);
            }}
            // A key can scroll the field itself a few pixels; it's the scroller round both that scrolls.
            onScroll={(e) => {
              e.currentTarget.scrollTop = 0;
              e.currentTarget.scrollLeft = 0;
            }}
            onKeyDown={(e) => {
              if (readOnly || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || composing(e)) return;
              if ((e.key === "Tab" || e.key === "Enter") && commitFirst(e)) return;
              const el = e.currentTarget;
              if (e.key === "Tab") {
                e.preventDefault();
                insert(el, "  ");
              } else if (e.key === "Enter") {
                // The new line starts where this one does.
                e.preventDefault();
                const line = el.value.slice(el.value.lastIndexOf("\n", el.selectionStart - 1) + 1, el.selectionStart);
                insert(el, `\n${/^[ \t]*/.exec(line)![0]}`);
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
