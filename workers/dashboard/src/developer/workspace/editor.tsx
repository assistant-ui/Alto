import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { shortcutKey } from "alto-ui/keys";
import { Notice } from "alto-ui/kit/notice";
import { mergeLines } from "alto-ui/merge-lines";
import { useCodeText } from "alto-ui/use-code-text";
import { ghostButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { holdText } from "../../shell/tabs/work";
import { FileChanged, writeFile } from "../dev-apps";
import { nameOf, shown } from "./file-paths";

const AUTOSAVE_MS = 400;

/** What is typed, over `base`, the file's text it was changed from. Saved, it stays until the file is heard after that. `theirs`: the file's text, where someone else changed the same lines since. */
type Edit = { text: string; base: string; theirs?: string };

/** Where each file was left, by its app and path: the editor is a new one for each file that shows. */
const places = new Map<string, { top: number; left: number; start: number; end: number }>();

/** With the line ends a textarea has. */
const lf = (text: string) => text.replace(/\r\n?/g, "\n");

export function Editor({ appId, path, content, flush, discard, readOnly }: {
  appId: string;
  path: string;
  content: string;
  flush: { current: () => Promise<void> };
  discard: { current: () => void };
  /** The text is there to read and select: nothing is typed, so nothing is saved. */
  readOnly: boolean;
}) {
  const [edit, setEdit] = useState<Edit>();
  const typed = useRef<Edit>(undefined);
  const put = (next: Edit | undefined) => setEdit((typed.current = next));
  const timer = useRef<number | undefined>(undefined);
  const [comparing, setComparing] = useState(false);
  useEffect(() => setComparing(false), [edit?.theirs === undefined]);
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

  // The save under way, so a flush waits for it too, and the next goes over what it left.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const unsaved = () => typed.current !== undefined && typed.current.text !== typed.current.base;
  // Follow writes from elsewhere (an agent) unless there are unsaved edits, which their save merges. The save under way
  // comes first: it may leave some, or be newer than this content.
  useEffect(() => {
    const base = typed.current?.base;
    void saving.current.then(() => unsaved() || typed.current?.base !== base || put(undefined));
  }, [content]);

  /** Saves what is typed, merged with what someone else wrote since. `mine`: also where both changed the same lines, which are then as typed here. */
  const save = (mine = false) => {
    const typedSince = timer.current !== undefined;
    clearTimeout(timer.current);
    timer.current = undefined;
    const sent = saving.current.then(async () => {
      while (unsaved()) {
        const { text, base } = typed.current!;
        try {
          await writeFile(appId, path, text, base);
          // Typing during the write is still unsaved.
          if (typed.current) put({ text: typed.current.text, base: text });
          return;
        } catch (e) {
          if (!(e instanceof FileChanged)) throw e;
          const now = typed.current;
          if (!now) return;
          const both = mergeLines(lf(now.base), now.text, lf(e.text));
          if (both.clash && !mine) return put({ ...now, theirs: e.text });
          put({ text: both.text, base: e.text });
        }
      }
      // Typed back to what it was: the file's text shows again, with what someone else wrote since.
      if (typedSince) put(undefined);
    });
    saving.current = sent.catch(() => {});
    return sent;
  };
  /** Over the version that was shown, no later one: where that has the same lines changed again, it asks again. */
  const keepMine = (theirs: string) => {
    saving.current = saving.current.then(() => {
      const now = typed.current;
      if (now?.theirs !== undefined) put({ text: mergeLines(lf(now.base), now.text, lf(theirs)).text, base: theirs });
    });
    void save();
  };
  // Whoever asks goes on with the files as they are here by then, and so does an editor that goes (another file, another app, leaving /dev).
  flush.current = () => save(true);
  discard.current = () => {
    clearTimeout(timer.current);
    typed.current = undefined;
  };
  useEffect(() => () => void save(true), [appId, path]);
  // What is typed and not in the file yet is only here: before its save, during it, and while a clash waits for an
  // answer. A reload would lose it: Alto's own waits, a sign-out asks, and the browser asks before the tab goes (holdText).
  const unsavedNow = edit !== undefined && edit.text !== edit.base;
  useEffect(() => {
    if (!unsavedNow) return;
    return holdText();
  }, [unsavedNow]);

  const onType = (text: string) => {
    put({ ...(typed.current ?? { base: content }), text });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), AUTOSAVE_MS);
  };
  const { area, text, type, ...composition } = useCodeText(edit?.text ?? content, readOnly, onType);
  const scroller = useRef<HTMLDivElement>(null);
  /** Heard as it scrolls: by the time another file shows, the list of files may have hidden this one, and a hidden one reads as at its top. */
  const scrolled = useRef({ top: 0, left: 0 });
  // Back where the file was left. One that got shorter meanwhile stops at the nearest place it still has, as a browser does.
  useLayoutEffect(() => {
    const field = area.current!;
    const file = `${appId} ${path}`;
    const was = places.get(file);
    if (was) {
      field.setSelectionRange(was.start, was.end);
      scroller.current!.scrollTo((scrolled.current = was));
    }
    return () => void places.set(file, { ...scrolled.current, start: field.selectionStart, end: field.selectionEnd });
  }, [appId, path]);
  const painted = useMemo(() => paint?.(text), [paint, text]);
  const lines = useMemo(() => Array.from({ length: text.split("\n").length }, (_, i) => i + 1).join("\n"), [text]);

  // The text in colour, with a see-through textarea laid exactly over it, both in one scroller: the textarea does the
  // typing, the selection and undo, and what shows is the coloured copy under it. A last line break has a line after
  // it in a textarea, and none in a <pre>, so the copy ends with one more.
  return (
    <>
      {edit?.theirs !== undefined && (
        <div className="flex-none pt-2 px-3">
          <Notice tone="warning" title={`Someone else, or an agent, changed the same lines of ${nameOf(path)}`} action={{ label: "See their version", run: () => setComparing(true) }}>
            What you typed is still here, and isn't saved yet.
          </Notice>
        </div>
      )}
      {/* The text beside its line numbers, in one scroller; lines don't wrap, so the two stay level. The text shows in
          colour (Shiki's spans, each with its own colour: src/developer/highlight.ts) under a see-through textarea that does
          the typing. The two share every measure, or the caret drifts from the text. */}
      <div ref={scroller} onScroll={(e) => (scrolled.current = { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })} className="dev-edit flex-1 min-h-0 overflow-auto [scrollbar-width:thin] not-italic font-normal text-caption leading-[18px] font-mono">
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
                  void save();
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
      {comparing && edit?.theirs !== undefined && (
        <Dialog
          className="[--dialog-width:720px]"
          onClose={() => setComparing(false)}
          heading={`Their version of ${nameOf(path)}`}
          description="Keep mine puts your text on the lines you both changed, and keeps their other changes."
          actions={
            <>
              <button className={ghostButton} onClick={() => (clearTimeout(timer.current), put(undefined))}>
                Use theirs
              </button>
              <button onClick={() => keepMine(edit.theirs!)}>Keep mine</button>
            </>
          }
        >
          <pre translate="no" className="mt-4 mb-0 font-mono text-caption leading-[18px] whitespace-pre-wrap">{edit.theirs}</pre>
        </Dialog>
      )}
    </>
  );
}

export const NO_FLUSH = { current: async () => {} };
