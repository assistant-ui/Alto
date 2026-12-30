// A document on a host: its text lives in a LiveWorker (/text), with optimistic revision saves, conflict rebasing,
// cross-window refresh, and moving a device-local copy into the file.
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { keys } from "alto-ui/kit/tip";
import { type MoveIn, type MoveWords, type Part } from "alto-ui/move-in";
import { onPageBack } from "alto-ui/on-page-away";
import { layDocument } from "alto-ui/lay";
import { mergeLines } from "alto-ui/merge-lines";
import { rebase } from "alto-ui/rebase";
import { isRetryable } from "alto-ui/retry";
import { SentSaves } from "alto-ui/saves";
import { channel, deleteDoc, loadDoc } from "./store";

/** What the LiveWorker says it has: `text` with `rev`, and the last save of this page it took (none said: one from before it counted them). */
type Doc = { text: string; rev: number; took?: number };

/** `text` with its line ends as the text box has them: with `\r\n` left in, the first key typed there would change every line. */
export const lineEnds = (text: string) => text.replace(/\r\n?/g, "\n");

export const HELD = `Someone else edited this part too. ${keys("mod+s")} keeps your version.`;

export const MOVE_WORDS: MoveWords = {
  moving: "Moving your document from this device…",
  parts: "A document",
  where: "It goes below the text that is there.",
  file: "this document",
  elsewhere: { text: "A document you made signed out may still be only on this device", detail: "To finish, open the file it was moving into in this browser." },
};

export interface HostPage {
  id: () => string;
  text: () => string;
  setText: (next: string) => void;
  applyText: (next: string, base: string, theirs: string) => void;
  setEditing: (on: boolean) => void;
  say: (next: string, ms?: number) => void;
  waits: () => boolean;
  flush: (now?: boolean) => Promise<boolean>;
  retryIn: (ms: number) => void;
  synced: () => void;
}

export function createHostDoc(page: HostPage) {
  /** The file's LiveWorker, when the file is on a host: it holds the text, and this device keeps none. */
  let worker: LiveWorker | undefined;
  /** The LiveWorker's revision of the text this page last read or wrote, and that text: what the typing here is over. While `held`, the text before theirs. */
  let rev = 0;
  let saved = "";
  /** The saves on their way to the LiveWorker, and those nobody answered. */
  const saves = new SentSaves();
  /** Their text, when someone else changed the lines the typing here changed too: nothing saves over it until Save (⌘S). */
  let held: string | undefined;
  /** When saves went out right after an answer, lately. */
  let again: number[] = [];

  /**
   * Writes `sent` into the file over revision `over`: its bytes as the body, so what a document may hold always fits the request.
   * `n`: its number (saves), for the text box's own text alone. What is typed is laid over the save the file took last, so one
   * with more in it than the text box had would read as taken out there.
   */
  async function put(to: LiveWorker, sent: string, over: number, n?: number): Promise<Partial<Doc> & { rev: number }> {
    const res = await to.fetch(`/text?rev=${over}&page=${saves.page}${n === undefined ? "" : `&n=${n}`}`, { method: "PUT", headers: { "content-type": "text/plain; charset=utf-8" }, body: sent });
    if (res.ok) {
      const answer = (await res.json()) as Partial<Doc> & { rev: number };
      // With a text it wasn't taken: that is what the file has instead. Unless it came there twice, and was the first time.
      if (n === undefined) return answer;
      if (answer.text === undefined) saves.landed(n);
      else if (answer.took !== n) saves.refused(n);
      return answer;
    }
    const said = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    const failed = new CloudError(said.error ?? "error", said.message ?? `The file answered ${res.status}.`, res.status);
    if (n !== undefined && !isRetryable(failed)) saves.refused(n);
    throw failed;
  }

  /** Saves over what the file just answered: at once, but for a few in a second. Then the next waits, as each may be refused in turn. */
  async function saveAgain(): Promise<boolean> {
    const now = Date.now();
    again = again.filter((at) => at > now - 1000);
    if (again.length < 3) return again.push(now), page.flush(true);
    page.retryIn(1000);
    return false;
  }

  /**
   * The file's text on its host, someone else's newer than `saved`: the typing not saved yet laid over it (rebase), and
   * saved, or held when it changed the same lines theirs did. True once the text here is the file's. `over`: the revision
   * here when it was asked for. One before that is no late answer: the file was taken back to an earlier moment.
   */
  async function hear(doc: Doc, over: number): Promise<boolean> {
    // What came since is as new, or newer.
    if (doc.rev <= rev && doc.rev >= over) return page.text() === saved || saveAgain();
    doc = { ...doc, text: lineEnds(doc.text) };
    const base = saves.heard(saved, doc.text, doc.took);
    const text = page.text();
    const merged = rebase(base, text, doc.text);
    // Typed in two places, with theirs in between: line by line both still stand.
    const lines = merged.lost ? mergeLines(base, text, doc.text) : undefined;
    rev = doc.rev;
    saved = lines?.clash ? base : doc.text;
    held = lines?.clash ? doc.text : undefined;
    if (lines?.clash) return page.say(HELD, 0), false;
    if (lines) page.applyText(lines.text, text, lines.text);
    else if (!merged.lost && merged.text !== text) page.applyText(text === base ? doc.text : layDocument(base, text, doc.text), base, doc.text);
    if (page.text() !== saved) return saveAgain();
    page.synced();
    return true;
  }

  async function save(): Promise<{ done: boolean } | { stored: boolean; refused?: string }> {
    let stored = true;
    /** Why the file refused the text (a viewer's write, too long): trying again won't help. */
    let refused: string | undefined;
    const sent = page.text();
    const over = rev;
    const r = await put(worker!, sent, over, saves.send(sent)).catch((e: unknown) => {
      stored = false;
      if (isRetryable(e)) return;
      refused = e instanceof CloudError && e.status === 413 ? "It is over 900 KB, the most a document holds." : errorText(e);
    });
    // Someone else saved since this page read the text: the typing goes over theirs, and saves again.
    if (r?.text !== undefined) return { done: await hear({ ...r, text: r.text }, over) };
    if (r) {
      // Unless a newer text came first, which has this one.
      if (r.rev > rev) ((rev = r.rev), (saved = sent));
      channel.postMessage({ type: "saved", id: page.id() });
    }
    return { stored, refused };
  }

  /** The text on the file's host, when it changed there since this page read it (another window, another device). */
  async function refresh() {
    if (!worker || page.waits()) return;
    const over = rev;
    const doc = await worker.call<Doc>("read", saves.page).catch(() => undefined);
    if (!doc || doc.rev === rev || page.waits()) return;
    void hear(doc, over);
  }

  /**
   * How what this device kept for the file (made before it moved to a host, or by Import in another window) goes into it
   * (alto-ui/move-in): as its text while it has none, else below it.
   */
  const moveOf = (to: LiveWorker): MoveIn => {
    /** What is here, as it was read last: another tab may still write. */
    let here = "";
    const add = async ([part]: Part[]) => {
      const kept = lineEnds(part!.what as string);
      // Written over the text it was read with: someone else's save in between is read, and the kept text goes below it.
      for (let tries = 0; tries < 5; tries++) {
        if (!(await page.flush())) throw new Error("This document isn't saved yet.");
        if (saved.includes(kept)) return;
        const next = saved.trim() ? `${saved.trimEnd()}\n\n${kept}` : kept;
        const was = saved;
        const over = rev;
        const r = await put(to, next, over);
        if (r.text !== undefined) {
          await hear({ ...r, text: r.text }, over);
          continue;
        }
        await hear({ text: next, rev: r.rev, took: 0 }, over);
        if (!was.trim()) page.setEditing(false);
        return;
      }
      throw new Error("This document kept changing.");
    };
    return {
      key: `markdown:${page.id()}`,
      to: to.id,
      async read() {
        const rec = await loadDoc(page.id());
        here = rec?.text ?? "";
        return rec && { parts: rec.text.trim() ? [{ id: "text", what: rec.text }] : [] };
      },
      empty: () => !page.text().trim(),
      there: () => undefined,
      next: (left) => left,
      add,
      drop: () => deleteDoc(page.id(), here),
    };
  };

  /** A file on a host: its text is the LiveWorker's. */
  async function start(actor: string) {
    worker = await alto.liveWorkers.open(actor);
    const doc = await worker.call<Doc>("read");
    rev = doc.rev;
    saved = lineEnds(doc.text);
    page.setText(saved);
    // Changed on another device while this one looked away.
    onPageBack(() => void refresh());
  }

  return {
    get worker() {
      return worker;
    },
    get held() {
      return held !== undefined;
    },
    /** Ends a conflict with what is typed here on the lines both changed. The rest of their change is kept. */
    keepMine() {
      if (held === undefined) return;
      const text = page.text();
      const both = mergeLines(saved, text, held).text;
      saved = held;
      held = undefined;
      // What comes in here is the rest of their change alone.
      if (both !== text) page.applyText(both, text, both);
    },
    hasUnsaved() {
      return !!worker && page.text() !== saved;
    },
    save,
    refresh,
    moveOf,
    start,
  };
}
