// An app's own copies of what a file showed (IndexedDB, the app's origin only), so that its page has something to show
// while the file can't be reached: offline, its host away. Best effort: a browser that keeps nothing (a private window)
// just has none. Each copy is `{ at, value }` under a key the app chooses; the origin is the app's for every file and
// every person who signs in on this browser, so the key says whose and which file's it is (Mail: the file's LiveWorker
// and a name; Pages: the key Alto's shell gives for one person and one file).
//
// As the person signs out they all go: here while the app is open, else by Alto's erase page, which empties every database whose
// name starts with COPIES. Until somebody is signed in again nothing is kept or read.
import { COPIES } from "./kept-names";
import { followSignOut, heldFrom, signedOutSince } from "./signed-out";

const STORE = "kept";

/** What is kept: `at`, when (ms); `from`: signed-out.ts heldFrom. */
export type Copy<T> = { at: number; from?: number; value: T };

/** The copies of the app `name` (its database is COPIES and that). `max`: at most so many, the oldest out first. */
export function copies(name: string, max?: number) {
  /** The open database, while no other page wants it gone. */
  let conn: IDBDatabase | undefined;
  let opening: Promise<void> | undefined;
  /**
   * Opened as it is, with no version asked for: a database is only ever made, never changed, so no open waits on another
   * page that has it, whatever build that page is of, and neither does Alto's erase. A change to what is kept takes a new
   * `name`, not a new version: an upgrade waits on every older page, and all that comes after waits behind it, unheard.
   */
  const open = async (): Promise<IDBDatabase | undefined> => {
    if (conn) return conn;
    opening ??= new Promise<void>((resolve) => {
      try {
        const req = indexedDB.open(COPIES + name);
        // Only as it is made.
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => {
          const d = req.result;
          // Another page wants it gone: it is let go at once, and opened again when next asked for.
          d.onversionchange = () => {
            d.close();
            if (conn === d) conn = undefined;
          };
          d.onclose = () => void (conn === d && (conn = undefined));
          if (d.objectStoreNames.contains(STORE)) conn = d;
          else d.close();
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    }).finally(() => (opening = undefined));
    await opening;
    return conn;
  };
  const run = <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> =>
    open().then(
      (d) =>
        new Promise((resolve) => {
          if (!d) return resolve(undefined);
          try {
            const req = work(d.transaction(STORE, mode).objectStore(STORE));
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(undefined);
          } catch {
            resolve(undefined);
          }
        }),
    );
  /** The person signed out: nothing is kept or read until somebody is signed in again. */
  let out = false;
  const left = new Set<() => void>();
  const back = new Set<() => void>();
  const on = (listeners: Set<() => void>) => (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
  const clear = async (): Promise<void> => void (await run("readwrite", (s) => s.clear()));
  followSignOut(() => void clear());
  if (typeof window !== "undefined")
    addEventListener("message", (e: MessageEvent<{ type?: unknown } | null>) => {
      if (e.source !== window.parent) return;
      const type = e.data?.type;
      if (type !== "alto:signed-in" && type !== "alto:signing-out") return;
      out = type === "alto:signing-out";
      if (out) void clear();
      for (const fn of out ? left : back) fn();
    });
  return {
    /** The copy under `key`, if any. */
    get: async <T>(key: IDBValidKey): Promise<Copy<T> | undefined> => (out ? undefined : run<Copy<T> | undefined>("readonly", (s) => s.get(key))),
    async put(key: IDBValidKey, value: unknown): Promise<void> {
      // Asked once the database is open, right before the write.
      await open();
      if (out || signedOutSince()) return;
      await run("readwrite", (s) => s.put({ at: Date.now(), from: heldFrom(), value } satisfies Copy<unknown>, key));
      if (max === undefined) return;
      const keys = await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
      if (!keys || keys.length <= max) return;
      const all = await run<{ at: number }[]>("readonly", (s) => s.getAll());
      if (!all) return;
      const old = keys.map((k, i) => [k, all[i]?.at ?? 0] as const).sort((a, b) => a[1] - b[1]).slice(0, keys.length - max);
      for (const [k] of old) await run("readwrite", (s) => s.delete(k));
    },
    drop: async (key: IDBValidKey): Promise<void> => void (await run("readwrite", (s) => s.delete(key))),
    /** Forgets them all. */
    clear,
    /** Calls `fn` as the person signs out: what the page shows of a copy goes. */
    onLeft: on(left),
    /** Somebody is signed in again, also after a sign-out that led nowhere. */
    onBack: on(back),
  };
}
