// Puts files on the disk itself, so that a power cut can't take them back. Node's sync is F_FULLFSYNC on a Mac, which also
// empties the drive's cache: fsync alone, all that SQLite does there unless told (PRAGMA fullfsync), leaves the data in it.
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";

/** Mac: one waits about 5 ms, and four at once as long as one. */
const AT_ONCE = 4;

/** A file's bytes, or the names in a folder. On a Mac also all else the drive's cache holds by now. */
export async function flush(path: string): Promise<void> {
  const file = await open(path, "r");
  try {
    await file.sync();
  } catch (e) {
    // Some network disks sync no folders.
    const { code } = e as NodeJS.ErrnoException;
    if ((code !== "EINVAL" && code !== "ENOTSUP") || !(await file.stat()).isDirectory()) throw e;
  } finally {
    await file.close();
  }
}

/** A folder with all that is in it. */
export async function flushAll(folder: string): Promise<void> {
  const inside = await readdir(folder, { withFileTypes: true, recursive: true });
  const paths = [folder, ...inside.filter((e) => e.isFile() || e.isDirectory()).map((e) => join(e.parentPath, e.name))].values();
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (const path of paths) await flush(path);
    }),
  );
}
