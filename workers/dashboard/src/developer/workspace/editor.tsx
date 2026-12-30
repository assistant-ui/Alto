import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shortcutKey } from "alto-ui/keys";
import { useCodeText } from "alto-ui/use-code-text";
import { writeFile } from "../dev-apps";
import { shown } from "./file-paths";

const AUTOSAVE_MS = 400;

export function Editor({ appId, path, content, flush, discard, readOnly }: {
  appId: string;
  path: string;
  content: string;
  flush: { current: () => Promise<void> };
  discard: { current: () => void };
  /** The text is there to read and select: nothing is typed, so nothing is saved. */
  readOnly: boolean;
}) {
  const [draft, setDraft] = useState(content);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  // The text the timer will save: saved at once if the editor goes first (another file, another app, leaving /dev).
  const pending = useRef<string | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;
  // The file's colours (src/developer/highlight.ts), once its grammar is in; plain until then, and for a kind it has none for.
  const [paint, setPaint] = useState<(text: string) => string>();
  useEffect(() => {
    let stale = false;
    void import("../highlight")
      .then((m) => m.highlighterFor(path))
      .then((fn) => !stale && setPaint(() => fn), () => {});
    return () => {
      stale = true;
    };
  }, [path]);

  // Follow writes from elsewhere (an agent) unless there are unsaved edits.
  useEffect(() => {
    if (!dirty.current) setDraft(content);
  }, [content]);

  // The save under way, so a flush waits for it too.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback(
    async (text: string) => {
      clearTimeout(timer.current);
      pending.current = undefined;
      const write = writeFile(appId, path, text);
      saving.current = write.catch(() => {});
      await write;
      // Typing during the write is still unsaved: don't let the store's echo of the older text replace it.
      if (latest.current === text) dirty.current = false;
    },
    [appId, path],
  );
  flush.current = async () => {
    if (pending.current !== undefined) await save(pending.current);
    else await saving.current;
  };
  discard.current = () => {
    clearTimeout(timer.current);
    pending.current = undefined;
  };
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (pending.current !== undefined) void writeFile(appId, path, pending.current);
    },
    [appId, path],
  );

  const edit = (text: string) => {
    setDraft(text);
    dirty.current = true;
    clearTimeout(timer.current);
    pending.current = text;
    timer.current = window.setTimeout(() => void save(text), AUTOSAVE_MS);
  };
  const { area, text, type, ...composition } = useCodeText(draft, readOnly, edit);
  const painted = useMemo(() => paint?.(text), [paint, text]);
  const lines = useMemo(() => Array.from({ length: text.split("\n").length }, (_, i) => i + 1).join("\n"), [text]);

  // The text in colour, with a see-through textarea laid exactly over it, both in one scroller: the textarea does the
  // typing, the selection and undo, and what shows is the coloured copy under it. A last line break has a line after
  // it in a textarea, and none in a <pre>, so the copy ends with one more.
  return (
    // The text beside its line numbers, in one scroller; lines don't wrap, so the two stay level. The text shows in
    // colour (Shiki's spans, each with its own colour: src/developer/highlight.ts) under a see-through textarea that does
    // the typing. The two share every measure, or the caret drifts from the text.
    <div className="dev-edit flex-1 min-h-0 overflow-auto [scrollbar-width:thin] not-italic font-normal text-caption leading-[18px] font-mono">
      <div className="dev-edit-rows flex w-max min-w-full min-h-full">
        {/* The numbers stay at the edge while a long line is scrolled along. */}
        <div className="dev-gutter sticky left-0 z-1 flex-none min-w-11 py-3 pr-3 pl-2 bg-background text-right whitespace-pre text-placeholder select-none" aria-hidden>
          {lines}
        </div>
        <div className="dev-edit-text relative flex-1 [&>pre]:m-0 [&>pre]:py-3 [&>pre]:pr-8 [&>pre]:pl-0 [&>pre]:[border:none] [&>pre]:rounded-none [&>pre]:[font-family:inherit] [&>pre]:text-[length:inherit] [&>pre]:[font-weight:inherit] [&>pre]:[font-style:inherit] [&>pre]:leading-[inherit] [&>pre]:tracking-[normal] [&>pre]:[font-variant-ligatures:none] [&>pre]:[tab-size:2] [&>pre]:whitespace-pre [&>textarea]:m-0 [&>textarea]:py-3 [&>textarea]:pr-8 [&>textarea]:pl-0 [&>textarea]:[border:none] [&>textarea]:rounded-none [&>textarea]:[font-family:inherit] [&>textarea]:text-[length:inherit] [&>textarea]:[font-weight:inherit] [&>textarea]:[font-style:inherit] [&>textarea]:leading-[inherit] [&>textarea]:tracking-[normal] [&>textarea]:[font-variant-ligatures:none] [&>textarea]:[tab-size:2] [&>textarea]:whitespace-pre [&>pre]:text-foreground [&>textarea]:absolute [&>textarea]:inset-0 [&>textarea]:w-full [&>textarea]:h-full [&>textarea]:[outline:none] [&>textarea]:resize-none [&>textarea]:overflow-hidden [&>textarea]:bg-transparent [&>textarea]:text-transparent [&>textarea]:caret-foreground [&>pre_span]:[font-weight:inherit]!">
          {painted === undefined ? (
            <pre translate="no" aria-hidden>{`${text}\n`}</pre>
          ) : (
            // Shiki's HTML, which escapes the text it colours.
            <pre translate="no" aria-hidden dangerouslySetInnerHTML={{ __html: `${painted}\n` }} />
          )}
          <textarea
            ref={area}
            aria-label={readOnly ? shown(path) : `Edit ${shown(path)}`}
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
              if (readOnly) return;
              if ((e.metaKey || e.ctrlKey) && (e.shiftKey ? e.key : shortcutKey(e)) === "s") {
                e.preventDefault();
                void save(draft);
              }
              if (e.key === "Tab" && !e.shiftKey) {
                e.preventDefault();
                const el = e.currentTarget;
                el.setRangeText("  ", el.selectionStart, el.selectionEnd, "end");
                type(el.value);
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}

export const NO_FLUSH = { current: async () => {} };
