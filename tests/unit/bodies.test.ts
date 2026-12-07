// Bodies the platform refuses are read to their end before the answer (cloud/bodies.ts): a request answered while its
// body is still coming loses its connection under the answer, and a body cancelled under a runner's answer fails the
// edge's request (agents.spec.ts's 413s came back as 500s and resets, AUI-500).
import { describe, expect, it } from "vitest";
import { DRAIN_BYTES, cappedStream, drainRequest, readRequestCapped, readResponseCapped } from "../../cloud/bodies";

const MB = 1024 * 1024;

/** A body of `chunks` chunks of `size` bytes (Infinity: it never ends), and what was read of it. */
function source(chunks: number, size: number) {
  const seen = { pulled: 0, ended: false, cancelled: false };
  const chunk = new Uint8Array(size).fill(7);
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (seen.pulled === chunks) {
        seen.ended = true;
        return c.close();
      }
      seen.pulled++;
      c.enqueue(chunk);
    },
    cancel() {
      seen.cancelled = true;
    },
  });
  return { stream, seen };
}
const post = (body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
  new Request("https://cloud.test/x", { method: "POST", body, headers, duplex: "half" } as RequestInit);

describe("a response body capped (readResponseCapped)", () => {
  it("up to the cap: its bytes; past it, undefined and the rest never read", async () => {
    expect((await readResponseCapped(new Response(source(4, 1000).stream), MB))!.byteLength).toBe(4000);
    expect((await readResponseCapped(new Response(null, { status: 204 }), MB))!.byteLength).toBe(0);
    const { stream, seen } = source(Infinity, 256 * 1024);
    expect(await readResponseCapped(new Response(stream), MB)).toBeUndefined();
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(8);
  });

  it("a Content-Length past the cap: undefined without reading", async () => {
    const { stream, seen } = source(Infinity, 64 * 1024);
    expect(await readResponseCapped(new Response(stream, { headers: { "content-length": String(2 * MB) } }), MB)).toBeUndefined();
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(4);
  });
});

describe("a request body capped (readRequestCapped)", () => {
  it("up to the cap: its bytes", async () => {
    const { stream } = source(4, 1000);
    expect((await readRequestCapped(post(stream), MB))!.byteLength).toBe(4000);
    expect((await readRequestCapped(new Request("https://cloud.test/"), MB))!.byteLength).toBe(0);
  });

  it("past the cap, chunked: undefined once the rest is read, never cancelled", async () => {
    const { stream, seen } = source(6, 256 * 1024);
    expect(await readRequestCapped(post(stream), MB)).toBeUndefined();
    expect(seen).toEqual({ pulled: 6, ended: true, cancelled: false });
  });

  it("a Content-Length past the cap: undefined once the body is read; past DRAIN_BYTES, cancelled unread", async () => {
    const sized = source(6, 256 * 1024);
    expect(await readRequestCapped(post(sized.stream, { "content-length": String(1.5 * MB) }), MB)).toBeUndefined();
    expect(sized.seen.ended).toBe(true);
    const huge = source(Infinity, 64 * 1024);
    expect(await readRequestCapped(post(huge.stream, { "content-length": String(DRAIN_BYTES + 1) }), MB)).toBeUndefined();
    expect(huge.seen.cancelled).toBe(true);
    expect(huge.seen.pulled).toBeLessThan(4);
  });

  it("a body that never ends is cancelled once DRAIN_BYTES are read", async () => {
    const { stream, seen } = source(Infinity, MB);
    expect(await readRequestCapped(post(stream), MB)).toBeUndefined();
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled * MB).toBeGreaterThan(DRAIN_BYTES);
    expect(seen.pulled * MB).toBeLessThan(DRAIN_BYTES + 4 * MB);
  });
});

describe("a body answered before it was looked at (drainRequest)", () => {
  it("is read to its end; one already taken is left alone", async () => {
    const { stream, seen } = source(5, 100_000);
    await drainRequest(post(stream));
    expect(seen).toEqual({ pulled: 5, ended: true, cancelled: false });
    const taken = source(5, 100_000);
    const request = post(taken.stream);
    const reader = request.body!.getReader();
    await reader.read();
    await drainRequest(request);
    expect(taken.seen.ended).toBe(false);
    await drainRequest(new Request("https://cloud.test/"));
  });
});

describe("a body streamed to app code (cappedStream)", () => {
  const readAll = async (s: ReadableStream<Uint8Array>) => {
    let n = 0;
    for await (const c of s as unknown as AsyncIterable<Uint8Array>) n += c.byteLength;
    return n;
  };

  it("up to its limit, whole", async () => {
    const { stream, seen } = source(4, 1000);
    const capped = cappedStream(stream, 4000);
    expect(await readAll(capped.stream)).toBe(4000);
    expect(capped.over()).toBe(false);
    await capped.rest();
    expect(seen.ended).toBe(true);
  });

  it("past it, the app's stream errors and the rest is read, not cancelled", async () => {
    const { stream, seen } = source(10, 1000);
    const capped = cappedStream(stream, 3500);
    await expect(readAll(capped.stream)).rejects.toThrow("over this file's limit");
    expect(capped.over()).toBe(true);
    await capped.rest();
    expect(seen).toEqual({ pulled: 10, ended: true, cancelled: false });
  });

  it("the app's code threw part way: rest() reads what is left before the platform answers", async () => {
    const { stream, seen } = source(10, 1000);
    const capped = cappedStream(stream, 1e9);
    const reader = capped.stream.getReader();
    await reader.read();
    await reader.cancel();
    expect(seen.ended).toBe(false);
    await capped.rest();
    expect(seen).toMatchObject({ pulled: 10, ended: true, cancelled: false });
  });
});
