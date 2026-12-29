import { fail, json } from "../../answers";
import type { Deployed } from "../../apps/deployment/deploy";
import { BlobError, type Blobs, type BlobRoom } from "../../files/storage/blobs";
import { log } from "../../platform/log";
import { jsonBody, type Call } from "../requests";
import type { Meta } from "./app-runner";
import { FileGone } from "./runner-errors";

interface BlobDeps {
  blobs(): Promise<Blobs>;
  charge(): void;
  purging(): Meta["purging"];
  storage(): Deployed["storage"];
  indexRoom(meta: Meta): Promise<void>;
  saved(): void;
  tellStored(): Promise<string | undefined>;
}

export class RunnerBlobs {
  constructor(private readonly deps: BlobDeps) {}

  /**
   * The shell's _storage { bytes }: Alto's prompt gave this file room for that many bytes of blobs, or App info took
   * it back (any amount up to 1 GB is the 1 GB every file has). Only its owner, never with a CLI's token, and never from
   * a frame (the shell's relay refuses it, shellOnlyCall). More room needs a build that declares
   * alto.storage; less never does. Taking it back deletes nothing: puts over the room fail `full`.
   */
  async storageCall(request: Request, meta: Meta, call: Call, isOwner: boolean): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!isOwner) return fail("forbidden", "Only the file's owner gives it room.", 403);
    if (call.via || call.agent) return fail("forbidden", "Only Alto's own prompt gives a file room.", 403);
    const body = (await jsonBody(request)) as { bytes?: unknown } | null;
    const bytes = body?.bytes;
    if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) return fail("bad-request", "Send { bytes: <a whole number> }.", 400);
    const blobs = await this.deps.blobs();
    const previousBytes = blobs.room().bytes;
    if (bytes > previousBytes && !this.deps.storage()) return fail("not-declared", "This app's build doesn't declare alto.storage.", 409);
    let room: BlobRoom;
    try {
      room = blobs.setRoom(bytes);
    } catch (e) {
      if (e instanceof BlobError) return json({ error: e.code, message: e.message, most: blobs.room().most }, 409);
      throw e;
    }
    if (room.bytes > previousBytes) this.deps.saved();
    await this.deps.indexRoom(meta);
    log("storage", { app: meta.app, class: meta.className, bytes: room.bytes });
    return json({ storage: room });
  }
  async #blobCall<T>(fn: (b: Blobs) => T | Promise<T>): Promise<T> {
    this.deps.charge();
    try {
      return await fn(await this.deps.blobs());
    } catch (e) {
      // A plain Error with the code in front: what crosses to the app's isolate is its message.
      if (e instanceof BlobError) throw new Error(`${e.code}: ${e.message}`);
      throw e;
    }
  }
  async put(key: unknown, bytes: unknown, options: unknown) {
    // Sent before the app ended (AppRunner #purge): it would stay in the bucket after everything else is gone.
    if (this.deps.purging()) throw new FileGone();
    try {
      const put = await this.#blobCall((b) => b.put(key, bytes, (options ?? {}) as { type?: unknown; append?: unknown }));
      this.deps.saved();
      return put;
    } finally {
      // Smaller than before, or it failed after it was counted.
      void this.deps.tellStored();
    }
  }
  head(key: unknown) {
    return this.#blobCall((b) => b.head(key));
  }
  async part(key: unknown, n: unknown): Promise<ArrayBuffer | null> {
    const part = await this.#blobCall((b) => b.part(key, n));
    return part ? (part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer) : null;
  }
  async delete(key: unknown) {
    const deleted = await this.#blobCall((b) => b.delete(key));
    if (deleted) this.deps.saved();
    void this.deps.tellStored();
    return deleted;
  }
  list(options: unknown) {
    return this.#blobCall((b) => b.list((options ?? {}) as { after?: unknown; limit?: unknown }));
  }
}
