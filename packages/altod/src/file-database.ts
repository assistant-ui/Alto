// The host database for one file holds its schedules, build notes and attachment index.
import { randomBytes } from "node:crypto";
import { chmod, readdir, rm } from "node:fs/promises";
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { FilesOptions } from "./files.ts";
import { Blobs, Schedules, fileBlobObjects, releaseLess, releaseOf, type Deployed, type ScheduleRuntime } from "./kit.ts";
import { flush } from "../../host-kit/flush.ts";
import { isDisplayVersion, parseBuild, releaseLabel } from "../../app-bundle/src/swbn/release.ts";
import { SQLITE_BUSY, transaction } from "./sqlite.ts";
import type { FileRow, Store } from "./store.ts";
import { MIN_PAGE_BYTES, checkBeforeOpen, checkPages } from "./sqlite-pages.ts";

export const boxDir = (dataDir: string, id: string) => join(dataDir, "boxes", id);
export const hostDir = (dataDir: string, id: string) => join(dataDir, "host", id);
/** What the host keeps for a file, in the host's folder for it. */
export const HOST_DATABASE = "host.sqlite";
/** The key env.alto.sealKey() answers, beside it: what the app sealed can be read with no other. */
export const SEAL_KEY = "seal-key";
/** Its 32 bytes in base64url. */
const SEAL_KEY_BYTES = 43;
/** Exactly as 32 bytes encode: another last character would stand for the same bytes. */
export const isSealKey = (key: unknown): key is string =>
  typeof key === "string" && key.length === SEAL_KEY_BYTES && Buffer.from(key, "base64url").toString("base64url") === key;
/** The LiveWorker's storage in its box's folder (box-entry.ts DATABASE). */
export const BOX_DATABASE = "liveworker.sqlite";

/** Removes a folder of a file's whose box is stopped, also where its app made folders in it that can't be written. */
export async function removeFolder(path: string): Promise<void> {
  const gone = () => rm(path, { recursive: true, force: true });
  const open = async (dir: string) => {
    await chmod(dir, 0o700);
    for (const entry of await readdir(dir, { withFileTypes: true })) if (entry.isDirectory()) await open(join(dir, entry.name));
  };
  await gone().catch(async () => {
    if (lstatSync(path).isDirectory()) await open(path);
    await gone();
  });
}

/** Identifies a file's database or sealing key so we can tell when it's been replaced. */
export function dataAt(path: string): string | undefined {
  const s = statSync(path, { throwIfNoEntry: false });
  if (!s?.isFile()) return;
  // Each database must hold at least one page.
  if (basename(path) === SEAL_KEY ? s.size !== SEAL_KEY_BYTES : s.size < MIN_PAGE_BYTES) return;
  return `${s.dev}:${s.ino}`;
}

/** Even if the catalogue predates the first start, the host wrote its first page before the box could write its own. */
export function expectsHostDb(dataDir: string, { id, ran }: FileRow) {
  return !!ran || !!dataAt(join(boxDir(dataDir, id), BOX_DATABASE));
}

/**
 * Makes a file's sealing key before its first start, where it has none, or one an altod from before Dec 26, 2026 was cut
 * off writing. Only while nothing else was ever kept for the file: whatever else is there may be sealed with the key it
 * had, which a new one could never read, so checkData refuses it.
 */
export function makeSealKey(dataDir: string, id: string) {
  const own = hostDir(dataDir, id);
  const path = join(own, SEAL_KEY);
  const tmp = `${path}.tmp`;
  const inside = (dir: string) => (lstatSync(dir, { throwIfNoEntry: false }) ? readdirSync(dir) : []);
  const key = lstatSync(path, { throwIfNoEntry: false });
  if (key && !(key.isFile() && key.size < SEAL_KEY_BYTES)) return;
  if (inside(boxDir(dataDir, id)).length || inside(own).some((name) => name !== SEAL_KEY && name !== basename(tmp))) return;
  mkdirSync(own, { recursive: true, mode: 0o700 });
  // Whole at its name or not there: altod may be killed at any moment.
  writeFileSync(tmp, randomBytes(32).toString("base64url"), { mode: 0o600, flush: true });
  renameSync(tmp, path);
}

/**
 * At startup, settle the build before arming the next wake. Setting a wake cancels the read retry,
 * and a stale build can fail the class check before the wake opens the file.
 */
export async function armSchedules(
  o: Pick<FilesOptions, "store" | "dataDir" | "now" | "setWake" | "unarmed" | "restores">,
  file: FileRow,
  timeoutMs?: number,
): Promise<void> {
  const { id } = file;
  const path = join(hostDir(o.dataDir, id), HOST_DATABASE);
  // As in checkData, don't let SQLite create a new database here.
  if (!dataAt(path)) {
    if (!expectsHostDb(o.dataDir, file)) return;
    throw new Error(
      `expected a regular database file of at least ${MIN_PAGE_BYTES} bytes at ${HOST_DATABASE}. Schedules wait until the file's data is restored.`,
    );
  }
  const db = openHostDb(path, timeoutMs);
  try {
    settleBuild(db, o, file);
    await schedulesIn(() => db, id, o).arm();
  } finally {
    db.close();
  }
}

/** How long a write there waits while something else, such as a backup tool, reads it. */
const LOCK_MS = 1_000;

/** A file's schedules, by the shared rules, in its host SQLite. */
export const schedulesIn = (
  getDb: () => DatabaseSync,
  id: string,
  o: Pick<FilesOptions, "now" | "setWake" | "unarmed">,
  log?: ScheduleRuntime["log"],
) =>
  new Schedules({
    exec: (q, ...a) =>
      getDb()
        .prepare(q)
        .all(...a),
    atomic: (fn) => transaction(getDb(), fn),
    setAlarm: (at) => {
      o.setWake(id, at);
      // An overdue wake can check this file again before arm() resolves.
      o.unarmed.delete(id);
    },
    now: o.now,
    ...(log ? { log } : {}),
  });

/**
 * A file's host SQLite. In its journal mode a commit can be undone by a power cut unless the folder is synced too (EXTRA). On a
 * Mac that takes the drive's cache too, which fullfsync empties for the files but not for the folder: whoever needs a commit
 * kept flushes that (files.ts). Without fullfsync for a new one, whose tables are a commit each: its first start flushes it.
 */
export function openHostDb(path: string, timeoutMs = LOCK_MS): DatabaseSync {
  const old = existsSync(path);
  if (old) checkBeforeOpen(path);
  const db = new DatabaseSync(pathToFileURL(path), { timeout: timeoutMs });
  try {
    // Overwritten when deleted, as in the box's database: a schedule's data and an attachment's name are the app's too.
    db.exec("PRAGMA synchronous = EXTRA; PRAGMA secure_delete = ON");
    if (old) db.exec(FULL_SYNC);
    checkPages(path, db);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export const FULL_SYNC = "PRAGMA fullfsync = ON";

export function setDeleteJournal(db: DatabaseSync) {
  // No WAL, as it had until Dec 24, 2026: its log stays beside the database when that is removed while it is open or
  // altod is killed, and SQLite would write it into a copy restored there. So too, a write to a removed one is refused.
  try {
    db.exec("PRAGMA journal_mode = DELETE");
  } catch (e) {
    // Something else has an old one open: it leaves WAL when it is next opened.
    if ((e as { errcode?: number }).errcode !== SQLITE_BUSY) throw e;
  }
}

/** A build as a file's own database names it, for an altod that doesn't have it. */
interface NotedBuild {
  build: string;
  /** Its release. "" and 0 for one this altod knew nothing of. */
  version: string;
  number: number;
}
export const noted = (store: Store, build: string): NotedBuild => {
  const { version = "", build: number = 0 } = store.build(build)?.record ?? {};
  return { build, version, number };
};
/** Which build a file's data is from: the one whose onUpgrade ran on it last, or the first that ran. */
interface DataNote extends NotedBuild {
  /** A new one each time the note is written; the file's row has it too (FileRow.ranMark). */
  mark: string;
}
const NOTE_TABLES = `
  CREATE TABLE IF NOT EXISTS data_note (id INTEGER PRIMARY KEY CHECK (id = 1), build TEXT NOT NULL, version TEXT NOT NULL, number INTEGER NOT NULL, mark TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pending_upgrade (id INTEGER PRIMARY KEY CHECK (id = 1), previous TEXT NOT NULL, build TEXT NOT NULL);
`;
/** The update that is under way: the build it goes to (NotedBuild) and the room it has. An altod from before December 29, 2026 says no release: the columns are missing, or NULL. */
export function makeUpdateRoom(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS update_room (id INTEGER PRIMARY KEY CHECK (id = 1), build TEXT NOT NULL, bytes INTEGER NOT NULL, version TEXT, number INTEGER)");
  if (db.prepare("SELECT 1 FROM pragma_table_info('update_room') WHERE name = 'number'").get()) return;
  transaction(db, () => db.exec("ALTER TABLE update_room ADD COLUMN version TEXT; ALTER TABLE update_room ADD COLUMN number INTEGER"));
}

/** Notes in a file's host SQLite that its data is from `build` now: with the data, so that a restore of the file's folders brings it back too. */
export function noteData(db: DatabaseSync, store: Store, build: string): DataNote {
  const note: DataNote = { ...noted(store, build), mark: randomBytes(12).toString("base64url") };
  transaction(db, () => {
    db.prepare("INSERT OR REPLACE INTO data_note (id, build, version, number, mark) VALUES (1, ?, ?, ?, ?)").run(build, note.version, note.number, note.mark);
    db.exec("DELETE FROM pending_upgrade");
  });
  return note;
}

/**
 * Readies a file for an older build than it runs. An update that was begun on it is given up, which would ask for its
 * build again. With `build`, the data is said to be from that one as it is: the start then runs no onUpgrade, and a later
 * move up starts from there. Its box is stopped and its row settled.
 */
export function goBack(dataDir: string, store: Store, id: string, build: string | undefined) {
  const db = openHostDb(join(hostDir(dataDir, id), HOST_DATABASE));
  try {
    db.exec(NOTE_TABLES);
    makeUpdateRoom(db);
    db.exec("DELETE FROM update_room");
    if (build) store.setRan(id, build, noteData(db, store, build).mark);
  } finally {
    db.close();
  }
}

/**
 * Settles which build a file's data is from, in both databases, before anything runs on it. The note is written first and
 * then the file's row, with the note's mark. So when the marks differ, the row's write failed or the file's folders are
 * from another time or host, and the note is right. When they are the same but the builds aren't, the row was changed by
 * what knows no note (an older altod's update), and the row is right. Undefined: the file never ran.
 */
export function settleBuild(
  db: DatabaseSync,
  { store, restores }: Pick<FilesOptions, "store" | "restores">,
  row: FileRow,
): DataNote | undefined {
  db.exec(NOTE_TABLES);
  let note = db.prepare("SELECT build, version, number, mark FROM data_note").get() as DataNote | undefined;
  // An altod from before the note left this when it was cut off after an update: it is as sure as one.
  const left = db.prepare("SELECT build FROM pending_upgrade").get() as { build: string } | undefined;
  // The folders are from before the note, and the row is about the data they replaced. A file that never had one takes the row's word.
  if (!note && !left && row.ranMark) {
    const error = new FileError(
      "data-unknown",
      "This file's data was put back from a copy that doesn't say which build of the app it is from, so it can't open. altod's README says how to restore such a copy (\"Attachment storage and backups\").",
      409,
    );
    restores.set(row.id, () => error);
    throw error;
  }
  const ran = left?.build ?? (note && note.mark !== row.ranMark ? note.build : row.ran);
  if (!ran) {
    restores.delete(row.id);
    return undefined;
  }
  // A legacy receipt has only the hash. An older altod may have copied it into a note
  // with ("", 0). Neither tells us which builds are newer or where the next upgrade starts.
  if (left || note?.build !== ran || (note.number === 0 && note.version === "")) {
    // The README says when a file answers build-gone, and a change to one of these refusals goes there too: "Recovering an
    // upgrade" for an update that was interrupted, "Attachment storage and backups" for this one and the last below.
    if (store.build(ran)?.did !== row.did) {
      const error = new FileError(
        "build-gone",
        "This file's data is from a build this host doesn't have. Open it from an Alto that runs that build to send it again.",
        409,
      );
      restores.set(row.id, () => error);
      throw error;
    }
    note = noteData(db, store, ran);
  }
  if (row.ran !== ran || row.ranMark !== note.mark) {
    store.setRan(row.id, ran, note.mark);
    row.ran = ran;
    row.ranMark = note.mark;
  }
  // The allowance is saved before the new box can write and removed after its
  // completion note. A row for the completed build only means cleanup was interrupted.
  const room = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'update_room'")
    .get()
    ? (db.prepare("SELECT * FROM update_room WHERE build <> ?").get(ran) as { build: string; version?: string | null; number?: number | null } | undefined)
    : undefined;
  // Reconcile the selection before class checks. The completed note still supplies
  // the starting version for onUpgrade, even when a newer build takes over.
  const selected = room || row.build !== ran ? store.build(row.build) : undefined;
  const olderThanData = (record: Deployed) =>
    releaseLess(releaseOf(record), { version: note.version, build: note.number });
  let required: string | undefined;
  if (room) {
    const attempted = store.build(room.build);
    if (attempted?.did === row.did) {
      const newer = selected && releaseLess(releaseOf(attempted.record), releaseOf(selected.record));
      if (!newer && !olderThanData(attempted.record)) required = room.build;
    } else {
      // Only a strictly newer build can take over a partial update. A signed bundle from before
      // build numbers sorts as zero and has a display version. A missing number or the ("", 0)
      // fallback in noted leaves only the hash to go by.
      const build = parseBuild(room.number);
      const began = build
        ? { version: room.version ?? "", build }
        : room.number === 0 && isDisplayVersion(room.version)
          ? { version: room.version }
          : undefined;
      const refused = (record: Deployed) => !began || !releaseLess(began, releaseOf(record));
      if (!selected || refused(selected.record)) {
        const error = new FileError(
          "build-gone",
          began
            ? `This file began an update to version ${releaseLabel(began)} of the app, and this host doesn't have that build. Open it from an Alto that runs that build or a newer version; it sends the build.`
            : "This file began an update with a build this host doesn't have. Open it from an Alto that runs that build to send it again.",
          409,
        );
        // The failed read leaves the file unarmed, so the next call or timer checks again after a resend.
        restores.set(row.id, (record) => (refused(record) ? error : undefined));
        throw error;
      }
    }
  }
  if (!required && selected && olderThanData(selected.record)) {
    if (store.build(ran)?.did !== row.did) {
      const error = new FileError(
        "build-gone",
        "This file's data is from a newer build of the app than this host has. Open it from an Alto that runs that build; it sends the build.",
        409,
      );
      restores.set(row.id, (record) => (olderThanData(record) ? error : undefined));
      throw error;
    }
    required = ran;
  }
  if (required && row.build !== required) {
    store.setBuild(row.id, required);
    row.build = required;
  }
  restores.delete(row.id);
  return note;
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
export function fileBlobs(getDb: () => DatabaseSync, dir: string, log: (line: string) => void): Blobs {
  const atomic = (fn: () => void) => transaction(getDb(), fn);
  const objects = fileBlobObjects(dir);
  // Without `most`, Blobs caps even a stored grant at the base room. That lets _info report it without starting this instance.
  const blobs = new Blobs({
    exec: (q, ...a) =>
      getDb()
        .prepare(q)
        .all(...a),
    objects: {
      ...objects,
      // Not before the index that no longer names them is on the disk.
      async delete(names) {
        await flush(dirname(dir));
        await objects.delete(names);
      },
    },
    atomic,
    log: (_, { objects, error }) => log(`Could not delete ${objects} attachment part(s) no longer used (${error}). Will retry on the next write to that attachment or when the file reopens.`),
  });
  const db = getDb();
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
