// One recording = one appOS live file. Its whole state (transcript, map,
// agent runs) is one record in this origin's IndexedDB, keyed by the
// live file's id. The Session (session.ts, ported from Riff's Durable Object)
// runs here in the page: it mutates the state in place, so the state sits
// behind a proxy that marks it dirty; the page re-renders from snapshots,
// and the record is saved a moment after each change.
import { useEffect, useState, useSyncExternalStore } from "react";
import { appos } from "@assistant-ui/appos";
import type { SessionState } from "@shared/protocol";
import { restoreSessionState, Session } from "./session.ts";

const DB = "riff";
const STORE = "recordings";
const SAVE_MS = 500;
const RENDER_MS = 50;

type RecordingRecord = { id: string; createdAt: number; state: SessionState };

let dbPromise: Promise<IDBDatabase> | undefined;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const s = (await db()).transaction(STORE, mode).objectStore(STORE);
  return new Promise((resolve, reject) => {
    const r = fn(s);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Deletes the data of recordings the user deleted in appOS (they share this origin). */
appos.onLiveFileRemoved(async (ids) => {
  for (const id of ids) await tx("readwrite", (s) => s.delete(id)).catch(() => {});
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

  constructor(
    readonly id: string,
    readonly createdAt: number,
    restored: SessionState | undefined,
  ) {
    const raw = restoreSessionState(restored);
    this.snapshot = plain(raw);
    this.state = watch(raw, () => this.changed());
    this.session = new Session(this.state, {
      // The Durable Object's alarm, as a timer: it lives as long as the page.
      setAlarm: (at) => {
        clearTimeout(this.alarm);
        this.alarm = setTimeout(() => void this.session.alarm(), Math.max(0, at - Date.now()));
      },
    });
    // Segments may have arrived just before the page closed.
    this.session.schedule();
  }

  private changed() {
    this.renderTimer ??= setTimeout(() => {
      this.renderTimer = undefined;
      this.snapshot = plain(this.state);
      this.listeners.forEach((fn) => fn());
    }, RENDER_MS);
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), SAVE_MS);
  }

  save() {
    clearTimeout(this.saveTimer);
    return tx("readwrite", (s) => s.put({ id: this.id, createdAt: this.createdAt, state: plain(this.state) } satisfies RecordingRecord));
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

async function openRecording(id: string): Promise<Recording> {
  const rec = (await tx("readonly", (s) => s.get(id))) as RecordingRecord | undefined;
  return new Recording(id, rec?.createdAt ?? Date.now(), rec?.state);
}

/** This frame's file: its live file id in appOS, or "dev" when Riff runs on its own (pnpm dev). */
export async function currentFileId(): Promise<string> {
  try {
    return (await appos.liveFile())?.id ?? "primary";
  } catch {
    return "dev";
  }
}

/** The recording this frame runs, once loaded. */
export function useRecording(): Recording | undefined {
  const [rec, setRec] = useState<Recording>();
  useEffect(() => {
    let live = true;
    let opened: Recording | undefined;
    void currentFileId()
      .then(openRecording)
      .then((r) => {
        opened = r;
        if (live) setRec(r);
        else r.dispose();
      });
    const flush = () => void opened?.save();
    window.addEventListener("pagehide", flush);
    return () => {
      live = false;
      window.removeEventListener("pagehide", flush);
      opened?.dispose();
    };
  }, []);
  return rec;
}

const EMPTY = restoreSessionState(undefined);
const noop = () => () => {};

/** The recording's state, re-rendered as it changes. */
export function useRecordingState(rec: Recording | undefined): SessionState {
  return useSyncExternalStore(rec?.subscribe ?? noop, rec?.getSnapshot ?? (() => EMPTY));
}
