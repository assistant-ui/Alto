// One recording = one Alto live file. Its whole state (transcript, map,
// agent runs) is kept in the file's LiveWorker on the person's host (backend/index.ts), or, for a file on this device
// (signed out), as one record in this origin's IndexedDB, keyed by the live file's id. That storage is only a cache
// (Safari wipes it at every quit): a file on this
// device moves to the person's host as soon as one takes it, and its record moves into the file (openFile). The Session
// (session.ts) runs here in the page: it mutates the state in place, so the state sits behind a proxy that marks it
// dirty; the page re-renders from snapshots, and the record is saved a moment after each change.
//
// One tab runs a recording: it holds the recording's Web Lock, runs the updater and saves. Another tab of the same
// recording shows it read-only, follows the running tab's saves, and takes over once that tab closes. The lock is this
// browser's: another device or editor runs the recording too. A save names the revision it was made from, the file
// refuses it once another save landed since, and the page then shows the newer copy, never overwrites it, with the lines
// this page heard since added on top (useRecording). A save that fails otherwise shows, and is tried again while it may
// still go through.
import { useEffect, useState, useSyncExternalStore } from "react";
import { deviceDb } from "alto-ui/device-db";
import { isRetryable } from "alto-ui/retry";
import { alto, CloudError, type LiveFile, type LiveWorker } from "@alto-os/sdk";
import { assemble, batches, diff, fromItems, type Items, toItems } from "../../shared/file-state";
import type { Segment, SessionState, Utterance } from "@shared/protocol";
import { restoreSessionState, Session } from "./session.ts";

const tx = deviceDb("riff", "recordings");
const SAVE_MS = 500;
/** A file on a host is saved less often: each save goes over the network. */
const HOST_SAVE_MS = 2000;
const RENDER_MS = 50;
/** What is said is kept on this device this soon (Heard). */
const HEARD_MS = 30;
/** A save that failed but may go through later (the host or network is down) is tried again after this, doubling, */
const RETRY_MS = 2000;
/** up to this; it never gives up while the page is open. */
const MAX_RETRY_MS = 60_000;

type RecordingRecord = { id: string; createdAt: number; state: SessionState };
/** Why the last save didn't go through, and whether Riff tries it again on its own. */
export type SaveError = { message: string; retrying: boolean };

/** The running tab says "saved" here after each save, so a read-only tab of the same recording can follow it. */
const saves = new BroadcastChannel("riff-saves");

/** Where a recording's record is kept: this origin's IndexedDB, or its file's LiveWorker. */
interface Kept {
  load(): Promise<RecordingRecord | undefined>;
  save(rec: RecordingRecord): Promise<void>;
  /** What names it among the words kept here (Heard): a file on a host by its LiveWorker, as another file may get its id here once it is deleted. */
  heard: string;
}

function deviceKept(id: string): Kept {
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
type Heard = { id: string; lines: Segment[]; partial: Utterance | null };
/**
 * Whether words that were still being spoken are in one of `lines` by now: one that was being said as they began (timed by
 * its words, so not to the moment). One begun after them is another sentence.
 */
const finished = ({ start }: Utterance, lines: readonly Utterance[]) => lines.some((line) => line.start === start || (line.start <= start + 1 && line.end > start));
const heardId = (name: string) => `heard:${name}`;
const loadHeard = (name: string) => tx("readonly", (s) => s.get(heardId(name))).catch(() => undefined) as Promise<Heard | undefined>;

/** A save the file refused, or that failed, while the file has a newer copy than the one the save was made from. */
class NewerCopy extends Error {
  constructor() {
    super("This recording changed on another device or by another editor since this page read it.");
  }
}

/** The file's LiveWorker: each save sends only the items that changed since the last (file-state.ts). One at a time. */
function fileKept(id: string, worker: LiveWorker): Kept {
  let last: Items | undefined;
  /** The file's revision `last` is: each save is made from it. */
  let rev = 0;
  let saving = Promise.resolve();
  return {
    heard: worker.id,
    async load() {
      // A save already on its way was made from the copy before this one, so it goes (or is refused) first.
      await saving.catch(() => {});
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
        const next = toItems(rec.state);
        const ops = diff(last, next);
        if (!ops.length) return;
        const version = crypto.randomUUID();
        const sends = batches(ops);
        const base = rev;
        let saved: { rev: number } | null = null;
        try {
          for (const [b, batch] of sends.entries()) saved = await worker.call<{ rev: number } | null>("save", version, b, sends.length, batch, rec.createdAt, base);
        } catch (e) {
          // Refused, or cut off, once the file is past `base`: this copy is old, and the file refuses it every time.
          if ((await worker.call<{ rev: number }>("read")).rev !== base) throw new NewerCopy();
          throw e;
        }
        last = next;
        rev = saved!.rev;
      };
      saving = saving.then(run, run);
      return saving;
    },
  };
}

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
async function moveIn(id: string, kept: Kept) {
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

/** Deletes the data of recordings the user deleted in Alto (they share this origin). */
alto.onLiveFileRemoved(async (ids) => {
  for (const id of ids) for (const key of [id, heardId(id)]) await tx("readwrite", (s) => s.delete(key)).catch(() => {});
});

/** Wraps `target` so every write anywhere inside it calls `onWrite`. */
function watch<T extends object>(target: T, onWrite: () => void): T {
  const proxies = new WeakMap<object, object>();
  const wrap = (obj: object): object => {
    let p = proxies.get(obj);
    if (!p) {
      p = new Proxy(obj, {
        get(t, k, r) {
          const v = Reflect.get(t, k, r);
          return v && typeof v === "object" ? wrap(v) : v;
        },
        set(t, k, v, r) {
          onWrite();
          return Reflect.set(t, k, v, r);
        },
        deleteProperty(t, k) {
          onWrite();
          return Reflect.deleteProperty(t, k);
        },
      });
      proxies.set(obj, p);
    }
    return p;
  };
  return wrap(target) as T;
}

/** Proxies hand out proxies; storage and snapshots need the plain values. */
const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class Recording {
  readonly session: Session;
  private snapshot: SessionState;
  private listeners = new Set<() => void>();
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private renderTimer: ReturnType<typeof setTimeout> | undefined;
  private alarm: ReturnType<typeof setTimeout> | undefined;
  private readonly state: SessionState;
  /** The file has a newer copy than this one: this one never saves again. */
  private stale = false;
  /** Called once the file turns out to have a newer copy (useRecording shows that copy instead). */
  onNewerCopy = () => {};
  /** This is the newer copy another device or editor saved, shown in place of this page's older one. */
  replacedOlder = false;
  /** The last save failed, and no save has gone through since: the page says so. */
  saveError: SaveError | null = null;
  /** A save is on its way; `again`: what changed since goes with the next. */
  private saving = false;
  private again = false;
  /** How many of the lines the last save had. */
  private savedLines: number;
  private heardTimer: ReturnType<typeof setTimeout> | undefined;
  /** What of it is on this device now (Heard), as JSON. */
  private heard = "";
  /** Saves that failed in a row, for the wait before the next try. */
  private failures = 0;

  /**
   * `readOnly`: another tab runs this recording, or the person only views it. This one never runs the updater or saves,
   * and shows what the running tab saves (follow).
   */
  constructor(
    readonly id: string,
    readonly createdAt: number,
    restored: SessionState | undefined,
    readonly readOnly = false,
    private readonly kept: Kept = deviceKept(id),
    private readonly saveMs = SAVE_MS,
  ) {
    const raw = restoreSessionState(restored, readOnly);
    this.snapshot = plain(raw);
    this.savedLines = raw.transcript.length;
    this.state = watch(raw, () => this.changed());
    this.session = new Session(this.state, {
      setAlarm: (at) => {
        if (this.readOnly) return;
        clearTimeout(this.alarm);
        this.alarm = setTimeout(() => void this.session.tick(), Math.max(0, at - Date.now()));
      },
    });
    // Segments may have arrived just before the page closed.
    this.session.schedule();
  }

  /**
   * Takes this page's older copy's transcript lines this newer copy lacks (heard since the older one last saved, and
   * refused with it), and saves them on top of the newer copy. Lines are only ever appended, so this loses nothing.
   */
  takeOver(older: Recording) {
    const ids = new Set(this.state.transcript.map((line) => line.id));
    this.session.addLines(plain(older.state.transcript).filter((line) => !ids.has(line.id)));
    this.replacedOlder = true;
    return this;
  }

  /** Adds what a page before this one heard and didn't save. Words that were still being spoken become a line. */
  recover(heard: Heard | undefined) {
    if (!heard) return this;
    // It is on this device, so it goes from here once the file has it.
    this.heard = JSON.stringify(heard);
    const had = this.state.transcript;
    const ids = new Set(had.map((line) => line.id));
    const lines: Utterance[] = heard.lines.filter((line) => !ids.has(line.id));
    const { partial } = heard;
    if (partial && !finished(partial, [...had, ...heard.lines])) lines.push(partial);
    this.session.addLines(lines);
    this.keepHeard();
    return this;
  }

  /** A read-only tab: shows the state the running tab saved. */
  follow(state: SessionState) {
    this.snapshot = restoreSessionState(state, true);
    this.listeners.forEach((fn) => fn());
  }

  private changed() {
    this.renderTimer ??= setTimeout(() => {
      this.renderTimer = undefined;
      this.snapshot = plain(this.state);
      this.listeners.forEach((fn) => fn());
    }, RENDER_MS);
    this.heardTimer ??= setTimeout(() => this.keepHeard(), HEARD_MS);
    // From the first change, not the last: while somebody talks, there is no last.
    this.saveSoon();
  }

  /** After a failure, longer each time. */
  private saveSoon() {
    this.saveTimer ??= setTimeout(() => void this.save(), this.failures ? Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (this.failures - 1)) : this.saveMs);
  }

  private keepHeard() {
    clearTimeout(this.heardTimer);
    this.heardTimer = undefined;
    if (this.readOnly) return;
    const lines = plain(this.state.transcript.slice(this.savedLines));
    const partial = plain(this.state.partial);
    const heard: Heard | undefined = lines.length || partial ? { id: heardId(this.kept.heard), lines, partial } : undefined;
    const now = heard ? JSON.stringify(heard) : "";
    if (now === this.heard) return;
    this.heard = now;
    // Where it can't be kept, the save alone counts, as its failure does.
    const kept = heard ? tx("readwrite", (s) => s.put(heard)) : tx("readwrite", (s) => s.delete(heardId(this.kept.heard)));
    void kept.catch(() => (this.heard = "?"));
  }

  /** Never rejects: a failed save shows as `saveError`, and one that may go through later is tried again. */
  async save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.keepHeard();
    if (this.readOnly || this.stale) return;
    if (this.saving) return void (this.again = true);
    this.saving = true;
    this.again = false;
    // Words still being spoken are only on this device: nobody reads them from the file.
    const state = { ...plain(this.state), partial: null };
    try {
      await this.kept.save({ id: this.id, createdAt: this.createdAt, state });
    } catch (e) {
      if (e instanceof NewerCopy) {
        if (!this.stale) {
          this.stale = true;
          this.onNewerCopy();
        }
        return;
      }
      console.error("[riff] couldn't save the recording:", e);
      // A refusal comes back the same every time: it waits for the next change instead.
      const retrying = isRetryable(e);
      this.failures++;
      if (retrying || this.again) this.saveSoon();
      this.setSaveError({ message: e instanceof Error ? e.message : String(e), retrying });
      return;
    } finally {
      this.saving = false;
    }
    this.failures = 0;
    this.savedLines = state.transcript.length;
    this.keepHeard();
    if (this.again) this.saveSoon();
    this.setSaveError(null);
    saves.postMessage(this.id);
  }

  private setSaveError(error: SaveError | null) {
    if (!error && !this.saveError) return;
    this.saveError = error;
    this.listeners.forEach((fn) => fn());
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snapshot;

  dispose() {
    clearTimeout(this.alarm);
    void this.save();
  }
}

async function openRecording(readOnly: boolean): Promise<Recording> {
  const { id, kept, worker } = await openFile();
  const rec = await kept.load();
  return new Recording(id, rec?.createdAt ?? Date.now(), rec?.state, readOnly, kept, worker ? HOST_SAVE_MS : SAVE_MS);
}

/** This frame's file in Alto, or "dev" when Riff runs on its own (pnpm dev). */
async function currentFile(): Promise<Pick<LiveFile, "id"> & Partial<Pick<LiveFile, "kind" | "actor">>> {
  const of = (file: LiveFile | undefined) => ({ id: file?.id ?? "primary", ...(file && { kind: file.kind }), ...(file?.actor && { actor: file.actor }) });
  try {
    return of(await alto.liveFile());
  } catch (e) {
    if (e instanceof CloudError && e.code === "no-shell") return { id: "dev" };
    // A lookup that failed inside Alto is asked again; another failure shows, never another file's recording.
    return of(await alto.liveFile());
  }
}

/**
 * The recording this frame shows, once loaded. The tab holding the recording's Web Lock runs it; any other tab gets
 * it read-only, follows the running tab's saves, and runs it itself once the lock comes free (that tab closed).
 * `writer`: whether the person may change it. A viewer's tab only ever reads it, and opens it again if that changes.
 */
export function useRecording(writer: boolean): Recording | "failed" | undefined {
  const [rec, setRec] = useState<Recording | "failed">();
  useEffect(() => {
    let live = true;
    let opened: Recording | undefined;
    let release = () => {};
    const show = (r: Recording) => {
      opened?.dispose();
      opened = r;
      // Another device or editor saved since this copy was read: show theirs (listening goes on into it).
      // Read at the swap, so the lines heard while the newer copy loaded come along too.
      r.onNewerCopy = () =>
        void openRecording(false).then((newer) => show(newer.takeOver(r)), (e: unknown) => {
          console.error("[riff] couldn't read the newer copy of the recording:", e);
          if (live) setRec("failed");
        });
      if (live) setRec(r);
      else r.dispose();
    };
    const follow = async ({ data }: MessageEvent) => {
      if (!opened?.readOnly || data !== opened.id) return;
      const saved = await (await openFile()).kept.load();
      if (saved && opened.readOnly) opened.follow(saved.state);
    };
    saves.addEventListener("message", follow);
    // Holds the lock until this frame lets the recording go (or is already gone when the lock comes).
    const run = async () => {
      const held = new Promise<void>((resolve) => (release = resolve));
      if (!live) return;
      const { id, kept, worker } = await openFile();
      // The tab that ran it until now may be from before the file had a host.
      if (worker) await moveIn(id, kept);
      const [mine, heard] = await Promise.all([openRecording(false), loadHeard(kept.heard)]);
      show(mine.recover(heard));
      return held;
    };
    void openFile().then(async ({ id }) => {
      // A viewer never runs the recording (it can't save, so the updater would only spend their AI on the sharer's
      // text), so it takes no lock. `writer` follows their role while the page is open, where the worker's roles don't.
      if (!writer) return show(await openRecording(true));
      // Without Web Locks (an old browser), every tab runs the recording, as before.
      if (!navigator.locks) return void run();
      const name = `riff:${id}`;
      const first = await navigator.locks.request(name, { ifAvailable: true }, (lock) => (lock ? run().then(() => true) : false));
      if (first || !live) return;
      show(await openRecording(true));
      await navigator.locks.request(name, () => (live ? run() : undefined));
    }).catch((e: unknown) => {
      // Not knowing which file this is (or unable to read it), the page opens none, and writes none, until it asks again.
      console.error("[riff] couldn't open the recording:", e);
      if (live && !opened) setRec("failed");
    });
    const flush = () => void opened?.save();
    // The network or the page coming back tries a failed save again at once.
    const resave = () => document.visibilityState === "visible" && opened?.saveError?.retrying && flush();
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", resave);
    document.addEventListener("visibilitychange", resave);
    return () => {
      live = false;
      saves.removeEventListener("message", follow);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", resave);
      document.removeEventListener("visibilitychange", resave);
      opened?.dispose();
      release();
    };
  }, [writer]);
  return rec;
}

const EMPTY = restoreSessionState(undefined);
const noop = () => () => {};

/** The recording's state, re-rendered as it changes. */
export function useRecordingState(rec: Recording | undefined): SessionState {
  return useSyncExternalStore(rec?.subscribe ?? noop, rec?.getSnapshot ?? (() => EMPTY));
}
