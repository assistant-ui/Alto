// Chunked uploads past the 1 MB a single request through Alto carries: parts
// buffered in the LiveWorker's SQLite, then turned into a blob or streamed into
// storage as a git bundle.
import { parseBundleHead } from "../shared/bundle";
import { OBJECT_MAX, type Repo as GitRepo } from "../shared/git";
import { BodyTooLarge, GIT_PUSH_MAX, readBody } from "./body";
import { heavily } from "./gate";
import { PackIntake } from "./intake";
import type { PackObjects } from "./objects";
import { error, json } from "./reply";
import { concat } from "./smart-http";
import type { Sql, SqlFs } from "./sqlfs";

const MB = 1024 * 1024;
const UPLOAD_PART = MB;
/**
 * What uploads may be, one or all kept at once: a bundle, as much as a push may bring (GIT_PUSH_MAX: its pack goes from
 * its parts into storage a part at a time, as a push's does, PackIntake); a file, what one object may be (OBJECT_MAX,
 * as a push takes), checked when it's to be committed, since a part doesn't say which it's of.
 */
const UPLOAD_MAX = GIT_PUSH_MAX;
/** The most a bundle's header may be (its refs, before its pack). */
const BUNDLE_HEAD_MAX = 16 * MB;
/**
 * Uploads kept at once, a new part dropping those written to longest ago past this many, or past UPLOAD_MAX in all;
 * and how long one is kept after its last part (an upload takes seconds or minutes): so parts nobody finished come to
 * at most UPLOAD_MAX, and go even when the file is over its storage quota (the platform then lets only GETs in, and
 * every request clears them).
 */
const UPLOADS_OPEN = 4;
const UPLOAD_TTL = 60 * 60 * 1000;

export class Uploads {
  constructor(
    private readonly sql: Sql,
    private readonly fs: SqlFs,
    private readonly objects: PackObjects,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS uploads (id TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (id, n))`);
  }

  #rows(query: string, ...bindings: unknown[]) {
    return this.sql.exec(query, ...bindings).toArray();
  }

  /** Drops parts of uploads past UPLOAD_TTL (called on every request, GETs too). */
  sweep(): void {
    this.#rows(`DELETE FROM uploads WHERE id IN (SELECT id FROM uploads GROUP BY id HAVING MAX(at) < ?)`, Date.now() - UPLOAD_TTL);
  }

  /**
   * Uploads past the 1 MB a request through Alto carries: parts (`n` from 0, UPLOAD_MAX in all), then `blob` (a file
   * to commit, at most OBJECT_MAX, else refused with nothing written) or `bundle` (fills an empty repository, as Move
   * to server and Import a git bundle do: its header read from its first parts, then its pack from the rest into
   * storage, a part at a time). A refused upload's parts go; so do those of uploads past UPLOADS_OPEN, UPLOAD_MAX in
   * all and UPLOAD_TTL, and one whose parts aren't all there is refused.
   */
  async handle(request: Request, repo: GitRepo<SqlFs>, id: string, step: string, user: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return error(400, "bad-request", "Bad upload id.");
    const drop = () => this.#rows(`DELETE FROM uploads WHERE id = ?`, id);
    if (/^\d+$/.test(step)) {
      let part: Uint8Array;
      try {
        part = await readBody(request, UPLOAD_PART);
      } catch (e) {
        if (e instanceof BodyTooLarge) {
          drop();
          return error(413, "too-big", "Upload parts are at most 1 MB.");
        }
        throw e;
      }
      // A part sent again replaces the one before, so that one doesn't count.
      const again = Number(this.#rows(`SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM uploads WHERE id = ? AND n = ?`, id, Number(step))[0]?.n ?? 0);
      let total = this.#uploaded(id) - again + part.byteLength;
      if (total > UPLOAD_MAX) {
        drop();
        return error(413, "too-big", `Uploads are at most ${UPLOAD_MAX / MB} MB.`);
      }
      // Room for it: the others written to longest ago go, past UPLOADS_OPEN or UPLOAD_MAX in all.
      let kept = 1;
      for (const r of this.#rows(`SELECT id, SUM(LENGTH(data)) AS bytes FROM uploads WHERE id != ? GROUP BY id ORDER BY MAX(at) DESC`, id)) {
        if (kept < UPLOADS_OPEN && total + Number(r.bytes) <= UPLOAD_MAX) [kept, total] = [kept + 1, total + Number(r.bytes)];
        else this.#rows(`DELETE FROM uploads WHERE id = ?`, r.id);
      }
      this.#rows(`INSERT OR REPLACE INTO uploads (id, n, data, at) VALUES (?, ?, ?, ?)`, id, Number(step), part, Date.now());
      return json({ ok: true });
    }
    if (step !== "blob" && step !== "bundle") return error(404, "not-found", "Not found.");
    if (step === "blob" && this.#uploaded(id) > OBJECT_MAX) {
      drop();
      return error(413, "too-big", `A file is at most ${OBJECT_MAX / MB} MB here.`);
    }
    // Taken in at the gate for heavy work; refused its turn, the parts stay for the next try.
    return heavily(user, async () => {
      const parts = this.#rows(`SELECT n FROM uploads WHERE id = ? ORDER BY n`, id).length;
      // Parts 0 to the last, each there: one dropped (or never sent) would make another file than the one sent.
      if (!parts || Number(this.#rows(`SELECT MAX(n) AS n FROM uploads WHERE id = ?`, id)[0]!.n) !== parts - 1) {
        drop();
        return error(400, "missing-parts", `This upload's parts aren't all here (an upload is kept an hour, and at most ${UPLOADS_OPEN} at once and ${UPLOAD_MAX / MB} MB in all, so another upload may have taken its room): send it again.`);
      }
      const part = (n: number) => new Uint8Array(this.#rows(`SELECT data FROM uploads WHERE id = ? AND n = ?`, id, n)[0]!.data as ArrayBuffer);
      try {
        if (step === "blob") {
          const whole = new Uint8Array(this.#uploaded(id));
          for (let n = 0, at = 0; n < parts; n++) {
            const p = part(n);
            whole.set(p, at);
            at += p.byteLength;
          }
          return json({ oid: await repo.writeBlob(whole) });
        }
        // A bundle: its header from its first parts, then the rest of it, its pack, into storage as a push's goes.
        let head: Uint8Array = new Uint8Array(0);
        let n = 0;
        let end = -1;
        while (end < 0) {
          if (n === parts || head.byteLength > BUNDLE_HEAD_MAX) throw new Error("This isn't a git bundle.");
          const from = Math.max(0, head.byteLength - 1);
          head = concat([head, part(n++)]);
          for (let i = from; i + 1 < head.byteLength && end < 0; i++) if (head[i] === 0x0a && head[i + 1] === 0x0a) end = i + 2;
        }
        const { refs } = parseBundleHead(head.subarray(0, end));
        const pack = new PackIntake(this.fs);
        try {
          await repo.fillFromBundle(refs, async () => {
            pack.write(head.subarray(end));
            head = new Uint8Array(0);
            for (; n < parts; n++) pack.write(part(n));
            await pack.finish(this.objects);
          });
        } finally {
          pack.drop();
        }
        return json({ branches: await repo.branches(), head: await repo.defaultBranch() });
      } finally {
        drop();
      }
    });
  }

  /** The JSON an upload's parts are, at most `max` bytes: what a call says that is past the 1 MB a request carries. They go. */
  json(id: string, max: number): unknown {
    try {
      if (this.#uploaded(id) > max) throw new BodyTooLarge(max);
      const parts = this.#rows(`SELECT n, data FROM uploads WHERE id = ? ORDER BY n`, id);
      if (!parts.length || parts.some((p, i) => Number(p.n) !== i)) throw new Error("This upload's parts aren't all here: send it again.");
      return JSON.parse(new TextDecoder().decode(concat(parts.map((p) => new Uint8Array(p.data as ArrayBuffer)))));
    } finally {
      this.#rows(`DELETE FROM uploads WHERE id = ?`, id);
    }
  }

  /** The bytes of an upload's parts so far. */
  #uploaded(id: string): number {
    return Number(this.#rows(`SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM uploads WHERE id = ?`, id)[0]?.n ?? 0);
  }
}
