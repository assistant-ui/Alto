import { on } from "node:events";
import { lstatSync, statSync, watch } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { NEW_DB_BYTES } from "./sqlite-pages.ts";

export function checkDataLink(folder: string) {
  const target = statSync(folder, { throwIfNoEntry: false });
  // A trailing / or /. makes even lstat follow the link.
  const link = folder.replace(/(?:\/\.?)+$/, "");
  if (!target && lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(
      `The link ${JSON.stringify(folder)} points to a missing folder. Restore its target or pass --data to use another folder.`,
    );
  }
  return target;
}

/**
 * XDG ignores a relative XDG_DATA_HOME on Linux. One data folder per host, used in place and never renamed: altod's,
 * else an older host's apposd folder where it has a database. An empty altod folder mustn't hide that host.
 */
export const defaultData = () => {
  const xdg = process.env.XDG_DATA_HOME;
  const base = process.platform === "darwin" ? join(homedir(), "Library", "Application Support") : xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "share");
  const dir = join(base, "altod");
  const old = join(base, OLD_DATA_NAME);
  const hasDatabase = (folder: string) => [OLD_DB, CURRENT_DB].some((name) => databaseExists(join(folder, name)));
  if (hasDatabase(dir)) return dir;
  checkDataLink(dir);
  return checkDataLink(old)?.isDirectory() && hasDatabase(old) ? old : dir;
};
/** The data folder's name before the rename to altod (Dec 2026). */
const OLD_DATA_NAME = "apposd";

/** Count even a dangling link so checkPlace can refuse it by name. */
export function databaseExists(db: string) {
  try {
    return lstatSync(db, { throwIfNoEntry: false }) !== undefined;
  } catch (e) {
    throw new Error(
      `Cannot check ${JSON.stringify(db)}. Use a private --data folder you own (mode 0700).`,
      { cause: e },
    );
  }
}

/**
 * The host's database in its data folder. One database file per host: altod opens apposd.sqlite in place if it exists
 * (a folder made before the rename, Dec 2026), else altod.sqlite; it never renames.
 */
export function storePath(dataDir: string): string {
  const old = join(dataDir, OLD_DB);
  return databaseExists(old) ? old : join(dataDir, CURRENT_DB);
}
export const OLD_DB = "apposd.sqlite";
export const CURRENT_DB = "altod.sqlite";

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

/** A database that openStore may take for a new one: another init made it and hasn't written its first page yet. */
export const justMade = (path: string, size: number | undefined) =>
  basename(path) !== OLD_DB && size !== undefined && size <= NEW_DB_BYTES;

/** Gives another init the same second to write its first page that openStore gives a writer. */
export async function waitForCreation(path: string) {
  const starting = () => justMade(path, lstatSync(path, { throwIfNoEntry: false })?.size);
  if (!starting()) return;
  checkPlace(path);
  const watcher = watch(path, { signal: AbortSignal.timeout(1_000) });
  try {
    const changes = on(watcher, "change", { close: ["close"] });
    while (starting()) {
      if ((await changes.next()).done) break;
    }
  } finally {
    watcher.close();
  }
}
