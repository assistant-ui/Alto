import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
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

/**
 * Runs `fn`, whose commit to altod.sqlite is on the disk once it returns: what altod promises to keep, or what the next step
 * relies on. Any other commit there (WAL, synchronous = NORMAL) is in the system's memory for a while, and a power cut takes
 * it back. In a transaction it does nothing more: that one's commit decides.
 */
export function durably<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec("PRAGMA synchronous = FULL");
  try {
    return fn();
  } finally {
    db.exec("PRAGMA synchronous = NORMAL");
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
