import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const SQLITE_BUSY = 5;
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
export const openingFailed = (e: unknown, dir: string) =>
  noRoomToOpen(e, dir)
    ? new Error(
        `${(e as Error).message}: the disk with ${JSON.stringify(dir)} is full. Free some space there, then try again.`,
        { cause: e },
      )
    : e;

const lost = new WeakMap<DatabaseSync, (e: Error) => void>();
/** Hears why `db` was closed (lose). */
export const onLost = (db: DatabaseSync, hear: (e: Error) => void) => void lost.set(db, hear);

/**
 * Closes a database that failed so that what comes next couldn't be kept: in a transaction that can't be ended, later writes
 * seem to go through and none reaches the disk. SQLite undoes what was left when it is next opened. The error says so, without
 * the path: an app may hear it.
 */
function lose(db: DatabaseSync, cause: unknown): Error {
  const name = basename(db.location() ?? "");
  try {
    db.close();
  } catch {
    // Said below all the same.
  }
  const error = new Error(`altod closed ${name}, as a write there failed and the database couldn't go on from it: ${(cause as Error).message}. Check the disk.`, { cause });
  lost.get(db)?.(error);
  return error;
}

/** Undoes the transaction that is open, if one is. */
export function rollBack(db: DatabaseSync): void {
  if (!db.isTransaction) return;
  try {
    db.exec("ROLLBACK");
  } catch (e) {
    if (db.isTransaction) throw lose(db, e);
  }
}

/**
 * Runs `fn`, whose commit to altod.sqlite a power cut may take back: for what is written often and is no loss. Every other commit
 * there is on the disk once it returns (store.ts), as altod answers by it or takes its next step by it.
 */
export function unsynced(db: DatabaseSync, fn: () => void): void {
  db.exec("PRAGMA synchronous = NORMAL");
  try {
    fn();
  } finally {
    // Closed (lose), its own error goes on.
    if (db.isOpen) syncAgain(db);
  }
}

function syncAgain(db: DatabaseSync) {
  try {
    db.exec("PRAGMA synchronous = FULL");
  } catch (e) {
    throw lose(db, e);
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
    rollBack(db);
    throw e;
  }
}
