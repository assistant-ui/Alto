// The shell's IndexedDB databases under their Alto names (AUI-1105): "appos" is "alto", "appos-kept" "alto-kept" (the
// Board's drafts, uploads on their way and device keys) and "appos-dev" "alto-dev". Each moves once, before this tab
// opens any of them (db.ts connection), one tab at a time (a Web Lock): its stores, as the old one has them, then every
// record the new one lacks (add only: what the new one holds wins), a check that each is there, then the old one deleted.
// A CryptoKey (a device key) moves as the browser clones it, its private key still not extractable. localStorage and
// sessionStorage keys move in the page's first script (startup.ts STARTUP).
//
// A database under its new name is never deleted: an earlier build may have moved it and used it without marking
// anything (b1b9b4a9a set no mark; aa4ec374d set one in localStorage, which can throw). What a device can hold, and what
// happens to each:
//   - old only (never moved)             copied into a new one made at the old one's version, checked, old deleted
//   - new only (moved before)            nothing
//   - both: the new one in use, the old one written again by a tab from before the rename (after its versionchange),
//     or a new one a failed move left (b1b9b4a9a then used it anyway; aa4ec374d tried to drop it)
//                                        the old one's records the new one lacks are added, checked, old deleted
// A move that fails is filed (fileShellError "storage-move") and tried again at the next start. This tab then opens the
// new database whenever there is one (nameFor), so a near-empty leftover old one is never the one in use; only when the
// new one couldn't even be made does it keep the old name. A record deleted in the new database comes back only if the
// old one, still there because a tab from before the rename holds it, has it: a tab that old is rare now.
//
// Remove after Mar 15, 2027: a device not opened by then starts with empty databases under the new names.
import { ShellError } from "../../lib/shell-error";

const MOVES: [from: string, to: string][] = [
  ["appos", "alto"],
  ["appos-kept", "alto-kept"],
  ["appos-dev", "alto-dev"],
];

let moved: Promise<void> | undefined;
/** The databases this tab opens under their old names: the new one couldn't be made. */
const kept = new Set<string>();

/** The name to open for `to`: its old one only when the new one couldn't be made in this tab. Call after moveShellStorage. */
export function nameFor(to: string): string {
  return kept.has(to) ? MOVES.find(([, t]) => t === to)![0] : to;
}

/** Moves the databases (once per tab; every opener waits for it). A move that fails is tried again at the next start. */
export function moveShellStorage(): Promise<void> {
  moved ??= (async () => {
    if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return;
    const run = async () => {
      const names = new Set((await indexedDB.databases()).map((d) => d.name));
      for (const [from, to] of MOVES) {
        if (!names.has(from)) continue;
        await moveDatabase(from, to).catch(async (e: unknown) => {
          // A new database this move made itself and couldn't fill is dropped: nothing opened it yet. One that was there
          // before stays, and is the one this tab opens.
          if (e instanceof MoveError && e.made) await request(indexedDB.deleteDatabase(to) as unknown as IDBRequest<unknown>).catch(() => {});
          const there = (await indexedDB.databases().catch(() => [])).some((d) => d.name === to);
          if (!there) kept.add(to);
          const why = e instanceof MoveError ? e.cause : e;
          void import("../../lib/error-filing").then((m) => m.fileShellError("storage-move", `Moving ${from} failed (${why instanceof DOMException ? why.name : "check"})`), () => {});
        });
      }
    };
    if (navigator.locks) await navigator.locks.request("alto:storage-move", run);
    else await run();
  })();
  // The databases couldn't even be listed: asked again by the next opener.
  moved.catch(() => (moved = undefined));
  return moved;
}

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

function open(name: string, version?: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    r.onupgradeneeded = () => upgrade?.(r.result);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error(`${name} is held by another tab.`));
  });
}

const settled = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("aborted"));
  });

/** A move that failed; `made`: the new database was made by it. */
class MoveError extends ShellError {
  readonly made: boolean;
  constructor(cause: unknown, made: boolean) {
    super("move failed", { cause });
    this.made = made;
  }
}

type Shape = { keyPath: string | string[] | null; autoIncrement: boolean; indexes: { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }[] };

/** One database, `from` into `to`: what `to` lacks added (`to` made at `from`'s version when it isn't there), checked, then `from` deleted. */
export async function moveDatabase(from: string, to: string): Promise<void> {
  const old = await open(from);
  try {
    const stores = [...old.objectStoreNames];
    const shape = new Map<string, Shape>();
    if (stores.length) {
      const tx = old.transaction(stores);
      for (const s of stores) {
        const store = tx.objectStore(s);
        shape.set(s, {
          keyPath: store.keyPath,
          autoIncrement: store.autoIncrement,
          indexes: [...store.indexNames].map((n) => {
            const i = store.index(n);
            return { name: n, keyPath: i.keyPath, unique: i.unique, multiEntry: i.multiEntry };
          }),
        });
      }
    }
    const exists = (await indexedDB.databases()).some((d) => d.name === to);
    // Made in one upgrade, at the old one's version, so the shell's own opener upgrades it as it would have the old one.
    const target = exists
      ? await open(to)
      : await open(to, old.version, (db) => {
          for (const s of stores) {
            const { keyPath, autoIncrement, indexes } = shape.get(s)!;
            const store = db.createObjectStore(s, { keyPath, autoIncrement });
            for (const i of indexes) store.createIndex(i.name, i.keyPath, { unique: i.unique, multiEntry: i.multiEntry });
          }
        });
    try {
      try {
        for (const s of stores) {
          // A store the new one doesn't have (a newer one was made since, without it): its records stay in the old one.
          if (!target.objectStoreNames.contains(s)) throw new Error(`${to} lacks ${s}.`);
          const records: { key: IDBValidKey; value: unknown }[] = [];
          await new Promise<void>((resolve, reject) => {
            const c = old.transaction(s).objectStore(s).openCursor();
            c.onsuccess = () => {
              const cursor = c.result;
              if (!cursor) return resolve();
              records.push({ key: cursor.primaryKey, value: cursor.value });
              cursor.continue();
            };
            c.onerror = () => reject(c.error);
          });
          const inline = shape.get(s)!.keyPath !== null;
          const tx = target.transaction(s, "readwrite");
          const store = tx.objectStore(s);
          for (const { key, value } of records) {
            const add = inline ? store.add(value) : store.add(value, key);
            // Already there: what the new database holds wins.
            add.onerror = (e) => {
              e.preventDefault();
              e.stopPropagation();
            };
          }
          await settled(tx);
          const check = target.transaction(s).objectStore(s);
          const here = await Promise.all(records.map(({ key }) => request(check.getKey(key))));
          if (here.some((k) => k === undefined)) throw new Error(`${from}: a record didn't move.`);
        }
      } catch (e) {
        throw new MoveError(e, !exists);
      }
    } finally {
      target.close();
    }
  } finally {
    old.close();
  }
  // A tab from before the rename lets go of it (its versionchange); until then the delete waits, and this tab goes on.
  const deleting = request(indexedDB.deleteDatabase(from) as unknown as IDBRequest<unknown>);
  await Promise.race([deleting, new Promise((resolve) => setTimeout(resolve, 3_000))]);
}
