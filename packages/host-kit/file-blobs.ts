// Blob objects as plain files: the object store of a host that keeps its data on its own disk (a Mac).
// One folder per LiveWorker; the host picks it (under its data directory, beside the LiveWorker's SQLite file).
// Node only: the host kit exports it; the cloud never loads it.
//
// A key's folder is "_" and the key in lowercase base32: a Mac's disk ignores case, so "Photo" and "photo" as folder
// names were one folder (base32, not hex: a 128-character key in hex is past a file name's 255 bytes). Blobs kept
// before that, in a folder named as the key (which never starts with "_"), move once when the store opens (migrate).
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { base32 } from "../app-bundle/src/swbn/keys";
import { flush } from "./flush";
import type { BlobObjects } from "../../workers/cloud/for-hosts/runtime";

const encoded = (key: string) => base32(new TextEncoder().encode(key));
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

export function fileBlobObjects(dir: string): BlobObjects {
  const root = resolve(dir);
  // Names are "<key>/<part>" with keys the Blobs class has already checked; this only makes sure nothing leaves the folder.
  const inside = (p: string) => {
    if (p !== root && !p.startsWith(root + sep)) throw new Error("A blob's name stays inside its folder.");
    return p;
  };
  const at = (name: string) => {
    const cut = name.indexOf("/");
    return inside(resolve(root, cut < 0 ? `_${encoded(name)}` : `_${encoded(name.slice(0, cut))}${name.slice(cut)}`));
  };

  // Whole or not at all, after a power cut too, as a replace then deletes the parts before it: written beside and flushed,
  // then moved into place and its name flushed; a failed write leaves no .tmp file behind.
  const write = async (file: string, bytes: Uint8Array) => {
    const once = async () => {
      const made = await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const tmp = join(dirname(file), `.${Math.random().toString(36).slice(2)}.tmp`);
      try {
        await writeFile(tmp, bytes, { mode: 0o600, flush: true });
        await rename(tmp, file);
      } catch (e) {
        await rm(tmp, { force: true });
        throw e;
      }
      await flush(dirname(file));
      if (!made) return;
      await flush(root);
      await flush(dirname(root));
    };
    try {
      await once();
    } catch (e) {
      // A delete of the key's last part may have removed its folder between the mkdir and the write.
      if (!missing(e)) throw e;
      await once();
    }
  };

  return {
    async put(name, bytes) {
      await write(at(name), bytes);
    },
    async get(name) {
      try {
        return new Uint8Array(await readFile(at(name)));
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    async delete(names) {
      const folders = new Set<string>();
      for (const name of names) {
        const file = at(name);
        await rm(file, { force: true });
        if (dirname(file) !== root) folders.add(dirname(file));
      }
      // A key's folder goes with its last part: rmdir removes only an empty one.
      for (const folder of folders) await rmdir(folder).catch(() => {});
    },

    /**
     * Moves the blobs kept in folders named as their key into their encoded folders.
     * Blobs leaves out replacements using /0b or /staged. Those were written in encoded folders, so only another
     * key that differs in case might need the old folder. A key's parts are copied only when they add up
     * to its size. On a disk that ignores case, two keys that differ only by case shared one old folder, holding
     * whichever was written last; the one whose size matches is copied, the other's bytes were lost when the old
     * layout overwrote them (if both match, both get the same bytes: the old folder can't say whose they are). A
     * part already in its encoded folder is newer and kept. A folder that could belong to an incomplete key stays, so
     * the next open can migrate it after the missing bytes are restored, unless it holds exactly what another key of
     * that name (in any case) now has: then its bytes were that key's, already moved, and it goes.
     */
    async migrate(blobs) {
      const old = (await readdir(root, { withFileTypes: true }).catch((e) => (missing(e) ? [] : Promise.reject(e)))).filter(
        (d) => d.isDirectory() && !d.name.startsWith("_") && !d.name.startsWith("."),
      );
      if (!old.length) return;
      const incomplete = new Set<string>();
      /** The keys moved or already in their encoded folders, by their name in lowercase. */
      const whole = new Map<string, string[]>();
      for (const b of blobs) {
        const parts: (Uint8Array | null)[] = [];
        let size = 0;
        for (let n = 0; n < b.parts; n++) {
          const done = await stat(at(`${b.key}/${n}`)).then(() => true, (e) => (missing(e) ? false : Promise.reject(e)));
          if (done) {
            parts.push(null);
            size += (await stat(at(`${b.key}/${n}`))).size;
            continue;
          }
          const bytes = await readFile(inside(resolve(root, b.key, String(n)))).catch((e) => (missing(e) ? undefined : Promise.reject(e)));
          if (!bytes) break;
          parts.push(new Uint8Array(bytes));
          size += bytes.byteLength;
        }
        if (parts.length !== b.parts || size !== b.size) {
          incomplete.add(b.key.toLowerCase());
          continue;
        }
        for (let n = 0; n < parts.length; n++) if (parts[n]) await write(at(`${b.key}/${n}`), parts[n]!);
        const lower = b.key.toLowerCase();
        whole.set(lower, [...(whole.get(lower) ?? []), b.key]);
      }
      /** Whether every file in the old folder is, byte for byte, the same part of one of `keys` in its new folder. */
      const movedAs = async (folder: string, keys: string[]) => {
        const files = await readdir(folder, { withFileTypes: true });
        if (!files.length || files.some((f) => !f.isFile())) return false;
        const same = async (key: string) => {
          for (const f of files) {
            const moved = await readFile(at(`${key}/${f.name}`)).catch((e) => (missing(e) ? undefined : Promise.reject(e)));
            if (!moved || !moved.equals(await readFile(join(folder, f.name)))) return false;
          }
          return true;
        };
        for (const key of keys) if (await same(key)) return true;
        return false;
      };
      for (const d of old) {
        const lower = d.name.toLowerCase();
        if (incomplete.has(lower) && !(await movedAs(join(root, d.name), whole.get(lower) ?? []))) continue;
        await rm(join(root, d.name), { recursive: true, force: true });
      }
    },
  };
}
