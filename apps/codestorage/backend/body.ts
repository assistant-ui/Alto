// A request's body for CodeStorage's LiveWorker, read with a cap. A Worker has 128 MB, and the platform's limit is on
// the bytes that arrive, not on what they gunzip to: a few kilobytes of gzip can stand for gigabytes. So the body is
// read part by part, gunzipped as it streams, and refused as soon as it passes `max`, gunzipped or not. Nothing past
// `max` is ever held.

/**
 * The most a push may bring: the limit the app declares for git, `appos.openWeb.maxBody` in apps/codestorage/
 * manifest.json (the platform lets a push through up to it). tests/unit/codestorage-body.test.ts keeps them equal.
 */
export const GIT_PUSH_MAX = 100 * 1024 * 1024;

/** The body passed its cap. */
export class BodyTooLarge extends Error {
  constructor(readonly max: number) {
    super(`Request bodies here are at most ${max} bytes.`);
  }
}

/**
 * The body's bytes (gunzipped when it says `Content-Encoding: gzip`), at most `max` of them; BodyTooLarge past that.
 * One with a known length and no gzip is read straight into one buffer of that length, with no copy at the end.
 */
export async function readBody(request: Request, max: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const gzip = (request.headers.get("content-encoding") ?? "").trim().toLowerCase() === "gzip";
  const declared = Number(request.headers.get("content-length"));
  const known = !gzip && Number.isInteger(declared) && declared >= 0 && request.headers.has("content-length");
  if (known && declared > max) {
    await request.body.cancel().catch(() => {});
    throw new BodyTooLarge(max);
  }
  const reader = (gzip ? request.body.pipeThrough(new DecompressionStream("gzip")) : request.body).getReader();
  const into = known ? new Uint8Array(declared) : undefined;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > (into ? into.byteLength : max)) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLarge(max);
    }
    if (into) into.set(value, size);
    else parts.push(value);
    size += value.byteLength;
  }
  if (into) return size === into.byteLength ? into : into.subarray(0, size);
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
