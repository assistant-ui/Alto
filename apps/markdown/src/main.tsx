// Markdown on Alto: each file is one document, kept in its LiveWorker on the person's host, or on this
// device while signed out. View renders it; Edit is a plain text box that saves as you type. The first H1 names the file on
// Home and in Recent. New makes another file; Import and drop fill an empty
// document, or open the text as a new one. Share opens Alto's Share sheet, which takes an account. A document shared
// before it did is on a link of its own: whoever has it edits the document live, and Copy link copies it again.
// A viewer of a file on a host only reads it: no Edit, no Import.
// Drawn with alto-ui, as nomOS and the Board are.
import "./styles.css";
import { cn, Button } from "alto-ui";
import "alto-ui/caret-in-sight";
import { shortcutKey } from "alto-ui/keys";
import { Notice } from "alto-ui/kit/notice";
import { useCanWrite } from "alto-ui/live";
import { isQuick, tooMuch, unkerned } from "alto-ui/markdown-limits";
import { withoutPictures } from "alto-ui/markdown-pictures";
import { useMoveIn } from "alto-ui/move-in";
import { MoveNotes } from "alto-ui/move-notes";
import { keepScroll } from "alto-ui/places";
import { Unsaved } from "alto-ui/unsaved";
import { type Job, useWithin } from "alto-ui/use-within";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { titleOf } from "../shared/title";
import {
  editorRef,
  getText,
  getView,
  importFile,
  moveOf,
  newDocument,
  open,
  setComposing,
  setEditing,
  setMoveAgain,
  setUnread,
  setWritable,
  share,
  subscribe,
  toggleEditing,
  typed,
} from "./controller";
import { MOVE_WORDS } from "./host-doc";
import { render } from "./render";

let picker: HTMLInputElement | null = null;
const closeUnread = () => setUnread("");
// The same function every time, so React calls it only as the element comes and goes.
const pickerRef = (el: HTMLInputElement | null) => void (picker = el);

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && shortcutKey(e) === "e") {
    e.preventDefault();
    toggleEditing();
  }
});

document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  const files = e.dataTransfer?.files;
  if (!files?.[0]) return;
  e.preventDefault();
  void importFile(files[0], files.length > 1);
});

function Markdown() {
  const v = useSyncExternalStore(subscribe, getView);
  // A file on this device or shared by link has no roles: anyone who has it edits it.
  const canEdit = useCanWrite(v.worker);
  // Only into the person's own file.
  const mine = v.started && !!v.worker?.roles.includes("owner");
  const moved = useMoveIn(mine, () => [moveOf(v.worker!)], MOVE_WORDS);
  setMoveAgain(mine ? moved.again : undefined);
  useEffect(() => {
    setWritable(canEdit);
  }, [canEdit]);
  // An empty file opens editing, before the effect above has turned that off for a viewer.
  const editing = canEdit && v.editing;
  const main = useRef<HTMLElement>(null);
  const read = v.started && !editing ? v.worker?.id : undefined;
  useLayoutEffect(() => (read ? keepScroll(read, main.current!) : undefined), [read]);
  return (
    <div className="relative flex h-dvh flex-col overflow-clip">
      <MoveNotes moved={moved} />
      <header className="flex min-h-bar shrink-0 items-center gap-1 border-b bg-background px-2 pt-[env(safe-area-inset-top)]">
        <Button variant="ghost" size="sm" title="New document" onClick={() => void newDocument()}>
          New
        </Button>
        {canEdit && (
          <Button variant="ghost" size="sm" title="Open a .md file into this document" onClick={() => picker?.click()}>
            Import
          </Button>
        )}
        <Button variant="ghost" size="sm" title={v.linked ? "Copy the link: anyone with it can open and edit this document" : "Share this document"} onClick={() => void share()}>
          {v.linked ? "Copy link" : "Share"}
        </Button>
        <span className="min-w-0 flex-1 truncate px-1 text-right text-meta text-muted-foreground" role="status" aria-live="polite">
          {v.message}
        </span>
        {canEdit ? (
          <Button variant={editing ? "default" : "outline"} size="sm" className="min-w-16" aria-pressed={editing} title={editing ? "Done (⌘E or Ctrl+E)" : "Edit (⌘E or Ctrl+E)"} onClick={() => setEditing(!editing)}>
            {editing ? "Done" : "Edit"}
          </Button>
        ) : (
          <span className="px-2 text-meta text-muted-foreground">View only</span>
        )}
        <input
          ref={pickerRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          hidden
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void importFile(file);
          }}
        />
      </header>
      {v.refusal && (
        <div className="shrink-0 px-4 pt-3">
          <Unsaved why={v.refusal} text={getText} name={`${titleOf(getText()) ?? "Document"}.md`} next={canEdit && !v.retrying} />
        </div>
      )}
      {v.unread && (
        <div className="shrink-0 px-4 pt-3">
          <Notice tone="problem" title={v.unread.title} onClose={closeUnread}>
            {v.unread.why}
          </Notice>
        </div>
      )}
      <main ref={main} className="flex min-h-0 flex-1 flex-col overflow-auto">
        {v.failed && (
          <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-10 text-center">
            <p>This document can't be opened right now. Nothing in it was changed.</p>
            <Button size="sm" onClick={() => location.reload()}>
              Try again
            </Button>
          </div>
        )}
        {v.started &&
          (editing ? (
            <textarea
              ref={editorRef}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              className="editor"
              defaultValue={v.text}
              spellCheck
              aria-label="Markdown"
              placeholder={`# Title\n\nWrite or paste Markdown here${matchMedia("(pointer: coarse)").matches ? "" : ", or drop a .md file"}.`}
              onInput={(e) => typed(e.currentTarget.value)}
            />
          ) : (
            <Page text={v.text} />
          ))}
      </main>
    </div>
  );
}

const reader = () => new Worker(new URL("./render-worker.ts", import.meta.url), { type: "module" });

/**
 * The document as a page. render() escapes raw HTML and keeps only safe links. A long one is read beside the
 * page (a worker): it stays as it was drawn until then.
 */
function Page({ text }: { text: string }) {
  const { job, look } = useMemo((): { look?: string; job?: Job<string> } => {
    const { text: words, back } = withoutPictures(text);
    const look = unkerned(words);
    if (tooMuch(text)) return { look };
    if (!isQuick(words)) return { look, job: { ask: words, made: back } };
    const made = render(words);
    return { look, job: { now: made === undefined ? undefined : back(made) } };
  }, [text]);
  const { made: html, working: reading } = useWithin(reader, job);
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const doc = page.current;
    if (!doc) return;
    const blocks = [...doc.querySelectorAll("pre")];
    if (!blocks.length) return;
    // Measure all the blocks together, before the person can scroll them sideways.
    const height = () => blocks.reduce((sum, block) => sum + block.offsetHeight, 0);
    const screen = height();
    doc.classList.add("on-sheet");
    const extra = height() - screen;
    doc.classList.remove("on-sheet");
    if (extra <= 0) return;
    doc.style.setProperty("--extra-lines", `${extra}px`);
    return () => void doc.style.removeProperty("--extra-lines");
  }, [html]);
  if (html !== undefined)
    return (
      <article
        ref={page}
        className={cn("doc prose", look)}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  return (
    <article className={cn("doc prose", look)}>
      {!reading && <p>This is too much to show as a page. This is its text.</p>}
      <p className={cn(reading && "shown-late", "[overflow-wrap:anywhere] whitespace-pre-wrap")}>{text}</p>
    </article>
  );
}

createRoot(document.getElementById("root")!).render(<Markdown />);
open();
