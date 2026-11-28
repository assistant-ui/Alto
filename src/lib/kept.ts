// What an app's page keeps on this device, kept by the shell too (docs/host-contract.md §8, `appos:keep`). An app runs
// on its own sandbox origin, another site than the shell, and WebKit (Safari, every iOS web view) keeps a cross-site
// frame's localStorage and IndexedDB in memory only: a reload of the page finds them, a restart of Safari or of the app
// doesn't. The shell's page is first-party, so its IndexedDB lasts; the page tells it what must survive (the Board: its
// replies on their way, the files they wait to upload, its draft, its view's choices) and asks for it back when its
// own storage starts without it.
//
// - `keep(appId, { key, value })`: a string, a Blob, or null (dropped). One past its limit isn't kept, and the one
//   before it under that key goes too: an older copy must never come back in its place.
// - `ask(appId, { keys? })`: every string kept (no keys), or the values of `keys`, Blobs too. Rejects when the storage
//   can't be reached, so the shell refuses the ask and the page keeps nothing with it.
// - `forgetKept(appId)`: everything an app kept here, with its origin's data (eraseAppData).
//
// Per app (its id), in the order its messages came, on this device only: nothing of it goes to the cloud.

export const MAX_KEY = 256;
/** The longest string kept (characters). */
export const MAX_CHARS = 1024 * 1024;
/** The largest file kept (bytes), and an app's files together. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES_BYTES = 50 * 1024 * 1024;
/** The most keys an app keeps. */
export const MAX_KEYS = 500;
/** The most keys one ask names. */
export const MAX_ASK = 50;

export type Kept = { value: string | Blob; size: number; at: number };

const DB = "appos-kept";
const STORE = "kept";
/** An app's keys: its id, then a character no page key has. */
const SEP = "\u0000";

let opening: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => {
        // Let a newer tab upgrade the schema instead of blocking it.
        req.result.onversionchange = () => {
          req.result.close();
          opening = undefined;
        };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error ?? new Error("IndexedDB failed."));
      req.onblocked = () => reject(new Error("IndexedDB is blocked."));
    } catch (e) {
      reject(e);
    }
  });
  const o = opening;
  o.catch(() => {
    if (opening === o) opening = undefined;
  });
  return o;
}

/** One transaction; resolves with `fn`'s result once it's in. */
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => () => T): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result());
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB failed."));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB aborted."));
  });
}

const rangeOf = (appId: string) => IDBKeyRange.bound(appId + SEP, `${appId}${SEP}￿`);

async function all(appId: string): Promise<[string, Kept][]> {
  return run("readonly", (s) => {
    const keys = s.getAllKeys(rangeOf(appId));
    const values = s.getAll(rangeOf(appId));
    return () => keys.result.map((k, i): [string, Kept] => [String(k).slice(appId.length + 1), values.result[i] as Kept]);
  });
}

const keyOf = (key: unknown): string | null =>
  // eslint-disable-next-line no-control-regex
  typeof key === "string" && key.length > 0 && key.length <= MAX_KEY && !/[\u0000-\u001f\u007f]/.test(key) ? key : null;
const isBlob = (v: unknown): v is Blob => typeof Blob !== "undefined" && v instanceof Blob;

/** Each app's messages, one at a time in the order they came, so an ask finds every keep before it. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(appId: string, fn: () => Promise<T>): Promise<T> {
  const p = (turns.get(appId) ?? Promise.resolve()).then(fn, fn);
  turns.set(appId, p.catch(() => {}));
  return p;
}

/** The page's `appos:keep`: kept, replaced, or dropped. Never rejects. */
export function keep(appId: string, d: { key?: unknown; value?: unknown }): Promise<void> {
  const key = keyOf(d.key);
  const v = d.value;
  if (!key || (v !== null && typeof v !== "string" && !isBlob(v))) return Promise.resolve();
  const id = appId + SEP + key;
  return inTurn(appId, async () => {
    if (v === null) return run("readwrite", (s) => (s.delete(id), () => {}));
    const size = isBlob(v) ? v.size : v.length * 2;
    let fits = isBlob(v) ? v.size <= MAX_FILE_BYTES : v.length <= MAX_CHARS;
    if (fits) {
      const others = (await all(appId)).filter(([k]) => k !== key);
      const files = others.reduce((n, [, e]) => n + (isBlob(e.value) ? e.size : 0), 0);
      fits = others.length < MAX_KEYS && (!isBlob(v) || files + size <= MAX_FILES_BYTES);
    }
    const kept: Kept = { value: v, size, at: Date.now() };
    return run("readwrite", (s) => (fits ? s.put(kept, id) : s.delete(id), () => {}));
  }).catch(() => {});
}

/** The page's `appos:keep-ask`: what the app kept. Rejects when the storage can't be reached. */
export function ask(appId: string, d: { keys?: unknown }): Promise<Record<string, string | Blob>> {
  return inTurn(appId, async () => {
    const out: Record<string, string | Blob> = {};
    if (Array.isArray(d.keys)) {
      const keys = d.keys.slice(0, MAX_ASK).flatMap((k) => keyOf(k) ?? []);
      const got = await run("readonly", (s) => {
        const reqs = keys.map((k) => s.get(appId + SEP + k));
        return () => reqs.map((r) => r.result as Kept | undefined);
      });
      keys.forEach((k, i) => {
        const e = got[i];
        if (e) out[k] = e.value;
      });
      return out;
    }
    for (const [k, e] of await all(appId)) if (typeof e.value === "string") out[k] = e.value;
    return out;
  });
}

/** Forgets everything the app kept here (its data is being erased). */
export function forgetKept(appId: string): Promise<void> {
  return inTurn(appId, () => run("readwrite", (s) => (s.delete(rangeOf(appId)), () => {}))).catch(() => {});
}

/** Test hook: forget the open connection (after swapping `indexedDB`). */
export function resetKept() {
  opening = undefined;
  turns.clear();
}
