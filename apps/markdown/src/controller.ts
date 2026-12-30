// Document controller: module-level draft state, debounced save/retry loop, conflict handling,
// cross-tab sync, import placement, and host/link lifecycle for Markdown.
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { copyText } from "alto-ui";
import { changedLines, lay, layDocument } from "alto-ui/lay";
import { onPageAway, onSaveKey } from "alto-ui/on-page-away";
import { kept, rebase, stretch } from "alto-ui/rebase";
import { currentFile } from "../../shared/open-file";
import { createHostDoc, HELD } from "./host-doc";
import { createLinkedDoc } from "./linked-doc";
import { titleOf } from "./render";
import { channel, loadDoc, saveDoc } from "./store";

const SAVE_MS = 400;
/** On this device it is kept this soon after the first unsaved key: IndexedDB may keep nothing more once the page goes. */
const DEVICE_SAVE_MS = 30;
/** A save that failed (no space left, offline, say) is tried again this much later, or at once by Save. */
const RETRY_MS = 5000;

let id = "dev";
let text = "";
let editing = false;
/** False until the document is read: the page shows neither the document nor the text box before. */
let started = false;
let message = "";
let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** The next try of a save that failed: apart from saveTimer, or what is typed since would wait for it. */
let retryTimer: ReturnType<typeof setTimeout> | undefined;
/** Whether something here waits to be saved. */
const waits = () => !!(saveTimer || retryTimer);
const retryIn = (ms: number) => void (retryTimer ??= setTimeout(() => void flush(), ms));
/** Whether anything here isn't yet where the document is kept: the page then never says that it's saved, nor lets Alto restart it. */
const unsent = () => (linked.live ? linked.unsent() : waits() || !!writes || unstored || host.held);
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let lastTitle: string | undefined;
/** Writes on their way (flush). */
let writes = 0;
/** The text couldn't be stored, or its host refused it: only this page has it. */
let unstored = false;
/** Why the file refused the text, in its words, until a save goes through: only this page has the last changes, and it says so over the document. */
let refusal = "";
/** The last try failed for a while, and goes again by itself. */
let retrying = false;
/** False for a viewer of a file on a host (Page says, following role changes): the text is theirs to read only. */
let writable = true;
/** Looks again for what this device keeps for the file (Markdown). */
let moveAgain: (() => void) | undefined;
/** The text box, while editing. */
let editor: HTMLTextAreaElement | null = null;
let ready: Promise<void> = Promise.resolve();

/** True when Alto didn't say which file this is: the page opens none (and writes none) until it asks again. */
let failed = false;
/**
 * The text box's generation. A text box holds its own undo steps, which someone else's text would leave stale (Undo then
 * Redo replayed them over it), so their text comes in a fresh one: `carry`, where the last one was.
 */
let box = 0;
let carry: { range: [number, number]; scroll: number; focused: boolean } | undefined;
/** What the text box was last known to hold: `text` may be newer, an import say. */
let boxed = "";
/** While an input method composes in the text box, and until its last input is heard (setComposing): a fresh one would end the composition. */
let composing = false;
let composed: ReturnType<typeof setTimeout> | undefined;
/** Each composition input uses the same two texts. Reusing the merged result would keep every intermediate syllable. */
let behind: { over: string; theirs: string; box: string; head: number; tail: number } | undefined;
/** While it waits: from an offset in the text box to `text`, through each change as it came. */
let moved = (i: number) => i;
/** What the page shows. A new object on every change, which redraws it. */
let view = { text, editing, started, message, failed, box, worker: undefined as LiveWorker | undefined, linked: false, refusal, retrying };
const redraws = new Set<() => void>();
function redraw() {
  view = { text, editing, started, message, failed, box, worker: host.worker, linked: !!linked.live, refusal, retrying };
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
 * Puts the document's text in the text box, the selection kept on the text it was on. `fresh`: in a new text box (the
 * next redraw makes it), without the old one's undo steps.
 */
function showInEditor(el: HTMLTextAreaElement, fresh = false) {
  const waited = behind;
  behind = undefined;
  const was = (boxed = el.value);
  if (was === text) return;
  const { selectionStart, selectionEnd } = el;
  const range: [number, number] | undefined =
    waited && selectionStart === selectionEnd ? [moved(selectionStart), moved(selectionStart)] : kept(was, text, selectionStart, selectionEnd);
  const focused = document.activeElement === el;
  if (fresh) {
    box++;
    // The selected text changed under it: typing goes nowhere until the person picks again.
    carry = { range: range ?? [selectionStart, selectionStart], scroll: el.scrollTop, focused: focused && !!range };
  } else {
    el.value = text;
    boxed = el.value;
    el.setSelectionRange(...(range ?? [selectionStart, selectionStart]));
    if (!range && focused) el.blur();
  }
  if (!range) say("Someone else changed the text you had selected. Select it again.", 6000);
}

const composedPart = (b: NonNullable<typeof behind>) => b.box.slice(b.head, b.box.length - b.tail);
const laid = (b: NonNullable<typeof behind>) => layDocument(b.over, composedPart(b), b.theirs);

/** Where a caret in `was` is in `now`. */
const caretIn = (was: string, now: string, at: number) => kept(was, now, at, at)![0];

/** What the text box waits with (behind) once someone else made `base` into `theirs`. */
function waiting(base: string, theirs: string, box: string): NonNullable<typeof behind> {
  if (!behind) return { over: base, theirs, box, head: 0, tail: 0 };
  // Theirs may have a step of the syllable by now, saved from here: it is taken out again, or the next one would come beside it.
  const without = rebase(base, behind.theirs, theirs);
  if (!without.lost) {
    const same = { ...behind, theirs: without.text };
    if (laid(same) === text) return same;
  }
  // They changed or moved that step too. Where its line can be found still, the typing goes on in it there.
  const part = composedPart(behind);
  const [start, end] = changedLines(behind.over, part);
  const line = part.slice(start, end);
  if (line.trim() && !behind.theirs.includes(line) && text.includes(line)) return { over: line, theirs: text, box, head: behind.head + start, tail: behind.tail + part.length - end };
  return { over: box, theirs: text, box, head: 0, tail: 0 };
}

/** `next` is the document's text now: what was typed here over `base`, laid over `theirs`. */
function applyText(next: string, base = text, theirs = next) {
  const box = behind?.box ?? text;
  const was = text;
  text = next;
  if (editing && editor) {
    if (composing) {
      const before = behind ? moved : (i: number) => i;
      behind = waiting(base, theirs, box);
      const now = (text = laid(behind));
      moved = (i) => caretIn(was, now, before(i));
    } else showInEditor(editor, true);
  }
  nameFile();
  redraw();
}

export function setEditing(on: boolean) {
  if (editing && !on) void flush();
  editing = on;
  // A text box already showing takes the text, the focus left where it is (a save from another window doesn't take it
  // from Done). One that opens starts with it, focused: editorRef.
  if (on && editor) showInEditor(editor);
  redraw();
}

const host = createHostDoc({
  id: () => id,
  text: () => text,
  setText: (next) => (text = next),
  applyText,
  setEditing,
  say,
  waits,
  flush,
  retryIn,
  synced() {
    // The file has it: a save whose answer was lost went through after all.
    if (unstored) say("Saved");
    unstored = false;
    if (refusal) ((refusal = ""), redraw());
  },
});

const linked = createLinkedDoc(
  {
    id: () => id,
    text: () => text,
    setText: (next) => (text = next),
    applyText,
    nameFile,
    message: () => message,
    say,
    waits,
    flush,
  },
  DEVICE_SAVE_MS,
);

/** Saves what is waiting to be saved; `now`: saves the text whether or not a save waits. True once the text is saved. */
async function flush(now = false): Promise<boolean> {
  hearLast();
  if (host.held) {
    clearTimeout(saveTimer);
    clearTimeout(retryTimer);
    saveTimer = retryTimer = undefined;
    return say(HELD, 0), false;
  }
  if (!waits() && !now) return true;
  clearTimeout(saveTimer);
  clearTimeout(retryTimer);
  saveTimer = retryTimer = undefined;
  writes++;
  try {
    return await write();
  } finally {
    writes--;
  }
}

/** One save of the text as it is now (flush). */
async function write(): Promise<boolean> {
  if (linked.live) return linked.send();
  let stored = true;
  /** Why the file refused the text (a viewer's write, too long): trying again won't help. */
  let refused: string | undefined;
  if (host.worker) {
    const res = await host.save();
    if ("done" in res) return res.done;
    ({ stored, refused } = res);
  } else await saveDoc(id, text).catch(() => (stored = false));
  nameFile();
  unstored = !stored;
  // A try that fails for a while (offline, say) stores nothing either: what the file refused still stands.
  refusal = stored ? "" : (refused ?? refusal);
  retrying = !stored && !refused;
  if (stored) return say("Saved"), true;
  // Not tried again: the next edit tries once more, and someone else's text goes under it meanwhile (hear).
  if (refused) return say("Not saved", 0), false;
  // Still to be saved: it says so until a save goes through, and Save (or the next try) writes it again.
  retryIn(RETRY_MS);
  say(host.worker ? "Couldn't save. Trying again…" : "Couldn't save on this device. Trying again…", 0);
  return false;
}

/** The last of a composition may be in the text box before its input event comes: a save, or the text box closing, takes it too. */
function hearLast() {
  if (composing && editor && editor.value !== boxed) typed(editor.value);
}

/** `moved` once what the text box has instead of `box` was laid in, which made `was` into `text`. */
function movedOn(b: NonNullable<typeof behind>, box: string, was: string) {
  const [value, now, before, part] = [b.box, text, moved, composedPart(b)];
  const { from, to, toB } = stretch(box, value);
  const both = lay(b.over, part, b.theirs);
  const typedTo = (i: number) => (both.text === now ? both.move(i - b.head) : caretIn(value, now, i));
  return (i: number) => (i > from && i <= toB ? typedTo(i) : caretIn(was, now, before(i > toB ? i - toB + to : i)));
}

export function typed(value: string) {
  const [box, was] = [behind?.box, text];
  boxed = value;
  if (behind) behind.box = value;
  text = behind ? laid(behind) : value;
  // The input event that ends a composition may say nothing new.
  if (behind && value !== box) moved = movedOn(behind, box!, was);
  // Only here: neither in a file on a host nor in the cloud on a link of its own, or not yet.
  if (!host.worker && !linked.reached()) {
    saveTimer ??= setTimeout(() => void flush(), DEVICE_SAVE_MS);
    return;
  }
  if (linked.live) linked.scheduleCopy();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), SAVE_MS);
}

/** Puts `incoming` here when this document is empty, else in a new file. */
async function place(incoming: string) {
  // Not before the document is read: until then, empty here doesn't mean empty. One on a link may take long.
  const read = await Promise.race([
    ready.then(
      () => true,
      () => false,
    ),
    linked.waiting.then(() => started),
  ]);
  // The text box may have more than was heard of.
  hearLast();
  if (read && linked.known && writable && !text.trim()) {
    text = incoming;
    // Shown at once: typed into the empty box while the save is answered, it would be gone again.
    editing = false;
    redraw();
    await flush(true);
    nameFile();
    return;
  }
  try {
    const made = await alto.newLiveFile();
    // The new file takes it from here: on a host, it moves into the file (moveOf).
    if (made) await saveDoc(made.id, incoming).catch(() => say("This browser has no room for the import, so the new document is empty.", 0));
  } catch (e) {
    noNew(e);
  }
}

/** Why no new document could be made. */
const noNew = (e: unknown) =>
  say(e instanceof CloudError && e.code !== "no-shell" ? `No new document could be made. ${e.message}` : "Open Markdown from Alto to make new documents.", 4000);

export async function importFile(file: File) {
  // What a document on a host holds (the backend's MAX_BYTES), so it fits there once it moves.
  if (file.size > 900 * 1024) return say("That file is over 900 KB.");
  await place(await file.text());
}

export async function newDocument() {
  try {
    await alto.newLiveFile();
  } catch (e) {
    noNew(e);
  }
}

export async function share() {
  // Not waited for on a link of its own: a browser copies only right after the press.
  const saving = flush();
  if (!linked.live) await saving;
  // Alto's Share sheet: people, their roles and the links. For a document on this device it says that sharing takes an
  // account, with Sign in. One shared by a link of its own, from before it did, has that link to copy again.
  if (!linked.live) return alto.share(host.worker?.id).catch((e: unknown) => say(e instanceof Error && e.message ? e.message : "Couldn't share this document.", 4000));
  try {
    await copyText(linked.live.url);
  } catch {
    return say("The browser blocked copying the link.");
  }
  say("Link copied. Anyone with it can open and edit this document.", 3000);
}

export function toggleEditing() {
  if (writable) setEditing(!editing);
}

function needsSave(): boolean {
  return host.held || waits() || (!!linked.live && unsent()) || host.hasUnsaved();
}

function forceSave(): Promise<boolean> {
  // Held: the person chose their version over the lines someone else changed.
  host.clearHeld();
  return flush(true);
}

onSaveKey(needsSave, forceSave);
onPageAway(flush, () => {
  // What isn't kept on this device yet, or only on its way there.
  const here = !host.worker && started && (linked.copying || unsent());
  void flush();
  if (!here) return;
  if (linked.live) linked.copyHere(true);
  else void saveDoc(id, text, undefined, true).catch(() => {});
});
// Alto wants to restart the page: what is typed is saved first.
alto.onRestart(async () => {
  await flush();
  return !unsent();
});

// A file made by Import in another tab, or this file saved elsewhere.
channel.addEventListener("message", (e: MessageEvent<{ type: string; id: string }>) => {
  if (e.data?.type !== "saved" || e.data.id !== id || waits()) return;
  // A live file hears changes from the cloud instead.
  if (linked.live) return;
  // A file on a host: its text there (another window saved it), or this device's record for it (Import made it).
  if (host.worker) return void host.refresh().then(() => moveAgain?.());
  const before = text;
  void loadDoc(id).then((rec) => {
    // Typing while it was read is newer than what it read.
    if (!rec || rec.text === text || text !== before || waits()) return;
    // An empty editor (a file Import just made) switches to the document.
    const keepEditing = editing && editor?.value.trim() !== "";
    text = rec.text;
    nameFile();
    setEditing(keepEditing);
  });
});

async function start() {
  const here = await currentFile();
  id = here.id;
  const file = await alto.liveText().catch(() => undefined);
  if (file) await linked.start(file);
  // Any other file is on a host: Alto moves one on this device to the person's host as soon as one takes it (signed
  // in), since this origin's storage is only a cache. Signed out, it stays here.
  else if (here.actor) await host.start(here.actor);
  else text = (await loadDoc(id))?.text ?? text;
  nameFile();
  started = true;
  setEditing(!text.trim());
}

export function open() {
  ready = start();
  ready.catch((e: unknown) => {
    console.error("[markdown] couldn't open the document:", e);
    failed = true;
    redraw();
  });
}

export const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));
export const getView = () => view;
export const getText = () => text;
export const moveOf = host.moveOf;
export function setWritable(canEdit: boolean) {
  writable = canEdit;
  if (!canEdit) setEditing(false);
}
export function setMoveAgain(fn: (() => void) | undefined) {
  moveAgain = fn;
}
export function setComposing(on: boolean) {
  clearTimeout(composed);
  if (on) return void (composing = true);
  // In a moment: the input event for the last of it may come only after this, and the next syllable may begin with the same key.
  composed = setTimeout(() => {
    hearLast();
    composing = false;
    if (!behind || !editor) return;
    showInEditor(editor, true);
    redraw();
  });
}

// The same function every time, so React calls it only as the element comes and goes.
export const editorRef = (el: HTMLTextAreaElement | null) => {
  editor = el;
  // One that goes while it composes tells of no end.
  clearTimeout(composed);
  composing = false;
  behind = undefined;
  if (!el) return;
  boxed = el.value;
  const was = carry;
  carry = undefined;
  if (!was) return el.focus();
  el.setSelectionRange(...was.range);
  el.scrollTop = was.scroll;
  if (was.focused) el.focus({ preventScroll: true });
};
