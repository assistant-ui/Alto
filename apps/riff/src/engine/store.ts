// One recording = one Alto live file. Its whole state (transcript, map,
// agent runs) is kept in the file's LiveWorker on the person's host (backend/index.ts), or, for a file on this device
// (signed out), as one record in this origin's IndexedDB, keyed by the live file's id. That storage is only a cache
// (Safari wipes it at every quit): a file on this
// device moves to the person's host as soon as one takes it, and its record moves into the file (move-in.ts). The Session
// (session.ts) runs here in the page: it mutates the state in place, so the state sits behind a proxy (watch.ts) that
// marks it dirty; the page re-renders from snapshots, and the record is saved a moment after each change.
//
// One tab runs a recording: it holds the recording's Web Lock, runs the updater and saves. Another tab of the same
// recording shows it read-only, follows the running tab's saves, and takes over once that tab closes. The lock is this
// browser's: another device or editor runs the recording too. A save names the revision it was made from, the file
// refuses it once another save landed since, and the page then shows the newer copy, never overwrites it, with what
// this page heard and its agents finished since added on top (takeOver). A save that fails otherwise shows, and is tried
// again while it may still go through.
import { useEffect, useState, useSyncExternalStore } from "react";
import { alto } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { settled } from "alto-ui/on-page-away";
import { isRetryable } from "alto-ui/retry";
import { fromItems, type Items } from "../../shared/file-state";
import type { SessionState, Utterance } from "../../shared/protocol";
import { deviceKept, finished, type Heard, heardId, type Kept, loadHeard, NewerCopy, tx } from "./kept.ts";
import { moveIn, openFile } from "./move-in.ts";
import { INTERRUPTED, keepLast, MAX_RUNS, restoreSessionState, Session } from "./session.ts";
import { plain, watch } from "./watch.ts";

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

/** Why the last save didn't go through, and whether Riff tries it again on its own. */
export type SaveError = { message: string; retrying: boolean };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The running tab says "saved" here after each save, so a read-only tab of the same recording can follow it. */
const saves = new BroadcastChannel("riff-saves");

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
  /** Then: the copy both were made from. */
  private base: Items | undefined;
  /** Called once the file turns out to have a newer copy (useRecording shows that copy instead). */
  onNewerCopy = () => {};
  /**
   * This is the newer copy another device or editor saved, shown in place of this page's older one (or of several, one
   * after another): whether lines of the older one were added to it, and whether changes to its map were left behind.
   */
  replacedOlder: { lines: boolean; leftMap: boolean } | undefined;
  /** The last save failed, and no save has gone through since: the page says so. */
  saveError: SaveError | null = null;
  /** The save on its way; `again`: what changed since goes with the next. */
  private saving: Promise<void> | undefined;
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
    private readonly restored: SessionState | undefined,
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
   * Takes what this page's older copy has that this newer copy lacks (made since the older one last saved, and refused
   * with it), and saves it on top of the newer copy: its transcript lines, after the newer copy's, and its finished runs.
   * The model comes from the copy that changed it since the two parted, as does the map; where both did, the newer
   * copy's stays. The older one's map comes only with how far its updater has read, so not where both updaters read on,
   * where the lines it read are in other places here, or while a run of its own is marked running. Without its map, how
   * far it has read stays behind too, and the runs that come are only a record: their changes aren't on this map.
   */
  takeOver(older: Recording) {
    const mine = plain(older.state);
    const base = restoreSessionState(older.base && fromItems(older.base), true);
    const theirs = restoreSessionState(this.restored, true);
    const ids = new Set(theirs.transcript.map((line) => line.id));
    const more = mine.transcript.filter((line) => !ids.has(line.id));
    const lines = [...theirs.transcript, ...more];
    const read =
      mine.processed === base.processed ||
      (theirs.processed === base.processed && mine.transcript.slice(0, mine.processed).every((line, i) => line.id === lines[i]!.id));
    // Links are repaired by how common words are in the lines, so the same saved map can come out otherwise with lines added.
    const free = restoreSessionState({ ...this.restored, transcript: base.transcript }, true).subjectsText === base.subjectsText;
    const changed = mine.subjectsText !== base.subjectsText && mine.subjectsText !== theirs.subjectsText;
    const map = !changed || (free && read && !mine.runs.some((run) => run.status === "running"));
    if (map && changed) this.state.subjectsText = mine.subjectsText;
    if (map && read) this.state.processed = Math.max(mine.processed, theirs.processed);
    if (theirs.updaterModel === base.updaterModel) this.state.updaterModel = mine.updaterModel;
    const { runs } = this.state;
    for (const run of mine.runs) {
      const [was, now] = [base, theirs].map((copy) => copy.runs.find(({ id }) => id === run.id));
      if (run.status === "running" || same(run, was) || !(same(now, was) || now?.error === INTERRUPTED)) continue;
      if (!map && was?.status === "done") continue;
      const at = runs.findIndex(({ id }) => id === run.id);
      // A full log keeps its latest runs, whoever made them.
      if (at < 0 && runs.length >= MAX_RUNS && run.startedAt < runs[0]!.startedAt) continue;
      const n = at < 0 ? Math.max(run.n, (runs.at(-1)?.n ?? 0) + 1) : run.n;
      const edits = run.edits.map((edit, i) => (map || i < (was?.edits.length ?? 0) ? edit : { ...edit, ok: false }));
      runs.splice(at < 0 ? runs.length : at, 1, { ...run, n, edits, ...(!(map && read) && { from: undefined, upTo: undefined }), ...(!(map && free) && { before: undefined, after: undefined }) });
      keepLast(runs, MAX_RUNS);
    }
    this.session.addLines(more);
    this.replacedOlder = { lines: !!more.length || !!older.replacedOlder?.lines, leftMap: !map || !!older.replacedOlder?.leftMap };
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
    this.again = false;
    // Words still being spoken are only on this device: nobody reads them from the file.
    const state = { ...plain(this.state), partial: null };
    try {
      await (this.saving = this.kept.save({ id: this.id, createdAt: this.createdAt, state }));
    } catch (e) {
      if (e instanceof NewerCopy) {
        if (!this.stale) {
          this.stale = true;
          this.base = e.base;
          this.onNewerCopy();
        }
        return;
      }
      console.error("[riff] couldn't save the recording:", e);
      // A refusal comes back the same every time: it waits for the next change instead.
      const retrying = isRetryable(e);
      this.failures++;
      if (retrying || this.again) this.saveSoon();
      this.setSaveError({ message: errorText(e), retrying });
      return;
    } finally {
      this.saving = undefined;
    }
    this.failures = 0;
    this.savedLines = state.transcript.length;
    this.keepHeard();
    if (this.again) this.saveSoon();
    this.setSaveError(null);
    saves.postMessage(this.id);
  }

  /** Saves what isn't saved yet, after the save on its way, for Alto before the page goes. False: some of it still isn't, after half a second at most. */
  async settled(): Promise<boolean> {
    const was = this.stale;
    const flush = async () => {
      await this.saving?.catch(() => {});
      if (this.saveTimer) await this.save();
    };
    await settled(flush());
    // A stale copy saves no more: the newer one takes its place, though not yet if this wait found it.
    return this.stale ? was : !this.saveTimer && !this.saving && !this.saveError;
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
    const offRestart = alto.onRestart(async () => ((await opened?.settled()) === false ? false : undefined));
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", resave);
    document.addEventListener("visibilitychange", resave);
    return () => {
      live = false;
      offRestart();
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
