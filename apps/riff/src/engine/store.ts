// One recording = one appOS live file. Its whole state (transcript, map,
// agent runs) is kept in the file's LiveWorker on the person's host (backend/index.ts), or, for a file on this device
// (signed out), as one record in this origin's IndexedDB, keyed by the live file's id. That storage is only a cache
// (Safari wipes it at every quit), so appOS keeps a copy too (appos.keep), read when the record is gone. A file on this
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
import { appos, CloudError, isRetryable, type LiveFile, type LiveWorker } from "@assistant-ui/appos";
import { assemble, batches, diff, fromItems, type Items, toItems } from "./file-state";
import type { SessionState } from "@shared/protocol";
import { restoreSessionState, Session } from "./session.ts";

const DB = "riff";
const STORE = "recordings";
const SAVE_MS = 500;
/** A file on a host is saved less often: each save goes over the network. */
const HOST_SAVE_MS = 2000;
const RENDER_MS = 50;
/** A save that failed but may go through later (the host or network is down) is tried again after this, doubling, */
const RETRY_MS = 2000;
/** up to this; it never gives up while the page is open. */
const MAX_RETRY_MS = 60_000;

type RecordingRecord = { id: string; createdAt: number; state: SessionState };
/** Why the last save didn't go through, and whether Riff tries it again on its own. */
export type SaveError = { message: string; retrying: boolean };

/** The running tab says "saved" here after each save, so a read-only tab of the same recording can follow it. */
const saves = new BroadcastChannel("riff-saves");

let dbPromise: Promise<IDBDatabase> | undefined;
/** The database once open, so a write can start in the same task (a closing frame runs no later one). */
let opened: IDBDatabase | undefined;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
    open.onsuccess = () => resolve((opened = open.result));
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

/** Settles once the transaction has committed (or failed): a write that succeeded but didn't commit isn't saved. */
function run<T>(d: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r.result);
    t.onabort = () => reject(t.error ?? new DOMException("The save was aborted.", "AbortError"));
    // Commit now, not when the task ends: the frame may be gone by then (a tab closed right after an edit).
    t.commit?.();
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return opened ? run(opened, mode, fn) : db().then((d) => run(d, mode, fn));
}

/** Where a recording's record is kept: this origin's IndexedDB, or its file's LiveWorker. */
interface Kept {
  load(): Promise<RecordingRecord | undefined>;
  save(rec: RecordingRecord): Promise<void>;
}

/** The key of appOS's copy of a recording on this device (appos.keep), which outlasts the quit that wipes IndexedDB. */
const copyKey = (id: string) => `recording:${id}`;
/** Has appOS keep `rec` as the record of file `id` (null forgets it). */
const keepCopy = (id: string, rec: RecordingRecord | null) => appos.keep(copyKey(id), rec && JSON.stringify(rec));

/** appOS's copy of the record of file `id`; none outside appOS or when appOS can't read it. */
async function keptCopy(id: string): Promise<RecordingRecord | undefined> {
  const copy = (await appos.kept([copyKey(id)]).catch(() => ({}) as Record<string, string | Blob>))[copyKey(id)];
  return copy === undefined ? undefined : (JSON.parse(typeof copy === "string" ? copy : await copy.text()) as RecordingRecord);
}

/** Deletes the record this device kept for file `id`, and appOS's copy of it. */
function forget(id: string) {
  keepCopy(id, null);
  return tx("readwrite", (s) => s.delete(id));
}

function deviceKept(id: string): Kept {
  return {
    load: async () => ((await tx("readonly", (s) => s.get(id))) as RecordingRecord | undefined) ?? keptCopy(id),
    save: async (rec) => {
      // In the same task as the write: a closing frame runs no later one.
      keepCopy(id, rec);
      await tx("readwrite", (s) => s.put(rec));
    },
  };
}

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
 * This frame's file: its live file id, and where its recording is kept. appOS moves a file on this device to the
 * person's host as soon as one takes it (signed in), and the record this origin kept for it goes into the file, then
 * leaves here; a file that has a recording already keeps its own, and the record here stays. Signed out, it stays here.
 */
let opening: Promise<{ id: string; kept: Kept; worker?: LiveWorker }> | undefined;
export const openFile = () =>
  (opening ??= (async () => {
    const file = await currentFile();
    const { actor } = file;
    if (!actor) return { id: file.id, kept: deviceKept(file.id) };
    const worker = await appos.liveWorkers.open(actor);
    const kept = fileKept(file.id, worker);
    const here = await deviceKept(file.id).load().catch(() => undefined);
    if (here) {
      try {
        if (!(await kept.load())) await kept.save(here);
        // In the file now (or the file has its own): this device's copy goes only once it's in.
        const there = await kept.load();
        if (there && !diff(toItems(there.state), toItems(here.state)).length) await forget(file.id);
      } catch (e) {
        console.error("[riff] couldn't move this device's recording into the file; it stays here:", e);
      }
    }
    return { id: file.id, kept, worker };
  })());

/** Deletes the data of recordings the user deleted in appOS (they share this origin). */
appos.onLiveFileRemoved(async (ids) => {
  for (const id of ids) await forget(id).catch(() => {});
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
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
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
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), this.saveMs);
  }

  /** Never rejects: a failed save shows as `saveError`, and one that may go through later is tried again. */
  async save() {
    clearTimeout(this.saveTimer);
    clearTimeout(this.retryTimer);
    if (this.readOnly || this.stale) return;
    try {
      await this.kept.save({ id: this.id, createdAt: this.createdAt, state: plain(this.state) });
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
      if (retrying) this.retryTimer = setTimeout(() => void this.save(), Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** this.failures++));
      this.setSaveError({ message: e instanceof Error ? e.message : String(e), retrying });
      return;
    }
    this.failures = 0;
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
  // A viewer can't save, so running the updater would only spend their AI on the sharer's text, again at every open.
  readOnly ||= worker !== undefined && !worker.roles.some((r) => r === "owner" || r === "editor");
  return new Recording(id, rec?.createdAt ?? Date.now(), rec?.state, readOnly, kept, worker ? HOST_SAVE_MS : SAVE_MS);
}

/** This frame's file in appOS, or "dev" when Riff runs on its own (pnpm dev). */
async function currentFile(): Promise<Pick<LiveFile, "id"> & Partial<Pick<LiveFile, "kind" | "actor">>> {
  const of = (file: LiveFile | undefined) => ({ id: file?.id ?? "primary", ...(file && { kind: file.kind }), ...(file?.actor && { actor: file.actor }) });
  try {
    return of(await appos.liveFile());
  } catch (e) {
    if (e instanceof CloudError && e.code === "no-shell") return { id: "dev" };
    // A lookup that failed inside appOS is asked again; another failure shows, never another file's recording.
    return of(await appos.liveFile());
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
      show(await openRecording(false));
      return held;
    };
    void openFile().then(async ({ id }) => {
      // A viewer never runs the recording, so it takes no lock.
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
