// A file's history on this host: copies of its box's SQLite from before each update of its app and each restore, as the
// cloud keeps them (workers/cloud/history.ts, whose rules the kit carries). The host owns the box's folder, so a copy is
// the database's own files, taken while the box is stopped: files.ts stops it and says when. They are kept in the
// host's folder for the file, which the box can't reach and which goes with the file. The host never opens an app's
// database, so it copies bytes and reads none of them.
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";

/** The LiveWorker's storage in its box's folder (the kit's box-entry.ts DATABASE). */
export const BOX_DATABASE = "liveworker.sqlite";
/**
 * What SQLite may leave beside it when a box is killed: commits not in it yet (an app that turned WAL on), or how to
 * roll a half-made one back. Without them the database alone may be damaged.
 */
const SIDECARS = ["-wal", "-journal"];
const FILES = [BOX_DATABASE, ...SIDECARS.map((s) => BOX_DATABASE + s)];
/** SQLite's index of the -wal, which it makes again from that; one of another database's would mislead it. */
const SHARED_MEMORY = `${BOX_DATABASE}-shm`;
/** A copy on its way back into the box's folder, until it is whole there. */
const STAGED = ".restore-";

/** The folder one copy of a file is kept in. `own`: the host's folder for the file. */
export const copyDir = (own: string, id: string) => join(own, "copies", id);

async function sync(path: string) {
  const f = await open(path, "r");
  try {
    await f.sync();
  } finally {
    await f.close();
  }
}

/**
 * Copies the database's files from one folder into another, on disk before it returns; the bytes they take. On a
 * filesystem that shares blocks (APFS, Btrfs, XFS), a copy takes no room until one of the two changes. A box can't make
 * links, but one from before Pinboard refused them may hold one, so only plain files are copied.
 */
async function copyFiles(from: string, to: string, prefix = ""): Promise<number> {
  let bytes = 0;
  for (const name of FILES) {
    const file = await lstat(join(from, name)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT" && name !== BOX_DATABASE) return undefined;
      throw e;
    });
    if (!file) continue;
    if (!file.isFile()) throw new Error(`${name} isn't a plain file.`);
    await copyFile(join(from, name), join(to, prefix + name), constants.COPYFILE_FICLONE);
    await sync(join(to, prefix + name));
    bytes += file.size;
  }
  await sync(to);
  return bytes;
}

/** Copies a stopped box's database into `dir`; its size. Nothing of a copy that fails stays. */
export async function takeCopy(box: string, dir: string): Promise<number> {
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return await copyFiles(box, dir);
  } catch (e) {
    await dropCopy(dir).catch(() => {});
    throw e;
  }
}

export const dropCopy = (dir: string) => rm(dir, { recursive: true, force: true });

/** Brings a copy into a stopped box's folder beside its database, which stays as it is: what can fail (a full disk) fails here. */
export async function stageCopy(dir: string, box: string): Promise<void> {
  await clearStaged(box);
  try {
    await copyFiles(dir, box, STAGED);
  } catch (e) {
    await clearStaged(box).catch(() => {});
    throw e;
  }
}

async function clearStaged(box: string) {
  for (const name of FILES) await rm(join(box, STAGED + name), { force: true });
}

/**
 * Puts the staged copy in the database's place. Several files change, so the caller records the restore first and, cut
 * off between them, stages and swaps again before a box starts.
 */
export async function swapStaged(box: string): Promise<void> {
  for (const name of [SHARED_MEMORY, ...SIDECARS.map((s) => BOX_DATABASE + s)]) await rm(join(box, name), { force: true });
  for (const name of FILES)
    await rename(join(box, STAGED + name), join(box, name)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT" || name === BOX_DATABASE) throw e;
    });
  await sync(box);
}
