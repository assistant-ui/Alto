// The files candidates sent: each one's bytes are a blob (env.alto.blobs) under its attachment's id, and the candidate has
// its name, type and size.
//
//   PUT /files/<attachment>?key=HC-7&name=<name>&type=<type>   keeps the body and puts it on the candidate. An id stands for one file for good: sent again, as after a lost answer, it is here already.
//       A host takes 1 MB at a time: a longer one comes in parts, &at=<how many bytes went before>&of=<how many it has>, and is theirs once all of it is here
//   GET /files/<attachment>                                    its bytes, to save
//
// Both are for the owner and editors. Strangers sent these files, so nothing of them is trusted: whatever one says it is,
// it goes out as bytes to save, and no browser runs anything in it.
import type { Store } from "./store";

/** The part of env.alto.blobs this uses. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, options: { type?: string; append?: boolean }): Promise<unknown>;
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<boolean>;
}

export const MAX_BYTES = 25 << 20;
/** How long the bytes of a file or an import that stopped stay. */
const COMING_MS = 86_400_000;
/** The most one part of a blob holds. */
const PART = 1 << 20;
/** The blob of an import's rows, as they come (whole.ts). */
export const ROWS = "import";
export const ID = /^att_[\w-]{1,100}$/;

const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

export class Files {
  readonly #store: Store;
  readonly #blobs: () => Blobs | undefined;
  /** Those on their way in: sweep leaves them alone. */
  readonly #writing = new Set<string>();
  /** The last sweep, done or under way. */
  #swept: Promise<void> = Promise.resolve();

  constructor(store: Store, blobs: () => Blobs | undefined) {
    this.#store = store;
    this.#blobs = blobs;
  }

  /** `changed` hears whose file was added. */
  async fetch(request: Request, changed: (key: string) => void): Promise<Response> {
    const url = new URL(request.url);
    const id = url.pathname.slice("/files/".length);
    if (!ID.test(id)) return refuse(400, "bad-id", "A file's id is att_ and up to 100 letters, digits, dashes or underscores.");
    if (request.method === "GET") return this.#get(id);
    if (request.method === "PUT") return this.#put(request, id, url.searchParams, changed);
    return refuse(405, "method", "GET or PUT.");
  }

  async #get(id: string): Promise<Response> {
    const held = this.#store.holderOf(id);
    const blob = held && (await this.#blobs()?.get(id));
    if (!blob) return refuse(404, "not-found", "That file isn't here.");
    const name = encodeURIComponent(held.file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return new Response(blob.body, {
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(blob.size),
        "content-disposition": `attachment; filename*=UTF-8''${name}`,
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  }

  /** Keeps bytes, after `at` of them; they are nobody's until all are here. False: it isn't `at` that came before, or it was somebody else's. */
  async take(blob: string, bytes: Uint8Array, at: number, key?: string): Promise<boolean> {
    const blobs = this.#blobs()!;
    // A sweep may be deleting what an import before this one left by the same name.
    await this.#swept;
    const before = this.#store.coming(blob);
    if (at && (at !== before?.size || key !== before.key)) return false;
    this.#store.dropped(blob);
    // Cut off in between, nobody knows how much of it is there: it has to start again.
    this.#store.setComing(blob, { at: Date.now(), size: -1, key });
    for (let n = 0; n < bytes.length; n += PART) await blobs.put(blob, bytes.subarray(n, n + PART), at + n ? { append: true } : {});
    this.#store.setComing(blob, { at: Date.now(), size: at + bytes.length, key });
    return true;
  }

  /** An import's rows, as they came. */
  rows = async () => (this.#store.coming(ROWS) && (await this.#blobs()?.get(ROWS)))?.body;

  keeps = () => !!this.#blobs();

  async #put(request: Request, id: string, q: URLSearchParams, changed: (key: string) => void): Promise<Response> {
    const blobs = this.#blobs();
    if (!blobs) return refuse(501, "no-blobs", "This file's host keeps no attachments.");
    const key = (q.get("key") ?? "").toUpperCase();
    const name = (q.get("name") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const type = (q.get("type") ?? "").slice(0, 200);
    if (!name) return refuse(400, "no-name", "Say the file's name.");
    const gone = () => refuse(404, "not-found", "That candidate isn't in this file.");
    if (!this.#store.has(key)) return gone();
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length) return refuse(400, "empty", "That file is empty.");
    const tooBig = () => refuse(413, "too-big", `A file is at most ${MAX_BYTES >> 20} MB.`);
    if (bytes.length > MAX_BYTES) return tooBig();
    const before = Number(q.get("at") ?? 0);
    const size = Number(q.get("of") ?? bytes.length);
    if (!Number.isSafeInteger(before) || before < 0 || !Number.isSafeInteger(size) || before + bytes.length > size) return refuse(400, "bad-part", "at is how many bytes went before, and of how many the file has.");
    if (size > MAX_BYTES) return tooBig();
    const held = this.#store.holderOf(id);
    if (held) return held.candidate.key === key && held.file.size === size ? Response.json({ attachment: id, size }) : refuse(409, "taken", "There is another file by this id.");
    if (this.#writing.has(id)) return refuse(409, "busy", "This file is still on its way.");
    this.#writing.add(id);
    try {
      if (!(await this.take(id, bytes, before, key))) return refuse(409, "gap", "That part doesn't go on from the ones before it. Start again with at=0.");
      const here = this.#store.has(key);
      if (here && before + bytes.length < size) return Response.json({ attachment: id, size: before + bytes.length });
      if (here) this.#store.update(key, { files: [{ name, ...(type && { type }), size, attachment: id }] }, "auto");
      // Removed meanwhile, with what was theirs.
      else this.#store.toDrop(id);
      this.#store.setComing(id, undefined);
      if (!here) return gone();
      changed(key);
      return Response.json({ attachment: id, size });
    } finally {
      this.#writing.delete(id);
      await this.sweep();
    }
  }

  /** Deletes the bytes that have to go, one sweep after another. What fails is tried again the next time. */
  sweep = (): Promise<void> => (this.#swept = this.#swept.then(() => this.#sweep()).catch(() => console.error("Hiring: a sweep of files that have to go failed")));

  async #sweep(): Promise<void> {
    // Once the command it is called in is over: one that is refused keeps its files.
    await null;
    const blobs = this.#blobs();
    for (const { blob, at } of this.#store.allComing()) {
      if (Date.now() - at < COMING_MS) continue;
      this.#store.setComing(blob, undefined);
      this.#store.toDrop(blob);
    }
    for (const id of blobs ? this.#store.drops() : []) {
      if (this.#writing.has(id)) continue;
      try {
        // Somebody has it again, or an import brings it.
        if (!this.#store.holderOf(id) && !this.#store.coming(id)) await blobs!.delete(id);
        if (!this.#writing.has(id)) this.#store.dropped(id);
      } catch {}
    }
  }
}
