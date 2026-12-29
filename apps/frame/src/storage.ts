// One design = one Alto live file. A local file's document is one JSON record in this origin's IndexedDB, keyed by the
// live file's id; every file of the app shares the origin, so the id keeps them apart (as Markdown's store does). A
// cloud file's document is its LiveWorker's (shared-file.tsx), and only its viewport is kept here, beside it.
import { alto, CloudError, type LiveFile } from "@alto-os/sdk";
import { deviceDb } from "alto-ui/device-db";
import { Leaving } from "alto-ui/leaving";


interface DocRecord {
  id: string;
  json: string;
  /** When it was written (alto-ui/leaving). */
  at?: number;
}

/** Where the page reads and writes its document. */
export interface Storage {
  load(): Promise<string | undefined>;
  /**
   * Refused (Gone) once the document this page had here is gone: it moved into its file, or was deleted, and written again
   * it would be offered to the account once more. `leaving`: the page is going, and has no time to look.
   */
  save(json: string, leaving?: boolean): Promise<void>;
  /** Sets only these fields of the saved JSON, leaving the rest as it is there (another tab's edits). Nothing when there is none: it moved into its file, or was deleted. */
  patch?(fields: Record<string, unknown>): Promise<void>;
}

/** Why a save was refused: what was kept here isn't any more. */
export class Gone extends Error {}

/** Says to this origin's other tabs that a design left this browser, so one that is closed knows it at once. */
const left = new BroadcastChannel("frame-left");

/** This origin's records. */
const tx = deviceDb("frame", "docs");

/** What a page leaves of its design as it goes. */
const leftBehind = new Leaving<DocRecord>("frame:parting:", (d) => d.json);

/** The document of live file `id`, in this origin's IndexedDB. */
export function fileStorage(id: string): Storage {
  /** Whether this page had it here, and that it is gone since: for good, whatever is kept under its id later. */
  let seen = false;
  let gone = false;
  left.addEventListener("message", ({ data }) => (gone ||= seen && data === id));
  return {
    async load() {
      const json = (await leftBehind.load(id, (change) => tx<void>("readwrite", change)))?.json;
      seen ||= json !== undefined;
      return json;
    },
    async save(json, leaving) {
      const rec = leftBehind.timed({ id, json });
      if (!gone && leaving) leftBehind.leave(rec);
      const there = leftBehind.there(id);
      if (!gone && (leaving || !seen)) await tx("readwrite", (s) => s.put(rec));
      else if (!gone)
        await tx<void>("readwrite", (s) => {
          const r = s.getKey(id);
          r.onsuccess = () => (r.result === undefined ? (gone = true) : s.put(rec));
        });
      if (gone) throw new Gone("This design isn't in this browser any more.");
      seen = true;
      leftBehind.saved(id, there);
    },
    patch: (fields) =>
      tx<void>("readwrite", (s) => {
        const r = s.get(id);
        r.onsuccess = () => {
          const rec = r.result && leftBehind.now(id, r.result as DocRecord);
          let doc: Record<string, unknown>;
          try {
            if (!rec) return;
            doc = JSON.parse(rec.json) as Record<string, unknown>;
          } catch {
            /* unreadable: left as it is */
            return;
          }
          // Not a newer design by that: it keeps its time.
          s.put({ ...rec, json: JSON.stringify({ ...doc, ...fields }), at: rec.at ?? Date.now() } satisfies DocRecord);
        };
      }),
  };
}

/** Deletes the document this device kept for file `id` (it moved into the file's LiveWorker), if it is still `json`; whether it was. */
export async function forgetDesign(id: string, json: string): Promise<boolean> {
  let same = true;
  await tx<void>("readwrite", (s) => {
    const r = s.get(id);
    r.onsuccess = () => {
      // As load answers it: it may not have had the room to write the copy in.
      const now = leftBehind.now(id, r.result as DocRecord | undefined);
      same = !now || now.json === json;
      if (same) s.delete(id);
    };
  });
  if (same) {
    leftBehind.clear(id);
    left.postMessage(id);
  }
  return same;
}

/** Keeps a copy of a document the page couldn't read, beside the file's own record, so starting fresh loses nothing. */
export const keepUnreadable = (id: string, json: string) => fileStorage(`${id}:unreadable:${Date.now()}`).save(json);

/** Deletes the designs the person deleted in Alto, with the unreadable copies kept beside them. */
alto.onLiveFileRemoved(async (ids) => {
  for (const id of ids) {
    // A cloud file's viewport too (main.tsx).
    for (const key of [id, `${id}:viewport`]) leftBehind.clear(key);
    await tx("readwrite", (s) => s.delete(id)).catch(() => {});
    await tx("readwrite", (s) => s.delete(IDBKeyRange.bound(`${id}:`, `${id}:\uffff`))).catch(() => {});
  }
});

/**
 * This frame's file: its live file id in Alto ("dev" outside Alto, in vite dev), and for a cloud file its
 * LiveWorker, which holds the design instead of this origin's IndexedDB.
 */
export async function currentFile(): Promise<{ id: string; actor?: string; local?: true }> {
  const of = (file: LiveFile | undefined) => ({ id: file?.id ?? "primary", ...(file?.actor && { actor: file.actor }), ...(file?.kind === "local" && { local: true as const }) });
  try {
    return of(await alto.liveFile());
  } catch (e) {
    if (e instanceof CloudError && e.code === "no-shell") return { id: "dev" };
    // A lookup that failed inside Alto is asked again; another failure shows, never another file's design.
    return of(await alto.liveFile());
  }
}
