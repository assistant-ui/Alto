// altod's own records, in one SQLite file beside (never inside) the boxes' folders: who owns this host, the shells
// signed in to it, the builds it keeps, and each LiveWorker file.
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { altodCommand } from "./commands.ts";
import { DBAT_TABLES, keptCopies, type DbatSql, type Deployed, type Login, type Release } from "./kit.ts";

export interface Owner {
  /** The user id LiveWorkers see as `user`: made once, never shown as a name. */
  id: string;
  name: string;
  /** scrypt$<N>$<r>$<p>$<salt>$<hash>, base64url (password.ts). */
  password: string;
}

export interface TokenRow {
  jkt: string;
  clientId: string;
  /** The origin requests with this token must come from (the client_id's). */
  clientOrigin: string;
  created: number;
}

export interface FileRow {
  /** "<Class>-<key>", the id on the host's wire. */
  id: string;
  did: string;
  className: string;
  /** The build the file runs (a bundle hash). */
  build: string;
  /** The build whose onUpgrade last ran, or the first build that ran: null until a box started. */
  ran: string | null;
  /** Names the note in the file's own host.sqlite that says the same (files.ts finishUpgrade): null until there is one. */
  ranMark: string | null;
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

/** A copy of a file's database (history.ts). */
export interface CopyRow {
  id: string;
  file: string;
  at: number;
  /** What it was made before. */
  why: "update" | "restore";
  /** For an update: the build that was about to run. */
  to?: Release;
  /** The build its data last ran on (FileRow.ran). */
  ran: string;
  bytes: number;
}

export interface ReportRow {
  code: string;
  message: string;
  route?: string;
  count: number;
}

/** The most error reports kept per app; the oldest go first. */
const REPORTS_PER_APP = 200;
const SQLITE_BUSY = 5;
const SQLITE_FULL = 13;
const SQLITE_CANTOPEN = 14;
/** What opening a database again gives on a full disk: no room for its -shm. SQLite's own words are "disk I/O error". */
const SQLITE_IOERR_SHMSIZE = 4874;

/** Whether a write failed for want of room on the disk, or in the user's quota there (Node has no code for that one). */
export function diskFull(e: unknown): boolean {
  const { code, errno, errcode } = e as { code?: string; errno?: number; errcode?: number };
  return code === "ENOSPC" || errno === -constants.errno.EDQUOT || errcode === SQLITE_FULL || errcode === SQLITE_IOERR_SHMSIZE;
}

/**
 * Whether opening a database in `dataDir` failed for want of room. When the disk can't take one more file, SQLite can't
 * make the -wal or -shm and says only "unable to open database file", as it does for a folder it may not use: writing a
 * small file here tells them apart. Ask before closing the database, which may free the room it lacked.
 */
export function noRoomToOpen(e: unknown, dataDir: string): boolean {
  if ((e as { errcode?: number }).errcode !== SQLITE_CANTOPEN) return diskFull(e);
  const probe = join(dataDir, `probe-${randomUUID()}`);
  try {
    try {
      writeFileSync(probe, "altod", { flag: "wx", mode: 0o600 });
    } finally {
      rmSync(probe, { force: true });
    }
    return false;
  } catch (refused) {
    return diskFull(refused);
  }
}

/** Why a database in `dir` didn't open: the disk is full, in words of altod's, or the error as it is. */
const openingFailed = (e: unknown, dir: string) =>
  noRoomToOpen(e, dir) ? new Error(`${(e as Error).message}: the disk with ${JSON.stringify(dir)} is full. Free some space there, then try again.`, { cause: e }) : e;

export type Store = ReturnType<typeof openStore>;

export const fileMinute = (at: number) => Math.floor(at / 60_000) * 60_000;

/**
 * The host's database in its data folder. One database file per host: altod opens apposd.sqlite in place if it exists
 * (a folder made before the rename, Dec 2026), else altod.sqlite; it never renames.
 */
export function storePath(dataDir: string): string {
  const old = join(dataDir, OLD_DB);
  return existsSync(old) ? old : join(dataDir, "altod.sqlite");
}
const OLD_DB = "apposd.sqlite";

/**
 * The checks before altod opens the database at `path`: its folder is one this account owns with mode 0700, and the
 * file, if there, a regular one with no symbolic or hard links. Throws why not (`ifMissing` for a missing folder or file).
 */
export function checkPlace(path: string, ifMissing?: Error): void {
  // The folder protects both SQLite's files and the boxes. mkdir's mode only applies to new folders.
  const dataDir = dirname(path);
  const dir = statSync(dataDir, { throwIfNoEntry: false });
  if (!dir && ifMissing) throw ifMissing;
  if (!dir?.isDirectory() || dir.uid !== process.geteuid?.() || (dir.mode & 0o777) !== 0o700) {
    throw new Error(
      `Use a private --data folder you own (mode 0700). If ${JSON.stringify(dataDir)} is your dedicated altod folder, run chmod 700 on it and retry.`,
    );
  }
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file && ifMissing) throw ifMissing;
  if (file && (!file.isFile() || file.nlink !== 1)) {
    throw new Error(`Keep ${JSON.stringify(path)} as a regular file inside the private --data folder, without symbolic or hard links.`);
  }
}

/**
 * Runs `fn` in a transaction: all of what it writes, or nothing. SQLite may have rolled it back itself (a full disk): the
 * error is then that one, not a second rollback's.
 */
export function transaction(db: DatabaseSync, fn: () => void, begin: "BEGIN" | "BEGIN IMMEDIATE" = "BEGIN"): void {
  db.exec(begin);
  try {
    fn();
    db.exec("COMMIT");
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
}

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
 * (`serving`) doesn't, once it is open: DatabaseSync would hold up every request.
 */
export function openStore(path: string, ifMissing?: Error, serving = false) {
  checkPlace(path, ifMissing);
  const dir = dirname(path);
  const present = (name: string) => lstatSync(join(dir, name), { throwIfNoEntry: false });
  // An empty apposd.sqlite can hide an owner in altod.sqlite: no command picks one (even opening it for setup writes a
  // schema), and each says how to recover (README, "Keep the host's database").
  if (present(OLD_DB) && present("altod.sqlite")) {
    throw new Error(
      `${JSON.stringify(dir)} holds both apposd.sqlite and altod.sqlite, so altod can't tell which is this host. Stop all hosts and back up the folder, keeping both files. Then, in a copy of the whole folder, move out the database you don't want with its -wal, -shm and -journal files. For a new host, pass --data with an empty folder. To check the copy: ${altodCommand("devices", "<copy>")}`,
    );
  }
  let db: DatabaseSync;
  try {
    const at = pathToFileURL(path);
    if (ifMissing || basename(path) === OLD_DB) at.searchParams.set("mode", "rw");
    db = new DatabaseSync(at, { timeout: 1_000 });
  } catch (e) {
    if (ifMissing && !existsSync(path)) throw ifMissing;
    throw openingFailed(e, dir);
  }
  try {
    const store = initializeStore(db);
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
const MIGRATIONS: string[] = ["ALTER TABLE files ADD COLUMN ran_mark TEXT"];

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

/** The owner's password hash, in a statement that makes a sign-in only while it is the one that was typed. */
const OWNER_PASSWORD = "(SELECT json_extract(v, '$.password') FROM meta WHERE k = 'owner')";

function initializeStore(db: DatabaseSync) {
  try {
    db.exec("PRAGMA journal_mode = WAL");
  } catch (e) {
    // Switching to WAL can fail without waiting if both initializers hold read locks. Wait for the
    // other writer with BEGIN IMMEDIATE, then retry the switch outside the transaction.
    if ((e as { errcode?: number }).errcode !== SQLITE_BUSY) throw e;
    db.exec("BEGIN IMMEDIATE; COMMIT; PRAGMA journal_mode = WAL");
  }
  db.exec(`
    PRAGMA synchronous = NORMAL;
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
    CREATE TABLE IF NOT EXISTS copies (id TEXT PRIMARY KEY, file TEXT NOT NULL, at INTEGER NOT NULL, why TEXT NOT NULL, to_release TEXT, ran TEXT NOT NULL, bytes INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS copies_file ON copies (file, at);
    CREATE TABLE IF NOT EXISTS file_history (file TEXT PRIMARY KEY, kept_ran TEXT);
    CREATE TABLE IF NOT EXISTS restores (file TEXT PRIMARY KEY, copy TEXT NOT NULL, undo TEXT NOT NULL, marks TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS forget_restore AFTER DELETE ON files BEGIN
      DELETE FROM restores WHERE file = OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS forget_file_history AFTER DELETE ON files BEGIN
      DELETE FROM copies WHERE file = OLD.id;
      DELETE FROM file_history WHERE file = OLD.id;
    END;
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
    build: r.build as string,
    ran: (r.ran as string | null) ?? null,
    ranMark: (r.ran_mark as string | null) ?? null,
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

  const copyOf = (r: Row): CopyRow => ({
    id: r.id as string,
    file: r.file as string,
    at: r.at as number,
    why: r.why as CopyRow["why"],
    ...(r.to_release ? { to: JSON.parse(r.to_release as string) as Release } : {}),
    ran: r.ran as string,
    bytes: r.bytes as number,
  });
  const copies = (file: string) => db.prepare("SELECT * FROM copies WHERE file = ? ORDER BY at DESC, rowid DESC").all(file).map(copyOf);
  const addCopy = (c: CopyRow) => {
    db.prepare("INSERT INTO copies (id, file, at, why, to_release, ran, bytes) VALUES (?, ?, ?, ?, ?, ?, ?)").run(c.id, c.file, c.at, c.why, c.to ? JSON.stringify(c.to) : null, c.ran, c.bytes);
  };
  const history = (file: string) => {
    const kept = db.prepare("SELECT kept_ran FROM file_history WHERE file = ?").get(file);
    const r = db.prepare("SELECT copy, undo, marks FROM restores WHERE file = ?").get(file);
    return {
      restoring: r && { copy: r.copy as string, undo: r.undo as string, marks: JSON.parse(r.marks as string) as string[] },
      keptRan: (kept?.kept_ran as string | null | undefined) ?? null,
    };
  };

  /** What an agent's sign-in keeps under `k`, or undefined once `password` isn't the owner's hash. */
  const agentRecord = <T>(password: string, k: string): T | undefined => {
    const r = db.prepare(`SELECT v FROM meta WHERE k = ? AND ${OWNER_PASSWORD} = ?`).get(k, password);
    return r ? (JSON.parse(r.v as string) as T) : undefined;
  };

  return {
    close: () => db.close(),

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

    /** The owner's sign-ins on the host's own pages: a session's secret's hash, and when it began and ends. */
    session(id: string): { secret: string; created: number; expires: number } | undefined {
      const r = db.prepare("SELECT secret, created, expires FROM sessions WHERE id = ?").get(id);
      return r ? { secret: r.secret as string, created: r.created as number, expires: r.expires as number } : undefined;
    },
    /**
     * A sign-in made with the password whose hash is `password`; false, and none made, once that isn't the owner's: `altod
     * passwd` runs in another process, and may have changed it since it was checked.
     */
    addSession(password: string, id: string, secret: string, created: number, expires: number): boolean {
      db.prepare("DELETE FROM sessions WHERE expires <= ?").run(created);
      return db.prepare(`INSERT INTO sessions (id, secret, created, expires) SELECT ?, ?, ?, ? WHERE ${OWNER_PASSWORD} = ?`).run(id, secret, created, expires, password).changes === 1;
    },
    renewSession(id: string, expires: number) {
      db.prepare("UPDATE sessions SET expires = ? WHERE id = ?").run(expires, id);
    },
    endSession(id: string) {
      db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    },
    /** Whether a shell on `origin` is signed in over alto-host/v1: the owner approved it with their password. */
    shellSignedIn(origin: string): boolean {
      return db.prepare("SELECT 1 FROM tokens WHERE client_origin = ? LIMIT 1").get(origin) !== undefined;
    },
    /** The origins of the shells signed in over alto-host/v1, sorted. */
    shellOrigins(): string[] {
      return db
        .prepare("SELECT DISTINCT client_origin FROM tokens ORDER BY client_origin")
        .all()
        .map((r) => r.client_origin as string);
    },

    owner(): Owner | undefined {
      const r = db.prepare("SELECT v FROM meta WHERE k = 'owner'").get();
      return r ? (JSON.parse(r.v as string) as Owner) : undefined;
    },
    createOwner(owner: Owner): boolean {
      const { changes } = db
        .prepare("INSERT INTO meta (k, v) VALUES ('owner', ?) ON CONFLICT (k) DO NOTHING")
        .run(JSON.stringify(owner));
      return changes === 1;
    },
    /**
     * The owner with a new password. Every shell and every agent is signed out with it, and every sign-in on the host's
     * pages and every app token's cookie ends: all of it, or nothing changes.
     */
    changePassword(owner: Owner) {
      const write = () => {
        db.prepare("UPDATE meta SET v = ? WHERE k = 'owner'").run(JSON.stringify(owner));
        db.exec("DELETE FROM tokens; DELETE FROM sessions; DELETE FROM brokers; DELETE FROM families; DELETE FROM spent; DELETE FROM shells");
        db.exec("DELETE FROM meta WHERE k IN ('auth:logins', 'auth:devices')");
      };
      transaction(db, write, "BEGIN IMMEDIATE");
    },

    token(hash: string): TokenRow | undefined {
      const r = db.prepare("SELECT jkt, client_id, client_origin, created FROM tokens WHERE hash = ?").get(hash);
      return r ? { jkt: r.jkt as string, clientId: r.client_id as string, clientOrigin: r.client_origin as string, created: r.created as number } : undefined;
    },
    /** A shell's token, approved with the password whose hash is `password`; false, and none made, once that isn't the owner's (addSession). */
    addToken(password: string, hash: string, row: TokenRow): boolean {
      return (
        db
          .prepare(`INSERT INTO tokens (hash, jkt, client_id, client_origin, created) SELECT ?, ?, ?, ?, ? WHERE ${OWNER_PASSWORD} = ?`)
          .run(hash, row.jkt, row.clientId, row.clientOrigin, row.created, password).changes === 1
      );
    },
    usedToken(hash: string, at: number) {
      db.prepare("UPDATE tokens SET used = ? WHERE hash = ?").run(at, hash);
    },
    /**
     * Signs one shell out, and with it every sign-in on the host's own pages and every app token's cookie: a sign-in
     * there isn't tied to a device, so this is the only way a lost laptop's apps stop getting tokens. Other devices
     * keep their place; their apps ask for the password once more. The shell's approval for app tokens ends with
     * its last device.
     */
    revokeToken(hash: string): boolean {
      const row = db.prepare("SELECT client_origin FROM tokens WHERE hash = ?").get(hash);
      if (!row) return false;
      const origin = row.client_origin as string;
      transaction(db, () => {
        db.prepare("DELETE FROM tokens WHERE hash = ?").run(hash);
        db.exec("DELETE FROM sessions; DELETE FROM brokers; DELETE FROM families; DELETE FROM spent");
        if (!db.prepare("SELECT 1 FROM tokens WHERE client_origin = ? LIMIT 1").get(origin)) {
          db.prepare("DELETE FROM shells WHERE origin = ?").run(origin);
        }
      });
      return true;
    },
    /** Every sign-in: its hash (whose start names it to the owner), whom it's for, and when it was made and last used. */
    tokens(): { hash: string; clientId: string; created: number; used: number | null }[] {
      return (db.prepare("SELECT hash, client_id, created, used FROM tokens ORDER BY created").all() as Record<string, unknown>[]).map((r) => ({
        hash: r.hash as string,
        clientId: r.client_id as string,
        created: r.created as number,
        used: (r.used as number | null) ?? null,
      }));
    },

    /**
     * The records of the kit's sign-in for agents (agents.ts), `auth:` keys in meta: read and written only while the
     * owner's password is the one whose hash is `password`, so one made for an old password can't write back what
     * changePassword ended.
     */
    agentRecord,
    /**
     * Keeps `v` there. An entry of it that is in `known`, read before, and has gone since stays gone: `altod revoke`
     * runs in another process, and may end a login between the sign-in's read and this write.
     */
    keepAgentRecord(password: string, k: string, v: Record<string, unknown>, known: ReadonlySet<string>) {
      const write = () => {
        const now = agentRecord<Record<string, unknown>>(password, k) ?? {};
        const kept = Object.fromEntries(Object.entries(v).filter(([id]) => id in now || !known.has(id)));
        db.prepare(`INSERT INTO meta (k, v) SELECT ?, ? WHERE ${OWNER_PASSWORD} = ? ON CONFLICT (k) DO UPDATE SET v = excluded.v`).run(k, JSON.stringify(kept), password);
      };
      transaction(db, write, "BEGIN IMMEDIATE");
    },
    /** The agents signed in at `now`, oldest first, each with its refresh token's hash. */
    logins(now: number): (Login & { refresh: string })[] {
      const r = db.prepare("SELECT v FROM meta WHERE k = 'auth:logins'").get();
      const all = r ? Object.values(JSON.parse(r.v as string) as Record<string, Login & { refresh: string }>) : [];
      return all.filter((l) => l.expiresAt > now).sort((a, b) => a.at - b.at);
    },
    /** Signs one agent out, and so ends every token made from its login. */
    endLogin(id: string): boolean {
      return db.prepare("UPDATE meta SET v = json_remove(v, ?1) WHERE k = 'auth:logins' AND json_type(v, ?1) IS NOT NULL").run(`$."${id}"`).changes === 1;
    },

    /** The build of `did` kept last. */
    newestBuild(did: string): BuildRow | undefined {
      const r = db.prepare("SELECT * FROM builds WHERE did = ? ORDER BY kept DESC LIMIT 1").get(did);
      return r ? buildOf(r) : undefined;
    },
    build(hash: string): BuildRow | undefined {
      const r = db.prepare("SELECT * FROM builds WHERE hash = ?").get(hash);
      return r ? buildOf(r) : undefined;
    },
    keepBuild(row: BuildRow) {
      db.prepare("INSERT INTO builds (hash, did, record, kept) VALUES (?, ?, ?, ?) ON CONFLICT (hash) DO NOTHING").run(
        row.hash,
        row.did,
        JSON.stringify(row.record),
        row.kept,
      );
    },

    file(id: string): FileRow | undefined {
      const r = db.prepare("SELECT * FROM files WHERE id = ?").get(id);
      return r ? fileOf(r) : undefined;
    },
    files(did?: string): FileRow[] {
      const rows =
        did === undefined
          ? db.prepare("SELECT * FROM files ORDER BY created").all()
          : db.prepare("SELECT * FROM files WHERE did = ? ORDER BY created").all(did);
      return rows.map(fileOf);
    },
    homeFile(did: string): FileRow | undefined {
      const r = db.prepare("SELECT * FROM files WHERE did = ? AND home = 1").get(did);
      return r ? fileOf(r) : undefined;
    },
    addFile(row: FileRow) {
      db.prepare("INSERT INTO files (id, did, class, build, ran, home, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
        row.id,
        row.did,
        row.className,
        row.build,
        row.ran,
        row.home ? 1 : 0,
        row.created,
        row.updated,
      );
    },
    /** Leaves `updated` alone: a new build isn't a change to the file, and what its onUpgrade writes is seen as one (files.ts). */
    setBuild(id: string, build: string) {
      db.prepare("UPDATE files SET build = ? WHERE id = ?").run(build, id);
    },
    setRan(id: string, ran: string, mark: string) {
      db.prepare("UPDATE files SET ran = ?, ran_mark = ? WHERE id = ?").run(ran, mark, id);
    },
    touch(id: string, at: number) {
      // The shell lists whole minutes. The first commit in a newer minute must survive a restart.
      db.prepare("UPDATE files SET updated = ? WHERE id = ? AND updated < ?").run(at, id, fileMinute(at));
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
      if (removed) return true;
      return db.prepare("SELECT 1 FROM file_deletions WHERE id = ? AND did = ?").get(id, did) !== undefined;
    },
    pendingFileDeletions(): string[] {
      return db.prepare("SELECT id FROM file_deletions").all().map((r) => r.id as string);
    },
    finishFileDeletion(id: string) {
      db.prepare("DELETE FROM file_deletions WHERE id = ?").run(id);
    },

    /** A file's copies, newest first (history.ts). */
    copies,
    addCopy,
    /** Takes the copies past what a file keeps off its list (`file`, or every one's), and answers them: their folders go next. */
    dropCopies(now: number, file?: string): CopyRow[] {
      const files = file !== undefined ? [file] : db.prepare("SELECT DISTINCT file FROM copies").all().map((r) => r.file as string);
      const gone = files.flatMap((f) => {
        const all = copies(f);
        const { restoring } = history(f);
        const kept = new Set(keptCopies(all, now, restoring ? [restoring.copy, restoring.undo] : []));
        return all.filter((c) => !kept.has(c));
      });
      for (const c of gone) db.prepare("DELETE FROM copies WHERE id = ?").run(c.id);
      return gone;
    },
    /** `restoring`: the copy a restore under way is putting back, the one of the file as it was before, and the marks of the files either leaves in the box's folder (history.ts marksOf). `keptRan`: the build that ran on the data, once that data is kept in a copy. */
    history,
    setKeptRan(file: string, ran: string) {
      db.prepare("INSERT INTO file_history (file, kept_ran) VALUES (?, ?) ON CONFLICT (file) DO UPDATE SET kept_ran = excluded.kept_ran").run(file, ran);
    },
    /**
     * A new Undo copy goes on the list with the restore, so an interruption can't leave one copy per retry.
     * A restore already on record names its Undo copy by id.
     * The file's `ran` is the copy's from here too: should an altod that knows no restores open it half way, older data
     * has its onUpgrade run, and newer data at worst once more.
     */
    beginRestore(file: string, copy: string, undo: string | CopyRow, marks: string[]) {
      db.exec("BEGIN");
      try {
        const known = db
          .prepare("INSERT INTO restores (file, copy, undo, marks) SELECT file, id, ?, ? FROM copies WHERE file = ? AND id = ? ON CONFLICT (file) DO UPDATE SET copy = excluded.copy, undo = excluded.undo, marks = excluded.marks")
          .run(typeof undo === "string" ? undo : undo.id, JSON.stringify(marks), file, copy).changes === 1;
        if (!known) throw new Error("That copy isn't kept any more.");
        if (typeof undo !== "string") addCopy(undo);
        db.prepare("UPDATE files SET ran = (SELECT ran FROM copies WHERE id = ?) WHERE id = ?").run(copy, file);
        db.exec("COMMIT");
      } catch (e) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw e;
      }
    },
    /** The file's data is the copy's: the next box runs onUpgrade from the build that data last ran on, if that isn't the file's. */
    finishRestore(c: CopyRow, at: number) {
      db.exec("BEGIN");
      try {
        db.prepare("UPDATE files SET ran = ?, updated = ? WHERE id = ?").run(c.ran, at, c.file);
        // Data on its way to a newer build is kept as it is already, in the copy it came from.
        db.prepare("INSERT INTO file_history (file, kept_ran) VALUES (?1, (SELECT ran FROM files WHERE id = ?1 AND ran <> build)) ON CONFLICT (file) DO UPDATE SET kept_ran = excluded.kept_ran").run(c.file);
        db.prepare("DELETE FROM restores WHERE file = ?").run(c.file);
        db.exec("COMMIT");
      } catch (e) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw e;
      }
    },

    addReports(did: string, at: number, reports: ReportRow[]) {
      transaction(db, () => {
        const insert = db.prepare("INSERT INTO reports (did, at, code, message, route, count) VALUES (?, ?, ?, ?, ?, ?)");
        for (const r of reports) insert.run(did, at, r.code, r.message, r.route ?? null, r.count);
        db.prepare("DELETE FROM reports WHERE did = ? AND n NOT IN (SELECT n FROM reports WHERE did = ? ORDER BY n DESC LIMIT ?)").run(did, did, REPORTS_PER_APP);
      });
    },
    reports(did: string): (ReportRow & { at: number })[] {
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
