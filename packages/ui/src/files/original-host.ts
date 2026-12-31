// The store of an app whose file is one original (Preview, Images), kept byte for byte. Its bytes are blobs
// (env.alto.blobs) of PART each, one blob a part, not one blob for all: a blob is only read from its start, and a viewer
// reads from the middle (a PDF opens at any page without the rest). SQLite has what the original is and which parts are here.
//
//   GET /parts/<id>/<n>   anyone on the file: a part of the original that is shown
//   PUT /parts/<id>/<n>   the owner, editors: a part of one on its way (servePart)
import { canWrite } from "@alto-os/sdk/statewire";
import { StatewireReject } from "statewire/host";
import { thoseSeen } from "../storage/as-seen";
import { BAD_NAME, isName, MAX_BYTES, PART, type Original, partsOf } from "./original";

/** An upload that nobody has added to for this long was given up: the next one clears it. */
const ABANDONED_MS = 60 * 60_000;

export interface Blobs {
  put(key: string, bytes: ArrayBuffer | Uint8Array, options?: { type?: string }): Promise<unknown>;
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<unknown>;
}

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

const keyOf = (id: string, n: number) => `${id}.${n}`;
const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

export class Store {
  readonly #sql: Sql;
  readonly #blobs: () => Blobs | undefined;

  constructor(sql: Sql, blobs: () => Blobs | undefined) {
    this.#sql = sql;
    this.#blobs = blobs;
    // `shown`: 1 for the original the file shows; 0 for one on its way here; 2 for one shown before, which the app keeps.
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
    this.#sql(`DELETE FROM originals WHERE shown = 0 AND id != ? AND at < ?`, o.id, Date.now() - ABANDONED_MS);
    await this.#sweep();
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

  /** Shows an original once all of it is here, in place of the one before, whose bytes go. With `keep` that one stays (kept), and the oldest of those go where they are more than that. */
  finish(id: string, keep?: { count: number; bytes: number }): Original {
    const [row] = this.#sql(`SELECT id, name, type, size, at, shown FROM originals WHERE id = ?`, id);
    if (!row) return reject("This upload was given up. Start it again.", "no-upload");
    if (row.shown) return original(row);
    const [{ here }] = this.#sql(`SELECT COUNT(*) AS here FROM parts WHERE id = ?`, id) as [{ here: number }];
    if (Number(here) !== partsOf(Number(row.size))) reject("Some of the file hasn't arrived yet.", "missing-parts");
    const before = this.shown();
    if (keep) this.#sql(`UPDATE originals SET shown = 2 WHERE shown = 1`);
    else this.#sql(`DELETE FROM originals WHERE shown = 1`);
    this.#sql(`UPDATE originals SET shown = 1, at = ? WHERE id = ?`, Date.now(), id);
    if (keep) {
      // The one just replaced is the last to go, however old it is: an undo asks for it.
      let bytes = 0;
      const all = this.kept().sort((a, b) => Number(b.id === before?.id) - Number(a.id === before?.id));
      all.forEach((one, n) => {
        bytes += one.size;
        if (n && (n >= keep.count || bytes > keep.bytes)) this.#sql(`DELETE FROM originals WHERE id = ?`, one.id);
      });
    }
    void this.#sweep().catch(() => {});
    return this.shown()!;
  }

  /** The originals shown before that are still here, newest first. */
  kept(): Original[] {
    return this.#sql(`SELECT id, name, type, size, at FROM originals WHERE shown = 2 ORDER BY at DESC`).map(original);
  }

  /** Shows one of the kept ones again, and keeps the one it takes the place of. */
  show(id: string): Original {
    if (!this.kept().some((one) => one.id === id)) reject("This one was deleted.", "not-found");
    this.#sql(`UPDATE originals SET shown = CASE id WHEN ? THEN 1 ELSE 2 END WHERE shown IN (1, 2)`, id);
    return this.shown()!;
  }

  /** Deletes the kept ones, or of them the ones somebody saw (alto-ui/as-seen). */
  forget(saw?: unknown): Promise<void> {
    for (const { id } of thoseSeen(this.kept(), saw)) this.#sql(`DELETE FROM originals WHERE id = ?`, id);
    return this.#sweep();
  }

  /** Gives up an upload. One that is shown stays. */
  cancel(id: string): Promise<void> {
    this.#sql(`DELETE FROM originals WHERE shown = 0 AND id = ?`, id);
    return this.#sweep();
  }

  rename(name: string): Original | null {
    this.#sql(`UPDATE originals SET name = ? WHERE shown = 1`, name);
    return this.shown();
  }

  /** Part `n` of the shown original; null when it isn't here. */
  async part(id: string, n: number): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null> {
    return this.shown()?.id === id ? this.blobs.get(keyOf(id, n)) : null;
  }

  /** The bytes from `from` up to `to` of `o`, while it is the shown original. */
  async bytes(o: Original, from: number, to: number): Promise<Uint8Array> {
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

  /**
   * Deletes the parts whose original is gone. Its row goes first, so a part still being written finds none and goes too (put);
   * a part's own row goes after its blob, so what a delete cut off here leaves is the next upload's to finish. It looks
   * once the write it is called in is over: one that is refused brings its rows back.
   */
  async #sweep(): Promise<void> {
    await null;
    for (const { id, n } of this.#sql(`SELECT id, n FROM parts WHERE id NOT IN (SELECT id FROM originals)`)) {
      await this.blobs.delete(keyOf(String(id), Number(n)));
      this.#sql(`DELETE FROM parts WHERE id = ? AND n = ?`, id, n);
    }
  }
}

const original = (row: Record<string, unknown>): Original => ({ id: String(row.id), name: String(row.name), type: String(row.type), size: Number(row.size), at: Number(row.at) });

const ID = /^[A-Za-z0-9-]{8,40}$/;
const TYPE = /^[\w.+-]+\/[\w.+-]+$/;
export function nameOf(name: unknown): string {
  const text = typeof name === "string" ? name.trim() : "";
  if (!isName(text)) reject(BAD_NAME, "bad-name");
  return text;
}
export const idOf = (id: unknown): string => (typeof id === "string" && ID.test(id) ? id : reject("An upload's id is 8 to 40 letters, digits or dashes.", "bad-id"));
/** Makes room for an original on its way, once what is said of it is right. */
export async function begin(store: Store, id: unknown, name: unknown, type: unknown, size: unknown): Promise<{ id: string }> {
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) return reject("This file is empty.", "empty");
  if (size > MAX_BYTES) reject(`A file is at most ${MAX_BYTES / PART} MB.`, "too-big");
  const at = idOf(id);
  await store.begin({ id: at, name: nameOf(name), type: typeof type === "string" && TYPE.test(type) ? type : "application/octet-stream", size, at: Date.now() });
  return { id: at };
}

const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

/** The answer to a request for one part, or with one, from somebody with `roles` on the file. Undefined for any other request. */
export function servePart(store: Store, request: Request, roles: string[]): Promise<Response> | undefined {
  const asked = /^\/parts\/([A-Za-z0-9-]{8,40})\/(\d{1,4})$/.exec(new URL(request.url).pathname);
  return asked ? partOf(store, request, roles, asked[1]!, Number(asked[2])) : undefined;
}
async function partOf(store: Store, request: Request, roles: string[], id: string, n: number): Promise<Response> {
  if (!roles.length) return refuse(403, "forbidden", "Only people on this file can see it.");
  if (request.method === "GET") {
    const found = await store.part(id, n);
    if (!found) return refuse(404, "not-found", "This file was replaced.");
    return new Response(found.body, { headers: { "content-type": "application/octet-stream", "content-length": String(found.size), "cache-control": "private, max-age=31536000, immutable" } });
  }
  if (request.method !== "PUT") return refuse(405, "bad-method", "A part is read with GET and sent with PUT.");
  if (!canWrite(roles)) return refuse(403, "forbidden", "Only the file's owner and editors put a file here.");
  try {
    await store.put(id, n, await request.arrayBuffer());
    return new Response(null, { status: 204 });
  } catch (e) {
    if (e instanceof StatewireReject) return refuse(409, String((e as { code?: unknown }).code ?? "refused"), e.message);
    // The platform's own refusals come as "<code>: <message>".
    const [, code, message] = /^(full|too-big|host-limit): (.*)$/s.exec(e instanceof Error ? e.message : "") ?? [];
    if (code) return refuse(507, code, message!);
    throw e;
  }
}
