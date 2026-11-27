// A request's body for CodeStorage's LiveWorker, read with a cap. A Worker has 128 MB, and the platform's limit is on
// the bytes that arrive, not on what they gunzip to: a few kilobytes of gzip can stand for gigabytes. So the body is
// read part by part, gunzipped as it streams, and refused as soon as it passes `max`, gunzipped or not. Nothing past
// `max` is ever held, and nothing is set aside before its bytes arrive.
//
// The gunzip is fflate's, fed 1 KB of gzip at a time. Not the runtime's DecompressionStream: workerd inflates each part
// it is given all at once, before a reader sees any of it, and the platform hands most bodies to the app as one 1 MB
// part (a gigabyte of zeros, in one go). 1 KB of gzip gunzips to at most about 1 MB (deflate's best is about 1032 to
// 1), so the cap is checked at least once a megabyte.
import { Gunzip } from "fflate";

/**
 * The most a push may bring: the limit the app declares for git, `appos.openWeb.maxBody` in apps/codestorage/
 * manifest.json (the platform lets a push through up to it). tests/unit/codestorage-body.test.ts keeps them equal.
 * Not the platform's 100 MB: while a pack is stored and indexed it is held about four times over (the body, the copy
 * writeFile makes, the copy read back to index it, the objects indexing inflates), with garbage on top. In workerd a
 * 12 MB push peaked about 62 MB above the isolate's baseline and a 16 MB one about 114 MB, of a Worker's 128 MB.
 */
export const GIT_PUSH_MAX = 12 * 1024 * 1024;

/** How much gzip goes to the gunzip at a time. */
const GZIP_STEP = 1024;

/** The body passed its cap. */
export class BodyTooLarge extends Error {
  constructor(readonly max: number) {
    super(`Request bodies here are at most ${max} bytes.`);
  }
}

/**
 * The body's bytes (gunzipped when it says `Content-Encoding: gzip`), at most `max` of them; BodyTooLarge past that.
 * A declared length past `max` is refused before any of it is read. Otherwise the parts are kept as they come (a slow
 * sender holds only what it has sent) and joined at the end.
 */
export async function readBody(request: Request, max: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const gzip = (request.headers.get("content-encoding") ?? "").trim().toLowerCase() === "gzip";
  if (!gzip && Number(request.headers.get("content-length")) > max) {
    await request.body.cancel().catch(() => {});
    throw new BodyTooLarge(max);
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  let over = false;
  const keep = (part: Uint8Array) => {
    if (over || size + part.byteLength > max) over = true;
    else if (part.byteLength) {
      parts.push(part);
      size += part.byteLength;
    }
  };
  const gunzip = gzip ? new Gunzip(keep) : undefined;
  const reader = request.body.getReader();
  /** Gunzips `bytes` a step at a time, stopping at the step that passes `max`. */
  const gunzipped = (bytes: Uint8Array, final = false) => {
    try {
      for (let at = 0; at < bytes.byteLength && !over; at += GZIP_STEP) gunzip!.push(bytes.subarray(at, at + GZIP_STEP));
      if (final && !over) gunzip!.push(new Uint8Array(), true);
    } catch (e) {
      // fflate's own words: "invalid gzip data", "unexpected EOF".
      throw new Error(`The body isn't valid gzip: ${e instanceof Error ? e.message : String(e)}.`);
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        if (gunzip) gunzipped(new Uint8Array(), true);
        break;
      }
      if (gunzip) gunzipped(value);
      else keep(value);
      if (over) break;
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  }
  if (over) {
    await reader.cancel().catch(() => {});
    throw new BodyTooLarge(max);
  }
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
