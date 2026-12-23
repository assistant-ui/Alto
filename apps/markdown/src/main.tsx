// Markdown on Alto: each file is one document, kept in its LiveWorker on the person's host (backend/index.ts), or on this
// device while signed out (store.ts). View renders it; Edit is a plain text box that saves as you type. The first H1 names the file on
// Home and in Recent. New makes another file; Import and drop fill an empty
// document, or open the text as a new one. Share opens Alto's Share sheet for a
// file on a host. On this device, Copy link moves the document to the Alto cloud
// as a live file (no account; the link is the key) and copies its short link:
// anyone who opens it sees the document and edits it live.
// A viewer of a file on a host only reads it: no Edit, no Import.
// Drawn with alto-ui, as nomOS and the Board are.
import "./styles.css";
import { alto, CloudError, type LiveText, type LiveWorker } from "@alto-os/sdk";
import { isRetryable } from "alto-ui/retry";
import { copyText, Button } from "alto-ui";
import { beginAt, findAgain } from "alto-ui/find-again";
import { useCanWrite } from "alto-ui/live";
import { rebase } from "alto-ui/rebase";
import { useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { render, titleOf } from "./render";
import { channel, currentFile, deleteDoc, loadDoc, saveDoc } from "./store";

const SAVE_MS = 400;
/** A save that failed (no space left, offline, say) is tried again this much later, or at once by Save. */
const RETRY_MS = 5000;

let id = "dev";
let text = "";
let editing = false;
/** False until the document is read: the page shows neither the document nor the text box before. */
let started = false;
let message = "";
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let lastTitle: string | undefined;
/** The cloud copy, once this document is a live file. */
let live: LiveText | undefined;
/** The file's LiveWorker, when the file is on a host: it holds the text, and this device keeps none. */
let worker: LiveWorker | undefined;
/** Writes on their way (flush). */
let writes = 0;
/** The text couldn't be stored, or its host refused it: only this page has it. */
let unstored = false;
/** False for a viewer of a file on a host (Page says, following role changes): the text is theirs to read only. */
let writable = true;
/** The LiveWorker's revision of the text this page last read or wrote, and that text: what the typing here is over. */
let rev = 0;
let saved = "";
/** Someone else changed the lines the typing here changed too: nothing saves over theirs until Save (⌘S). */
let held = false;
/** The text box, while editing. */
let editor: HTMLTextAreaElement | null = null;
let picker: HTMLInputElement | null = null;

/**
 * False while a live file's text isn't known yet (its cloud copy hasn't come; this device's copy shows meanwhile): an
 * empty-looking document then may not be empty, so Import opens a new one.
 */
let known = true;

/** What the page shows. A new object on every change, which redraws it. */
/** True when Alto didn't say which file this is: the page opens none (and writes none) until it asks again. */
let failed = false;
/**
 * The text box's generation. A text box holds its own undo steps, which someone else's text would leave stale (Undo then
 * Redo replayed them over it), so their text comes in a fresh one: `carry`, where the last one was.
 */
let box = 0;
let carry: { range: [number, number]; scroll: number; focused: boolean } | undefined;
/** While an input method composes in the text box: a fresh one would end the composition. */
let composing = false;
let view = { text, editing, started, message, failed, box, worker };
const redraws = new Set<() => void>();
function redraw() {
  view = { text, editing, started, message, failed, box, worker };
  for (const r of redraws) r();
}

function say(next: string, ms = 1600) {
  message = next;
  redraw();
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => ((message = ""), redraw()), ms);
}

function nameFile() {
  const title = titleOf(text);
  document.title = title ?? "Markdown";
  if (title && title !== lastTitle) {
    lastTitle = title;
    void alto.setTitle(title).catch(() => {});
  }
}

/**
 * Where the selection `start`–`end` in `was` is in `now`. Outside the stretch that changed, it moves with the text
 * around it; text put in right at its start goes before it, not into it (a caret stays before such text). Inside the
 * stretch (one save can change lines on both sides of it), it is found again by its text and the text around it, once
 * in both; else a caret closes up at the end of the new text there, and a selection is undefined: put anywhere, typing
 * over it would replace the wrong text or none.
 */
function moved(was: string, now: string, start: number, end: number): [number, number] | undefined {
  const n = Math.min(was.length, now.length);
  let from = 0;
  while (from < n && was[from] === now[from]) from++;
  let same = 0;
  while (same < n - from && was[was.length - 1 - same] === now[now.length - 1 - same]) same++;
  let to = was.length - same;
  // Text put in after a start it shares with the selection ("- Limes" before a selected "- Beans") begins at the
  // selection, so it goes before it.
  if (start < end && start < from) ({ from, to } = beginAt(was, now, { from, to, toB: now.length - same }, start));
  same = was.length - to;
  const at = (offset: number, isStart: boolean) =>
    offset < from || (offset === from && !(isStart && start < end && to === from)) ? offset : offset >= to ? offset + now.length - was.length : undefined;
  const [a, b] = [at(start, true), at(end, false)];
  // A change within the selection (one save putting lines on both sides of it) would stretch it over that change:
  // the selected text found again, untouched, is where it went.
  const found = a === undefined || b === undefined || (from < end && to > start) ? findAgain(was, now, start, end) : undefined;
  if (found !== undefined) return [found, found + end - start];
  if (a !== undefined && b !== undefined) return [a, b];
  if (start < end) return undefined;
  const close = (offset: number | undefined) => offset ?? now.length - same;
  return [close(a), close(b)];
}

/**
 * Puts the document's text in the text box, the selection kept on the text it was on. `fresh`: in a new text box (the
 * next redraw makes it), without the old one's undo steps.
 */
function showInEditor(el: HTMLTextAreaElement, fresh = false) {
  const was = el.value;
  if (was === text) return;
  const { selectionStart, selectionEnd } = el;
  const range = moved(was, text, selectionStart, selectionEnd);
  const focused = document.activeElement === el;
  if (fresh && !composing) {
    box++;
    // The selected text changed under it: typing goes nowhere until the person picks again.
    carry = { range: range ?? [selectionStart, selectionStart], scroll: el.scrollTop, focused: focused && !!range };
  } else {
    el.value = text;
    el.setSelectionRange(...(range ?? [selectionStart, selectionStart]));
    if (!range && focused) el.blur();
  }
  if (!range) say("Someone else changed the text you had selected. Select it again.", 6000);
}

function setEditing(on: boolean) {
  if (editing && !on) void flush();
  editing = on;
  // A text box already showing takes the text, the focus left where it is (a save from another window doesn't take it
  // from Done). One that opens starts with it, focused: editorRef.
  if (on && editor) showInEditor(editor);
  redraw();
}

const HELD = "Someone else edited this part too. ⌘S keeps your version.";

/** Saves what is waiting to be saved; `now`: saves the text whether or not a save waits. True once the text is saved. */
async function flush(now = false): Promise<boolean> {
  if (!saveTimer && !now) return true;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (held) return say(HELD, 0), false;
  writes++;
  try {
    return await write();
  } finally {
    writes--;
  }
}

/** One save of the text as it is now (flush). */
async function write(): Promise<boolean> {
  let stored = true;
  /** Why the file refused the text (a viewer's write, too long): trying again won't help. */
  let refused: string | undefined;
  if (worker) {
    const sent = text;
    const r = await worker.call<{ rev: number; text?: string }>("write", sent, rev).catch((e: unknown) => {
      stored = false;
      if (isRetryable(e)) return;
      refused = e instanceof CloudError && e.status === 413 ? "This document is too long." : e instanceof Error ? e.message : String(e);
    });
    // Someone else saved since this page read the text: the typing goes over theirs, and saves again.
    if (r?.text !== undefined) return hear({ text: r.text, rev: r.rev });
    if (r) {
      rev = r.rev;
      saved = sent;
      channel.postMessage({ type: "saved", id });
    }
  } else await saveDoc(id, text).catch(() => (stored = false));
  live?.save(text);
  nameFile();
  unstored = !stored;
  if (stored) return say("Saved"), true;
  // Not tried again: the next edit tries once more, and someone else's text goes under it meanwhile (hear).
  if (refused) return say(`Couldn't save. ${refused}`, 0), false;
  // Still to be saved: it says so until a save goes through, and Save (or the next try) writes it again.
  saveTimer ??= setTimeout(() => void flush(), RETRY_MS);
  say(worker ? "Couldn't save. Trying again…" : "Couldn't save on this device. Trying again…", 0);
  return false;
}

/**
 * The file's text on its host, someone else's newer than `saved`: the typing not saved yet laid over it (rebase), and
 * saved, or held when it changed the same lines theirs did. True once the text here is the file's.
 */
async function hear(doc: { text: string; rev: number }): Promise<boolean> {
  const merged = rebase(saved, text, doc.text);
  rev = doc.rev;
  saved = doc.text;
  held = !!merged.lost;
  if (merged.text !== text) {
    text = merged.text;
    nameFile();
    if (editing && editor) showInEditor(editor, true);
    redraw();
  }
  if (held) return say(HELD, 0), false;
  if (text !== saved) return flush(true);
  // The file has it: a save whose answer was lost went through after all.
  if (unstored) say("Saved");
  unstored = false;
  return true;
}

/** Someone else changed the live file: show their text, unless we're mid-edit (ours wins then). */
function applyRemote(incoming: string) {
  if (saveTimer || incoming === text) return;
  text = incoming;
  if (!worker) void saveDoc(id, text);
  nameFile();
  if (editing && editor) showInEditor(editor, true);
  redraw();
}

function attach(file: LiveText) {
  live = file;
  file.onChange(applyRemote);
  file.onStatus((s) => {
    if (s.state === "offline" || s.state === "error") say(s.message, 0);
    else if (s.state === "live" && message.startsWith("Can't reach")) say("Back online");
  });
}

/**
 * Takes the live file just made from this document. Its text is this device's when it was shared, so text here that
 * differs is newer (saved in another window, or typed while the link was made) and goes to the live file.
 */
async function adopt(file: LiveText) {
  attach(file);
  const shared = await file.loaded();
  if (started && !saveTimer && text !== shared) file.save(text);
}

function typed(value: string) {
  text = value;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), SAVE_MS);
}

/** Puts `incoming` here when this document is empty, else in a new file. */
async function place(incoming: string) {
  // Not before the document is read: until then, empty here doesn't mean empty.
  const read = await ready.then(
    () => true,
    () => false,
  );
  if (read && known && writable && !text.trim()) {
    text = incoming;
    if (worker) await flush(true);
    else await saveDoc(id, text);
    live?.save(text);
    nameFile();
    setEditing(false);
    return;
  }
  try {
    const made = await alto.newLiveFile();
    // The new file takes it from here: on a host, it moves into the file (moveIn).
    if (made) await saveDoc(made.id, incoming);
  } catch {
    say("Open Markdown from Alto to make new documents.");
  }
}

async function importFile(file: File) {
  // What a document on a host holds (backend/index.ts MAX_BYTES), so it fits there once it moves.
  if (file.size > 900 * 1024) return say("That file is over 900 KB.");
  await place(await file.text());
}

async function newDocument() {
  try {
    await alto.newLiveFile();
  } catch {
    say("Open Markdown from Alto to make new documents.");
  }
}

async function share() {
  await flush();
  // A file on a host is shared in Alto's Share sheet: its people, their roles and its links.
  if (worker) return alto.share(worker.id).catch((e: unknown) => say(e instanceof Error && e.message ? e.message : "Couldn't share this document.", 4000));
  if (!text.trim()) return say("Nothing to share yet.");
  let url: string;
  try {
    if (live) url = live.url;
    else {
      url = (await alto.shareFile(text)).url;
      const file = await alto.liveText();
      if (file) await adopt(file);
      // This document open in another window joins the live file too, or what it saves stays on this device only.
      channel.postMessage({ type: "shared", id });
    }
  } catch (e) {
    return say(e instanceof Error && e.message ? e.message : "Couldn't share this document.", 4000);
  }
  try {
    await copyText(url);
  } catch {
    return say("The browser blocked copying the link.");
  }
  say("Link copied. Anyone with it can open and edit this document.", 3000);
}

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "e") {
    e.preventDefault();
    if (writable) setEditing(!editing);
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    // The key is Alto's, which saves a draft to a folder and says Saved. With text here still to be saved it waits for
    // that save, and goes on to Alto only once it went through; one that didn't says so itself.
    if (!held && !saveTimer && (!worker || text === saved)) return;
    e.preventDefault();
    // Held: the person chose their version over the lines someone else changed.
    held = false;
    const { key, metaKey, ctrlKey } = e;
    void flush(true).then((ok) => ok && document.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey, ctrlKey, bubbles: true, cancelable: true })));
  }
});

document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  e.preventDefault();
  void importFile(file);
});

addEventListener("pagehide", () => void flush());
// Alto wants to restart the page: what is typed is saved first.
alto.onRestart(async () => {
  await flush();
  return !saveTimer && !writes && !unstored && !held && !live?.saving;
});

// A file made by Import in another tab, or this file saved elsewhere.
channel.addEventListener("message", (e: MessageEvent<{ type: string; id: string }>) => {
  if (e.data?.type === "shared" && e.data.id === id && !live) return void join();
  if (e.data?.type !== "saved" || e.data.id !== id || saveTimer) return;
  // A live file hears changes from the cloud instead.
  if (live) return;
  // A file on a host: its text there (another window saved it), or this device's record for it (Import made it).
  if (worker) return void refresh().then(moveIn);
  const before = text;
  void loadDoc(id).then((rec) => {
    // Typing while it was read is newer than what it read.
    if (!rec || rec.text === text || text !== before || saveTimer) return;
    // An empty editor (a file Import just made) switches to the document.
    const keepEditing = editing && editor?.value.trim() !== "";
    text = rec.text;
    nameFile();
    setEditing(keepEditing);
  });
});

/** Another window shared this document: this one edits the live file from now on, as one opened after would. */
async function join() {
  const file = await alto.liveText().catch(() => undefined);
  if (!file) return;
  if (live) return file.close();
  // Typing not yet saved goes to the live file with its save.
  await adopt(file);
}

/** The text on the file's host, when it changed there since this page read it (another window, another device). */
async function refresh() {
  if (!worker || saveTimer) return;
  const doc = await worker.call<{ text: string; rev: number }>("read").catch(() => undefined);
  if (!doc || doc.rev === rev || saveTimer) return;
  hear(doc);
}

/**
 * What this device kept for the file (made before it moved to a host, or by Import in another window) goes into it while
 * the file is still empty, then leaves here. A file that has text of its own keeps it, and this device's copy stays.
 */
async function moveIn() {
  if (!worker) return;
  const rec = await loadDoc(id).catch(() => undefined);
  if (!rec) return;
  if (rev === 0 && !text && rec.text) {
    const r = await worker.call<{ rev: number; text?: string }>("write", rec.text, rev);
    // Someone else wrote it first: the file keeps theirs, and this device its copy.
    if (r.text !== undefined) return hear({ text: r.text, rev: r.rev });
    rev = r.rev;
    saved = rec.text;
    applyRemote(rec.text);
    setEditing(false);
  }
  if (rec.text === text) await deleteDoc(id);
}

/** A file on a host: its text is the LiveWorker's. */
async function startOnHost(actor: string) {
  worker = await alto.liveWorkers.open(actor);
  const doc = await worker.call<{ text: string; rev: number }>("read");
  rev = doc.rev;
  text = saved = doc.text;
  await moveIn().catch((e: unknown) => console.error("[markdown] couldn't move this device's copy into the file; it stays here:", e));
  // Changed on another device while this one looked away.
  addEventListener("focus", () => void refresh());
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void refresh());
}

async function start() {
  const here = await currentFile();
  id = here.id;
  // A live file: the cloud's copy wins; this device's copy shows meanwhile.
  const file = await alto.liveText().catch(() => undefined);
  // Any other file is on a host: Alto moves one on this device to the person's host as soon as one takes it (signed
  // in), since this origin's storage is only a cache. Signed out, it stays here.
  const actor = file ? undefined : here.actor;
  if (actor) {
    await startOnHost(actor);
    nameFile();
    started = true;
    setEditing(!text.trim());
    return;
  }
  const rec = await loadDoc(id);
  if (file) {
    attach(file);
    if (rec) text = rec.text;
    const first = await Promise.race([file.loaded(), new Promise<undefined>((r) => setTimeout(r, rec ? 1500 : 10_000))]);
    if (first !== undefined) {
      text = first;
      await saveDoc(id, text);
    } else {
      // Slow or offline: show what this device has, and take the cloud's text when it comes.
      known = false;
      void file.loaded().then((t) => {
        known = true;
        applyRemote(t);
      });
    }
  } else if (rec) text = rec.text;
  nameFile();
  started = true;
  setEditing(!text.trim());
}

const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));
// The same functions every time, so React calls them only as the element comes and goes.
const editorRef = (el: HTMLTextAreaElement | null) => {
  editor = el;
  if (!el) return;
  const was = carry;
  carry = undefined;
  if (!was) return el.focus();
  el.setSelectionRange(...was.range);
  el.scrollTop = was.scroll;
  if (was.focused) el.focus({ preventScroll: true });
};
const pickerRef = (el: HTMLInputElement | null) => void (picker = el);

function Markdown() {
  const v = useSyncExternalStore(subscribe, () => view);
  // A file on this device or shared by link has no roles: anyone who has it edits it.
  const canEdit = useCanWrite(v.worker);
  useEffect(() => {
    writable = canEdit;
    if (!canEdit) setEditing(false);
  }, [canEdit]);
  // An empty file opens editing, before the effect above has turned that off for a viewer.
  const editing = canEdit && v.editing;
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex min-h-bar shrink-0 items-center gap-1 border-b bg-background px-2 pt-[env(safe-area-inset-top)]">
        <Button variant="ghost" size="sm" title="New document" onClick={() => void newDocument()}>
          New
        </Button>
        {canEdit && (
          <Button variant="ghost" size="sm" title="Open a .md file into this document" onClick={() => picker?.click()}>
            Import
          </Button>
        )}
        <Button variant="ghost" size="sm" title={worker ? "Share this document" : "Copy a link: anyone with it can open and edit this document"} onClick={() => void share()}>
          {worker ? "Share" : "Copy link"}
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
      <main className="flex min-h-0 flex-1 flex-col overflow-auto">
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
              key={v.box}
              ref={editorRef}
              onCompositionStart={() => (composing = true)}
              onCompositionEnd={() => (composing = false)}
              className="editor"
              defaultValue={v.text}
              spellCheck
              aria-label="Markdown"
              placeholder={"# Title\n\nWrite or paste Markdown here, or drop a .md file."}
              onInput={(e) => typed(e.currentTarget.value)}
            />
          ) : (
            // render() escapes raw HTML and keeps only safe links (render.ts).
            <article className="doc prose" dangerouslySetInnerHTML={{ __html: render(v.text) }} />
          ))}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Markdown />);
const ready = start();
ready.catch((e: unknown) => {
  console.error("[markdown] couldn't open the document:", e);
  failed = true;
  redraw();
});
