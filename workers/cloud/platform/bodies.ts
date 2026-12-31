// Request bodies the platform refuses. A request answered while its body is still coming
// loses its connection under the answer: the client (git, curl, fetch) sees a reset in place of the 413 ("other side
// closed"), and so does whatever relays it (wrangler dev's proxy: "Network connection lost." on its next request). A
// runner that cancels a body the edge streams to it races its answer back to the edge, which then fails the request
// (a 500). So a body the platform refuses, or answers before looking at, is read to its end and dropped before the
// answer goes out, and nothing is cancelled under a request that is still being answered. Up to DRAIN_BYTES and
// DRAIN_MS: past either it is cancelled, and a client that sends that much past a limit gets the reset.
// What an app's own code answers early is the app's: its body is left as the app left it.

/** The most of a refused body read and dropped: the Workers runtime's own request limit. */
const DRAIN_BYTES = 100 * 1024 * 1024;
/** The longest a refused body may take to come in full. */
const DRAIN_MS = 10_000;

/** Reads `reader` to its end and drops what it reads; cancels it once `seen` passes DRAIN_BYTES, or at DRAIN_MS. */
async function drainReader(reader: ReadableStreamDefaultReader<Uint8Array>, seen = 0): Promise<void> {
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
async function drainRequest(request: Request): Promise<void> {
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
 * Where a Worker's answer to a request leaves, in every Worker that takes bodies (the dashboard, the cloud's
 * entrypoints and its runners): a body nothing read (a refusal before it was looked at, a Content-Length over a limit)
 * is read to its end first, and on a throw too, since the runtime's 500 goes out under the same body. A body a route
 * read or handed on is taken already; `others`: this one is someone else's to read (streamed on). Not on a WebSocket
 * upgrade.
 */
export async function leaving(request: Request, answer: () => Promise<Response>, others?: () => boolean): Promise<Response> {
  let upgrade = false;
  try {
    const res = await answer();
    upgrade = res.status === 101;
    return res;
  } finally {
    if (!upgrade && !others?.()) await drainRequest(request);
  }
}

/**
 * A request's body as bytes, at most `max` of them: an empty one without a body, undefined past `max` (its
 * Content-Length says more, or more came), once the rest is read and dropped. Past `ms`, if given, this
 * throws BodyTooSlow and reads no more; the answer ends it (a cancel would race that).
 */
export async function readRequestCapped(request: Request, max: number, ms?: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = ms === undefined ? undefined : new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new BodyTooSlow()), ms)));
  try {
    for (;;) {
      const next = reader.read();
      // Given up on, it fails once the answer is out.
      next.catch(() => {});
      const { done, value } = await (late ? Promise.race([next, late]) : next);
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        clearTimeout(timer);
        await drainReader(reader, size);
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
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
 * The first `chars` characters of an answer's body, read from at most 4 × `chars` of its bytes (the most a character
 * takes in UTF-8): the rest is cancelled unread, so an answer of any size, or one that never ends, costs no more. A
 * character the cut splits is left out.
 */
export async function readTextStart(body: ReadableStream<Uint8Array> | null, chars: number): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let left = chars * 4;
  let ended = false;
  try {
    while (left > 0) {
      const next = await reader.read();
      if (next.done) {
        ended = true;
        text += decoder.decode();
        break;
      }
      const part = next.value.byteLength > left ? next.value.subarray(0, left) : next.value;
      left -= part.byteLength;
      text += decoder.decode(part, { stream: true });
    }
  } finally {
    if (!ended) await reader.cancel().catch(() => {});
  }
  return Array.from(text).slice(0, chars).join("");
}

export class BodyTooBig extends Error {}
export class BodyTooSlow extends Error {}

/** A JSON object body of at most `max` bytes: throws BodyTooBig past it, SyntaxError for anything not an object. */
export async function objectBody(request: Request, max: number): Promise<Record<string, unknown>> {
  const raw = await readRequestCapped(request, max);
  if (!raw) throw new BodyTooBig();
  const v: unknown = JSON.parse(new TextDecoder().decode(raw));
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new SyntaxError("Not a JSON object.");
  return v as Record<string, unknown>;
}

/** A JSON body read through readRequestCapped: null when it is not JSON, undefined past `max`. */
export async function readJson(request: Request, max: number): Promise<unknown> {
  const bytes = await readRequestCapped(request, max).catch(() => new Uint8Array());
  if (!bytes) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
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
