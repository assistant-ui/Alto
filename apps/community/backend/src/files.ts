// The files on a community's messages. Their bytes are blobs (env.alto.blobs) under the file's own id, and what the
// messages say of them is in the community's SQLite (Store), so a copy or fork of the community has both.
//
//   POST /files/<id>?name&size&w&h&at   the owner, editors: one part of a new file, FILE_PART bytes (the last one what is
//                                       left), at byte `at`. Answers { stored }, the bytes held so far. A part that isn't
//                                       the next one is not written: the page goes on from `stored`, so it may send any again.
//   GET  /files/<id>                    anyone on the community: a file on one of its messages
//
// A file whose bytes are all here is its uploader's to put on a message (host.ts send). One no message took in UNSENT_MS,
// one its uploader took off or left behind (they were removed, or left), and those of a deleted message or channel are
// dropped: nobody reads them from then on, and sweep deletes their bytes, or the next one does: at a delete, a new file
// or the community's next open.
//
// Members bring these files, so nothing of them is trusted: the type is read from the first bytes, only the pictures
// imageType knows are shown, and everything else goes out as bytes to save.
import { canWrite } from "@alto-os/sdk/statewire";
import { FILE_PART, fileName, ID, LIMITS } from "./community";
import type { Store } from "./host";

/** The part of env.alto.blobs this uses. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, options: { type?: string; append?: boolean }): Promise<{ size: number }>;
  head(key: string): Promise<{ size: number } | null>;
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<boolean>;
}

type Caller = { user?: string; roles: string[] } | undefined;

/** How long an uploaded file waits for its message, and how many one person has waiting: past that their oldest go. */
const UNSENT_MS = 3 * 24 * 60 * 60_000;
const UNSENT_BYTES = LIMITS.files * LIMITS.fileBytes;
const UNSENT_COUNT = 100;

/** The picture these first bytes are, of the kinds every browser shows and none runs anything in (so not SVG). */
function imageType(b: Uint8Array): string | undefined {
  const at = (i: number, s: string) => [...s].every((c, n) => b[i + n] === c.charCodeAt(0));
  if (at(0, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (at(0, "\xff\xd8\xff")) return "image/jpeg";
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  return undefined;
}

const GONE = "This upload was dropped: too many files were waiting to be sent. Try it again.";
const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });
/** A picture's side in pixels, as the page measured it: only how much room it is given. */
const side = (raw: string | null) => (raw !== null && /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : undefined);

export class Files {
  readonly #store: Store;
  readonly #blobs: () => Blobs | undefined;
  /** Files with a part being written: one at a time each, so the size checked is the size it has. */
  #writing = new Set<string>();

  constructor(store: Store, blobs: () => Blobs | undefined) {
    this.#store = store;
    this.#blobs = blobs;
  }

  async fetch(request: Request, id: string, caller: Caller): Promise<Response> {
    if (request.method === "GET") return this.#get(id, caller);
    if (request.method === "POST") return this.#post(request, id, caller);
    return refuse(405, "method", "GET or POST.");
  }

  async #get(id: string, caller: Caller): Promise<Response> {
    if (!caller?.roles.length) return refuse(403, "forbidden", "Only people in this community can open its files.");
    const got = await this.read(id);
    if (!got) return refuse(404, "not-found", "That file isn't here any more.");
    const { file, blob } = got;
    const shown = file.type.startsWith("image/");
    const name = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return new Response(blob.body, {
      headers: {
        "content-type": file.type,
        "content-length": String(blob.size),
        "content-disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=86400, immutable",
      },
    });
  }

  /** A file on a message, and its bytes. */
  async read(id: string) {
    const file = this.#store.file(id);
    const blob = file?.message != null ? await this.#blobs()?.get(id) : undefined;
    return file && blob ? { file, blob } : undefined;
  }

  async #post(request: Request, id: string, caller: Caller): Promise<Response> {
    const user = caller?.user;
    if (!user || !canWrite(caller.roles)) return refuse(403, "forbidden", "Guests read the community; only members add files.");
    const blobs = this.#blobs();
    if (!blobs) return refuse(501, "no-blobs", "This community's host keeps no files.");
    // A blob's name starts with a letter or a digit.
    if (!ID.test(id) || !/^[A-Za-z0-9]/.test(id)) return refuse(400, "bad-id", "A file's id is 1 to 40 letters, digits, dashes or underscores.");
    const q = new URL(request.url).searchParams;
    const size = Number(q.get("size"));
    if (!Number.isSafeInteger(size) || size < 1) return refuse(400, "empty", "That file is empty.");
    if (size > LIMITS.fileBytes) return refuse(413, "too-big", `A file is at most ${LIMITS.fileBytes >> 20} MB.`);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (this.#writing.has(id)) return refuse(409, "busy", "A part of this file is still on its way.");
    this.#writing.add(id);
    try {
      // Dropped, its bytes not deleted yet: they go now, so a retry can start it over.
      if (this.#store.file(id)?.dropped) await this.sweep();
      const had = this.#store.file(id);
      if (had && (had.author !== user || had.message !== null || had.dropped || had.size !== size)) return refuse(410, "gone", GONE);
      // Dropped and swept since its last part: starting it over by itself could push out another upload, and that one this.
      if (!had && q.get("at") !== "0") return refuse(410, "gone", GONE);
      const stored = had ? ((await blobs.head(id))?.size ?? 0) : 0;
      if (stored < size && Number(q.get("at")) === stored) {
        if (bytes.length !== Math.min(FILE_PART, size - stored)) return refuse(400, "bad-part", "That part of the file has the wrong size.");
        if (stored === 0) {
          const type = imageType(bytes);
          const [w, h] = [side(q.get("w")), side(q.get("h"))];
          this.#store.addFile({ id, author: user, name: fileName(q.get("name") ?? ""), size, type: type ?? "application/octet-stream", ...(type && w && h ? { w, h } : {}), at: Date.now() });
          this.#store.trimFiles(user, UNSENT_BYTES, UNSENT_COUNT);
          await this.sweep();
        }
        const { size: now } = await blobs.put(id, bytes, { append: stored > 0 });
        // Taken off while this part was on its way: sweep may have been here before it.
        if (!this.#store.file(id) || this.#store.file(id)!.dropped) {
          await blobs.delete(id);
          return refuse(410, "gone", GONE);
        }
        if (now === size) this.#store.fileDone(id);
        return Response.json({ stored: now });
      }
      if (stored === size) this.#store.fileDone(id);
      return Response.json({ stored });
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("full:")) return refuse(507, "full", "This community has no room left for files. Deleting messages with files makes some.");
      throw e;
    } finally {
      this.#writing.delete(id);
    }
  }

  /** Deletes the bytes of every dropped file, and then its row: what fails is dropped still, for the next sweep. */
  async sweep(): Promise<void> {
    const blobs = this.#blobs();
    if (!blobs) return;
    for (const id of this.#store.droppedFiles(Date.now() - UNSENT_MS)) {
      // Another sweep may have finished it while this one waited, and its id be in use again.
      if (!this.#store.file(id)?.dropped) continue;
      try {
        await blobs.delete(id);
        this.#store.forgetFile(id);
      } catch {}
    }
  }
}
