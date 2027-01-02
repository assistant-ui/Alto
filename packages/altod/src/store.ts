// altod's own records, in one SQLite file beside (never inside) the boxes' folders: who owns this host, the shells
// signed in to it, the builds it keeps, and each LiveWorker file.
import { closeSync, existsSync, fsyncSync, lstatSync, openSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { baseName, freeName, nameKey } from "../../protocol/src/file-names.ts";
import { altodCommand } from "./commands.ts";
import {
  DBAT_TABLES,
  releaseLess,
  releaseOf,
  type DbatSql,
  type Deployed,
  type ErrorReport,
} from "./kit.ts";
import type { Release } from "../../app-bundle/src/swbn/release.ts";
import type { FileLog } from "./log.ts";
import { signInRecords } from "./signin-records.ts";
import { SQLITE_BUSY, diskFull, openingFailed, transaction, unsynced } from "./sqlite.ts";
import { MIN_PAGE_BYTES, checkBeforeOpen, checkPages } from "./sqlite-pages.ts";
import type { Allowed } from "./withdrawn.ts";
import { CURRENT_DB, OLD_DB, checkPlace, justMade } from "./data-folder.ts";

export interface FileRow {
  /** "<Class>-<key>", the id on the host's wire. */
  id: string;
  did: string;
  className: string;
  initialTitle?: string;
  /** The build the file runs (a bundle hash). */
  build: string;
  /** The build whose onUpgrade last ran, or the first build that ran: null until a box started. */
  ran: string | null;
  /** Names the note in the file's own host.sqlite that says the same (files.ts finishUpgrade): null until there is one. */
  ranMark: string | null;
  /** What its app knows it by, where that isn't the key of its id (files.ts attachOf). */
  instance: string | null;
  /** The build whose own code failed on it when its app's feed moved it there (updates.ts): nothing moves it there again. */
  failed: string | null;
  /** Set by unstable_runBuild on a build that isn't the newest: what was the newest then, and when. heldBack (updates.ts) reads it. */
  held: { upTo: Release; at: number } | null;
  home: boolean;
  created: number;
  updated: number;
}

export interface BuildRow {
  hash: string;
  did: string;
  record: Deployed;
  kept: number;
}

/** The most error reports kept per app; the oldest go first. */
const REPORTS_PER_APP = 200;
const STORE_LOCK_MS = 1_000;

export type Store = ReturnType<typeof openStore>;

export const fileMinute = (at: number) => Math.floor(at / 60_000) * 60_000;

/**
 * Holds the data folder for one running host until closed: two would each run a box on the same file. The hold is an
 * open transaction on a database of its own, so the system drops it with the process, however that ends, and a file
 * left behind holds nothing. A start waits up to a second, so that one of several at once gets it.
 */
export function holdFolder(dataDir: string): DatabaseSync {
  let hold: DatabaseSync;
  try {
    hold = new DatabaseSync(pathToFileURL(join(dataDir, "lock.sqlite")), { timeout: 1_000 });
  } catch (e) {
    throw openingFailed(e, dataDir);
  }
  try {
    // The transaction never writes, so its journal needn't be a file beside it.
    hold.exec("PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE");
    return hold;
  } catch (e) {
    const why = (e as { errcode?: number }).errcode === SQLITE_BUSY ? undefined : openingFailed(e, dataDir);
    hold.close();
    if (why) throw why;
    throw new Error(
      `Another altod is running on ${JSON.stringify(dataDir)}, or still stopping. Stop it before you start this one, or give this one a --data folder of its own.`,
    );
  }
}

/**
 * Only init may create a database, and only as altod.sqlite: apposd.sqlite opens only where it exists. Other callers
 * pass their error for a missing host. A command waits up to a second for another process's write. The running host
 * (`serving`) waits only at open and close because DatabaseSync would hold up every request.
 */
export function openStore(path: string, ifMissing?: Error, serving = false, onLog?: FileLog) {
  checkPlace(path, ifMissing);
  const dir = dirname(path);
  const present = (name: string) => lstatSync(join(dir, name), { throwIfNoEntry: false });
  // An empty apposd.sqlite can hide an owner in altod.sqlite: no command picks one (even opening it for setup writes a
  // schema), and each says how to recover (README, "Keep the host's database").
  const old = present(OLD_DB);
  const current = present(CURRENT_DB);
  if (old && current) {
    throw new Error(
      `${JSON.stringify(dir)} holds both apposd.sqlite and altod.sqlite, so altod can't tell which is this host. Stop all hosts and back up the folder, keeping both files. Then, in a copy of the whole folder, move out the database you don't want with its -wal, -shm and -journal files. For a new host, pass --data with an empty folder. To check the copy: ${altodCommand("devices")} --data '<copy>'`,
    );
  }
  const creating = !ifMissing && basename(path) !== OLD_DB;
  const existing = old ?? current;
  // Refused whatever its -journal or -wal holds. The README's "Attachment storage and backups" says so: keep the two alike.
  if (existing && existing.size < MIN_PAGE_BYTES && !(creating && justMade(path, existing.size)))
    throw new Error(
      `${JSON.stringify(path)} is too short to be a database. Stop altod and restore the whole data folder from a backup. For a new host, pass --data with an empty folder.`,
    );
  if (existing) checkBeforeOpen(path);
  let db: DatabaseSync;
  try {
    const at = pathToFileURL(path);
    if (!creating) at.searchParams.set("mode", "rw");
    db = new DatabaseSync(at, { timeout: STORE_LOCK_MS });
  } catch (e) {
    if (ifMissing && !existsSync(path)) throw ifMissing;
    throw openingFailed(e, dir);
  }
  try {
    checkPages(path, db);
    const store = initializeStore(db, onLog);
    // The names of the database and its -wal, which SQLite syncs no further than a Mac's drive cache.
    const folder = openSync(dir, "r");
    try {
      fsyncSync(folder);
    } catch {
      // Some network disks sync no folders, and SQLite asks no more of them.
    } finally {
      closeSync(folder);
    }
    if (serving) db.exec("PRAGMA busy_timeout = 0");
    return store;
  } catch (e) {
    const why = openingFailed(e, dir);
    try {
      db.close();
    } catch {
      // Keep the original setup error if closing also fails.
    }
    throw why;
  }
}

/**
 * The schema's changes since the tables above, in order: the database's user_version counts those it has. A column or
 * table a host made before must get goes here (an ALTER), never into a CREATE above, which a host that has the table
 * skips. Each runs once, in a transaction with its new user_version.
 */
const MIGRATIONS: string[] = [
  "ALTER TABLE files ADD COLUMN ran_mark TEXT",
  // Until Dec 31, 2026 an app was told its file's whole id as the instance's name, and those files keep it. A folder that
  // belongs to a program (no password) is from that day, and had none yet.
  `ALTER TABLE files ADD COLUMN instance TEXT;
   UPDATE files SET instance = id WHERE (SELECT json_extract(v, '$.password') FROM meta WHERE k = 'owner') <> ''`,
  "ALTER TABLE files ADD COLUMN failed TEXT",
  "ALTER TABLE files ADD COLUMN held TEXT",
  "ALTER TABLE files ADD COLUMN initial_title TEXT",
];

function migrate(db: DatabaseSync) {
  const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (let n = version; n < MIGRATIONS.length; n++) {
    const run = () => {
      // Another host's process may have run it meanwhile.
      if ((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version > n) return;
      db.exec(MIGRATIONS[n]!);
      db.exec(`PRAGMA user_version = ${n + 1}`);
    };
    transaction(db, run, "BEGIN IMMEDIATE");
  }
}

function initializeStore(db: DatabaseSync, onLog?: FileLog) {
  try {
    db.exec("PRAGMA journal_mode = WAL");
  } catch (e) {
    // Switching to WAL can fail without waiting if both initializers hold read locks. Wait for the
    // other writer with BEGIN IMMEDIATE, then retry the switch outside the transaction.
    if ((e as { errcode?: number }).errcode !== SQLITE_BUSY) throw e;
    db.exec("BEGIN IMMEDIATE; COMMIT; PRAGMA journal_mode = WAL");
  }
  // Each commit is on the disk once it returns, but for those `unsynced`. fullfsync: on a Mac, that takes emptying the drive's cache.
  db.exec(`
    PRAGMA synchronous = FULL;
    PRAGMA fullfsync = ON;
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, jkt TEXT NOT NULL, client_id TEXT NOT NULL, client_origin TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER);
    CREATE TABLE IF NOT EXISTS builds (hash TEXT PRIMARY KEY, did TEXT NOT NULL, record TEXT NOT NULL, kept INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS builds_did ON builds (did);
    CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, did TEXT NOT NULL, class TEXT NOT NULL, build TEXT NOT NULL, ran TEXT, home INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS files_did ON files (did);
    CREATE TABLE IF NOT EXISTS file_deletions (id TEXT PRIMARY KEY, did TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS queue_file_deletion AFTER DELETE ON files BEGIN
      INSERT INTO file_deletions (id, did) VALUES (OLD.id, OLD.did);
    END;
    CREATE TABLE IF NOT EXISTS moves (to_did TEXT PRIMARY KEY, kept_did TEXT NOT NULL, feed TEXT);
    CREATE TABLE IF NOT EXISTS file_updates (id TEXT PRIMARY KEY, build TEXT NOT NULL, ran TEXT, ran_mark TEXT, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS updates_begun (id TEXT PRIMARY KEY, build TEXT NOT NULL, ran TEXT, ran_mark TEXT, ended INTEGER);
    CREATE TABLE IF NOT EXISTS reports (n INTEGER PRIMARY KEY, did TEXT NOT NULL, at INTEGER NOT NULL, code TEXT NOT NULL, message TEXT NOT NULL, route TEXT, count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, secret TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
  `);
  // The app tokens' record (the kit's DbatRecord): broker cookies, refresh families, the shells let in.
  for (const table of DBAT_TABLES) db.exec(table);
  migrate(db);

  type Row = Record<string, unknown>;
  const fileOf = (r: Row): FileRow => ({
    id: r.id as string,
    did: r.did as string,
    className: r.class as string,
    ...(typeof r.initial_title === "string" && { initialTitle: r.initial_title }),
    build: r.build as string,
    ran: (r.ran as string | null) ?? null,
    ranMark: (r.ran_mark as string | null) ?? null,
    instance: (r.instance as string | null) ?? null,
    failed: (r.failed as string | null) ?? null,
    held: r.held ? (JSON.parse(r.held as string) as NonNullable<FileRow["held"]>) : null,
    home: r.home === 1,
    created: r.created as number,
    updated: r.updated as number,
  });
  const buildOf = (r: Row): BuildRow => ({
    hash: r.hash as string,
    did: r.did as string,
    record: JSON.parse(r.record as string) as Deployed,
    kept: r.kept as number,
  });

  // A file can lose its box slot while another writer still holds this database.
  const pendingEdits = new Map<string, { at: number; why: string }>();
  function touch(id: string, at?: number) {
    const pending = pendingEdits.get(id);
    // Keep the first commit in the newest minute, just as the UPDATE does.
    if (pending && (at === undefined || pending.at >= fileMinute(at))) at = pending.at;
    if (at !== undefined) recordEdit(id, at, pending?.why);
  }

  function recordEdit(id: string, at: number, lastReason?: string) {
    try {
      unsynced(db, () => db.prepare("UPDATE files SET updated = ? WHERE id = ? AND updated < ?").run(at, id, fileMinute(at)));
      pendingEdits.delete(id);
    } catch (e) {
      if (!onLog) throw e;
      const why = e instanceof Error ? e.message : String(e);
      pendingEdits.set(id, { at, why });
      if (why !== lastReason) onLog(id, `Could not record the modification time: ${why}`);
    }
  }

  function listedFile(row: Row) {
    const file = fileOf(row);
    const at = pendingEdits.get(file.id)?.at;
    if (at !== undefined) {
      touch(file.id);
      // The shell can see the edit even if the database is still locked.
      if (file.updated < fileMinute(at)) file.updated = at;
    }
    return file;
  }

  return {
    close() {
      try {
        if (!pendingEdits.size) return;
        // A fresh timeout for each file could outlast the host's shutdown deadline.
        const deadline = performance.now() + STORE_LOCK_MS;
        for (const [id, { at }] of pendingEdits) {
          const remainingMs = Math.max(0, Math.ceil(deadline - performance.now()));
          db.exec(`PRAGMA busy_timeout = ${remainingMs}`);
          // Report each edit we couldn't save, even if the reason hasn't changed.
          recordEdit(id, at);
        }
      } finally {
        pendingEdits.clear();
        db.close();
      }
    },

    /** This database for the kit's DbatRecord. */
    dbat: {
      exec(query: string, ...bindings: unknown[]) {
        const rows = db.prepare(query).all(...(bindings as SQLInputValue[]));
        return { toArray: () => rows as Record<string, unknown>[] };
      },
    } satisfies DbatSql,

    /** A value kept under `k` (JSON), or undefined. */
    meta<T>(k: string): T | undefined {
      const r = db.prepare("SELECT v FROM meta WHERE k = ?").get(k);
      return r ? (JSON.parse(r.v as string) as T) : undefined;
    },
    setMeta(k: string, v: unknown) {
      db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").run(k, JSON.stringify(v));
    },

    ...signInRecords(db),

    /** The build of `did` kept last. */
    newestBuild(did: string): BuildRow | undefined {
      const r = db.prepare("SELECT * FROM builds WHERE did = ? ORDER BY kept DESC, rowid DESC LIMIT 1").get(did);
      return r ? buildOf(r) : undefined;
    },
    /** The DID an app's files and builds are kept under: another than its own once it moved from that (moved.ts). */
    keptDid(did: string): string {
      return (db.prepare("SELECT kept_did FROM moves WHERE to_did = ?").get(did)?.kept_did as string | undefined) ?? did;
    },
    /** Every DID the app kept under `kept` had, the newest last. */
    didsOf: (kept: string): string[] => [kept, ...db.prepare("SELECT to_did FROM moves WHERE kept_did = ? ORDER BY rowid").all(kept).map((r) => r.to_did as string)],
    newestDid(kept: string): string {
      return this.didsOf(kept).at(-1)!;
    },
    /** The feed of the newest DID, as its document named it when the move was taken. */
    movedFeed(kept: string): string | undefined {
      return (db.prepare("SELECT feed FROM moves WHERE kept_did = ? ORDER BY rowid DESC LIMIT 1").get(kept)?.feed as string | null | undefined) ?? undefined;
    },
    /** The app kept under `kept` is `to` from now on, and the builds sent for `to` before are its own. `label`: that of `kept`. */
    takeMove(kept: string, to: string, feed: string | undefined, label: string) {
      transaction(db, () => {
        db.prepare("INSERT INTO moves (to_did, kept_did, feed) VALUES (?, ?, ?)").run(to, kept, feed ?? null);
        db.prepare("UPDATE builds SET did = ?1, record = json_set(record, '$.did', ?1, '$.label', ?2) WHERE did = ?3").run(kept, label, to);
      });
    },
    builds(did: string): BuildRow[] {
      return db.prepare("SELECT * FROM builds WHERE did = ?").all(did).map(buildOf);
    },
    /** The apps with a build here. */
    buildApps: (): string[] => db.prepare("SELECT DISTINCT did FROM builds").all().map((r) => r.did as string),
    /** Forgets a build unless a file runs it, last ran it, may go back to it or had it fail on it. Whether it did. */
    dropBuild: (hash: string): boolean =>
      db
        .prepare(
          `DELETE FROM builds WHERE hash = ?1 AND NOT EXISTS (SELECT 1 FROM files WHERE ?1 IN (build, ran, failed))
           AND NOT EXISTS (SELECT 1 FROM file_updates WHERE ?1 IN (build, ran)) AND NOT EXISTS (SELECT 1 FROM updates_begun WHERE ?1 IN (build, ran))`,
        )
        .run(hash).changes === 1,
    build(hash: string): BuildRow | undefined {
      const r = db.prepare("SELECT * FROM builds WHERE hash = ?").get(hash);
      return r ? buildOf(r) : undefined;
    },
    keepBuild({ hash, did, record, kept }: BuildRow) {
      transaction(db, () => {
        const { changes } = db
          .prepare(
            "INSERT INTO builds (hash, did, record, kept) VALUES (?, ?, ?, ?) ON CONFLICT (hash) DO NOTHING",
          )
          .run(hash, did, JSON.stringify(record), kept);
        if (!changes) return;

        // At startup settleBuild can record a restored file's `ran` before we have that build.
        // Finish the restore with the insert, since a resend skips a build we already keep.
        const restored = db
          .prepare("SELECT * FROM files WHERE did = ? AND ran = ? AND build <> ran")
          .all(did, hash)
          .map(fileOf);
        for (const file of restored) {
          const selected = this.build(file.build);
          if (selected?.did === did && releaseLess(releaseOf(selected.record), releaseOf(record))) {
            this.setBuild(file.id, hash);
          }
        }
      });
    },

    file(id: string): FileRow | undefined {
      touch(id);
      const r = db.prepare("SELECT * FROM files WHERE id = ?").get(id);
      return r ? fileOf(r) : undefined;
    },
    files(did?: string): FileRow[] {
      const rows =
        did === undefined
          ? db.prepare("SELECT * FROM files ORDER BY created").all()
          : db.prepare("SELECT * FROM files WHERE did = ? ORDER BY created").all(did);
      return rows.map(listedFile);
    },
    homeFile(did: string): FileRow | undefined {
      const r = db.prepare("SELECT * FROM files WHERE did = ? AND home = 1").get(did);
      return r ? listedFile(r) : undefined;
    },
    addFile(row: FileRow, title?: string | null) {
      const base = baseName(title, "");
      const insert = () => {
        if (base) {
          const taken = db.prepare("SELECT initial_title FROM files WHERE initial_title IS NOT NULL").all();
          row.initialTitle = freeName(base, new Set(taken.map((r) => nameKey(r.initial_title as string))));
        }
        db.prepare("INSERT INTO files (id, did, class, build, ran, home, created, updated, initial_title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
          row.id,
          row.did,
          row.className,
          row.build,
          row.ran,
          row.home ? 1 : 0,
          row.created,
          row.updated,
          row.initialTitle ?? null,
        );
      };
      if (base) transaction(db, insert, "BEGIN IMMEDIATE");
      else insert();
    },
    /** Moves a file to another build. Leaves `updated` alone: a new build isn't a change to the file, and what its onUpgrade writes is seen as one (files.ts). */
    moveTo(id: string, build: Allowed) {
      this.setBuild(id, build.hash);
    },
    /** Names the build a file's data is from, or that its update began with (file-database.ts settleBuild). A move to another goes by moveTo. */
    setBuild(id: string, build: string) {
      db.prepare("UPDATE files SET build = ? WHERE id = ?").run(build, id);
    },
    setRan(id: string, ran: string, mark: string) {
      db.prepare("UPDATE files SET ran = ?, ran_mark = ? WHERE id = ?").run(ran, mark, id);
    },
    /**
     * Moves a file to `build`, noting what it ran: until endUpdate or undoUpdate, only the update's own start reaches it.
     * The note is of the copy of its folders made for this update (updates.ts undoDir). file_updates has one of the copy
     * from before its last update that went well (copyDir), until dropCopyNote.
     */
    beginUpdate({ id, build: from, ran, ranMark }: FileRow, build: Allowed) {
      transaction(db, () => {
        db.prepare("INSERT INTO updates_begun (id, build, ran, ran_mark) VALUES (?, ?, ?, ?)").run(id, from, ran, ranMark);
        this.moveTo(id, build);
      });
    },
    /** The update went well. `at`: its copy is to take the place of the one before (copyMoved); without, it is of no more use. */
    endUpdate(id: string, at?: number) {
      if (at === undefined) db.prepare("DELETE FROM updates_begun WHERE id = ?").run(id);
      else db.prepare("UPDATE updates_begun SET ended = ? WHERE id = ?").run(at, id);
    },
    /** The updates that went well and whose copy isn't in its place yet. */
    updatesEnded: (): string[] => db.prepare("SELECT id FROM updates_begun WHERE ended IS NOT NULL").all().map((r) => r.id as string),
    copyMoved(id: string) {
      transaction(db, () => {
        db.prepare("INSERT OR REPLACE INTO file_updates (id, build, ran, ran_mark, at, done) SELECT id, build, ran, ran_mark, ended, 1 FROM updates_begun WHERE id = ?").run(id);
        this.endUpdate(id);
      });
    },
    dropCopyNote(id: string) {
      db.prepare("DELETE FROM file_updates WHERE id = ?").run(id);
    },
    /** All that is noted of a file's updates: it is going. */
    dropUpdates(id: string) {
      this.dropCopyNote(id);
      this.endUpdate(id);
    },
    setHeld(id: string, held: FileRow["held"]) {
      db.prepare("UPDATE files SET held = ? WHERE id = ?").run(held && JSON.stringify(held), id);
    },
    atomic: (fn: () => void) => transaction(db, fn),
    /** The files with a copy from before an update that went well before `at`, or ever. */
    updatesDone: (at = Number.MAX_SAFE_INTEGER): string[] => db.prepare("SELECT id FROM file_updates WHERE done = 1 AND at < ?").all(at).map((r) => r.id as string),
    /** The file's row as it was before the update. `failed`: the build, if its own code failed. */
    undoUpdate(id: string, failed?: string) {
      transaction(db, () => {
        db.prepare("UPDATE files SET (build, ran, ran_mark) = (SELECT build, ran, ran_mark FROM updates_begun WHERE id = files.id), failed = coalesce(?, failed) WHERE id = ? AND id IN (SELECT id FROM updates_begun WHERE ended IS NULL)").run(failed ?? null, id);
        this.endUpdate(id);
      });
    },
    updatesUnderWay(): string[] {
      return db.prepare("SELECT id FROM updates_begun WHERE ended IS NULL").all().map((r) => r.id as string);
    },
    updateUnderWay: (id: string): boolean => db.prepare("SELECT 1 FROM updates_begun WHERE id = ? AND ended IS NULL").get(id) !== undefined,
    /** An altod before 0.0.3 noted an update under way in file_updates, and had its copy where the last one's is: those, for settle. */
    oldUnderWay: (): string[] => db.prepare("SELECT id FROM file_updates WHERE done = 0").all().map((r) => r.id as string),
    takeOldUnderWay(id: string) {
      transaction(db, () => {
        db.prepare("INSERT OR REPLACE INTO updates_begun (id, build, ran, ran_mark) SELECT id, build, ran, ran_mark FROM file_updates WHERE id = ?").run(id);
        this.dropCopyNote(id);
      });
    },
    touch,
    /** Takes a file's row away and leaves its folders: past the trigger, which would have them removed. */
    dropFile(id: string) {
      transaction(db, () => {
        db.prepare("DELETE FROM files WHERE id = ?").run(id);
        db.prepare("DELETE FROM file_deletions WHERE id = ?").run(id);
        this.dropUpdates(id);
      });
      pendingEdits.delete(id);
    },
    beginFileDeletion(id: string, did: string): boolean {
      // The trigger records the cleanup in the same transaction that takes the file out of view.
      const remove = () => db.prepare("DELETE FROM files WHERE id = ? AND did = ?").run(id, did).changes !== 0;
      let removed: boolean;
      try {
        removed = remove();
      } catch (e) {
        if (!diskFull(e)) throw e;
        // Deleting is how the owner makes room: once checkpointed, the -wal is written over from its start, not grown.
        db.exec("PRAGMA wal_checkpoint");
        removed = remove();
      }
      if (removed) {
        pendingEdits.delete(id);
        return true;
      }
      return db.prepare("SELECT 1 FROM file_deletions WHERE id = ? AND did = ?").get(id, did) !== undefined;
    },
    pendingFileDeletions(): string[] {
      return db.prepare("SELECT id FROM file_deletions").all().map((r) => r.id as string);
    },
    finishFileDeletion(id: string) {
      // The box may have reported a last edit as it stopped, after the row went away.
      pendingEdits.delete(id);
      db.prepare("DELETE FROM file_deletions WHERE id = ?").run(id);
      this.dropUpdates(id);
    },

    addReports(did: string, at: number, reports: ErrorReport[]) {
      const add = () => {
        const insert = db.prepare("INSERT INTO reports (did, at, code, message, route, count) VALUES (?, ?, ?, ?, ?, ?)");
        for (const r of reports) insert.run(did, at, r.code, r.message, r.route ?? null, r.count);
        db.prepare("DELETE FROM reports WHERE did = ? AND n NOT IN (SELECT n FROM reports WHERE did = ? ORDER BY n DESC LIMIT ?)").run(did, did, REPORTS_PER_APP);
      };
      unsynced(db, () => transaction(db, add));
    },
    reports(did: string): (ErrorReport & { at: number })[] {
      return db
        .prepare("SELECT at, code, message, route, count FROM reports WHERE did = ? ORDER BY n DESC")
        .all(did)
        .map((r) => ({
          at: r.at as number,
          code: r.code as string,
          message: r.message as string,
          count: r.count as number,
          ...(r.route ? { route: r.route as string } : {}),
        }));
    },
  };
}
