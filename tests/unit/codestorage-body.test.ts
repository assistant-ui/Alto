// CodeStorage's request bodies (apps/codestorage/backend/body.ts): read with a cap, gunzipped as they stream, so a large
// body or a small gzip bomb is refused at the cap instead of filling the Worker's 128 MB. Node's streams hand bodies over
// in small parts, unlike workerd's, so what the Worker holds is checked through the real platform:
// tests/cloud/codestorage-git.spec.ts.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { constants, createGzip, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BodyTooLarge, GIT_PUSH_MAX, readBody } from "../../apps/codestorage/backend/body";
import { OPEN_WEB_MAX_BODY } from "../../src/lib/swbn/manifest";

const MB = 1024 * 1024;

/** `payload` gzipped behind a header that names a file of `nameLength` bytes. */
function named(nameLength: number, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const gz = gzipSync(payload);
  const out = new Uint8Array(10 + nameLength + 1 + gz.byteLength - 10).fill(0x41, 10, 10 + nameLength);
  out.set([0x1f, 0x8b, 8, 0x08, 0, 0, 0, 0, 0, 0xff]);
  out[10 + nameLength] = 0;
  out.set(gz.subarray(10), 10 + nameLength + 1);
  return out;
}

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

  it("gzip that stops short is refused, not read as what it gave so far", async () => {
    const text = new Uint8Array(64 * 1024).map((_, i) => i % 13);
    // A header that never ends, cut short: fflate would call it an empty body.
    const open = named(100, new Uint8Array()).subarray(0, 10 + 100);
    await expect(readBody(post(open, { "content-encoding": "gzip" }), MB)).rejects.toThrow(/isn't valid gzip: it stops short/);
    // Gzip cut where a writer flushed, before its last block and trailer: fflate would call it whole.
    const flushed = gzipSync(text, { finishFlush: constants.Z_SYNC_FLUSH });
    await expect(readBody(post(flushed, { "content-encoding": "gzip" }), MB)).rejects.toThrow(/isn't valid gzip: it stops short/);
    // Gzip of nothing is a body of nothing.
    expect(await readBody(post(gzipSync(new Uint8Array()), { "content-encoding": "gzip" }), MB)).toEqual(new Uint8Array());
    // A header with a name, and stored blocks (64 KB of gzip at a time that gunzip to nothing until whole), read fine.
    expect(await readBody(post(named(1000, text), { "content-encoding": "gzip" }), MB)).toEqual(text);
    const random = new Uint8Array(randomBytes(MB));
    expect(await readBody(post(gzipSync(random, { level: 0 }), { "content-encoding": "gzip" }), MB)).toEqual(random);
  });

  it("a gzip header that never ends (2 MB of file name) is refused at 128 KB, in milliseconds", async () => {
    // fflate rejoins and rescans a header on every kilobyte until it ends: unchecked, this one took about 2 s and
    // returned an empty body (12 MB of it, 76 s).
    const header = new Uint8Array(10 + 2 * MB).fill(0x41);
    header.set([0x1f, 0x8b, 8, 0x08, 0, 0, 0, 0, 0, 0xff]);
    const started = performance.now();
    const refused = await readBody(post(counted(header, MB).stream, { "content-encoding": "gzip" }), GIT_PUSH_MAX).catch((e: unknown) => e);
    expect(performance.now() - started).toBeLessThan(100);
    expect(refused).toBeInstanceOf(BodyTooLarge);
    expect((refused as Error).message).toMatch(/gzip ran past 131072 bytes without gunzipping to anything/);
  });

  it("a body is one gzip member: many (empty, or each behind a long header) are refused at the second", async () => {
    const empty = gzipSync(new Uint8Array());
    const members = new Uint8Array(empty.byteLength * 100_000);
    for (let i = 0; i < 100_000; i++) members.set(empty, i * empty.byteLength);
    let started = performance.now();
    await expect(readBody(post(members, { "content-encoding": "gzip" }), GIT_PUSH_MAX)).rejects.toThrow(/more than one gzip member/);
    expect(performance.now() - started).toBeLessThan(100);
    // Each header under 128 KB, each member one byte: the idle limit alone would let this run for most of a second.
    const one = named(120 * 1024, new Uint8Array([7]));
    const long = new Uint8Array(one.byteLength * 100);
    for (let i = 0; i < 100; i++) long.set(one, i * one.byteLength);
    started = performance.now();
    await expect(readBody(post(long, { "content-encoding": "gzip" }), GIT_PUSH_MAX)).rejects.toThrow(/more than one gzip member/);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("a gzip bomb in one part (as the platform hands a body to the app) stops at the cap too", async () => {
    // 1000 MB of zeros in about 1 MB, all of it in one part: gunzipped a kilobyte at a time, never whole.
    const bomb = gzipSync(new Uint8Array(1000 * MB), { level: 9 });
    expect(bomb.byteLength).toBeLessThan(MB);
    const started = Date.now();
    await expect(readBody(post(bomb, { "content-encoding": "gzip" }), 8 * MB)).rejects.toBeInstanceOf(BodyTooLarge);
    expect(Date.now() - started).toBeLessThan(1000);
  }, 30_000);
});

it("the manifest lets a push a megabyte past the push cap through, so CodeStorage refuses it in git's words, not the platform", () => {
  const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/codestorage/manifest.json"), "utf8"));
  expect(manifest.appos.openWeb.maxBody).toBe(GIT_PUSH_MAX + MB);
  // The most the platform lets through: what the push cap is a megabyte under.
  expect(manifest.appos.openWeb.maxBody).toBe(OPEN_WEB_MAX_BODY);
});

it("plain node imports it as it is (node strips types, and only that: no parameter properties)", () => {
  const file = resolve(import.meta.dirname, "../../apps/codestorage/backend/body.ts");
  const script = "const { BodyTooLarge } = await import(process.argv[1]); const e = new BodyTooLarge(7); console.log(e.max, e.message);";
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script, file], { encoding: "utf8" });
  expect(out.trim()).toBe("7 Request bodies here are at most 7 bytes.");
});
