import { deviceDb } from "alto-ui/device-db";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { assemble, batches, diff, fromItems, type Items, toItems } from "../../shared/file-state";
import type { Segment, SessionState, Utterance } from "../../shared/protocol";

export const tx = deviceDb("riff", "recordings");

export type RecordingRecord = { id: string; createdAt: number; state: SessionState };

/** Where a recording's record is kept: this origin's IndexedDB, or its file's LiveWorker. */
export interface Kept {
  load(): Promise<RecordingRecord | undefined>;
  save(rec: RecordingRecord): Promise<void>;
  /** What names it among the words kept here (Heard): a file on a host by its LiveWorker, as another file may get its id here once it is deleted. */
  heard: string;
}

export function deviceKept(id: string): Kept {
  return {
    heard: id,
    load: async () => (await tx("readonly", (s) => s.get(id))) as RecordingRecord | undefined,
    save: async (rec) => void (await tx("readwrite", (s) => s.put(rec))),
  };
}

/**
 * What this page heard that its file may not have yet, the words still being spoken too: on this device from the moment
 * it is said, until a save has them. A tab that closed, a crash or a lost connection then loses the last moment at most:
 * the next page that runs the recording here adds it (Recording.recover).
 */
export type Heard = { id: string; lines: Segment[]; partial: Utterance | null };

/**
 * Whether words that were still being spoken are in one of `lines` by now: one that was being said as they began (timed by
 * its words, so not to the moment). One begun after them is another sentence.
 */
export const finished = ({ start }: Utterance, lines: readonly Utterance[]) => lines.some((line) => line.start === start || (line.start <= start + 1 && line.end > start));
export const heardId = (name: string) => `heard:${name}`;
export const loadHeard = (name: string) => tx("readonly", (s) => s.get(heardId(name))).catch(() => undefined) as Promise<Heard | undefined>;

/** A save the file refused, or that failed, while the file has a newer copy than the one the save was made from. */
export class NewerCopy extends Error {
  /** `base`: the copy the save was made from, as the page last read or saved it; none before a first save. */
  constructor(readonly base?: Items) {
    super("This recording changed on another device or by another editor since this page read it.");
  }
}

/** The file's LiveWorker: each save sends only the items that changed since the last (file-state.ts). One at a time. */
export function fileKept(id: string, worker: LiveWorker): Kept {
  let last: Items | undefined;
  /** The file's revision `last` is: each save is made from it. */
  let rev = 0;
  /** The last save, until it is known whether the file has it: its answer may be all that was lost. */
  let sent: { version: string; base: number; next: Items } | undefined;
  /** Whether the file has `save`, which is then what the next is made from. */
  const settle = async (save: NonNullable<typeof sent>) => {
    const now = await worker.call<{ rev: number; version?: string }>("read");
    const has = now.version === save.version;
    // Past `base` by another save: this copy is old, and the file refuses what is made from it.
    if (!has && now.rev !== save.base) throw new NewerCopy(last);
    sent = undefined;
    if (has) {
      last = save.next;
      rev = now.rev;
    }
    return has;
  };
  let saving = Promise.resolve();
  return {
    heard: worker.id,
    async load() {
      // A save already on its way was made from the copy before this one, so it goes (or is refused) first.
      await saving.catch(() => {});
      sent = undefined;
      // A save that lands while the parts are read answers null: read again.
      for (let tries = 0; tries < 5; tries++) {
        const head = await worker.call<{ rev: number; lines: number; runs: string[]; createdAt?: number }>("read");
        if (!head.rev) {
          last = undefined;
          rev = 0;
          return undefined;
        }
        const parts: [string, number, string][] = [];
        let after: [string, number] | null = null;
        let page: { parts: [string, number, string][]; more: boolean } | null;
        do {
          page = await worker.call<typeof page>("page", head.rev, after);
          if (!page) break;
          parts.push(...page.parts);
          const end = page.parts.at(-1);
          after = end ? [end[0], end[1]] : after;
        } while (page.more);
        if (!page) continue;
        last = assemble(parts, head.lines, head.runs);
        rev = head.rev;
        return { id, createdAt: head.createdAt ?? Date.now(), state: fromItems(last) };
      }
      throw new Error("The recording kept changing while it was read.");
    },
    save(rec) {
      const run = async () => {
        if (sent) await settle(sent);
        const next = toItems(rec.state);
        const ops = diff(last, next);
        if (!ops.length) return;
        const version = crypto.randomUUID();
        const sends = batches(ops);
        const base = rev;
        const mine = (sent = { version, base, next });
        let saved: { rev: number } | null = null;
        try {
          for (const [b, batch] of sends.entries()) saved = await worker.call<{ rev: number } | null>("save", version, b, sends.length, batch, rec.createdAt, base);
        } catch (e) {
          if (!(await settle(mine))) throw e;
          return;
        }
        sent = undefined;
        last = next;
        rev = saved!.rev;
      };
      saving = saving.then(run, run);
      return saving;
    },
  };
}

/** Deletes the data of recordings the user deleted in Alto (they share this origin). */
alto.onLiveFileRemoved(async (ids) => {
  for (const id of ids) for (const key of [id, heardId(id)]) await tx("readwrite", (s) => s.delete(key)).catch(() => {});
});
