// A pack as it streams in (a push's), taken straight into the repository's SQLite: a part at a time (sqlfs.ts PART),
// its SHA-1 worked out as it comes, then indexed from there a part at a time (src/pack.ts, a PackSource). So what a
// push holds is one part and what indexing holds, never its pack: a pack of 100 MB takes as little memory as one of
// 1 MB. Its parts are a file only once it's indexed and known good (SqlFs.commitSync); before that, nothing reads
// them, and a pack refused, or whose push stopped, is dropped.
//
// It's named when it starts (pack-<time>-<random>), so its parts never move: a pack's name is the server's own, and
// only its index and its rows in git_objects (objects.ts) are read by it.
import { BLOB_MAX, GITDIR, OBJECT_MAX } from "../src/git";
import { indexPack, PackError, type PackSource } from "../src/pack";
import type { PackObjects } from "./objects";
import { Sha1 } from "./sha1";
import { PART, type SqlFs } from "./sqlfs";

const PACKS = `${GITDIR}/objects/pack`;
/** A pack still being taken in past this long was left by a push that stopped (a push may take HEAVY.bodyMs to arrive, then its turn). */
export const UNFINISHED_MS = 60 * 60_000;

export class PackIntake {
  readonly name: string;
  readonly #path: string;
  #part = new Uint8Array(PART);
  #held = 0;
  #parts = 0;
  #size = 0;
  #sha = new Sha1();
  /** The last 20 bytes so far: they're not hashed, as they may be its checksum. */
  #tail = new Uint8Array(0);
  /** Its first 12 bytes, once they're here: no pack, and nothing more is written. */
  #head = new Uint8Array(0);
  #bad = false;

  constructor(
    private fs: SqlFs,
    now = Date.now(),
  ) {
    // Packs others left: their parts go, once no push can still be taking them in.
    for (const path of fs.unfinishedSync(PACKS)) {
      const at = Number(/\/pack-(\d+)-[0-9a-f]+\.pack$/.exec(path)?.[1]);
      if (!(at > now - UNFINISHED_MS)) fs.dropPartsSync(path);
    }
    const random = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    this.name = `pack-${now}-${random}`;
    this.#path = `${PACKS}/${this.name}.pack`;
  }

  /** How many bytes came. */
  get size() {
    return this.#size;
  }

  /** More of the pack, as it came. */
  write(bytes: Uint8Array) {
    if (this.#bad || !bytes.byteLength) return;
    if (this.#head.byteLength < 12) {
      const more = new Uint8Array(Math.min(12, this.#head.byteLength + bytes.byteLength));
      more.set(this.#head);
      more.set(bytes.subarray(0, more.byteLength - this.#head.byteLength), this.#head.byteLength);
      this.#head = more;
      const magic = [0x50, 0x41, 0x43, 0x4b];
      if (this.#head.subarray(0, 4).some((b, i) => b !== magic[i])) return void (this.#bad = true);
    }
    this.#size += bytes.byteLength;
    // Hashed but its last 20 bytes, which stay behind in #tail.
    if (bytes.byteLength >= 20) {
      this.#sha.update(this.#tail);
      this.#sha.update(bytes.subarray(0, bytes.byteLength - 20));
      this.#tail = bytes.slice(bytes.byteLength - 20);
    } else {
      const both = new Uint8Array(this.#tail.byteLength + bytes.byteLength);
      both.set(this.#tail);
      both.set(bytes, this.#tail.byteLength);
      const cut = Math.max(0, both.byteLength - 20);
      this.#sha.update(both.subarray(0, cut));
      this.#tail = both.slice(cut);
    }
    for (let at = 0; at < bytes.byteLength; ) {
      const n = Math.min(PART - this.#held, bytes.byteLength - at);
      this.#part.set(bytes.subarray(at, at + n), this.#held);
      this.#held += n;
      at += n;
      if (this.#held === PART) this.#flush();
    }
  }

  #flush() {
    if (!this.#held) return;
    // SQLite takes the bytes as the statement runs: the buffer is the next part's.
    this.fs.writePartSync(this.#path, this.#parts++, this.#part.subarray(0, this.#held));
    this.#held = 0;
  }

  /**
   * The pack, whole: checked (its header and its checksum), indexed from where it's stored, and made the repository's
   * (its file, its index, its objects' rows). An empty pack (refs moved to known commits) stores nothing. Throws
   * PackError for a pack that can't be taken in, having kept nothing.
   */
  async finish(objects: PackObjects): Promise<void> {
    try {
      if (this.#bad || this.#size < 32) throw new PackError("missing or bad pack");
      this.#flush();
      const sum = this.#sha.digest();
      if (sum.some((b, i) => b !== this.#tail[i])) throw new PackError("pack checksum mismatch");
      if (new DataView(this.#head.buffer).getUint32(8) === 0) return this.drop();
      this.#part = new Uint8Array(0);
      const source: PackSource = {
        size: this.#size,
        partSize: PART,
        part: (i) => {
          const p = this.fs.partSync(this.#path, i);
          if (!p) throw new PackError("the pack's stored parts are gone");
          return p;
        },
      };
      const { idx, entries } = await indexPack(source, { max: OBJECT_MAX, blobMax: BLOB_MAX });
      // The pack first: its objects are found by its index (or its rows).
      this.fs.commitSync(this.#path, this.#size, this.#parts);
      this.fs.writeSync(`${PACKS}/${this.name}.idx`, idx);
      objects.added(this.name, entries);
    } catch (e) {
      this.drop();
      throw e;
    }
  }

  /** What came, dropped: nothing of it is kept. */
  drop() {
    this.#part = new Uint8Array(0);
    this.fs.dropPartsSync(this.#path);
  }
}
