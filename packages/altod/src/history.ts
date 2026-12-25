// A file's history on this host: copies of its box's SQLite from before each update of its app and each restore, as the
// cloud keeps them (workers/cloud/history.ts, whose rules the kit carries). The host owns the box's folder, so a copy is
// the database's own files, taken while the box is stopped: files.ts stops it and says when. They are kept in the
// host's folder for the file, which the box can't reach and which goes with the file. The host never opens an app's
// database, so it copies bytes and reads none of them.
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, open, rename, rm, statfs } from "node:fs/promises";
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
/** What a copy leaves free on its disk, which the apps' own saves need: this much, or a tenth of a disk under 10 GB. */
const KEEP_FREE = 1024 ** 3;

/** A copy that would leave too little free disk space isn't made. */
export class NoRoom extends Error {}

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
 * The database's files in a folder, and their bytes together. A box can't make links, but one from before Pinboard
 * refused them may hold one, so only plain files count.
 */
async function filesIn(dir: string): Promise<{ names: string[]; bytes: number }> {
  const names: string[] = [];
  let bytes = 0;
  for (const name of FILES) {
    const file = await lstat(join(dir, name)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT" && name !== BOX_DATABASE) return undefined;
      throw e;
    });
    if (!file) continue;
    if (!file.isFile()) throw new Error(`${name} isn't a plain file.`);
    names.push(name);
    bytes += file.size;
  }
  return { names, bytes };
}

/**
 * Copies files from one folder into another, on disk before it returns. On a filesystem that shares blocks (APFS,
 * Btrfs, XFS), a copy takes no room until one of the two changes.
 */
async function copyFiles(names: string[], from: string, to: string, prefix = "") {
  for (const name of names) {
    await copyFile(join(from, name), join(to, prefix + name), constants.COPYFILE_FICLONE);
    await sync(join(to, prefix + name));
  }
  await sync(to);
}

/** Throws NoRoom where `bytes` more would leave the disk `dir` is on less than KEEP_FREE. */
export async function checkRoom(dir: string, bytes: number): Promise<void> {
  const { bavail, blocks, bsize } = await statfs(dir);
  if (bavail * bsize - bytes < Math.min(KEEP_FREE, (blocks * bsize) / 10)) throw new NoRoom("It would leave too little free disk space.");
}

/**
 * The database's files in a stopped box's folder as they are now, and those of a copy staged beside them (`staged`): each
 * one's own mark, which a rename leaves as it is and any write changes.
 */
export async function marksOf(box: string, staged: boolean): Promise<string[]> {
  const marks: string[] = [];
  for (const name of FILES)
    for (const at of staged ? [name, STAGED + name] : [name]) {
      const file = await lstat(join(box, at)).catch(() => undefined);
      if (file) marks.push(`${name} ${file.ino} ${file.size} ${file.mtimeMs}`);
    }
  return marks;
}

/** Copies a stopped box's database into `dir`; its size. Nothing of a copy that fails stays. `lastRoom`: it may take the room KEEP_FREE leaves. */
export async function takeCopy(box: string, dir: string, lastRoom = false): Promise<number> {
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const { names, bytes } = await filesIn(box);
    if (!lastRoom) await checkRoom(dir, bytes);
    await copyFiles(names, box, dir);
    return bytes;
  } catch (e) {
    await dropCopy(dir).catch(() => {});
    throw e;
  }
}

export const dropCopy = (dir: string) => rm(dir, { recursive: true, force: true });

/**
 * Brings a copy of `bytes` into a stopped box's folder beside its database, which stays as it is: what can fail (a full
 * disk, a copy that lost some of its bytes) fails here.
 */
export async function stageCopy(dir: string, bytes: number, box: string): Promise<void> {
  await clearStaged(box);
  try {
    const files = await filesIn(dir);
    if (files.bytes !== bytes) throw new Error("The copy isn't whole.");
    await copyFiles(files.names, dir, box, STAGED);
  } catch (e) {
    await clearStaged(box).catch(() => {});
    throw e;
  }
}

/** Deletes a copy brought in that isn't going to be put in place. */
export async function clearStaged(box: string): Promise<void> {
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
