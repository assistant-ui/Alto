// Each LiveWorker file is a Pinboard instance (pinned by its id), and each instance keeps one box: a walled Node
// process (@assistant-ui/pinboard/sandbox) running the file's build of the app's class, unchanged, through the kit's
// boxModules. The box can touch only its own folder; what the host keeps for the file (its blobs' index and bytes, its
// sealing key, its schedules) sits in a folder of the host's beside it, which the box never reaches. Pinboard stops an
// idle file's box, sooner when another file needs its slot (server.ts closeIdleAtCapacity), and the next request, or the next
// schedule due (wakes.ts), starts it again on the same folder. A deleted file's row is gone before its instance is
// evicted and its folders removed (server.ts finishDeletion), so an instance started for it after that creates nothing.
import { AsyncLocalStorage } from "node:async_hooks";
import { hash } from "node:crypto";
import { accessSync, constants, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { finished } from "node:stream";
import { ReadableStream } from "node:stream/web";
import { pinned, type Pinboard } from "@assistant-ui/pinboard";
import { SandboxError, createSandbox, type Sandbox } from "@assistant-ui/pinboard/sandbox";
import { Hono } from "hono";
import { codePath, runnableBuild } from "./bundles.ts";
import { altodCommand } from "./commands.ts";
import { HOP, boxOutbound, type Lookup } from "./egress.ts";
import { BOX_PLATFORM, FILE_STORAGE_BYTES, NoMethodError, NotReached, boxModules, boxPlatform, boxedLiveWorker, parseHostLiveWorkerId, type BoxCaller, type BoxPlatform, type BoxedLiveWorker, type Deployed, type ScheduleRuntime, type Schedules } from "./kit.ts";
import {
  BOX_DATABASE,
  FULL_SYNC,
  HOST_DATABASE,
  SEAL_KEY,
  FileError,
  boxDir,
  dataAt,
  expectsHostDb,
  fileBlobs,
  hostDir,
  isSealKey,
  makeSealKey,
  makeUpdateRoom,
  noteData,
  noted,
  openHostDb,
  schedulesIn,
  setDeleteJournal,
  settleBuild,
} from "./file-database.ts";
import { AGENT_HEADER, CALL_TIME_HEADER, HOST_CALL_HEADER, REFUSAL_HEADER, SCREEN_BUILD_HEADER } from "./http.ts";
import type { FileLog } from "./log.ts";
import { noRoomToOpen } from "./sqlite.ts";
import type { UnstableOwner } from "./public.ts";
import type { FileRow, Store } from "./store.ts";
import {
  LinkedBoxDatabase,
  WalTooBig,
  boxDatabaseBytes,
  boxEndsShort,
  commitsOf,
  rollsBack,
  shortPageError,
  shortWithoutRecovery,
  walChange,
} from "./sqlite-pages.ts";
import type { WakeDetail } from "./wakes.ts";
import { flush } from "../../host-kit/flush.ts";
import { isPlatformHeader, roleCapOf } from "../../protocol/src/cloud-headers.ts";
import { BUILD_CHANGED } from "../../protocol/src/screen-calls.ts";

export interface BoxLimits {
  /** Wall time for one call into the box, but for an agent's tool call (server.ts toolCall), and for starting it. */
  callMs: number;
  /** The box's resident memory before it's stopped. */
  memoryMb: number;
}

/** A file with an instance, so holding a box slot. */
export interface ActiveFile {
  /** Stops it at once, for its deletion. */
  close: () => Promise<void>;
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
  onLog?: FileLog;
  /** Each line the file's app prints, and each error of its box (boxLog). */
  onAppLog?: FileLog;
  /** Each try of a schedule that failed, with the app's error. */
  onScheduleError?: FileLog;
  /** Wakes the file (its /control/wake) at `at`, in place of any earlier time; null: not at all. */
  setWake: (file: string, at: number | null) => void;
  /** A wake began, its box started: the next one comes no sooner than the wake gap after it, even if this one fails. */
  onWoke: (file: string, at: number) => void;
  /** Files whose schedules still need to be read: on a retry, for a request (settle) or when the file opens. */
  unarmed: Set<string>;
  /** For a restored file, a check that the selected build can run on its data. */
  restores: Map<string, (record: Deployed) => FileError | undefined>;
  /** The file's box started and is up to date. */
  onStarted?: (file: string) => void;
  /**
   * The origins an app's own page called it from, with a token of its own this host handed that origin (the door's
   * check): env.alto.origins has them beside the shells', so the app's page passes an origin check such as Statewire's.
   * Alto makes a frame's origin from the app and the shell's own salt, so only a token names it.
   */
  appOrigins?: (did: string) => readonly string[];
  /** What HOST_CALL_HEADER says on the owner program's own calls. */
  hostCallSecret: string;
  hostCall?: UnstableOwner["hostCall"];
  sealKey?: UnstableOwner["sealKey"];
}

/** The most a file's own SQLite may hold, in MB, unless the owner says otherwise (--storage-mb): the cloud's. */
export const DEFAULT_STORAGE_MB = FILE_STORAGE_BYTES / 1024 / 1024;

const boxRefused = (why: string) =>
  new FileError("box-start-failed", `${BOX_DATABASE} ${why}`, 503);
const restoreBox = "Stop altod and restore the file's folders from a backup.";
const shortBoxPage = () => boxRefused(`is cut short. ${restoreBox}`);

/**
 * Only the box opens the app's database with SQLite. The host reads its bytes, and of what the app may have put beside
 * it no more than one commit that rewrites the whole database needs: its pages, and a few bytes for each. How much that
 * is comes from the owner's limit alone, never from the file, whose length the app sets. An update may write twice the
 * file and the limit (updateRoom), and a file within its limit makes that three times the limit.
 */
async function checkBoxPages(
  path: string,
  storageBytes: number,
  mode: "start" | "update" | "retry",
) {
  const most = storageBytes * (mode === "start" ? 1 : 3) * 1.1;
  try {
    if (mode === "update") {
      const size = await boxDatabaseBytes(path, most);
      if (size === undefined) throw boxRefused(`has no verifiable committed size. ${restoreBox}`);
      return size;
    }
    if (await boxEndsShort(path, most)) throw shortBoxPage();
    return 0;
  } catch (e) {
    if (!(e instanceof WalTooBig)) throw e;
    throw boxRefused(
      "is cut short, and its -journal or -wal is too big to check for the rest. Start altod with a higher --storage-mb, or stop it and restore the file's folders from a backup.",
    );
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

/** What failed on this computer under an app's call: for the log, never for the app. */
class HostError extends Error {}

interface DatabaseIdentities {
  host: string | undefined;
  box?: string | undefined;
}

// Keep local paths with this wake for logging, out of the response and separate from concurrent calls.
export const wakeDetail = new AsyncLocalStorage<WakeDetail>();
/** How long the app's answer to this call may take, where that isn't limits.callMs (CALL_TIME_HEADER). */
const callTime = new AsyncLocalStorage<number | undefined>();

/** Logs a failure now or, in a wake, leaves it to wakes.ts, which logs each `reason` once. */
function logFailure(wake: WakeDetail | undefined, reason: string, log: () => void) {
  if (wake) Object.assign(wake, { reason, log });
  else log();
}

/**
 * Refuses a file that has run and has lost a piece of its data (a backup without one of its folders, a disk that isn't
 * mounted): opened, it would get a new, empty one in its place, as if nothing were wrong. Every altod has made all
 * three before it recorded `ran`. With neither `ran` nor a box database, only the sealing key is required here,
 * after makeSealKey had a chance to create it. Where the owner program gives the key, none may lie here: what the app
 * sealed would open with one of the two, and nothing says which. A file whose databases differ from the ones in `open` must reopen.
 */
function checkData(
  o: OpenOptions,
  file: FileRow,
  open?: DatabaseIdentities,
) {
  const { id, ran } = file;
  const own = hostDir(o.dataDir, id);
  const dbPaths = expectsHostDb(o.dataDir, file)
    ? [join(boxDir(o.dataDir, id), BOX_DATABASE), join(own, HOST_DATABASE)]
    : [];
  const identities = dbPaths.map(dataAt);
  const missing = dbPaths.filter((_, i) => !identities[i]);
  const [box, host] = identities;
  const sealPath = join(own, SEAL_KEY);
  if (!o.sealKey && !dataAt(sealPath)) missing.push(sealPath);
  if (o.sealKey && lstatSync(sealPath, { throwIfNoEntry: false })) {
    const line = `Did not open this file because it has a sealing key at ${sealPath}, and the program that runs altod gives it one too. Find out which of them it was sealed with, and keep that one.`;
    logFailure(wakeDetail.getStore(), line, () => o.onLog?.(id, line));
    throw new FileError("two-seal-keys", "This file has two sealing keys on this host, so it can't open. altod's log says more.", 409);
  }
  const replaced = ran && open && (host !== open.host || (open.box && box !== open.box));
  if (!missing.length && !replaced) return dbPaths;
  // Once it opens again its schedules may be others.
  o.unarmed.add(id);
  if (!missing.length) throw new FileError("box-stopped", "This file's data was replaced on this host. Call it again to open what is there now.", 503);
  if (missing.length === 1 && missing[0] === sealPath) {
    // Its data is all there, and an older copy of it would be a loss: a file's key never changes, so the key alone will do.
    const line = `Did not open this file because its sealing key is missing. Leave its folders as they are. If a program that runs altod gave the key, start altod with that program's sealKey again. Otherwise stop altod and put back ${sealPath} alone, from any backup of this file.`;
    logFailure(wakeDetail.getStore(), line, () => o.onLog?.(id, line));
    throw new FileError("seal-key-missing", "This file's sealing key is missing on this host, so it can't open. Its data is still there: don't replace it with an older copy. altod's log says how to give the key back.", 409);
  }
  const line = `Did not open this file because its data is missing or incomplete at ${missing.join(", ")}. Stop altod first, then replace the file's whole boxes/${id} and host/${id} folders from a backup (README, "Attachment storage and backups").`;
  logFailure(wakeDetail.getStore(), line, () => o.onLog?.(id, line));
  throw new FileError(
    "data-missing",
    "This file's data is missing or incomplete on this host, so it can't open. Stop altod first, then replace the file's boxes/<id> and host/<id> folders from a backup. altod's log names the affected paths.",
    409,
  );
}

type OpenOptions = Pick<FilesOptions, "dataDir" | "unarmed" | "onLog" | "sealKey">;

/** Only for a closed file. Reading a header here could drop SQLite's locks on an open database. */
export function checkColdData(o: OpenOptions, file: FileRow) {
  // A first start may still need openFile to make the sealing key.
  if (!expectsHostDb(o.dataDir, file)) return;
  const [box, host] = checkData(o, file);
  if (host && shortWithoutRecovery(host)) throw openError(o, file.id, shortPageError(host));
  if (box && shortWithoutRecovery(box)) throw shortBoxPage();
}

/** A start that failed, as every call that waited for it hears it. */
class StartFailed extends Error {
  readonly why: unknown;
  constructor(why: unknown) {
    super("The file didn't start.");
    this.why = why;
  }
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

function openError(o: OpenOptions, id: string, e: unknown) {
  if (e instanceof FileError) return e;
  const full = noRoomToOpen(e, o.dataDir);
  const line = `Could not open this file${full ? " (the disk is full)" : ""}: ${messageOf(e)}`;
  logFailure(wakeDetail.getStore(), line, () => o.onLog?.(id, line));
  const message = full
    ? "This host's disk is full, so it can't open this file. Free some space there, then try again."
    : "altod couldn't open this file; its log says why.";
  return new FileError("host-error", message, 500);
}

export function fileObject(o: FilesOptions) {
  const open = openFile(o);
  return pinned(async (ctx) => {
    try {
      return await open(ctx);
    } catch (e) {
      // Answered here, in altod's words: the 500 Pinboard would give could as well be an app's own.
      const error = openError(o, ctx.id, e);
      return {
        fetch() {
          // Ended by the call: Pinboard makes an instance that ends as it opens again at once.
          ctx.abort();
          return answer(error, "host-error", 500);
        },
      };
    }
  });
}

function openFile(o: FilesOptions) {
  return async (ctx: Pinboard.Context) => {
    const id = ctx.id;
    const opened = o.store.file(id);
    // A request already reading its body can reach Pinboard after the file was deleted.
    if (!opened) {
      return {
        fetch() {
          ctx.abort();
          return Response.json({ error: "no-actor", message: "This file was deleted." }, { status: 404 });
        },
      };
    }
    const owner = o.store.owner();
    if (!owner) throw new Error(`altod has no owner in ${o.dataDir}. Run: ${altodCommand("init", o.dataDir)}`);
    const own = hostDir(o.dataDir, id);
    const sealPath = join(own, SEAL_KEY);
    if (!opened.ran) {
      if (o.sealKey) mkdirSync(own, { recursive: true, mode: 0o700 });
      else makeSealKey(o.dataDir, id);
    }
    checkData(o, opened);
    const hostDb = join(own, HOST_DATABASE);
    let db = openHostDb(hostDb);
    // Schedules and Blobs keep their state when we replace a read-only connection.
    const getDb = () => db;
    const closeDb = () => {
      if (db.isOpen) db.close();
    };
    // Pinboard runs stop handlers in reverse order, including when setup fails during a migration.
    ctx.onStop(closeDb);
    // SQLite can open read-only and stays that way even after write access returns.
    const canWrite = () => {
      try {
        accessSync(hostDb, constants.W_OK);
        return true;
      } catch (e) {
        const { code } = e as NodeJS.ErrnoException;
        if (code === "EACCES" || code === "EPERM" || code === "EROFS") return false;
        throw e;
      }
    };
    let openedReadOnly = !canWrite();
    setDeleteJournal(db);
    // Give a new database its first page before dataAt. Older files can open
    // read-only without this table until their first update.
    if (!opened.ran) makeUpdateRoom(db);
    /** The databases open here, by dataAt: the box's once it has started one. */
    const inUse: DatabaseIdentities = { host: dataAt(hostDb) };
    const blobs = fileBlobs(getDb, join(own, "blobs"), (line) => o.onLog?.(id, line));
    // Write access can return during an RPC or a stream, after withWorker checked it.
    async function hostWrite<T>(operation: () => Promise<T>) {
      try {
        if (openedReadOnly && canWrite()) reopenHostDb(file());
      } catch (e) {
        throw e instanceof FileError ? e : new HostError(messageOf(e), { cause: e });
      }
      const result = await operation();
      await flush(own);
      return result;
    }
    // A put or a delete that went through changes the file.
    async function blobWrite<T>(operation: () => Promise<T>) {
      const result = await hostWrite(operation);
      if (result) o.store.touch(id, o.now());
      return result;
    }
    const people = [{ id: owner.id, role: "owner" as const, name: owner.name }];
    // The box's own SQLite, in its folder, which the host owns and reads: a commit there is a change to the file.
    const boxDb = join(boxDir(o.dataDir, id), BOX_DATABASE);
    inUse.box = dataAt(boxDb);
    let seenCommits: ReturnType<typeof commitsOf> | undefined;
    /** The flushes of what the box committed so far. */
    let flushed: Promise<unknown> = Promise.resolve();
    const flushBox = () => {
      const flushing = flush(boxDir(o.dataDir, id)).catch((e: NodeJS.ErrnoException) => {
        // A folder that is gone is checkData's to tell.
        if (e.code !== "ENOENT") o.onLog?.(id, `Could not make sure that its last changes outlast a power cut: ${messageOf(e)}`);
      });
      flushed = Promise.all([flushed, flushing]);
    };
    // An edit check mustn't replace the app's answer or error, retry a schedule or interrupt cleanup.
    const sawCommits = (when: string) => {
      let wrote = seenCommits !== undefined;
      try {
        if (seenCommits === undefined) return o.store.touch(id);
        const commits = commitsOf(boxDb);
        let editedAt: number | undefined;
        // Its loss isn't a change, nor another in its place (checkData).
        if (dataAt(boxDb) === inUse.box) {
          if (typeof commits === "object" && typeof seenCommits === "object") {
            // Keep the last good counter if the index is missing or mid-write.
            if (commits.wal === undefined) return o.store.touch(id);
            if (seenCommits.wal !== undefined && commits.wal !== seenCommits.wal)
              editedAt = o.now();
          } else if (commits !== seenCommits) editedAt = o.now();
          seenCommits = commits;
          wrote = editedAt !== undefined;
        }
        o.store.touch(id, editedAt);
      } catch (error) {
        o.onLog?.(id, `Could not check for edits ${when}: ${messageOf(error)}`);
      } finally {
        if (wrote) flushBox();
      }
    };
    /**
     * Before an answer goes out: what the call wrote is on the disk by then, or said in the log not to be. SQLite in the box
     * syncs each commit, but on a Mac the end of its journal only as far as the drive's cache: the commit could be undone.
     */
    const kept = (when: string) => {
      sawCommits(when);
      return flushed;
    };
    // run() makes the kit round later alarms up to the wake gap. Between wakes, use a separate
    // instance on the same rows so wakes.ts can adjust the gap without losing the actual due time.
    const pending = schedulesIn(getDb, id, o);
    let schedules = pending;
    let delivery: Schedules | undefined;
    const logSchedule: ScheduleRuntime["log"] = (_, { attempt, attempts, retryInMs, message }) => {
      o.onScheduleError?.(id, retryInMs === undefined ? `onSchedule failed ${attempts} times, so this schedule is dropped: ${message}` : `onSchedule failed (try ${attempt}, the next in ${Number(retryInMs) / 1000} s): ${message}`);
    };
    const arm = async () => {
      try {
        await schedules.arm();
      } catch (e) {
        ctx.abort();
        throw openError(o, id, e);
      }
    };
    const hosted = { app: opened.did, id };
    const hostCall = o.hostCall?.(hosted);
    const fromProgram = async <T>(what: string, ask: () => T): Promise<Awaited<T>> => {
      try {
        return await ask();
      } catch (e) {
        // The owner program's own trouble, which may quote what only it knows. What the app may hear, it answers.
        o.onLog?.(id, `${what} failed: ${messageOf(e)}`);
        throw new Error("This host couldn't answer, and its log says why.");
      }
    };
    const answerHostCall = async (name: unknown, payload: unknown) => {
      if (typeof name !== "string") throw new TypeError("A host call's name is a string.");
      return fromProgram(`the host call ${JSON.stringify(name.slice(0, 64))}`, () => hostCall!(name, payload));
    };
    const programSealKey = () =>
      fromProgram("the program's sealKey", async () => {
        const key: unknown = await o.sealKey!(hosted);
        if (!isSealKey(key)) throw new Error("it must be 32 bytes as 43 base64url characters.");
        return key;
      });
    const offered = {
      profiles: () => people,
      // As the cloud's platformMembers: members and roles leave the owner out, and this host has nobody else.
      members: () => ({ owner: owner.id, members: [], roles: {} }),
      sealKey: () => (o.sealKey ? programSealKey() : readFileSync(sealPath, "utf8")),
      blobPut: (key: unknown, bytes: Uint8Array, options?: { type?: unknown; append?: unknown }) =>
        blobWrite(() => blobs.put(key, bytes, options)),
      blobHead: (key: unknown) => blobs.head(key),
      blobPart: (key: unknown, n: unknown) => blobs.part(key, n),
      blobDelete: (key: unknown) => blobWrite(() => blobs.delete(key)),
      blobList: (options?: { after?: unknown; limit?: unknown }) => blobs.list(options),
      schedule: (at: unknown, data: unknown, options?: unknown) =>
        hostWrite(() => schedules.schedule(at, data, options)),
      cancelSchedule: (schedule: unknown) => hostWrite(() => schedules.cancel(schedule)),
      // Absent, so is env.alto.host (attachOf).
      ...(hostCall ? { hostCall: answerHostCall } : {}),
    } satisfies BoxPlatform;
    /** A call of `offered` as the box makes it: a file error stays in the log, as the app may pass on what a call says. */
    const pathless = ([name, call]: [string, (...args: never[]) => unknown]) => [
      name,
      async (...args: never[]) => {
        try {
          return await call(...args);
        } catch (e) {
          // By its system call: one that fails past the open, as a write to a full disk, has no path.
          if (!(e instanceof HostError) && !(e instanceof Error && "syscall" in e)) throw e;
          o.onAppLog?.(id, `${name} failed: ${e.message}`);
          throw new Error("altod couldn't read or write this file's data, and altod's log says why.");
        }
      },
    ];
    const platform = boxPlatform(Object.fromEntries(Object.entries(offered).map(pathless)));
    /**
     * Who a call is for: the owner, or a viewer when the call says it is one at most (a file shown inside another app).
     * An agent's call is its person's, marked as the cloud marks a CLI call (caller().via). The owner program's own has
     * the role `host` too, which only the secret callFile puts there gives.
     */
    const callerOf = (request: Request): BoxCaller => {
      const { headers } = request;
      const cap = roleCapOf(request);
      const agent = headers.get(AGENT_HEADER);
      const roles = cap ? [cap] : headers.get(HOST_CALL_HEADER) === o.hostCallSecret ? ["owner", "host"] : ["owner"];
      return { user: owner.id, roles, ...(agent ? { via: "cli", agent } : {}) };
    };

    const originsOf = (did: string) =>
      new Set([...o.store.shellOrigins(), ...(o.appOrigins?.(did) ?? [])]);

    let current: Live | undefined;
    let stopped = false;
    let calls = 0;
    /** When the last call came in. */
    let admitted = 0;
    let wake: (() => void) | undefined;
    // One start or switch at a time: two requests that both find a new build mustn't both start a box for it.
    let turn: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
      const run = turn.then(f, f);
      turn = run.catch(() => {});
      return run;
    };

    const finishUpgrade = (row: FileRow) => settleBuild(db, o, row);

    /** Save twice the committed size on the first try. Retries add it to the owner's current limit. */
    const updateRoom = async (build: string, recovering: boolean) => {
      // Let SQLite roll back inside the box before measuring, without loading the app twice.
      if (recovering) {
        const recovery = await createSandbox({
          ...boxModules("export class Recovery {}", "Recovery"),
          files: boxDir(o.dataDir, id),
          limits: o.limits,
        });
        await recovery.stop();
      }
      const extra = 2 * (await checkBoxPages(boxDb, o.storageBytes, "update"));
      const { version, number } = noted(o.store, build);
      db.prepare("INSERT OR REPLACE INTO update_room (id, build, bytes, version, number) VALUES (1, ?, ?, ?, ?)").run(build, extra, version, number);
      return extra;
    };

    const logBoxError = (e: SandboxError, wake: WakeDetail | undefined) => {
      const prefix = e.code === "handler-error" ? "a call failed" : "its box ended";
      // A limit's sentence has the measured use, and a stack a fresh temporary path: both differ on every try.
      const limit = e.code === "memory-limit" || e.code === "cpu-limit";
      const reason = limit ? e.code : JSON.stringify([e.code, e.sentence, e.thrown?.name, e.thrown?.message]);
      logFailure(wake, hash("sha256", reason), () => o.onAppLog?.(id, `${prefix}: ${boxLog(e)}`));
    };

    const start = async (row: FileRow): Promise<Live> => {
      // First, as arming ends the retries of a read that can still correct a stale build.
      const from = finishUpgrade(row);
      if (o.unarmed.has(id)) await arm();
      const build = await runnableBuild(o, row.build);
      if (!build) throw new FileError("bundle-unknown", "This file's build isn't on this host any more.", 409);
      const { record } = build;
      // Another call can switch builds while server.ts reads the body after checking the class.
      if (!record.backend?.classes.includes(row.className))
        throw new FileError("no-class", `This app's backend has no class ${row.className}.`, 404);
      const code = await readFile(codePath(o.dataDir, row.build), "utf8");
      // A rollback journal can repair a short database: check() reads whether this one does. The box opens SQLite before it accepts its first call.
      const recovering = !!row.ran && rollsBack(boxDb);
      // An update may copy the whole file and more: refused, it would end half done and keep every call out, deletes included.
      const updating = !!row.ran && row.ran !== row.build;
      if (updating) {
        makeUpdateRoom(db);
        // One that an older altod began is tried again: its release is noted now.
        const { version, number } = noted(o.store, row.build);
        db.prepare("UPDATE update_room SET version = ?, number = ? WHERE build = ? AND number IS NULL").run(version, number, row.build);
      }
      const saved = updating
        ? db.prepare("SELECT bytes FROM update_room WHERE build = ?").get(row.build)
        : undefined;
      const firstTry = updating && !saved;
      const check = () => checkBoxPages(boxDb, o.storageBytes, updating ? "retry" : "start");
      if (row.ran && (recovering || !firstTry)) await check();
      // Take the baseline before the box can write. If the read fails, retry it with the start.
      seenCommits ??= commitsOf(boxDb);
      const extra = firstTry
        ? await updateRoom(row.build, recovering)
        : ((saved?.bytes as number | undefined) ?? 0);
      const box = await createSandbox({
        ...boxModules(code, row.className, {
          dropsKeys: true,
          storageBytes: o.storageBytes + extra,
        }),
        files: boxDir(o.dataDir, id),
        bindings: { [BOX_PLATFORM]: platform },
        outbound: boxOutbound(record.network, o.lookup),
        limits: o.limits,
        onLog: (line) => o.onAppLog?.(id, line),
      });
      let startupWake = wakeDetail.getStore();
      try {
        if (recovering && !firstTry) await check();
        // SQLite starts iChange over when it rebuilds the index, before the first call can write.
        if (typeof seenCommits === "object") {
          const change = walChange(boxDb);
          if (change === 0 || seenCommits.wal === undefined) seenCommits.wal = change;
        }
        const origins = [...originsOf(row.did)];
        // A box that ended on its own (a crash, a limit) says so with a SandboxError other than its handler's.
        const send = (r: Request, attachWake?: WakeDetail) =>
          box.fetch(r, { callMs: r.headers.has("x-alto-call") ? undefined : callTime.getStore() }).catch((e: unknown) => {
            if (!(e instanceof SandboxError)) throw e;
            if (e.code === "handler-error") logBoxError(e, attachWake);
            else if (attachWake) onStop(e, attachWake);
            else live.dead = true;
            throw blamed(e, forCaller(e));
          });
        // Each wrapper attaches lazily. Order just those calls so a slow attach can't undo a later addition.
        let attaching: Promise<unknown> = Promise.resolve();
        let attached = false;
        const fetch = (r: Request) => {
          const call = r.headers.get("x-alto-call");
          if (call !== "attach") return send(r);
          // The constructor runs on attach. Another wake or a direct call can retry it in the same box.
          const next = async () => {
            const response = await send(r, attached ? undefined : wakeDetail.getStore());
            attached = true;
            return response;
          };
          const response = attaching.then(next, next);
          attaching = response;
          return response;
        };
        const attach = (origins: string[]) =>
          boxedLiveWorker(fetch, { ...attachOf(record, row, owner.id, origins), ...(hostCall ? { hostCalls: true as const } : {}) }, { pieceMs: o.limits.callMs });
        const worker = attach(origins);
        const live: Live = { box, build: row.build, origins, attach, dead: false, updating, worker };
        // Pinboard rejects the attach first. By the time box.stopped resolves with the same error, the wake can be over.
        let reportedStop: SandboxError | undefined;
        const onStop = (e: SandboxError, detail = startupWake) => {
          live.dead = true;
          if (e.code === "stopped" || e === reportedStop) return;
          reportedStop = e;
          logBoxError(e, detail);
        };
        void wakeDetail.exit(() =>
          box.stopped.then((e) => {
            // A stream can write until the box exits. Intentional stops already check for those commits.
            if (current === live && !stopped && e.code !== "stopped") {
              sawCommits("when the box stopped");
            }
            onStop(e);
          }),
        );
        if (!row.ran) {
          noteData(db, o.store, row.build);
          db.exec(FULL_SYNC);
          // With the folders' own names, this once.
          for (const dir of [boxDir(o.dataDir, id), own]) for (const path of [dir, dirname(dir)]) await flush(path);
          await flush(o.dataDir);
          finishUpgrade(row);
        } else if (row.ran !== row.build) {
          const version = from?.version ?? "";
          try {
            await worker.upgrade(version, record.version);
          } catch (e) {
            // Every call runs the update first, so there's no removing something, as the box says to. Nor is the box's
            // limit (updateRoom) the one the owner set.
            const why = STORAGE_FULL.test(messageOf(e)) ? `the update needs more room than this host gives it. Start altod with a higher --storage-mb (it's ${o.storageBytes / 1024 / 1024} now).` : messageOf(forCaller(e));
            throw blamed(e, new FileError("upgrade-failed", `This file's onUpgrade(${version}, ${record.version}) failed: ${why}`, 503));
          } finally {
            // The hook can commit before throwing, and the call that started it may stay open.
            await kept("after onUpgrade()");
          }
          noteData(db, o.store, row.build);
          db.exec("DELETE FROM update_room");
        }
        return live;
      } catch (e) {
        await box.stop();
        throw e;
      } finally {
        startupWake = undefined;
      }
    };

    const boxStopped = () => new FileError("box-stopped", "This file's box was stopping. Call it again.", 503);
    const file = () => {
      const row = o.store.file(id);
      if (!row) throw new FileError("no-actor", "This file was deleted.", 404);
      if (stopped) throw boxStopped();
      return row;
    };

    const stopForRestart = async () => {
      await current?.box.stop();
      current = undefined;
    };

    /** Why a call gets no box, in words for its caller. */
    const noBox = (e: unknown) => {
      if (e instanceof FileError) return e;
      if (e instanceof LinkedBoxDatabase) {
        return boxRefused(
          `${e.message} Stop altod and keep the current database in the box's folder as a regular file with a link count of one.`,
        );
      }
      // A filesystem error can come from any step before the box runs.
      const error =
        e instanceof SandboxError
          ? e
          : new SandboxError("start-failed", messageOf(e), { cause: e });
      logBoxError(error, wakeDetail.getStore());
      return blamed(error, forCaller(error));
    };
    /** The last start that failed. */
    let failed: { build: string; at: number; why: StartFailed } | undefined;

    // Admit calls in turn but run them together. A build switch holds the turn until the old calls answer
    // (for fetch, at the headers), so no more can enter the old box while it drains. One that has longer than callMs is cut
    // off then: everyone else on the file would wait for it.
    // `only`: a screen's build. No other takes its call, and it starts none.
    const withWorker = async <T>(run: (worker: BoxedLiveWorker) => Promise<T>, only?: string | null): Promise<T> => {
      // A shell may have signed out while we were waiting to switch builds.
      wake?.();
      const came = performance.now();
      const worker = await inTurn(async () => {
        let row = file();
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
          const left = admitted + o.limits.callMs - performance.now();
          if (canKeep && calls > 0 && left > 0) {
            let timer: NodeJS.Timeout | undefined;
            await new Promise<void>((resolve) => {
              wake = resolve;
              timer = setTimeout(resolve, left);
            });
            clearTimeout(timer);
            wake = undefined;
          } else {
            await stopForRestart();
          }
          row = file();
        }
        if (only && row.build !== only) throw new FileError(BUILD_CHANGED.error, BUILD_CHANGED.message, BUILD_CHANGED.status);
        try {
          checkData(o, row, inUse);
        } catch (e) {
          // This instance and its box still have what was there open, and would write to that: the next call opens the file
          // anew.
          ctx.abort();
          throw e;
        }
        // An update can write before the first call reaches the box.
        if (openedReadOnly && canWrite()) reopenHostDb(row);
        // That start was this call's too: each call that waited for it would start the same build again, one after another.
        if (!current && failed?.build === row.build && came < failed.at) throw failed.why;
        if (!current) {
          try {
            // Own the box before recording the upgrade so a failed write leaves it available for retry and shutdown.
            current = await start(row);
            finishUpgrade(row);
            if (current.updating) {
              await stopForRestart();
              current = await start(row);
            }
            inUse.box = dataAt(boxDb);
            o.onStarted?.(id);
          } catch (e) {
            failed = { build: row.build, at: performance.now(), why: new StartFailed(noBox(e)) };
            throw failed.why;
          }
        }
        calls++;
        admitted = performance.now();
        return current.worker;
      }).catch((e: unknown) => {
        throw e instanceof StartFailed ? e.why : noBox(e);
      });
      try {
        return await run(worker);
      } catch (e) {
        // The box can end within an answer too, past what send hears.
        throw forCaller(e);
      } finally {
        if (--calls === 0) wake?.();
      }
    };

    const stop = () => {
      // Deletion and shutdown interrupt a drain.
      stopped = true;
      wake?.();
      return inTurn(async () => {
        await current?.box.stop();
        await blobs.idle();
        await kept("when the file stopped");
        current = undefined;
      });
    };
    o.activeFiles.set(id, {
      async close() {
        await stop();
        closeDb();
        ctx.abort();
      },
    });
    ctx.onStop(() => stop().finally(() => o.activeFiles.delete(id)));

    // The legacy index is converted and stop() can now drain the sweep if the file is deleted as it opens.
    await blobs.retryTrashOnOpen();

    const app = new Hono();
    app.post("/control/rpc", async (c) => {
      const { method, args } = (await c.req.json()) as { method: string; args: unknown[] };
      try {
        const result = await withWorker((worker) => worker.rpc(method, args, callerOf(c.req.raw)), c.req.header(SCREEN_BUILD_HEADER));
        return c.json({ result: result === undefined ? null : result });
      } catch (e) {
        return answer(e, "rpc-error", 400);
      } finally {
        await kept("after an RPC");
      }
    });
    app.all("/app/*", async (c) => {
      const url = new URL(c.req.url);
      const path = url.pathname.slice("/app".length) || "/";
      const headers = new Headers(c.req.raw.headers);
      const caller = callerOf(c.req.raw);
      const callMs = Number(headers.get(CALL_TIME_HEADER)) || undefined;
      for (const k of Array.from(headers.keys())) if (isPlatformHeader(k)) headers.delete(k);
      headers.set("x-alto-user", caller.user);
      headers.set("x-alto-roles", caller.roles.join(","));
      if (caller.via) {
        headers.set("x-alto-via", caller.via);
        headers.set("x-alto-agent", caller.agent!);
      }
      const method = c.req.method;
      const body = c.req.raw.body === null ? null : await c.req.arrayBuffer();
      const request = new Request(`${o.origin}${path}${url.search}`, { method, headers, body, redirect: "manual" });
      try {
        const res = await withWorker((worker) => callTime.run(callMs, () => worker.fetch(request)));
        const response = appAnswer(res, method);
        if (response.body instanceof ReadableStream) {
          const live = current;
          finished(response.body, () => {
            if (stopped || current !== live) return;
            sawCommits("when the stream ended");
          });
        }
        return response;
      } catch (e) {
        return answer(e, "fetch-error", 500);
      } finally {
        // Check at the headers too. Writes after a stream ends, fails or is cancelled may wait for the next call or stop.
        await kept("after fetch()");
      }
    });
    const checkScheduleWrite = (scheduleId: string) => {
      // Only changing a page makes SQLite create its journal beside host.sqlite.
      db.exec("BEGIN");
      try {
        const update = db.prepare("UPDATE schedules SET attempts = attempts + 1 WHERE id = ?");
        return update.run(scheduleId).changes === 1;
      } finally {
        if (db.isTransaction) db.exec("ROLLBACK");
      }
    };
    function reopenHostDb(row: FileRow) {
      checkData(o, row, inUse);
      const next = openHostDb(hostDb);
      try {
        checkData(o, row, inUse);
        setDeleteJournal(next);
        db.close();
        db = next;
        openedReadOnly = false;
      } catch (e) {
        next.close();
        throw e;
      }
    }
    const finishWake = async () => {
      const delivering = schedules === delivery;
      schedules = pending;
      // Even a failed delivery can leave a wake rounded up to the gap. Restore the row's time.
      pending.forget();
      // Setting a wake would also cancel the retry of a failed startup read.
      if (delivering && !stopped && !o.unarmed.has(id)) await pending.arm();
    };
    // An update's own start (updates.ts): the box, onUpgrade, and then the class's constructor on the data as that left it.
    // Only a call has the constructor run, so this makes one, for a method no app has by accident.
    app.post("/control/start", async (c) => {
      try {
        let threw: unknown;
        await withWorker((worker) =>
          worker.rpc("alto.opens", [], callerOf(c.req.raw)).catch((e: unknown) => {
            if (!(e instanceof NoMethodError)) threw = e;
          }),
        );
        if (threw !== undefined) throw blamed(threw, forCaller(threw));
        return new Response(null, { status: 204 });
      } catch (e) {
        return Response.json({ message: messageOf(e), bad: e instanceof Error && buildsFault.has(e) }, { status: 503 });
      }
    });
    app.post("/control/wake", async () => {
      try {
        // A box that can't start is the host's trouble, not a try of the app's: its schedules wait as they are.
        await withWorker(async () => {});
        // Writes during delivery must see which schedule is running so a key can't replace it.
        delivery ??= schedulesIn(getDb, id, o, logSchedule);
        schedules = delivery;
        o.onWoke(id, o.now());
        // A build switch between deliveries can fail before the next handler is called.
        const end = await delivery.run(
          async (...due) => {
            let admitted = false;
            try {
              const answer = await withWorker(async (worker) => {
                // The schedule may have been cancelled while waiting for the worker.
                if (!checkScheduleWrite(due[0])) return;
                admitted = true;
                // A wake can run several handlers. Each can commit even if it throws.
                return worker.scheduled(...due).finally(() => kept("during a wake"));
              });
              if (answer) return new NotReached(forCaller(answer.why));
            } catch (e) {
              if (!admitted) return new NotReached(e);
              throw e;
            }
          },
          () => !stopped,
        );
        // This instance ended under a handler, and altod may go on without it: a wake that failed is tried again (wakes.ts).
        if (end === "waiting") throw boxStopped();
        if (end instanceof NotReached) throw end.why;
        await finishWake();
        return new Response(null, { status: 204 });
      } catch (e) {
        // If the queue can't be read either, wakes.ts still needs the original failure.
        await finishWake().catch(() => {});
        return answer(e, "wake-failed", 500);
      } finally {
        await kept("after a wake");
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
    // The key alone, as in the cloud. Apps save this name to know a duplicate by, and seal with keys made from it: it never
    // changes for a file.
    instance: { className: row.className, name: row.instance ?? parseHostLiveWorkerId(row.id)!.key, owner },
    origins,
  };
}

/**
 * The app's answer without x-alto-* headers or Pinboard's refusal header: those are the platform's word, never an app's.
 * Nor does the app say where its answer ends on the connection: past a Content-Length too short, its text would pass for
 * the next answer there. As in the cloud, only HEAD's, which no body follows, keeps that header.
 */
function appAnswer(res: Response, method: string): Response {
  const headers = new Headers(res.headers);
  let changed = false;
  for (const k of Array.from(headers.keys())) {
    if (isPlatformHeader(k) || k === REFUSAL_HEADER || HOP.has(k) || (k === "content-length" && method !== "HEAD")) {
      headers.delete(k);
      changed = true;
    }
  }
  return changed ? new Response(res.body, { status: res.status, statusText: res.statusText, headers }) : res;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A box's error as a caller may hear it: Pinboard's own sentence, or the words of the error the app's constructor or
 * fetch() threw, as the cloud gives them. Its stack, which has this computer's paths, and the last lines the box printed,
 * about other calls too, are for altod's log (boxLog).
 */
function forCaller(e: unknown): unknown {
  if (!(e instanceof SandboxError)) return e;
  const { code, sentence, thrown, cause } = e;
  // Not the app's doing but this computer's (a folder, Node's own files), told with its paths.
  if (code === "invalid-options" || (code === "start-failed" && cause)) return new SandboxError(code, "altod couldn't start it, and altod's log says why.");
  if (!thrown) return new SandboxError(code, sentence);
  if (code === "handler-error") return new SandboxError(code, thrown.message);
  const { name, message } = thrown;
  return new SandboxError(code, `${sentence}: ${name ? `${name}: ` : ""}${message.split("\n")[0]}`);
}

/** A box's error for altod's log: whole, but for the lines the box printed, which are there already (onAppLog). */
export const boxLog = ({ message, sentence, lastLines }: SandboxError) => (lastLines ? sentence : message);

/** A write over the storage quota, which the app let through: it has the platform's code (the cloud's storage-full). */
const STORAGE_FULL = /^storage-full: (.*)/;

/** What an app's own error says when this host, not its code, failed: no room in its storage or on the disk, or altod's words for its own trouble. */
const HOSTS_OWN = /storage-full|database or disk is full|disk I\/O error|altod couldn't read or write|This host couldn't answer/;
/** Whether a start failed by what the build's own code threw, and not by a limit, a full disk or the computer. */
function buildsOwn(e: unknown): boolean {
  // Said of what the box threw, before it was put in a caller's words.
  if (e instanceof Error && buildsFault.has(e)) return true;
  if (e instanceof SandboxError && (!e.thrown || e.cause)) return false;
  return !(e instanceof Error && "syscall" in e) && !HOSTS_OWN.test(e instanceof SandboxError ? e.thrown!.message : messageOf(e));
}
/** The errors callers hear of starts that failed by the build's own code, which would fail again. */
const buildsFault = new WeakSet<Error>();
/** `heard`, what the caller hears of `e`, with whose fault it was kept for the update that asks. */
function blamed<T>(e: unknown, heard: T): T {
  if (heard instanceof Error && buildsOwn(e)) buildsFault.add(heard);
  return heard;
}

/** What the shell gets for a call that failed: the app's own error, the box's end, or the file's. */
function answer(e: unknown, appCode: string, appStatus: number): Response {
  if (e instanceof FileError) return Response.json({ error: e.code, message: e.message }, { status: e.status });
  if (e instanceof NoMethodError) return Response.json({ error: "no-method", message: e.message }, { status: 404 });
  if (e instanceof SandboxError && e.code !== "handler-error") {
    return Response.json({ error: `box-${e.code}`, message: `This file's box ended: ${e.message}` }, { status: 503, headers: { "retry-after": "1" } });
  }
  const message = messageOf(e);
  const full = STORAGE_FULL.exec(message);
  // Only the host's owner uses it, so they hear what else they can do.
  if (full) return Response.json({ error: "storage-full", message: `${full[1]} Or start altod with a higher --storage-mb.` }, { status: 507 });
  return Response.json({ error: appCode, message }, { status: appStatus });
}
