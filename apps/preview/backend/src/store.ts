// Preview's store: the one original the file shows, kept byte for byte. Its bytes are blobs (env.alto.blobs) of PART
// each, one blob a part, not one blob for all: a blob is only read from its start, and a viewer reads from the middle (a
// PDF opens at any page without the rest). SQLite has what the original is and which parts are here.
import { StatewireReject } from "statewire/host";

/** A part, in bytes: as much as one request carries. Every part but the last is whole. */
export const PART = 1024 * 1024;
/** The largest original: a file has 1 GB of room, and a replacement is all here before what it replaces goes. */
export const MAX_BYTES = 500 * PART;
/** An upload that nobody has added to for this long was given up: the next one clears it. */
const ABANDONED_MS = 60 * 60_000;

/** The original as the page knows it. `id` is new with each one, so its bytes never change under an id. */
export type Original = { id: string; name: string; type: string; size: number; at: number };

export interface Blobs {
  put(key: string, bytes: ArrayBuffer | Uint8Array, options?: { type?: string }): Promise<unknown>;
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<unknown>;
}

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

const keyOf = (id: string, n: number) => `${id}.${n}`;
export const partsOf = (size: number) => Math.ceil(size / PART);
const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

export class Store {
  readonly #sql: Sql;
  readonly #blobs: () => Blobs | undefined;

  constructor(sql: Sql, blobs: () => Blobs | undefined) {
    this.#sql = sql;
    this.#blobs = blobs;
    // `shown`: 1 for the original the file shows; 0 for one on its way here, or on its way out.
    sql(`CREATE TABLE IF NOT EXISTS originals (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, shown INTEGER NOT NULL DEFAULT 0)`);
    sql(`CREATE TABLE IF NOT EXISTS parts (id TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (id, n)) WITHOUT ROWID`);
  }

  get blobs(): Blobs {
    return this.#blobs() ?? reject("This file's host keeps no attachments, so nothing can be put here.", "no-blobs");
  }

  shown(): Original | null {
    const [row] = this.#sql(`SELECT id, name, type, size, at FROM originals WHERE shown = 1`);
    return row ? original(row) : null;
  }

  /** Makes room for an original that is on its way. The same id again goes on with it. */
  async begin(o: Original): Promise<void> {
    await this.#clear(`SELECT id FROM originals WHERE shown = 0 AND id != ? AND at < ?`, o.id, Date.now() - ABANDONED_MS);
    this.#sql(`INSERT OR IGNORE INTO originals (id, name, type, size, at) VALUES (?, ?, ?, ?, ?)`, o.id, o.name, o.type, o.size, o.at);
  }

  /** Keeps part `n` of an original on its way. The same part again puts the same bytes there. */
  async put(id: string, n: number, bytes: ArrayBuffer): Promise<void> {
    const [row] = this.#sql(`SELECT size FROM originals WHERE id = ? AND shown = 0`, id);
    if (!row) return reject("This upload was given up. Start it again.", "no-upload");
    const size = Number(row.size);
    if (n >= partsOf(size) || bytes.byteLength !== Math.min(PART, size - n * PART)) reject("This part doesn't fit the file.", "bad-part");
    await this.blobs.put(keyOf(id, n), bytes, { type: "application/octet-stream" });
    // Given up while its bytes were being written: they go too.
    if (!this.#sql(`UPDATE originals SET at = ? WHERE id = ? RETURNING id`, Date.now(), id).length) return void (await this.blobs.delete(keyOf(id, n)));
    this.#sql(`INSERT OR IGNORE INTO parts (id, n) VALUES (?, ?)`, id, n);
  }

  /** Shows an original once all of it is here, in place of the one before, whose bytes go. */
  finish(id: string): Original {
    const [row] = this.#sql(`SELECT id, name, type, size, at, shown FROM originals WHERE id = ?`, id);
    if (!row) return reject("This upload was given up. Start it again.", "no-upload");
    if (row.shown) return original(row);
    const [{ here }] = this.#sql(`SELECT COUNT(*) AS here FROM parts WHERE id = ?`, id) as [{ here: number }];
    if (Number(here) !== partsOf(Number(row.size))) reject("Some of the file hasn't arrived yet.", "missing-parts");
    // at = 0: the one before counts as given up at once, so a delete cut off here is the next upload's to finish.
    this.#sql(`UPDATE originals SET shown = (id = ?), at = CASE WHEN id = ? THEN ? WHEN shown = 1 THEN 0 ELSE at END`, id, id, Date.now());
    void this.#clear(`SELECT id FROM originals WHERE shown = 0 AND at = 0`).catch(() => {});
    return this.shown()!;
  }

  /** Gives up an upload. One that is shown stays. */
  cancel(id: string): Promise<void> {
    return this.#clear(`SELECT id FROM originals WHERE shown = 0 AND id = ?`, id);
  }

  rename(name: string): Original | null {
    this.#sql(`UPDATE originals SET name = ? WHERE shown = 1`, name);
    return this.shown();
  }

  /** Part `n` of the shown original; null when it isn't here. */
  async part(id: string, n: number): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null> {
    return this.shown()?.id === id ? this.blobs.get(keyOf(id, n)) : null;
  }

  /** The bytes from `from` up to `to` of the shown original. */
  async bytes(from: number, to: number): Promise<Uint8Array> {
    const o = this.shown();
    if (!o) return new Uint8Array();
    const end = Math.min(to, o.size);
    const out = new Uint8Array(Math.max(0, end - from));
    for (let n = Math.floor(from / PART); n * PART < end; n++) {
      const part = await this.part(o.id, n);
      if (!part) return reject("The file was replaced while it was read. Read it again.", "replaced");
      const all = new Uint8Array(await new Response(part.body).arrayBuffer());
      const start = n * PART;
      out.set(all.subarray(Math.max(0, from - start), end - start), Math.max(0, start - from));
    }
    return out;
  }

  /** The originals `query` names, gone: their blobs first, so a row is there until nothing of it is left. */
  async #clear(query: string, ...bindings: unknown[]): Promise<void> {
    for (const { id } of this.#sql(query, ...bindings)) {
      for (const { n } of this.#sql(`SELECT n FROM parts WHERE id = ?`, id)) await this.blobs.delete(keyOf(String(id), Number(n)));
      this.#sql(`DELETE FROM parts WHERE id = ?`, id);
      this.#sql(`DELETE FROM originals WHERE id = ? AND shown = 0`, id);
    }
  }
}

const original = (row: Record<string, unknown>): Original => ({ id: String(row.id), name: String(row.name), type: String(row.type), size: Number(row.size), at: Number(row.at) });
