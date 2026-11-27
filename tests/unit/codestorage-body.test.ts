// CodeStorage's request bodies (apps/codestorage/backend/body.ts): read with a cap, gunzipped as they stream, so a large
// body or a small gzip bomb is refused at the cap instead of filling the Worker's 128 MB. Node's streams hand bodies over
// in small parts, unlike workerd's, so what the Worker holds is checked through the real platform:
// tests/cloud/codestorage-git.spec.ts.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createGzip, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BodyTooLarge, GIT_PUSH_MAX, readBody } from "../../apps/codestorage/backend/body";

const MB = 1024 * 1024;

/** A gzip bomb: `mb` megabytes of zeros, a thousandth of that once compressed. */
export async function gzipBomb(mb: number): Promise<Uint8Array> {
  const gz = createGzip({ level: 9 });
  const out: Buffer[] = [];
  gz.on("data", (c: Buffer) => out.push(c));
  const done = new Promise((r) => gz.on("end", r));
  const zeros = Buffer.alloc(MB);
  for (let i = 0; i < mb; i++) if (!gz.write(zeros)) await new Promise((r) => gz.once("drain", r));
  gz.end();
  await done;
  return new Uint8Array(Buffer.concat(out));
}

/** A body sent in parts, counting how much of it the reader pulled. */
function counted(bytes: Uint8Array, part = 16 * 1024) {
  const seen = { bytes: 0 };
  let at = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= bytes.byteLength) return c.close();
      const chunk = bytes.subarray(at, at + part);
      at += chunk.byteLength;
      seen.bytes += chunk.byteLength;
      c.enqueue(chunk);
    },
  });
  return { stream, seen };
}

const post = (body: BodyInit | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
  new Request("https://repo.invalid/git-upload-pack", { method: "POST", body: body as BodyInit, headers, duplex: "half" } as RequestInit);

describe("readBody", () => {
  it("reads a body whole, sized or streamed, up to its cap", async () => {
    const bytes = new Uint8Array(3 * MB).map((_, i) => i % 251);
    expect(await readBody(post(bytes), 3 * MB)).toEqual(bytes);
    expect(await readBody(post(counted(bytes).stream), 3 * MB)).toEqual(bytes);
    expect(await readBody(new Request("https://repo.invalid/", { method: "POST" }), 1)).toEqual(new Uint8Array());
  });

  it("refuses a body past its cap: a declared length before reading any of it, a streamed one as it passes", async () => {
    const bytes = new Uint8Array(3 * MB);
    const sized = counted(bytes);
    await expect(readBody(post(sized.stream, { "content-length": String(bytes.byteLength) }), MB)).rejects.toBeInstanceOf(BodyTooLarge);
    expect(sized.seen.bytes).toBe(0);
    const streamed = counted(bytes);
    await expect(readBody(post(streamed.stream), MB)).rejects.toBeInstanceOf(BodyTooLarge);
    expect(streamed.seen.bytes).toBeLessThan(MB + 128 * 1024);
  });

  it("holds what a sender sent, not what it declared", async () => {
    // A sender that says 64 MB and stops after 1 KB: what comes back is 1 KB, in a buffer its own size.
    const body = counted(new Uint8Array(1024).fill(7));
    const got = await readBody(post(body.stream, { "content-length": String(64 * MB) }), 100 * MB);
    expect(got).toEqual(new Uint8Array(1024).fill(7));
    expect(got.buffer.byteLength).toBe(1024);
  });

  it("gunzips a gzip body, in parts of any size, capped on what it gunzips to", async () => {
    const text = new TextEncoder().encode("0032want 0123456789abcdef0123456789abcdef01234567\n".repeat(20_000));
    const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    expect(await readBody(post(gz, { "content-encoding": "gzip" }), MB)).toEqual(text);
    for (const part of [1, 777, 64 * 1024]) {
      expect(await readBody(post(counted(new Uint8Array(gz), part).stream, { "content-encoding": "gzip" }), MB)).toEqual(text);
    }
    await expect(readBody(post(gz, { "content-encoding": "gzip" }), 1000)).rejects.toBeInstanceOf(BodyTooLarge);
  });

  it("a body that says gzip and isn't, or stops short, is refused in gzip's words", async () => {
    const gz = gzipSync(new Uint8Array(64 * 1024).map((_, i) => i % 13));
    await expect(readBody(post(new TextEncoder().encode("not gzip at all"), { "content-encoding": "gzip" }), MB)).rejects.toThrow(/isn't valid gzip: invalid gzip data/);
    await expect(readBody(post(gz.subarray(0, gz.byteLength - 40), { "content-encoding": "gzip" }), MB)).rejects.toThrow(/isn't valid gzip: unexpected EOF/);
  });

  it("a gzip bomb (512 MB of zeros in half a megabyte) stops at the cap, long before its end", async () => {
    const bomb = await gzipBomb(512);
    expect(bomb.byteLength).toBeLessThan(MB);
    const body = counted(bomb, 4 * 1024);
    const started = Date.now();
    await expect(readBody(post(body.stream, { "content-encoding": "gzip" }), 8 * MB)).rejects.toBeInstanceOf(BodyTooLarge);
    // 8 MB of zeros is about 8 KB of gzip; with the stream's read-ahead it stopped within a fraction of the bomb.
    expect(body.seen.bytes).toBeLessThan(bomb.byteLength / 2);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 30_000);

  it("a gzip bomb in one part (as the platform hands a body to the app) stops at the cap too", async () => {
    // 1000 MB of zeros in about 1 MB, all of it in one part: gunzipped a kilobyte at a time, never whole.
    const bomb = gzipSync(new Uint8Array(1000 * MB), { level: 9 });
    expect(bomb.byteLength).toBeLessThan(MB);
    const started = Date.now();
    await expect(readBody(post(bomb, { "content-encoding": "gzip" }), 8 * MB)).rejects.toBeInstanceOf(BodyTooLarge);
    expect(Date.now() - started).toBeLessThan(1000);
  }, 30_000);
});

it("the push cap is the limit CodeStorage's manifest declares for git", () => {
  const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/codestorage/manifest.json"), "utf8"));
  expect(manifest.appos.openWeb.maxBody).toBe(GIT_PUSH_MAX);
});
