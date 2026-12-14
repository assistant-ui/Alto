// Riff's LiveWorker (appos.actors.Recording): one recording. Its state (transcript, map, agent runs) is one JSON text
// the page writes whole a moment after each change (src/engine/store.ts), in parts, since a request to the file is at
// most 1 MB and a long recording's state can be more. A write's parts wait under its version and become the state
// together, with its last part, so a reader never sees half of one. The words the transcriber listens for are kept here
// too.
import { DurableObject } from "cloudflare:workers";

/** The most text one part carries, and the most parts a state has (about 50 MB). */
const PART_CHARS = 800_000;
const MAX_PARTS = 64;
const MAX_TERMS = 500;

type Env = { appos: { identity: { roles: readonly string[] } } };

export class Recording extends DurableObject<Env> {
  #made = false;
  #sql(query: string, ...bindings: unknown[]) {
    if (!this.#made) {
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS parts (version TEXT NOT NULL, i INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (version, i))`);
      this.#made = true;
    }
    return this.ctx.storage.sql.exec(query, ...bindings).toArray();
  }

  #writer() {
    const roles = this.env.appos.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the recording's owner and editors change it.");
  }

  #current(): { version: string; parts: number } | undefined {
    return this.ctx.storage.kv.get("current");
  }

  /** The state's revision (0: never written), how many parts it has, and when the recording began. */
  read(): { rev: number; parts: number; createdAt?: number } {
    const createdAt = this.ctx.storage.kv.get<number>("createdAt");
    return { rev: this.ctx.storage.kv.get<number>("rev") ?? 0, parts: this.#current()?.parts ?? 0, ...(createdAt !== undefined && { createdAt }) };
  }

  /** Part `i` of the state, of revision `rev` (read() said it): null once a newer write replaced it. */
  part(i: unknown, rev: unknown): string | null {
    const current = this.#current();
    if (!current || rev !== this.ctx.storage.kv.get<number>("rev")) return null;
    const row = this.#sql(`SELECT text FROM parts WHERE version = ? AND i = ?`, current.version, Number(i))[0];
    return row ? String(row.text) : null;
  }

  /**
   * Part `i` of `n` of a new state, under the page's `version` (a new one per write). The last part makes them the
   * state, and answers its revision; the parts before answer nothing. `createdAt`: when the recording began.
   */
  write(version: unknown, i: unknown, n: unknown, text: unknown, createdAt: unknown): { rev: number } | null {
    this.#writer();
    if (typeof version !== "string" || version.length > 64 || typeof text !== "string" || text.length > PART_CHARS) throw new Error("Not a part of a recording.");
    if (!Number.isInteger(n) || !Number.isInteger(i) || (n as number) < 1 || (n as number) > MAX_PARTS || (i as number) < 0 || (i as number) >= (n as number))
      throw new Error("Not a part of a recording.");
    this.#sql(`INSERT OR REPLACE INTO parts (version, i, text) VALUES (?, ?, ?)`, version, i, text);
    if (i !== (n as number) - 1) return null;
    const have = Number(this.#sql(`SELECT COUNT(*) AS c FROM parts WHERE version = ? AND i < ?`, version, n)[0]?.c ?? 0);
    if (have !== n) throw new Error("A part of this recording's save is missing; save it again.");
    this.ctx.storage.kv.put("current", { version, parts: n });
    this.#sql(`DELETE FROM parts WHERE version != ? OR i >= ?`, version, n);
    const rev = (this.ctx.storage.kv.get<number>("rev") ?? 0) + 1;
    this.ctx.storage.kv.put("rev", rev);
    if (this.ctx.storage.kv.get("createdAt") === undefined && typeof createdAt === "number") this.ctx.storage.kv.put("createdAt", createdAt);
    return { rev };
  }

  /** The words the transcriber listens for in this recording; null when it has none of its own yet. */
  vocabulary(): string[] | null {
    return this.ctx.storage.kv.get<string[]>("vocabulary") ?? null;
  }

  setVocabulary(terms: unknown): void {
    this.#writer();
    if (!Array.isArray(terms) || terms.length > MAX_TERMS || !terms.every((t) => typeof t === "string" && t.length <= 200)) throw new Error("Not a word list.");
    this.ctx.storage.kv.put("vocabulary", terms);
  }
}
