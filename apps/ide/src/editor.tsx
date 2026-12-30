// The editor: a file's text in color beside its line numbers, with a see-through textarea laid exactly over it, all in
// one scroller. The textarea does the typing and the selection; what shows is the colored copy under it. The two
// share every measure, or the caret drifts from the text.
import { highlighterFor } from "alto-ui/highlight";
import { commitFirst, composing } from "alto-ui/keys";
import { useCodeText } from "alto-ui/use-code-text";
import { useEffect, useMemo, useRef, useState } from "react";

/** Past this many characters a file shows in ink alone: coloring it again at every key would lag behind the typing. */
export const MAX_COLORED = 100_000;

export function Editor({ path, text: file, readOnly, hidden, onType }: { path: string; text: string; readOnly: boolean; hidden: boolean; onType: (text: string) => void }) {
  const own = useRef(file);
  const { area, text, type, ...composition } = useCodeText(file, readOnly, (typed) => onType((own.current = typed)));

  // After text that wasn't typed here there is a new field, with nothing to undo, once the person isn't in this one (another
  // tab, or the answer to a clash, where a side was picked). One they are in stays, and its Undo is for what they typed (alto-ui/own-undo).
  const stale = useRef(false);
  const [field, renew] = useState(0);
  useEffect(() => {
    if (file !== own.current) stale.current = true;
    own.current = file;
    if (!stale.current || (!hidden && document.activeElement === area.current)) return;
    stale.current = false;
    renew((n) => n + 1);
  }, [file, hidden]);

  // The file's highlighter, once its grammar is in. A file of a language with none stays in ink.
  const [color, setColor] = useState<(text: string) => string>();
  useEffect(() => {
    let current = true;
    highlighterFor(path).then((found) => current && setColor(() => found), () => {});
    return () => void (current = false);
  }, [path]);
  const colored = useMemo(() => (color && !hidden && text.length <= MAX_COLORED ? color(text) : undefined), [color, text, hidden]);
  const numbers = useMemo(() => Array.from({ length: text.split("\n").length }, (_, i) => i + 1).join("\n"), [text]);

  /** Types `more` at the caret: through the browser's own editing where it has it, so Undo takes it back. */
  function insert(el: HTMLTextAreaElement, more: string) {
    if (document.execCommand("insertText", false, more)) return;
    el.setRangeText(more, el.selectionStart, el.selectionEnd, "end");
    type(el.value);
  }

  return (
    <div className="editor" role="tabpanel" aria-label={path} hidden={hidden}>
      <div className="editor-rows">
        {/* The numbers stay at the edge while a long line is scrolled along. */}
        <div className="editor-numbers" aria-hidden>
          {numbers}
        </div>
        <div className="editor-text">
          {/* A last line break has a line after it in a textarea, and none in a <pre>, so the copy ends with one more. */}
          {colored === undefined ? <pre aria-hidden>{`${text}\n`}</pre> : <pre aria-hidden dangerouslySetInnerHTML={{ __html: `${colored}\n` }} />}
          <textarea
            key={field}
            ref={area}
            aria-label={path}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            value={text}
            onChange={(e) => type(e.target.value)}
            {...composition}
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
