import { alto, type LiveWorker } from "@alto-os/sdk";
import { currentFile } from "../../../shared/open-file.ts";
import { diff, toItems } from "../../shared/file-state";
import type { Segment } from "../../shared/protocol";
import { deviceKept, fileKept, finished, type Heard, heardId, type Kept, type RecordingRecord, tx } from "./kept.ts";

/**
 * This frame's file: its live file id, and where its recording is kept. Alto moves a file on this device to the
 * person's host as soon as one takes it (signed in), and the record this origin kept for it goes into the file, then
 * leaves here; a file that has a recording already keeps its own, and the record here stays. Signed out, it stays here.
 */
let opening: Promise<{ id: string; kept: Kept; worker?: LiveWorker }> | undefined;
export const openFile = () =>
  (opening ??= (async () => {
    const file = await currentFile();
    const { actor } = file;
    if (!actor) return { id: file.id, kept: deviceKept(file.id) };
    const worker = await alto.liveWorkers.open(actor);
    const kept = fileKept(file.id, worker);
    await moveIn(file.id, kept);
    return { id: file.id, kept, worker };
  })());

/** Moves the recording this device kept for file `id` into the file (`kept`), as openFile says. */
export async function moveIn(id: string, kept: Kept) {
  // Again when another tab, open since before the file had a host, said more meanwhile.
  for (let tries = 0; tries < 5; tries++) {
    const here = await deviceKept(id).load().catch(() => undefined);
    if (!here) return;
    let own = false;
    try {
      let there = await kept.load();
      own = !!there;
      if (!there) {
        await kept.save(here);
        there = await kept.load();
      }
      if (!there) return;
      // Another recording than this one: the file keeps its own, and this one stays here.
      if (there.createdAt !== here.createdAt && diff(toItems(there.state), toItems(here.state)).length) return;
      const ids = new Set(there.state.transcript.map((line) => line.id));
      if (await leave(id, here, here.state.transcript.filter((line) => !ids.has(line.id)), kept.heard, there.state.subjectsText === here.state.subjectsText)) return;
    } catch (e) {
      console.error("[riff] couldn't move this device's recording into the file; it stays here:", e);
      // Opened empty, the next words would be the file's own recording, and this one could never go in.
      if (!own) throw e;
      return;
    }
  }
}

/**
 * Takes the recording of file `id` out of this device, if it is still `here`; whether it was. What the file lacks of it
 * (`lines`), and what was heard for it and not saved, waits under the file's own name (`to`) for the page that runs it.
 * Not `whole`: the file's map is another one, so the recording stays here too, with its own.
 */
async function leave(id: string, here: RecordingRecord, lines: Segment[], to: string, whole: boolean): Promise<boolean> {
  let same = false;
  await tx("readwrite", (s) => {
    const now = s.get(id);
    const old = s.get(heardId(id));
    const had = s.get(heardId(to));
    // The last of the three to answer.
    had.onsuccess = () => {
      same = JSON.stringify(now.result) === JSON.stringify(here);
      if (!same) return;
      if (whole) s.delete(id);
      s.delete(heardId(id));
      const [before, since] = [old.result, had.result] as (Heard | undefined)[];
      const all = [...lines, ...(before?.lines ?? []), ...(since?.lines ?? [])];
      // Whoever recorded here may still be talking: their sentence stays unfinished (recover). The one that waited is a line
      // of its own, unless it is the same sentence, heard earlier.
      const [talking, waited] = [before?.partial, since?.partial];
      if (talking && waited && !finished(waited, [...here.state.transcript, ...all, talking])) all.push({ ...waited, id: crypto.randomUUID() });
      const heard: Heard = { id: heardId(to), lines: [...new Map(all.map((line) => [line.id, line])).values()], partial: talking ?? waited ?? null };
      if (heard.lines.length || heard.partial) s.put(heard);
    };
  });
  return same;
}
