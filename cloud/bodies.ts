// Request bodies the platform refuses (docs/backend.md, "Quotas"). A request answered while its body is still coming
// loses its connection under the answer: the client (git, curl, fetch) sees a reset in place of the 413 ("other side
// closed"), and so does whatever relays it (wrangler dev's proxy: "Network connection lost." on its next request). A
// runner that cancels a body the edge streams to it races its answer back to the edge, which then fails the request
// (a 500). So a body the platform refuses, or answers before looking at, is read to its end and dropped before the
// answer goes out, and nothing is cancelled under a request that is still being answered. Up to DRAIN_BYTES and
// DRAIN_MS: past either it is cancelled, and a client that sends that much past a limit gets the reset.
// What an app's own code answers early is the app's: its body is left as the app left it.

/** The most of a refused body read and dropped: the Workers runtime's own request limit. */
export const DRAIN_BYTES = 100 * 1024 * 1024;
/** The longest a refused body may take to come in full. */
export const DRAIN_MS = 10_000;

/** Reads `reader` to its end and drops what it reads; cancels it once `seen` passes DRAIN_BYTES, or at DRAIN_MS. */
export async function drainReader(reader: ReadableStreamDefaultReader<Uint8Array>, seen = 0): Promise<void> {
  const deadline = Date.now() + DRAIN_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    for (;;) {
      const left = deadline - Date.now();
      if (seen > DRAIN_BYTES || left <= 0) break;
      const next = await Promise.race([reader.read(), new Promise<"late">((done) => (timer = setTimeout(() => done("late"), left)))]);
      clearTimeout(timer);
      if (next === "late") break;
      if (next.done) return;
      seen += next.value.byteLength;
    }
    await reader.cancel().catch(() => {});
  } catch {
    // The client went away: nothing is left to read.
  } finally {
    clearTimeout(timer);
  }
}

/** A request's body nothing took (it was answered before its body was looked at), read to its end first. */
export async function drainRequest(request: Request): Promise<void> {
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    const body = request.body;
    if (!body || body.locked) return;
    reader = body.getReader();
  } catch {
    // Taken already (read whole, or handed on): nothing is left here to read.
    return;
  }
  if (Number(request.headers.get("content-length")) > DRAIN_BYTES) return reader.cancel().catch(() => {});
  await drainReader(reader);
}

/**
 * A request's body as bytes, at most `max` of them: an empty one without a body, undefined past `max` (its
 * Content-Length says more, or more came), once the rest is read and dropped.
 */
export async function readRequestCapped(request: Request, max: number): Promise<Uint8Array | undefined> {
  const body = request.body;
  if (!body) return new Uint8Array();
  const declared = Number(request.headers.get("content-length"));
  const reader = body.getReader();
  if (declared > max) {
    if (declared > DRAIN_BYTES) await reader.cancel().catch(() => {});
    else await drainReader(reader);
    return undefined;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await drainReader(reader, size);
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/**
 * Reads at most `max` bytes of a response; undefined if it is bigger, told by its content-length or found while reading
 * (the rest is never read). A request's: readRequestCapped.
 */
export async function readResponseCapped(res: Response, max: number): Promise<Uint8Array | undefined> {
  if (Number(res.headers.get("content-length")) > max) {
    await res.body?.cancel().catch(() => {});
    return undefined;
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/**
 * A request's body for app code that streams it, cut at `limit`: past it the app's stream errors (an app never takes a
 * body over its limit for whole) and the rest is read and dropped. `over()`: whether it went past. `rest()`, before the
 * platform's own answer (the 413, or the error the app's code threw): the rest read, at once if there is none. A body
 * the app stopped reading is left as it left it otherwise: its answer is its own.
 */
export function cappedStream(body: ReadableStream<Uint8Array>, limit: number) {
  const reader = body.getReader();
  let seen = 0;
  let over = false;
  let drained: Promise<void> | undefined;
  const rest = () => (drained ??= drainReader(reader, seen));
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      let next: ReadableStreamReadResult<Uint8Array>;
      try {
        next = await reader.read();
      } catch (e) {
        ctrl.error(e);
        return;
      }
      if (next.done) return ctrl.close();
      seen += next.value.byteLength;
      if (seen > limit) {
        over = true;
        void rest();
        ctrl.error(new Error("The request body is over this file's limit."));
        return;
      }
      ctrl.enqueue(next.value);
    },
  });
  return { stream, over: () => over, rest };
}
