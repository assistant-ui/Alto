// Blob objects as plain files: the object store of a host that keeps its data on its own disk (a Mac).
// One folder per LiveWorker; the host picks it (under its data directory, beside the LiveWorker's SQLite file).
// Node only: the host kit exports it; the cloud never loads it.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { BlobObjects } from "../cloud/blobs";

export function fileBlobObjects(dir: string): BlobObjects {
  const root = resolve(dir);
  // Names are "<key>/<part>" with keys the Blobs class has already checked; this only makes sure nothing leaves the folder.
  const at = (name: string) => {
    const p = resolve(root, name);
    if (p !== root && !p.startsWith(root + sep)) throw new Error("A blob's name stays inside its folder.");
    return p;
  };
  return {
    async put(name, bytes) {
      const file = at(name);
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      // Whole or not at all: written beside, then moved into place.
      const tmp = join(dirname(file), `.${Math.random().toString(36).slice(2)}.tmp`);
      await writeFile(tmp, bytes, { mode: 0o600 });
      await rename(tmp, file);
    },
    async get(name) {
      try {
        return new Uint8Array(await readFile(at(name)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async delete(names) {
      for (const name of names) await rm(at(name), { force: true });
    },
  };
}
