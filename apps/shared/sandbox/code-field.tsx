// A file's code to type in, in Library's colors (alto-ui/code-colors). A text field has one color, so its own letters are
// clear and the colored ones are drawn under it, in the same places.
import { languageOf, readerOf, readTo, runsOf, type Colors } from "alto-ui/code-colors";
import { useRefusedCaret } from "alto-ui/refused-caret";
import { useSharedDraft } from "alto-ui/shared-draft";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

/** A text with its colors, as far as they are known. */
type Colored = Colors & { text: string };

/** The colors of `was` on `text`, which it was changed to: those after the change move with their letters, and what was typed takes the color it is in. */
function moved(was: Colored, text: string): Colored {
  if (was.text === text) return was;
  const most = Math.min(was.text.length, text.length);
  let start = 0;
  while (start < most && was.text[start] === text[start]) start++;
  let same = 0;
  while (same < most - start && was.text.at(-1 - same) === text.at(-1 - same)) same++;
  const end = was.text.length - same;
  const now: Colored = { text, starts: [], colors: [] };
  was.starts.forEach((at, i) => {
    const to = at <= start ? at : Math.max(at, end) + text.length - was.text.length;
    // Of the colors that were in what is gone, the last goes on after it.
    if (now.starts.at(-1) === to) now.colors.pop();
    else now.starts.push(to);
    now.colors.push(was.colors[i]!);
  });
  return now;
}

/** What stands in a code field and hasn't been sent to the page's file yet, by the path of its file. */
export const unsaved = new Map<string, string>();

/**
 * One that others may type in too: what they write shows in it, and what is typed is saved in a pause, over what it was
 * changed from (alto-ui/shared-draft).
 */
export function SharedCode({ text, onSave, ...props }: { path: string; text: string; dark: boolean; canEdit: boolean; onSave: (text: string, from: string) => Promise<boolean> }) {
  const draft = useSharedDraft(text, onSave, { code: true });
  useLayoutEffect(() => {
    if (draft.value !== text) unsaved.set(props.path, draft.value);
    return () => void unsaved.delete(props.path);
  });
  return <CodeField {...props} text={draft.value} draft={draft} />;
}

/** `hint`: what an empty one shows. `focus`: it opens with the keyboard in it, after what is there. `draft`: the field's own words (SharedCode). */
export function CodeField({ path, text, dark, canEdit, hint, focus, draft, onType }: { path: string; text: string; dark: boolean; canEdit: boolean; hint?: string; focus?: boolean; draft?: ReturnType<typeof useSharedDraft>; onType?: (text: string) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useRefusedCaret(field);
  // With a draft the field has its own text, which React doesn't set: a key that comes before React has drawn the last one
  // would have it put the text before back, and the caret at the end. What others write the draft puts in itself (layInto),
  // and here while nobody is in it.
  const [first] = useState(text);
  useLayoutEffect(() => {
    const el = field.current!;
    if (draft && el.value !== text && document.activeElement !== el) el.value = text;
  }, [text]);
  useEffect(() => {
    if (!focus) return;
    field.current!.focus({ preventScroll: true });
    field.current!.setSelectionRange(text.length, text.length);
  }, []);
  /** What shows: colors that were read, moved along with each change until it is read again. */
  const shown = useRef<Colored>({ text: "", starts: [], colors: [] });
  const [reads, setReads] = useState(0);
  useEffect(() => {
    const language = languageOf(path, text);
    let stop: (() => void) | undefined;
    let gone = false;
    // Without its grammar it stays plain.
    if (language)
      readerOf(text, language, dark).then(
        (reader) => {
          if (!gone) stop = readTo(reader, text.length, () => {
            if (reader.at < text.length) return;
            shown.current = { text, starts: reader.starts, colors: reader.colors };
            setReads((n) => n + 1);
          });
        },
        () => {},
      );
    return () => {
      gone = true;
      stop?.();
    };
  }, [path, text, dark]);
  const runs = useMemo(() => runsOf(text, 0, (shown.current = moved(shown.current, text))), [reads, text]);
  return (
    <div className="sandbox-file">
      <div className="sandbox-lines" aria-hidden>
        {text.split("\n").map((_, i) => i + 1).join("\n")}
      </div>
      <div className="sandbox-typed">
        <pre aria-hidden>
          {runs.map((run) => (
            <span key={run.at} style={{ color: run.color }}>
              {run.text}
            </span>
          ))}
          {/* A last line with nothing on it has its height too. */}
          {"\n"}
        </pre>
        <textarea
          ref={field}
          className="sandbox-text"
          placeholder={hint}
          aria-label={path}
          {...(draft ? { ...draft, value: undefined, defaultValue: first } : { value: text, onChange: (e: ChangeEvent<HTMLTextAreaElement>) => onType?.(e.target.value) })}
          readOnly={!canEdit}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onKeyDown={(e) => {
            // Tab is two spaces in code, not the way out of it.
            if (e.key !== "Tab" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || !canEdit) return;
            e.preventDefault();
            const field = e.currentTarget;
            field.setRangeText("  ", field.selectionStart, field.selectionEnd, "end");
            // As if it was typed: the field hears no event of its own for it.
            field.dispatchEvent(new Event("input", { bubbles: true }));
          }}
        />
      </div>
    </div>
  );
}
