// altod's own records, in one SQLite file beside (never inside) the boxes' folders: who owns this host, the shells
// signed in to it, the builds it keeps, and each LiveWorker file.
import { randomUUID } from "node:crypto";
import { constants as fsConstants, closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { constants } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { altodCommand } from "./commands.ts";
import { DBAT_TABLES, type DbatSql, type Deployed, type Login } from "./kit.ts";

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

/** The smallest SQLite page. On Unix, SQLite treats even a one-byte file as a new database. */
export const MIN_PAGE_BYTES = 512;

/**
 * The start of a database's header, read without SQLite; undefined for a file too short to have one. Never of one this
 * process has open in SQLite: closing the file here would drop the locks SQLite holds on it. An app may have put
 * something else in its database's place; opening a pipe would wait for ever.
 */
export function headerOf(path: string): Buffer | undefined {
  const fd = openSync(path, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) return;
    const header = Buffer.alloc(28);
    if (readSync(fd, header, 0, header.length, 0) === header.length) return header;
  } finally {
    closeSync(fd);
  }
}

function pageSizeOf(path: string): number | undefined {
  // SQLite stores 65536 as 1 in the two bytes at offset 16.
  const stored = headerOf(path)?.readUInt16BE(16);
  return stored === 1 ? 65536 : stored;
}

/**
 * Whether the database at `path` ends partway through a page that is lost: it reads as zeroes, not as an error. SQLite
 * has two ways to bring such a page back. It rolls a -journal back at the first read, so look again after one. A -wal
 * keeps the page until it is checkpointed. Look before SQLite opens the file: closing checkpoints too, which would fill
 * lost pages with zeroes up to a whole one, and nothing would tell the damage any more. Only for altod's own databases:
 * it reads the -wal whole, at once. A box's app writes its own: boxEndsShort.
 */
function endsShort(path: string, pageSize = pageSizeOf(path)): boolean {
  const first = pageSize && shortPage(path, pageSize);
  if (!first) return false;
  const wal = existsSync(`${path}-wal`) ? readFileSync(`${path}-wal`) : Buffer.alloc(0);
  const pages = walPages(pageSize!, wal.subarray(0, WAL_HEADER));
  pages?.add(wal.subarray(WAL_HEADER));
  return !pages?.holdFrom(first);
}

/**
 * endsShort for a box's database. Its app can write anything there, so altod reads the -wal in pieces, lets its other
 * work go on between them, and throws WalTooBig past `most` bytes. Its size alone says little: SQLite writes a -wal over
 * from its start and leaves the rest.
 */
export async function boxEndsShort(path: string, most: number): Promise<boolean> {
  const pageSize = pageSizeOf(path);
  // 512 to 65536, a power of two; anything else is no database.
  if (!pageSize || pageSize < MIN_PAGE_BYTES || pageSize & (pageSize - 1)) return true;
  const first = shortPage(path, pageSize);
  if (!first) return false;
  // Neither a link out of the box's folder nor a pipe that never answers.
  const wal = await open(`${path}-wal`, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK).catch((e: NodeJS.ErrnoException) => {
    // None, a link, a socket. Any other error says nothing about the database.
    if (["ENOENT", "ELOOP", "ENXIO"].includes(e.code ?? "")) return undefined;
    throw e;
  });
  if (!wal) return true;
  try {
    const stat = await wal.stat();
    if (!stat.isFile()) return true;
    const header = Buffer.alloc(WAL_HEADER);
    await wal.read(header, 0, WAL_HEADER, 0);
    const pages = walPages(pageSize, header);
    const piece = Buffer.alloc(Math.ceil(WAL_PIECE / (WAL_FRAME + pageSize)) * (WAL_FRAME + pageSize));
    for (let at = WAL_HEADER; pages && at < stat.size; at += piece.length) {
      if (at > most) throw new WalTooBig();
      const { bytesRead } = await wal.read(piece, 0, piece.length, at);
      if (!pages.add(piece.subarray(0, bytesRead))) break;
    }
    return !pages?.holdFrom(first);
  } finally {
    await wal.close();
  }
}

/** A box's -wal is bigger than altod reads. */
export class WalTooBig extends Error {}

/** The page a database ends partway through, counted from 1; undefined when it ends with a whole one. */
function shortPage(path: string, pageSize: number): number | undefined {
  const { size } = statSync(path);
  return size % pageSize ? Math.floor(size / pageSize) + 1 : undefined;
}

const WAL_HEADER = 32;
/** What comes before each page in a -wal. */
const WAL_FRAME = 24;
/** How much of a box's -wal altod checks in one go: a few milliseconds' work. */
const WAL_PIECE = 1024 * 1024;

/**
 * The pages a -wal's commits hold, read as SQLite recovers it (https://sqlite.org/walformat.html): its frames, up to
 * the last commit before one that isn't whole. undefined for a header that isn't one of a database with this page size.
 */
function walPages(pageSize: number, header: Buffer) {
  if (header.length < WAL_HEADER || header.readUInt32BE(8) !== pageSize) return;
  // The last bit of its first number says how the numbers its checksums add up are stored.
  const bigEndian = header.readUInt32BE(0) & 1;
  let [a, b] = [0, 0];
  const sum = (from: Buffer) => {
    for (let i = 0; i < from.length; i += 8) {
      a = (a + (bigEndian ? from.readUInt32BE(i) : from.readUInt32LE(i)) + b) >>> 0;
      b = (b + (bigEndian ? from.readUInt32BE(i + 4) : from.readUInt32LE(i + 4)) + a) >>> 0;
    }
  };
  const holds = (from: Buffer, at: number) => from.readUInt32BE(at) === a && from.readUInt32BE(at + 4) === b;
  sum(header.subarray(0, 24));
  if (!holds(header, 24)) return;
  const salts = header.subarray(16, 24);
  /** Each page's first frame, counted from 1. */
  const pages = new Map<number, number>();
  let frames = 0;
  let committed = 0;
  let last = 0;
  return {
    /** Takes the next frames; false once one isn't whole, as nothing after it counts. */
    add(piece: Buffer): boolean {
      const size = WAL_FRAME + pageSize;
      for (let at = 0; at < piece.length; at += size) {
        const frame = piece.subarray(at, at + size);
        // The -wal is written over from its start: a frame with other salts is from before.
        if (frame.length < size || !frame.subarray(8, 16).equals(salts)) return false;
        sum(frame.subarray(0, 8));
        sum(frame.subarray(WAL_FRAME));
        if (!holds(frame, 16)) return false;
        frames += 1;
        const page = frame.readUInt32BE(0);
        if (!pages.has(page)) pages.set(page, frames);
        // A commit's last frame says how many pages the database has with it.
        const total = frame.readUInt32BE(4);
        if (total) [last, committed] = [total, frames];
      }
      return true;
    },
    /** Whether they hold each of the database's pages from `first` on. */
    holdFrom(first: number): boolean {
      // SQLite never writes the page at 1 GiB, where its locks are.
      for (let page = first; page <= last; page++) if (!(pages.get(page)! <= committed) && page !== 2 ** 30 / pageSize + 1) return false;
      return last > 0;
    },
  };
}

/**
 * Whether SQLite may yet repair the database at `path` from a -journal, so its length counts only after a read. Beside a
 * -wal with something in it the journal is a leftover: that database is looked at before it opens (endsShort).
 */
export const rollsBack = (path: string): boolean => existsSync(`${path}-journal`) && !statSync(`${path}-wal`, { throwIfNoEntry: false })?.size;

/** Refuses a database that ends short (endsShort). `db`: it is open there, and its first read rolls a -journal back. */
export function checkPages(path: string, db?: DatabaseSync): void {
  const opened = db?.prepare("SELECT page_size FROM pragma_page_size, pragma_schema_version").get();
  if (endsShort(path, opened?.page_size as number | undefined))
    throw new Error(
      `${JSON.stringify(path)} ends partway through a page. Stop altod and restore from a backup (README, "Attachment storage and backups").`,
    );
}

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
  const old = present(OLD_DB);
  const current = present("altod.sqlite");
  if (old && current) {
    throw new Error(
      `${JSON.stringify(dir)} holds both apposd.sqlite and altod.sqlite, so altod can't tell which is this host. Stop all hosts and back up the folder, keeping both files. Then, in a copy of the whole folder, move out the database you don't want with its -wal, -shm and -journal files. For a new host, pass --data with an empty folder. To check the copy: ${altodCommand("devices", "<copy>")}`,
    );
  }
  // Two init commands can both start with no database. One can see the other's first, empty file.
  const creating = !ifMissing && basename(path) !== OLD_DB;
  const existing = old ?? current;
  if (existing && existing.size < MIN_PAGE_BYTES && !(creating && existing.size === 0))
    throw new Error(
      `${JSON.stringify(path)} is too short to be a database. Stop altod and restore the whole data folder from a backup. For a new host, pass --data with an empty folder.`,
    );
  if (existing && !rollsBack(path)) checkPages(path);
  let db: DatabaseSync;
  try {
    const at = pathToFileURL(path);
    if (!creating) at.searchParams.set("mode", "rw");
    db = new DatabaseSync(at, { timeout: 1_000 });
  } catch (e) {
    if (ifMissing && !existsSync(path)) throw ifMissing;
    throw openingFailed(e, dir);
  }
  try {
    checkPages(path, db);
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
