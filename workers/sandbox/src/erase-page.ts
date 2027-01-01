// ERASE_PATH's page (config.ts): erases a page's copy of an app (alto:erase), as the boot page does, without the boot
// page. The service worker never answers this path (sw.ts sends every sandbox path but the boot page and the fonts to
// the network), so a copy whose worker or boot page is broken can still be removed: what it stores lives on this
// origin, and only a page of this origin can erase it.
//   page   -> parent  alto:ready { takes }, to any page around it: `takes` names what this page takes (ASKED). A page from
//                      before it said so takes none of what came since
//   parent -> page    alto:erase { id, key? } its own copy of `id` (the label says whose: erase-copy.ts copyOf)
//   parent -> page    alto:erase-unsent { id, key?, file } only what pages of live file `file` keep that its file doesn't have
//                      (packages/ui/src/storage/begun.ts), here and in the pages open on it. A type of its own: a page from before
//                      it leaves it unanswered, where it would take a narrower alto:erase for a whole one
//   parent -> page    alto:erase-unsent-until { id, key?, file, before } the same, but only what was kept up to `before` (ms),
//                      when somebody signed out: answered with `kept`, whether something newer is there. A page open on the file is
//                      told the time, and keeps what was done since. A type of its own, for a page whose alto:ready names it: an older one
//                      would erase what they wrote since
//   parent -> page    alto:erase-own { id, key?, before } only what the app's pages keep here for a person alone
//                      (packages/ui/src/storage/own-kept.ts), up to `before` (ms), when they signed out: whoever signs in since keeps theirs
//   parent -> page    alto:erase-ended { id, key?, before, since? } as a sign-in ended that nobody asked to end, at `before`: the copies of
//                      what files have (COPIES) go as with alto:erase-own. The rest of what is kept for a person alone may be
//                      something they wrote and never sent (a draft, the commands a file hasn't answered: keep-unsent.ts),
//                      and no name tells: each stays for UNSENT_MS from when it was written, or from `before` where it
//                      doesn't say, and goes then. What was written since `before` stays, as with alto:erase-own, or
//                      since `since`, where somebody was signed in again only then (a page may wait for its person that long). A type of its own, and sent only to a page whose alto:ready names it:
//                      an older page would erase those at once
//   parent -> page    alto:unsent { id, key?, files } asks which of the live files `files` have such things kept here, and removes
//                      nothing: Alto names them to a person before they sign out. Answered with alto:unsent-kept { files }.
//                      A file is named by its id, and by its LiveWorker's for the commands it never answered (unsentOf)
//   page   -> parent  alto:erase-step { step } as it goes (erase-copy.ts EraseStep), the one the parent names if it
//                      gives up waiting
//   page   -> parent  alto:erased, or alto:error { message, code }
import { allKey, BEGUN_CHANNEL, COPIES, KEPT, NOBODY, OWN, UNSAVED, UNSENT_COMMANDS, UNSENT_MS, unsentKey, WORDS_LEFT } from "../../../packages/ui/src/storage/kept-names";
import { noteSignedOut } from "../../../packages/ui/src/storage/signed-out";
import { SALT_RE } from "../../../packages/app-bundle/src/swbn/identity";
import { originLabel } from "./config";
import { copyOf, eraseCopy } from "./erase-copy";
import { frameParent } from "./frame-policy";

/** What this page takes. */
const ASKED = ["alto:erase", "alto:erase-unsent", "alto:erase-unsent-until", "alto:erase-own", "alto:erase-ended", "alto:unsent"];
const label = originLabel(location.hostname);
let busy = false;

addEventListener("message", (event) => {
  const type = (event.data as { type?: unknown } | null)?.type;
  if (event.source !== window.parent || busy || typeof type !== "string" || !ASKED.includes(type)) return;
  const origin = event.origin;
  const reply = (data: unknown) => window.parent.postMessage(data, origin);
  const parent = frameParent(origin, window.parent === window.top);
  if ("refused" in parent) return reply({ type: "alto:error", message: parent.refused, code: "refused-parent" });
  const id = (event.data as { id?: unknown }).id;
  const rawKey = (event.data as { key?: unknown }).key;
  const key = typeof rawKey === "string" && SALT_RE.test(rawKey) ? rawKey : undefined;
  busy = true;
  void (async () => {
    if (typeof id !== "string" || !(await copyOf(label, id, origin, key).catch(() => undefined))) {
      throw Object.assign(new Error(`This origin isn't ${origin}'s copy of that app.`), { code: "not-yours" });
    }
    if (type === "alto:unsent") return { type: "alto:unsent-kept", files: unsentOf((event.data as { files?: unknown }).files) };
    if (type === "alto:erase-unsent") return void eraseUnsent((event.data as { file?: unknown }).file);
    if (type === "alto:erase-unsent-until") {
      const { file, before } = event.data as { file?: unknown; before?: unknown };
      if (typeof before !== "number") throw new Error("Until when?");
      return { type: "alto:erased", kept: eraseUnsent(file, before) };
    }
    if (type === "alto:erase-own" || type === "alto:erase-ended") {
      const { before, since } = event.data as { before?: unknown; since?: unknown };
      return eraseOwn(before, type === "alto:erase-ended", typeof since === "number" ? since : undefined);
    }
    await eraseCopy((step) => reply({ type: "alto:erase-step", step }));
  })().then(
    (answer) => reply(answer ?? { type: "alto:erased" }),
    (error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code;
      reply({ type: "alto:error", message: error instanceof Error ? error.message : String(error), code: typeof code === "string" ? code : undefined });
    },
  ).finally(() => (busy = false));
});

/**
 * Those of `files` that a page kept something of here that its file doesn't have: what it did while the file was still to be
 * made (alto-ui/begun), by the file's id, and the commands its file never answered (packages/sdk/src/statewire/keep-unsent.ts), by its LiveWorker's, and the words
 * it has yet to get or refused (apps/shared/words-left.ts, use-unsaved), of any person: all of theirs goes as one signs out. What nothing reads any more
 * (UNSENT_MS) isn't kept.
 */
function unsentOf(files: unknown): string[] {
  if (!Array.isArray(files)) throw new Error("Which files?");
  const keys = Object.keys(localStorage);
  const kept = (key: string) => {
    try {
      const { at, sent, waits } = JSON.parse(localStorage.getItem(key)!) as { at?: unknown; sent?: unknown; waits?: unknown };
      return typeof at === "number" && Date.now() - at < UNSENT_MS && ((Array.isArray(sent) && sent.length > 0) || (typeof waits === "number" && waits > 0));
    } catch {
      return false;
    }
  };
  const commands = (file: string) => (key: string) => key.startsWith(KEPT + OWN) && !key.startsWith(KEPT + NOBODY) && key.includes(` ${UNSENT_COMMANDS}${file}:`);
  const words = (file: string) => (key: string) => key.startsWith(KEPT + OWN) && !key.startsWith(KEPT + NOBODY) && (key.includes(` ${WORDS_LEFT}${file}:`) || key.includes(`${UNSAVED}${file}:`));
  return files.filter((file): file is string => typeof file === "string" && !!file && keys.some((key) => words(file)(key) || ((key.startsWith(unsentKey(file)) || commands(file)(key)) && kept(key))));
}

/** When what is under `key` was written, and since when its page had it (signed-out.ts), which one from before that doesn't say. */
function timesOf(key: string, storage = localStorage): { at?: number; from?: number } {
  try {
    const { at, from } = JSON.parse(storage.getItem(key)!) as { at?: unknown; from?: unknown };
    return { ...(typeof at === "number" && { at }), ...(typeof from === "number" && { from }) };
  } catch {
    // Not written whole: nobody can read it either.
    return {};
  }
}

/** So soon after a sign-out no page is from after it: nobody signed in, opened the file and changed it by then. */
const SOON_MS = 15_000;
/** Whether something is left: what was kept after `before`. A time later than now is none, as in eraseOwn. */
function eraseUnsent(file: unknown, before?: number): boolean {
  if (typeof file !== "string" || !file) throw new Error("Which file?");
  // Noted before anything goes: every page asks it at each write (signed-out.ts).
  noteSignedOut(before ?? Date.now(), file);
  // The pages first: one that goes now would keep it again. One of a build that doesn't know `before` only takes that the file
  // is over, which stops it from keeping what is done later too.
  const pages = new BroadcastChannel(BEGUN_CHANNEL);
  pages.postMessage(before === undefined ? { file, over: true } : { file, before, ...(Date.now() < before + SOON_MS && { over: true }) });
  pages.close();
  let newer = false;
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(unsentKey(file))) continue;
    const { at, from } = timesOf(key);
    if (before !== undefined && at !== undefined && Math.min(at, from ?? at) > before && at <= Date.now()) newer = true;
    else localStorage.removeItem(key);
  }
  // And all that was on it, which this tab may have. What was kept of it since stays.
  const { at, from = at } = timesOf(allKey(file), sessionStorage);
  if (before === undefined || from === undefined || from <= before) sessionStorage.removeItem(allKey(file));
  return newer;
}

/**
 * Each person's goes, and nobody's stays. `waits`: their sign-in only ended, so of what is kept by name only what is a day
 * old goes, by its own time or else by `before`: the rest may be what they wrote and didn't send. The copies go either way,
 * and what was written since `before`, or `since`, stays either way. But not what a page wrote then that is open from before
 * the sign-out (`from`): that may be what was here before it.
 */
async function eraseOwn(before: unknown, waits = false, since?: number) {
  if (typeof before !== "number") throw new Error("Until when?");
  const until = since ?? before;
  // Before anything goes, as in eraseUnsent. A sign-in that only ended isn't noted: its person's pages go on keeping.
  if (!waits) noteSignedOut(before);
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(KEPT + OWN) || key.startsWith(KEPT + NOBODY)) continue;
    const { from, ...times } = timesOf(key);
    let { at } = times;
    // A time later than now is none: a clock that was wrong wrote it, or an app that wants it kept for good.
    if (at !== undefined && at > Date.now()) at = undefined;
    // Written since then: of whoever signed in since, whichever way the sign-in before theirs ended.
    if (at !== undefined && at > until && (waits || (from ?? at) > until)) continue;
    if (!waits || Date.now() - (at ?? before) >= UNSENT_MS) localStorage.removeItem(key);
  }
  // Once more: there may have been no room for it.
  if (!waits) noteSignedOut(before);
  // Emptied, not deleted: that would wait for a page that has it open, and keep the next one from opening it.
  for (const { name } of (await indexedDB.databases?.()) ?? []) if (name?.startsWith(COPIES)) await empty(name, until);
}
const ended = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
async function empty(name: string, before: number) {
  const opening = indexedDB.open(name);
  // Gone meanwhile: it isn't made again here, without its app's stores.
  opening.onupgradeneeded = () => opening.transaction!.abort();
  const db = await ended(opening);
  try {
    const stores = [...db.objectStoreNames];
    if (!stores.length) return;
    const all = db.transaction(stores, "readwrite");
    const done = new Promise<void>((resolve, reject) => {
      all.oncomplete = () => resolve();
      all.onabort = () => reject(all.error);
    });
    for (const store of stores)
      all.objectStore(store).openCursor().onsuccess = (e) => {
        const at = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!at) return;
        const { at: kept, from = kept } = (at.value ?? {}) as { at?: unknown; from?: unknown };
        if (!(typeof kept === "number" && kept > before && kept <= Date.now() && typeof from === "number" && from > before)) at.delete();
        at.continue();
      };
    await done;
  } finally {
    db.close();
  }
}

if (window.parent !== window && label) window.parent.postMessage({ type: "alto:ready", takes: ASKED }, "*");
