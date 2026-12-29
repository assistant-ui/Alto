// ERASE_PATH's page (config.ts): erases a page's copy of an app (alto:erase), as the boot page does, without the boot
// page. The service worker never answers this path (sw.ts sends every sandbox path but the boot page and the fonts to
// the network), so a copy whose worker or boot page is broken can still be removed: what it stores lives on this
// origin, and only a page of this origin can erase it.
//   page   -> parent  alto:ready, to any page around it
//   parent -> page    alto:erase { id, key? } its own copy of `id` (the label says whose: erase-copy.ts copyOf)
//   parent -> page    alto:erase-unsent { id, key?, file } only what pages of live file `file` keep that its file doesn't have
//                      (packages/ui/src/storage/begun.ts), here and in the pages open on it. A type of its own: a page from before
//                      it leaves it unanswered, where it would take a narrower alto:erase for a whole one
//   parent -> page    alto:erase-own { id, key?, before } only what the app's pages keep here for a person alone
//                      (packages/ui/src/storage/own-kept.ts), up to `before` (ms), when they signed out: whoever signs in since keeps theirs
//   page   -> parent  alto:erase-step { step } as it goes (erase-copy.ts EraseStep), the one the parent names if it
//                      gives up waiting
//   page   -> parent  alto:erased, or alto:error { message, code }
import { BEGUN_CHANNEL, COPIES, KEPT, NOBODY, OWN, unsentKey } from "../../../packages/ui/src/storage/kept-names";
import { SALT_RE } from "../../../packages/app-bundle/src/swbn/identity";
import { originLabel } from "./config";
import { copyOf, eraseCopy } from "./erase-copy";
import { frameParent } from "./frame-policy";

/** What this page takes. */
const ASKED = ["alto:erase", "alto:erase-unsent", "alto:erase-own"];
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
    if (type === "alto:erase-unsent") return eraseUnsent((event.data as { file?: unknown }).file);
    if (type === "alto:erase-own") return eraseOwn((event.data as { before?: unknown }).before);
    await eraseCopy((step) => reply({ type: "alto:erase-step", step }));
  })().then(
    () => reply({ type: "alto:erased" }),
    (error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code;
      reply({ type: "alto:error", message: error instanceof Error ? error.message : String(error), code: typeof code === "string" ? code : undefined });
    },
  ).finally(() => (busy = false));
});

function eraseUnsent(file: unknown) {
  if (typeof file !== "string" || !file) throw new Error("Which file?");
  // The pages first: one that goes now would keep it again.
  const pages = new BroadcastChannel(BEGUN_CHANNEL);
  pages.postMessage({ file, over: true });
  pages.close();
  for (const key of Object.keys(localStorage)) if (key.startsWith(unsentKey(file))) localStorage.removeItem(key);
}

/** Each person's goes, and nobody's stays. */
async function eraseOwn(before: unknown) {
  if (typeof before !== "number") throw new Error("Until when?");
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(KEPT + OWN) || key.startsWith(KEPT + NOBODY)) continue;
    let at: unknown;
    try {
      at = (JSON.parse(localStorage.getItem(key)!) as { at?: unknown }).at;
    } catch {
      // Not written whole: nobody can read it either.
    }
    if (!(typeof at === "number" && at > before)) localStorage.removeItem(key);
  }
  // Emptied, not deleted: that would wait for a page that has it open, and keep the next one from opening it.
  for (const { name } of (await indexedDB.databases?.()) ?? []) if (name?.startsWith(COPIES)) await empty(name, before);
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
        const kept = (at.value as { at?: unknown } | null)?.at;
        if (!(typeof kept === "number" && kept > before)) at.delete();
        at.continue();
      };
    await done;
  } finally {
    db.close();
  }
}

if (window.parent !== window && label) window.parent.postMessage({ type: "alto:ready" }, "*");
