// The dashboard's IndexedDB ("alto"; "appos" before the Alto rename, storage-move.ts).
//   v1  apps   installed apps
//   v2  meta   small records, such as the home screen order
//   v3  keys   signing keys for apps made on this device (non-extractable)
//   v5  liveFiles  the user's files: app instances that reference app code in `apps` (a v4 store, `grains`, is
//       left behind: no browser of alto-os.com has one)

const DB_NAME = "alto";
export const APPS = "apps";
export const META = "meta";
/** Home icons and hidden LiveWorkers share this list. Each writer preserves the other entries. */
export const HOME_HIDDEN = "home-hidden";
export const KEYS = "keys";
export const LIVE_FILES = "liveFiles";
/** The meta key prefix for an app's deleted live files not yet reported to it (files/livefile/removal-log.ts). */
export const REMOVED_PREFIX = "live-files-removed:";
/** The meta key prefix for what an app that was removed is published as, by its DID (apps/records/remove.ts removeApp): it goes back on the app's record as it is added again. */
export const PUBLISHED_PREFIX = "published:";
/** The meta key of the hosts this shell is signed in to (live-workers/saved-hosts.ts). */
export const SAVED_HOSTS = "hosts";

import { moveShellStorage, nameFor } from "../platform/storage/storage-move";
import { ShellError } from "./shell-error";

export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/**
 * A write's request, resolved once its transaction commits. A request's success isn't the write: the browser can still
 * abort the transaction after it (a full storage quota), and nothing is kept.
 */
export function committed<T>(r: IDBRequest<T>): Promise<T> {
  return done(r.transaction!).then(() => r.result);
}

/** Resolves when the transaction commits; rejects with a message people can read when it aborts. */
export function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.addEventListener("complete", () => resolve());
    tx.addEventListener("abort", () => reject(notSaved(tx.error)));
  });
}

function notSaved(error: DOMException | null): Error {
  if (error?.name === "QuotaExceededError") return new Error("Not saved: this device's storage is full");
  return new Error(error?.message ? `Not saved: ${error.message}` : "Not saved");
}

/** What a browser that keeps nothing for Alto (blocked for the site, or failing) answers every ask of a database with. */
export class StorageBlocked extends ShellError {}
const BLOCKED = new Set(["SecurityError", "UnknownError", "InvalidStateError"]);
let tell: (name: string) => void;
/** Settles, with the browser's name for it, once a database couldn't be opened for that, twice unless it was refused. */
export const storageBlocked = new Promise<string>((resolve) => (tell = resolve));
/** How long after an open that failed it is tried again. */
const AGAIN_MS = 300;
/** `open`, once more where it failed for what may pass (anything but a refusal, SecurityError); StorageBlocked when that is no use. */
async function opened(open: () => Promise<IDBDatabase>, again = true): Promise<IDBDatabase> {
  try {
    return await open();
  } catch (e) {
    if (!(e instanceof DOMException && BLOCKED.has(e.name))) throw e;
    if (again && e.name !== "SecurityError") {
      await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
      return opened(open, false);
    }
    tell(e.name);
    throw new StorageBlocked("This browser's storage is blocked or failing", { cause: e });
  }
}

/**
 * A database's one connection in this tab, opened by `open` on first use and again once it is gone: closed for a newer
 * tab's upgrade (versionchange, which it lets go of instead of blocking), or by the browser (site data cleared, its
 * storage failing). `transaction` refuses nothing a closing connection would: a connection that is closing, its close
 * event not here yet, throws InvalidStateError, and then it is forgotten and a new one opened, once (ER-3806).
 * `failBlocked`: an open that another tab blocks fails instead of waiting.
 */
export function connection(open: () => IDBOpenDBRequest, { failBlocked = false } = {}) {
  let held: Promise<IDBDatabase> | undefined;
  const forget = (p: Promise<IDBDatabase>) => {
    if (held === p) held = undefined;
  };
  const db = (): Promise<IDBDatabase> => {
    if (held) return held;
    // The databases under their names from before the Alto rename move first (storage-move.ts).
    const opening: Promise<IDBDatabase> = opened(() => moveShellStorage().then(() => new Promise((resolve, reject) => {
      const r = open();
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => {
          d.close();
          forget(opening);
        };
        d.onclose = () => forget(opening);
        resolve(d);
      };
      r.onerror = () => reject(r.error ?? new Error("IndexedDB failed."));
      if (failBlocked) r.onblocked = () => reject(new Error("IndexedDB is blocked."));
    })));
    held = opening;
    opening.catch(() => forget(opening));
    return opening;
  };
  const transaction = async (names: string | string[], mode: IDBTransactionMode = "readonly"): Promise<IDBTransaction> => {
    const p = db();
    try {
      return (await p).transaction(names, mode);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "InvalidStateError")) throw e;
      forget(p);
      return (await db()).transaction(names, mode);
    }
  };
  return { db, transaction };
}

/** The shell's database. */
const shell = connection(() => {
  const open = indexedDB.open(nameFor(DB_NAME), 5);
  open.onupgradeneeded = (e) => {
    if (e.oldVersion < 1) open.result.createObjectStore(APPS, { keyPath: "id" });
    if (e.oldVersion < 2) open.result.createObjectStore(META);
    if (e.oldVersion < 3) open.result.createObjectStore(KEYS, { keyPath: "did" });
    if (e.oldVersion < 5) open.result.createObjectStore(LIVE_FILES, { keyPath: "id" });
  };
  return open;
});
export const db = shell.db;
/** A transaction on the shell's database (connection's: a closing connection is opened again). */
export const transaction = shell.transaction;

export async function store(mode: IDBTransactionMode, name = APPS) {
  return (await transaction(name, mode)).objectStore(name);
}
