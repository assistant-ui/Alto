// The files on a page: the pictures, videos, sounds and other files its media blocks show (../../shared/doc.ts). Their
// bytes are blobs (env.alto.blobs) under the file's own id, so a copy or fork of the page has them too.
//
//   PUT /media/<id>?size&at   the owner, editors: the bytes from `at` on, MEDIA.part at most, one part after another. A
//                             part that is here already is a success, so one sent again goes on where it was
//   PUT /media/<id>?coming    the same people: its bytes come later, once its first part gets through or they are read
//                             from another page. Said again while that lasts (COMING)
//   GET /media/<id>           anyone on the page: all of it, once it is here whole
//
// A block says what its file is called and how it is shown; here it is only bytes, and goes out as nothing else. A file
// no block shows any more stays for KEPT, for an undo to bring back, and is then deleted: at the next upload, or as the
// page is next opened.
import { canWrite } from "@alto-os/sdk/statewire";
import { MEDIA } from "../../shared/doc";

/** The part of env.alto.blobs this uses. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, options: { append?: boolean }): Promise<unknown>;
  head(key: string): Promise<{ size: number } | null>;
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<unknown>;
}
type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

const KEPT = 7 * 24 * 60 * 60_000;
/** An upload nobody added to for this long was given up. */
const GIVEN_UP = 10 * 60_000;
/** And a file only said to be coming (its size is 0 here), once nobody said so for this long. */
const COMING = 2 * 60_000;
const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

export class Media {
  readonly #sql: Sql;
  readonly #blobs: () => Blobs | undefined;
  /** The ids of the files the page's blocks show now. */
  readonly #shown: () => Set<string>;
  /** Files with a part being written: one at a time each. */
  #writing = new Set<string>();

  constructor(sql: Sql, blobs: () => Blobs | undefined, shown: () => Set<string>) {
    this.#sql = sql;
    this.#blobs = blobs;
    this.#shown = shown;
    // `at`: when a part last came. `gone`: since when no block shows it.
    sql(`CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, size INTEGER NOT NULL, at INTEGER NOT NULL, gone INTEGER)`);
  }

  async fetch(request: Request, id: string, roles: string[]): Promise<Response> {
    const blobs = this.#blobs();
    if (!blobs) return refuse(501, "no-blobs", "This page's host keeps no files.");
    if (request.method === "GET") return this.#get(blobs, id, roles);
    if (request.method === "PUT") return this.#put(blobs, request, id, roles);
    return refuse(405, "bad-method", "A file is read with GET and sent with PUT.");
  }

  async #get(blobs: Blobs, id: string, roles: string[]): Promise<Response> {
    if (!roles.length) return refuse(403, "forbidden", "Only people on this page can see its files.");
    const [row] = this.#sql(`SELECT size, at FROM media WHERE id = ?`, id);
    if (!row) return refuse(404, "not-here", "This file isn't on this page.");
    const blob = await blobs.get(id);
    if (!blob || blob.size !== Number(row.size)) return Date.now() - Number(row.at) < (row.size ? GIVEN_UP : COMING) ? refuse(409, "arriving", "This file is still uploading.") : refuse(404, "cut-short", "This file didn't finish uploading.");
    return new Response(blob.body, {
      headers: { "content-type": "application/octet-stream", "content-length": String(blob.size), "x-content-type-options": "nosniff", "cache-control": "private, max-age=31536000, immutable" },
    });
  }

  async #put(blobs: Blobs, request: Request, id: string, roles: string[]): Promise<Response> {
    if (!canWrite(roles)) return refuse(403, "forbidden", "Only the page's owner and editors add files.");
    const q = new URL(request.url).searchParams;
    if (q.has("coming")) {
      this.#sql(`INSERT INTO media (id, size, at) VALUES (?, 0, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at WHERE size = 0`, id, Date.now());
      return new Response(null, { status: 204 });
    }
    const [size, at] = [Number(q.get("size")), Number(q.get("at"))];
    if (!Number.isSafeInteger(size) || size < 1 || size > MEDIA.bytes) return refuse(413, "too-big", `A file is at most ${MEDIA.bytes >> 20} MB, and not empty.`);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!Number.isSafeInteger(at) || at < 0 || !bytes.length || bytes.length !== Math.min(MEDIA.part, size - at)) return refuse(400, "bad-part", "This part doesn't fit the file.");
    if (this.#writing.has(id)) return refuse(503, "busy", "This file is still on its way.");
    this.#writing.add(id);
    try {
      const [row] = this.#sql(`SELECT size FROM media WHERE id = ?`, id);
      if (row?.size ? Number(row.size) !== size : at > 0) return refuse(409, "bad-part", "This part is of another file.");
      if (!row?.size) {
        await this.sweep();
        this.#sql(`INSERT OR REPLACE INTO media (id, size, at) VALUES (?, ?, ?)`, id, size, Date.now());
      }
      const here = (await blobs.head(id))?.size ?? 0;
      if (at > here) return refuse(409, "bad-part", "A part of this file is missing. Upload it again.");
      if (at === here) await blobs.put(id, bytes, { append: at > 0 });
      this.#sql(`UPDATE media SET at = ? WHERE id = ?`, Date.now(), id);
      return new Response(null, { status: 204 });
    } catch (e) {
      // The platform's own refusals come as "<code>: <message>" (workers/cloud/files/storage/blobs.ts).
      const [, code, message] = /^(full|too-big|host-limit): (.*)$/s.exec(e instanceof Error ? e.message : "") ?? [];
      if (code) return refuse(507, code, message!);
      throw e;
    } finally {
      this.#writing.delete(id);
    }
  }

  /** After an edit: a file it brought back (Undo) is gone no more, so its week starts over once it is removed again. */
  back(): void {
    const gone = this.#sql(`SELECT id FROM media WHERE gone IS NOT NULL`);
    const shown = gone.length ? this.#shown() : undefined;
    for (const { id } of gone) if (shown!.has(String(id))) this.#sql(`UPDATE media SET gone = NULL WHERE id = ?`, id);
  }

  /** Marks what no block shows since now, and deletes what none has shown for KEPT. */
  async sweep(): Promise<void> {
    const shown = this.#shown();
    const now = Date.now();
    for (const { id, gone } of this.#sql(`SELECT id, gone FROM media`)) {
      if (shown.has(String(id))) gone !== null && this.#sql(`UPDATE media SET gone = NULL WHERE id = ?`, id);
      else if (gone === null) this.#sql(`UPDATE media SET gone = ? WHERE id = ?`, now, id);
      else if (now - Number(gone) > KEPT) {
        try {
          await this.#blobs()?.delete(String(id));
          this.#sql(`DELETE FROM media WHERE id = ?`, id);
        } catch {
          // The next sweep's.
        }
      }
    }
  }
}
