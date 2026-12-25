// Each LiveWorker file is a Pinboard instance (pinned by its id), and each instance keeps one box: a walled Node
// process (@assistant-ui/pinboard/sandbox) running the file's build of the app's class, unchanged, through the kit's
// boxModules. The box can touch only its own folder; what the host keeps for the file (its blobs' index and bytes, its
// sealing key, its schedules) sits in a folder of the host's beside it, which the box never reaches. Pinboard stops an
// idle file's box, sooner when another file needs its slot (server.ts callFile), and the next request, or the next
// schedule due (wakes.ts), starts it again on the same folder. A deleted file's row is gone before its instance is
// evicted and its folders removed (server.ts finishDeletion), so an instance started for it after that creates nothing.
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pinned, type Pinboard } from "@assistant-ui/pinboard";
import { SandboxError, createSandbox, type Sandbox } from "@assistant-ui/pinboard/sandbox";
import { Hono } from "hono";
import { codePath, keptBuild } from "./bundles.ts";
import { altodCommand } from "./commands.ts";
import { boxOutbound, type Lookup } from "./egress.ts";
import { BOX_DATABASE, NoRoom, checkRoom, clearStaged, copyDir, dropCopy, marksOf, stageCopy, swapStaged, takeCopy } from "./history.ts";
import { BOX_PLATFORM, Blobs, NoMethodError, Schedules, boxModules, boxPlatform, boxedLiveWorker, fileBlobObjects, keepsCopies, releaseLess, releaseOf, shownCopy, type BoxedLiveWorker, type Deployed, type Release, type ScheduleRuntime } from "./kit.ts";
import { diskFull, type CopyRow, type FileRow, type Store } from "./store.ts";
import { isPlatformHeader, roleCapOf } from "../../../workers/dashboard/src/lib/cloud-headers.ts";

/** On an agent's call to a file, from server.ts alone (it drops a caller's own): the agent's name. */
export const AGENT_HEADER = "x-alto-agent";

export interface BoxLimits {
  /** Wall time for one call into the box, and for starting it. */
  callMs: number;
  /** The box's resident memory before it's stopped. */
  memoryMb: number;
}

/** A file with an instance, so holding a box slot. */
export interface ActiveFile {
  /** Stops it at once, for its deletion. */
  close: () => Promise<void>;
  /** Stops it once it has no call or open stream. Resolves when its box is gone and its slot is free. */
  evict: () => Promise<void>;
}

export interface FilesOptions {
  store: Store;
  activeFiles: Map<string, ActiveFile>;
  dataDir: string;
  /** The host's origin: the URL a LiveWorker's fetch() sees requests on. */
  origin: string;
  now: () => number;
  limits: BoxLimits;
  /** The most a file's own SQLite may hold. */
  storageBytes: number;
  lookup?: Lookup;
  /** altod's own lines about a file. */
  onLog?: (file: string, line: string) => void;
  /** Each line the file's app prints. */
  onAppLog?: (file: string, line: string) => void;
  /** Wakes the file (its /control/wake) at `at`, in place of any earlier time; null: not at all. */
  setWake: (file: string, at: number | null) => void;
  /**
   * The origins an app's own page called it from, with a token of its own this host handed that origin (the door's
   * check): env.alto.origins has them beside the shells', so the app's page passes an origin check such as Statewire's.
   * Alto makes a frame's origin from the app and the shell's own salt, so only a token names it.
   */
  appOrigins?: (did: string) => readonly string[];
}

export const boxDir = (dataDir: string, id: string) => join(dataDir, "boxes", id);
export const hostDir = (dataDir: string, id: string) => join(dataDir, "host", id);
/** What the host keeps for a file, in the host's folder for it. */
const HOST_DATABASE = "host.sqlite";
/** Pinboard's wire REFUSAL_HEADER: each 503 Pinboard mints itself names its reason here. */
export const REFUSAL_HEADER = "pinned-refusal";
/** Pinboard's reason when every box slot is taken. */
export const CAPACITY_REFUSAL = "instance-capacity";
/** The most a file's own SQLite may hold, in MB, unless the owner says otherwise (--storage-mb): the cloud's (workers/cloud/worker.ts LIMITS.storageBytes). */
export const DEFAULT_STORAGE_MB = 256;

/**
 * Where a box's SQLite is in its commits: its header's change counter, which SQLite bumps on each commit and never on a
 * read or a rollback, and its -wal's size and time, should the app have turned WAL on. Read without a lock, so the box's
 * writes never wait on it.
 */
function commitsOf(path: string): string {
  // None yet counts as the first commit: the table the box makes for its kv when it first starts isn't a change.
  let counter = "1";
  try {
    const fd = openSync(path, "r");
    try {
      const b = Buffer.alloc(4);
      if (readSync(fd, b, 0, 4, 24) === 4) counter = String(b.readUInt32BE(0));
    } finally {
      closeSync(fd);
    }
  } catch {
    // None yet: the box hasn't started.
  }
  const wal = statSync(`${path}-wal`, { throwIfNoEntry: false });
  return `${counter} ${wal ? `${wal.size} ${wal.mtimeMs}` : ""}`;
}

/** A file's schedules, by the shared rules, in its host SQLite. */
const schedulesIn = (db: DatabaseSync, id: string, o: Pick<FilesOptions, "now" | "setWake">, log?: ScheduleRuntime["log"]) =>
  new Schedules({ exec: (q, ...a) => db.prepare(q).all(...a), setAlarm: (at) => o.setWake(id, at), now: o.now, ...(log ? { log } : {}) });

/** Sets the wake for the next schedule a file has kept, before anything runs it: the host's start. */
export async function armSchedules(o: Pick<FilesOptions, "dataDir" | "now" | "setWake">, id: string): Promise<void> {
  const path = join(hostDir(o.dataDir, id), HOST_DATABASE);
  // None yet: the file was never opened.
  if (!existsSync(path)) return;
  const db = new DatabaseSync(path);
  try {
    await schedulesIn(db, id, o).arm();
  } finally {
    db.close();
  }
}

/**
 * Starts an empty box with the host's limits, calls it and stops it, so limits Pinboard's sandbox refuses, or a machine
 * that can't wall a box in (no bubblewrap, or AppArmor keeping it from making namespaces), say so before the host
 * serves, not at every file's first call.
 */
export async function checkBoxes(limits: BoxLimits): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "altod-check-"));
  try {
    const box = await createSandbox({
      modules: { "check.js": 'export default { fetch: () => new Response("ok") };' },
      mainModule: "check.js",
      files: dir,
      limits,
    });
    try {
      const text = await (await box.fetch(new Request("http://check/"))).text();
      if (text !== "ok") throw new Error(`an empty box answered ${JSON.stringify(text)}`);
    } finally {
      await box.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A call the file can't answer: its status and the JSON the shell gets. */
export class FileError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * A file's blobs: Blobs over its host SQLite and a folder of plain files. altod's builds of Dec 17 staged a replace's
 * first part as <key>/staged until it was copied to <key>/0, keeping what was left to do in blob_cleanup; that becomes
 * Blobs' own record once (a staged part not yet copied is the blob's first part, the rest is trash).
 */
function fileBlobs(db: DatabaseSync, dir: string, log: (line: string) => void): Blobs {
  const atomic = (fn: () => void) => {
    db.exec("BEGIN");
    try {
      fn();
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  // Without `most`, Blobs caps even a stored grant at the base room. That lets _info report it without starting this instance.
  const blobs = new Blobs({
    exec: (q, ...a) => db.prepare(q).all(...a),
    objects: fileBlobObjects(dir),
    atomic,
    log: (_, { objects, error }) => log(`Could not delete ${objects} attachment part(s) no longer used (${error}). Will retry on the next write to that attachment or when the file reopens.`),
  });
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'blob_cleanup'").get()) {
    atomic(() => {
      db.exec(`INSERT OR REPLACE INTO blob_first (key, name, at) SELECT c.key, c.name, b.at FROM blob_cleanup c JOIN blobs b ON b.key = c.key WHERE c.promote = 1`);
      db.exec(`INSERT OR IGNORE INTO blob_trash (name, key) SELECT c.key || '/0', c.key FROM blob_cleanup c JOIN blob_first f ON f.key = c.key AND f.name = c.name`);
      db.exec(`INSERT OR IGNORE INTO blob_trash (name, key) SELECT name, key FROM blob_cleanup WHERE promote = 0 OR key NOT IN (SELECT key FROM blobs)`);
      db.exec("DROP TABLE blob_cleanup");
    });
  }
  return blobs;
}

interface Live {
  box: Sandbox.Instance;
  worker: BoxedLiveWorker;
  build: string;
  /** The origins of the latest attachment, including one the box is still receiving. */
  origins: readonly string[];
  attach: (origins: string[]) => BoxedLiveWorker;
  dead: boolean;
  /** Started for an update, with more room than the storage limit: only the update runs in it. */
  updating: boolean;
}

export function fileObject(o: FilesOptions) {
  const open = openFile(o);
  return pinned(async (ctx) => {
    try {
      return await open(ctx);
    } catch (e) {
      // Answered here, in altod's words: the 500 Pinboard would give could as well be an app's own.
      const full = diskFull(e);
      o.onLog?.(ctx.id, `Could not open this file${full ? " (the disk is full)" : ""}: ${messageOf(e)}`);
      const message = full ? "This host's disk is full, so it can't open this file. Free some space there, then try again." : "altod couldn't open this file; its log says why.";
      return {
        fetch() {
          // The next call opens it anew.
          ctx.abort();
          return Response.json({ error: "host-error", message }, { status: 500 });
        },
      };
    }
  });
}

function openFile(o: FilesOptions) {
  return async (ctx: Pinboard.Context) => {
    const id = ctx.id;
    // A request already reading its body can reach Pinboard after the file was deleted.
    if (!o.store.file(id)) {
      return {
        fetch() {
          ctx.abort();
          return Response.json({ error: "no-actor", message: "This file was deleted." }, { status: 404 });
        },
      };
    }
    // Stop handlers run last-registered first, so this one is last: Pinboard frees the slot right after it, before setImmediate.
    const gone = new Promise<void>((resolve) => ctx.onStop(() => void setImmediate(resolve)));
    const owner = o.store.owner();
    if (!owner) throw new Error(`altod has no owner in ${o.dataDir}. Run: ${altodCommand("init", o.dataDir)}`);
    const own = hostDir(o.dataDir, id);
    mkdirSync(own, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(join(own, HOST_DATABASE));
    const closeDb = () => {
      if (db.isOpen) db.close();
    };
    // Pinboard runs stop handlers in reverse order, including when setup fails during a migration.
    ctx.onStop(closeDb);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS pending_upgrade (id INTEGER PRIMARY KEY CHECK (id = 1), previous TEXT NOT NULL, build TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS update_room (id INTEGER PRIMARY KEY CHECK (id = 1), build TEXT NOT NULL, bytes INTEGER NOT NULL);
    `);
    let pendingAt: number | undefined;
    const persistChange = () => {
      if (pendingAt === undefined) return;
      o.store.touch(id, pendingAt);
      pendingAt = undefined;
    };
    const tryPersistChange = () => {
      try {
        persistChange();
      } catch (e) {
        o.onLog?.(id, `Could not record the modification time: ${messageOf(e)}`);
      }
    };
    const blobs = fileBlobs(db, join(own, "blobs"), (line) => o.onLog?.(id, line));
    // A put or a delete that went through changes the file.
    async function blobWrite<T>(operation: Promise<T>) {
      const result = await operation;
      if (result) {
        pendingAt = o.now();
        tryPersistChange();
      }
      return result;
    }
    const sealPath = join(own, "seal-key");
    if (!existsSync(sealPath)) writeFileSync(sealPath, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
    const people = [{ id: owner.id, role: "owner" as const, name: owner.name }];
    // The box's own SQLite, in its folder, which the host owns and reads: a commit there is a change to the file.
    const boxDb = join(boxDir(o.dataDir, id), BOX_DATABASE);
    let seenCommits = commitsOf(boxDb);
    const sawCommits = () => {
      const commits = commitsOf(boxDb);
      if (commits !== seenCommits) {
        seenCommits = commits;
        pendingAt = o.now();
      }
      tryPersistChange();
    };
    const schedules = schedulesIn(db, id, o, (_, { attempt, attempts, retryInMs, message }) => {
      // A handler cut off by a delete or by altod stopping didn't fail.
      if (stopped) return;
      o.onLog?.(id, retryInMs === undefined ? `onSchedule failed ${attempts} times, so this schedule is dropped: ${message}` : `onSchedule failed (try ${attempt}, the next in ${Number(retryInMs) / 1000} s): ${message}`);
    });
    const platform = boxPlatform({
      profiles: () => people,
      members: () => people.map(({ id, role }) => ({ id, role })),
      sealKey: () => readFileSync(sealPath, "utf8"),
      blobPut: (key: unknown, bytes: Uint8Array, options?: { type?: unknown; append?: unknown }) => blobWrite(blobs.put(key, bytes, options)),
      blobHead: (key: unknown) => blobs.head(key),
      blobPart: (key: unknown, n: unknown) => blobs.part(key, n),
      blobDelete: (key: unknown) => blobWrite(blobs.delete(key)),
      blobList: (options?: { after?: unknown; limit?: unknown }) => blobs.list(options),
      schedule: (at: unknown, data: unknown, options?: unknown) => schedules.schedule(at, data, options),
      cancelSchedule: (schedule: unknown) => schedules.cancel(schedule),
    });
    /** Who a call is for: the owner, or a viewer when the call says it is one at most (a file shown inside another app). */
    const callerOf = (request: Request) => ({ user: owner.id, roles: [roleCapOf(request) ?? "owner"] });

    const originsOf = (did: string) =>
      new Set([...o.store.shellOrigins(), ...(o.appOrigins?.(did) ?? [])]);

    let current: Live | undefined;
    let stopped = false;
    let calls = 0;
    let wake: (() => void) | undefined;
    // One start or switch at a time: two requests that both find a new build mustn't both start a box for it.
    let turn: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
      const run = turn.then(f, f);
      turn = run.catch(() => {});
      return run;
    };

    // A completed hook outlives its box, even when altod.sqlite won't take the write. Finish it before
    // deciding which hook to run next. A crash after setRan can leave just the delete to do.
    let pending = db.prepare("SELECT previous, build FROM pending_upgrade").get() as { previous: string; build: string } | undefined;
    const finishUpgrade = (row: FileRow) => {
      if (!pending) return;
      if (row.ran === pending.previous) {
        o.store.setRan(id, pending.build);
        row.ran = pending.build;
      }
      db.exec("DELETE FROM pending_upgrade");
      pending = undefined;
    };

    // --- History (history.ts). All of it in a turn, with no box running.

    const keepCopy = async (ran: string, before: { update: Release } | { restore: string; marks: string[] }, lastRoom = false): Promise<CopyRow> => {
      const copy: CopyRow = {
        id: randomBytes(12).toString("base64url"), file: id, at: o.now(), ran, bytes: 0,
        ...("update" in before ? { why: "update" as const, to: before.update } : { why: "restore" as const }),
      };
      const dir = copyDir(own, copy.id);
      copy.bytes = await takeCopy(boxDir(o.dataDir, id), dir, lastRoom);
      try {
        if ("restore" in before) o.store.beginRestore(id, before.restore, copy, before.marks);
        else o.store.addCopy(copy);
      } catch (e) {
        await dropCopy(dir).catch(() => {});
        throw e;
      }
      return copy;
    };
    const dropOldCopies = async () => {
      try {
        for (const c of o.store.dropCopies(o.now(), id)) await dropCopy(copyDir(own, c.id));
      } catch (e) {
        o.onLog?.(id, `Could not delete old copies (${messageOf(e)}). The next start of altod does.`);
      }
    };
    /** Puts a copy in place of the file's data, and the restore is over. `staged`: it is beside the database already, and on record. */
    const putBack = async (copyId: string, undo: string, staged: boolean) => {
      const box = boxDir(o.dataDir, id);
      const copy = o.store.copies(id).find((c) => c.id === copyId);
      if (!copy) throw new Error("That copy isn't kept any more.");
      if (!staged) {
        await stageCopy(copyDir(own, copy.id), copy.bytes, box);
        o.store.beginRestore(id, copy.id, undo, await marksOf(box, true));
      }
      await swapStaged(box);
      // An update that failed before was given its room by the size of the data that is gone (updateRoom).
      db.exec("DELETE FROM update_room");
      o.store.finishRestore(copy, o.now());
      seenCommits = commitsOf(boxDb);
    };
    /**
     * Finishes the restore on record, however far it got before. A copy that can't go in leaves the file as it was, from
     * the copy made of that; false then. Until one of the two is in, the restore stays on record and no box starts.
     */
    const goOnRestoring = async (staged = false): Promise<boolean> => {
      try {
        if (!staged) await keepWritten();
        const { copy, undo } = o.store.history(id).restoring!;
        try {
          await putBack(copy, undo, staged);
          return copy !== undo;
        } catch (e) {
          if (copy === undo) throw e;
          o.onLog?.(id, `Could not put a copy back, so the file goes back to how it was before that restore: ${messageOf(e)}`);
        }
        await putBack(undo, undo, false);
        return false;
      } catch (e) {
        // Its words may name this machine's folders, and an app's own call can be the one that hears.
        o.onLog?.(id, `Could not finish a restore: ${messageOf(e)}`);
        throw new FileError("restore-failed", "A restore of this file couldn't be finished yet; altod's log says why. The next call tries again.", 503);
      }
    };
    /**
     * An altod from before there were restores may have run between one that was cut off and now, and the file been written
     * to in it. It is copied then, once, before the restore goes over it: that copy is the file as it was from here on. The
     * file doesn't open without it, so it may take the last of the disk's room.
     */
    const keepWritten = async () => {
      const { copy, marks } = o.store.history(id).restoring!;
      const now = await marksOf(boxDir(o.dataDir, id), false);
      if (now.every((m) => marks.includes(m))) return;
      const row = file();
      await keepCopy(row.ran ?? row.build, { restore: copy, marks: now }, true);
    };
    /** A restore cut off half way (altod stopped, a disk error) is finished before a box starts on the file. */
    const finishRestore = async () => {
      if (o.store.history(id).restoring) await goOnRestoring();
      // One cut off before it was on record changed nothing, but the copy it brought in still takes disk space.
      else await clearStaged(boxDir(o.dataDir, id)).catch(() => {});
    };

    /**
     * How big an update to `build` may make the file: the limit and twice the file's size at the first try, so one that
     * fails and is tried again gets no more, unless the owner raised the limit or restored a copy.
     */
    const updateRoom = (build: string) => {
      const size = statSync(boxDb, { throwIfNoEntry: false })?.size ?? 0;
      db.prepare("INSERT INTO update_room (id, build, bytes) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET build = excluded.build, bytes = excluded.bytes WHERE build <> excluded.build").run(build, 2 * size);
      return (db.prepare("SELECT bytes FROM update_room").get()!.bytes as number) + o.storageBytes;
    };

    const start = async (row: FileRow): Promise<Live> => {
      const build = await keptBuild(o, row.build);
      if (!build) throw new FileError("bundle-unknown", "This file's build isn't on this host any more.", 409);
      const { record } = build;
      const previous = row.ran && row.ran !== row.build ? o.store.build(row.ran) : undefined;
      // A missing bundle can make gate choose an older build before it knows that a newer one ran.
      if (previous && releaseLess(releaseOf(record), releaseOf(previous.record))) {
        o.store.setBuild(id, previous.hash);
        throw new FileError("build-gone", "This file ran a newer build. Open it from an Alto that runs that build to send it again.", 409);
      }
      const code = await readFile(codePath(o.dataDir, row.build), "utf8");
      // The file as the build before left it, before this one's constructor and onUpgrade. Once per build that ran: a hook
      // that throws has written some of its changes when it runs again. A copy that can't be made doesn't hold the update back.
      // The build before must be one whose files are copied too: what a service gave it is in the file still.
      if (row.ran && previous && keepsCopies(record) && keepsCopies(previous.record) && o.store.history(id).keptRan !== row.ran) {
        try {
          try {
            await keepCopy(row.ran, { update: releaseOf(record) });
            await dropOldCopies();
          } finally {
            // Made or not: once the hook has run, the file is no longer as the build before left it.
            o.store.setKeptRan(id, row.ran);
          }
        } catch (e) {
          o.onLog?.(id, `Could not copy this file before its update to ${record.version}: ${messageOf(e)}`);
        }
      }
      // An update may copy the whole file and more: refused, it would end half done and keep every call out, deletes included.
      const updating = !!row.ran && row.ran !== row.build;
      const box = await createSandbox({
        ...boxModules(code, row.className, { storageBytes: updating ? updateRoom(row.build) : o.storageBytes }),
        files: boxDir(o.dataDir, id),
        bindings: { [BOX_PLATFORM]: platform },
        outbound: boxOutbound(record.network, o.lookup),
        limits: o.limits,
        onLog: (line) => o.onAppLog?.(id, line),
      });
      try {
        const origins = [...originsOf(row.did)];
        // A box that ended on its own (a crash, a limit) says so with a SandboxError other than its handler's.
        const send = (r: Request) =>
          box.fetch(r).catch((e: unknown) => {
            if (e instanceof SandboxError && e.code !== "handler-error") live.dead = true;
            throw e;
          });
        // Each wrapper attaches lazily. Order just those calls so a slow attach can't undo a later addition.
        let attaching: Promise<unknown> = Promise.resolve();
        const fetch = (r: Request) => {
          if (r.headers.get("x-alto-call") !== "attach") return send(r);
          const next = () => send(r);
          const response = attaching.then(next, next);
          attaching = response;
          return response;
        };
        const attach = (origins: string[]) =>
          boxedLiveWorker(fetch, attachOf(record, row, owner.id, origins));
        const worker = attach(origins);
        const live: Live = { box, build: row.build, origins, attach, dead: false, updating, worker };
        void box.stopped.then(() => (live.dead = true));
        if (!row.ran) {
          o.store.setRan(id, row.build);
        } else if (row.ran !== row.build) {
          const from = previous?.record.version ?? "";
          try {
            await worker.upgrade(from, record.version);
          } catch (e) {
            throw new FileError("upgrade-failed", `This file's onUpgrade(${from}, ${record.version}) failed: ${messageOf(e)}`, 503);
          }
          pending = { previous: row.ran, build: row.build };
          db.prepare("INSERT INTO pending_upgrade (id, previous, build) VALUES (1, ?, ?)").run(row.ran, row.build);
          db.exec("DELETE FROM update_room");
        }
        return live;
      } catch (e) {
        await box.stop();
        throw e;
      }
    };

    const file = () => {
      const row = o.store.file(id);
      if (!row) throw new FileError("no-actor", "This file was deleted.", 404);
      if (stopped) throw new FileError("box-stopped", "This file's box was stopping. Call it again.", 503);
      return row;
    };

    // Admit calls in turn but run them together. A build switch holds the turn until the old calls answer
    // (for fetch, at the headers), so no more can enter the old box while it drains.
    const withWorker = async <T>(run: (worker: BoxedLiveWorker) => Promise<T>): Promise<T> => {
      // A shell may have signed out while we were waiting to switch builds.
      wake?.();
      const worker = await inTurn(async () => {
        let row = file();
        finishUpgrade(row);
        while (current) {
          const origins = originsOf(row.did);
          const canKeep = !current.dead && !current.updating && current.origins.every((origin) => origins.has(origin));
          if (canKeep && current.build === row.build) {
            if (current.origins.length !== origins.size) {
              const updated = [...origins];
              current.worker = current.attach(updated);
              current.origins = updated;
            }
            break;
          }
          if (canKeep && calls > 0) {
            await new Promise<void>((resolve) => (wake = resolve));
            wake = undefined;
          } else {
            await current.box.stop();
            current = undefined;
          }
          row = file();
        }
        if (!current) {
          await finishRestore();
          row = file();
          // Own the box before recording the upgrade so a failed write leaves it available for retry and shutdown.
          current = await start(row);
          finishUpgrade(row);
          if (current.updating) {
            await current.box.stop();
            current = undefined;
            current = await start(row);
          }
        }
        calls++;
        return current.worker;
      });
      try {
        return await run(worker);
      } finally {
        if (--calls === 0) wake?.();
      }
    };

    /** Puts a copy in place of the file's data, once the calls in its box have answered; `undo`: the copy of what it was. */
    const restore = (copyId: string) =>
      inTurn(async () => {
        finishUpgrade(file());
        while (current && !current.dead && calls > 0) {
          await new Promise<void>((resolve) => (wake = resolve));
          wake = undefined;
          file();
        }
        await current?.box.stop();
        current = undefined;
        await finishRestore();
        const { ran } = file();
        const copy = o.store.copies(id).find((c) => c.id === copyId);
        if (!copy || !ran) throw new FileError("no-copy", "That copy isn't kept any more.", 404);
        const box = boxDir(o.dataDir, id);
        let undo: CopyRow;
        try {
          // Nothing of the file's goes before the copy is whole beside it, and one of what it is now is made.
          await checkRoom(box, copy.bytes);
          await stageCopy(copyDir(own, copy.id), copy.bytes, box);
          undo = await keepCopy(ran, { restore: copy.id, marks: await marksOf(box, true) });
        } catch (e) {
          await clearStaged(box).catch(() => {});
          o.onLog?.(id, `Could not restore a copy: ${messageOf(e)}`);
          const why = e instanceof NoRoom ? "This host has too little free disk space to restore that copy." : "Couldn't restore that copy.";
          throw new FileError("restore-failed", `${why} Nothing was changed.`, 500);
        }
        const restored = await goOnRestoring(true);
        await dropOldCopies();
        if (!restored) throw new FileError("restore-failed", "Couldn't restore that copy. The file is as it was.", 500);
        return { restored: shownCopy(copy), undo: shownCopy(undo) };
      });

    const stop = () => {
      // Deletion and shutdown interrupt a drain.
      stopped = true;
      wake?.();
      return inTurn(async () => {
        await current?.box.stop();
        await blobs.idle();
        sawCommits();
        current = undefined;
      });
    };
    o.activeFiles.set(id, {
      async close() {
        await stop();
        closeDb();
        ctx.abort();
      },
      evict() {
        ctx.windDown();
        return gone;
      },
    });
    ctx.onStop(() => stop().finally(() => o.activeFiles.delete(id)));

    // The legacy index is converted and stop() can now drain the sweep if the file is deleted as it opens.
    await blobs.retryTrashOnOpen();

    const app = new Hono();
    app.post("/control/rpc", async (c) => {
      const { method, args } = (await c.req.json()) as { method: string; args: unknown[] };
      try {
        const result = await withWorker((worker) => worker.rpc(method, args, callerOf(c.req.raw)));
        return c.json({ result: result === undefined ? null : result });
      } catch (e) {
        return answer(e, "rpc-error", 400);
      } finally {
        sawCommits();
      }
    });
    app.post("/control/restore", async (c) => {
      const { restore: copy } = (await c.req.json()) as { restore: string };
      try {
        return c.json(await restore(copy));
      } catch (e) {
        return answer(e, "restore-failed", 500);
      }
    });
    app.all("/app/*", async (c) => {
      const url = new URL(c.req.url);
      const path = url.pathname.slice("/app".length) || "/";
      const headers = new Headers(c.req.raw.headers);
      const agent = headers.get(AGENT_HEADER);
      for (const k of Array.from(headers.keys())) if (isPlatformHeader(k)) headers.delete(k);
      const caller = callerOf(c.req.raw);
      headers.set("x-alto-user", caller.user);
      headers.set("x-alto-roles", caller.roles.join(","));
      // An agent's call is its person's, marked as the cloud marks a CLI's, and named as a host of one's own names it
      // (runtime.ts caller()).
      if (agent) {
        headers.set("x-alto-via", "cli");
        headers.set("x-alto-agent", agent);
      }
      const method = c.req.method;
      const body = method === "GET" || method === "HEAD" ? null : await c.req.arrayBuffer();
      const request = new Request(`${o.origin}${path}${url.search}`, { method, headers, body, redirect: "manual" });
      try {
        const res = await withWorker((worker) => worker.fetch(request));
        return appAnswer(res);
      } catch (e) {
        return answer(e, "fetch-error", 500);
      } finally {
        // Writes after the response starts streaming are seen when the next call ends, or at stop.
        sawCommits();
      }
    });
    app.post("/control/wake", async () => {
      try {
        // A box that can't start is the host's trouble, not a try of the app's: its schedules wait as they are.
        await withWorker(async () => {});
        await schedules.run((...due) => withWorker((worker) => worker.scheduled(...due)), () => !stopped);
        return new Response(null, { status: 204 });
      } catch (e) {
        return answer(e, "wake-failed", 500);
      } finally {
        sawCommits();
      }
    });
    return app;
  };
}

function attachOf(record: Deployed, row: FileRow, owner: string, origins: string[]) {
  return {
    app: row.did,
    owner,
    version: record.version,
    instance: { className: row.className, name: row.id, owner },
    origins,
  };
}

/** The app's answer without x-alto-* headers or Pinboard's refusal header: those are the platform's word, never an app's. */
function appAnswer(res: Response): Response {
  const headers = new Headers(res.headers);
  let changed = false;
  for (const k of Array.from(headers.keys())) {
    if (isPlatformHeader(k) || k === REFUSAL_HEADER) {
      headers.delete(k);
      changed = true;
    }
  }
  return changed ? new Response(res.body, { status: res.status, statusText: res.statusText, headers }) : res;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the shell gets for a call that failed: the app's own error, the box's end, or the file's. */
function answer(e: unknown, appCode: string, appStatus: number): Response {
  if (e instanceof FileError) return Response.json({ error: e.code, message: e.message }, { status: e.status });
  if (e instanceof NoMethodError) return Response.json({ error: "no-method", message: e.message }, { status: 404 });
  if (e instanceof SandboxError && e.code !== "handler-error") {
    return Response.json({ error: `box-${e.code}`, message: `This file's box ended: ${e.message}` }, { status: 503, headers: { "retry-after": "1" } });
  }
  const message = messageOf(e);
  // A write over the storage quota keeps the platform's code (the cloud's storage-full), also one the app's fetch() or
  // constructor let through, which Pinboard gives as its own words and the error's stack.
  const full = /^(?:the box's fetch handler threw: Error: )?storage-full: (.*)/.exec(message);
  // Only the host's owner uses it, so they hear what else they can do.
  if (full) return Response.json({ error: "storage-full", message: `${full[1]} Or start altod with a higher --storage-mb.` }, { status: 507 });
  return Response.json({ error: appCode, message }, { status: appStatus });
}
