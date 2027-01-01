// What this browser keeps of a file, a record each in this origin's IndexedDB, under the live file's id, as every file of the
// app shares the origin: where the person last looked at it (`<id>:viewport`), and under the id alone a design from before
// designs were kept in accounts only (move.ts).
import { alto } from "@alto-os/sdk";
import { deviceDb } from "alto-ui/device-db";
import { Leaving } from "alto-ui/leaving";

interface DocRecord {
  id: string;
  json: string;
  /** When it was written (alto-ui/leaving). */
  at?: number;
}

/** This origin's records. */
const tx = deviceDb("frame", "docs");

/** What a page leaves of a record as it goes. */
const leftBehind = new Leaving<DocRecord>("frame:parting:", (d) => d.json);

/** What is kept here under `id`. */
export const load = async (id: string): Promise<string | undefined> => (await leftBehind.load(id, (change) => tx<void>("readwrite", change)))?.json;

/** `leaving`: the page is going, which may cut this write off. */
export async function save(id: string, json: string, leaving = false): Promise<void> {
  const rec = leftBehind.timed({ id, json });
  if (leaving) leftBehind.leave(rec);
  const there = leftBehind.there(id);
  await tx("readwrite", (s) => s.put(rec));
  leftBehind.saved(id, there);
}

/** Deletes the design this browser kept for file `id` (it moved into the file's LiveWorker), if it is still `json`; whether it was. Goes with move.ts. */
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
  if (same) leftBehind.clear(id);
  return same;
}

/** Deletes what is kept here of the files the person deleted in Alto. */
alto.onLiveFileRemoved(async (ids) => {
  for (const id of ids) {
    for (const key of [id, `${id}:viewport`]) leftBehind.clear(key);
    await tx("readwrite", (s) => s.delete(id)).catch(() => {});
    await tx("readwrite", (s) => s.delete(IDBKeyRange.bound(`${id}:`, `${id}:\uffff`))).catch(() => {});
  }
});
