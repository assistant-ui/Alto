// An event stream the platform can end (cloud/streams.ts): at an agent's token's or a signed URL's expiry, or when
// its person's access ends. The edge's wiring: tests/cloud/signed-url.spec.ts and tests/cloud/agents.spec.ts.
import { describe, expect, it } from "vitest";
import { endable } from "../../cloud/streams";

const enc = new TextEncoder();

/** An app's event stream: one event now, then one every 50 ms until the platform cancels it. */
function events() {
  const app = { cancelled: false };
  let timer: ReturnType<typeof setInterval> | undefined;
  let n = 0;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode("data: 0\n\n"));
      timer = setInterval(() => c.enqueue(enc.encode(`data: ${++n}\n\n`)), 50);
    },
    cancel() {
      clearInterval(timer);
      app.cancelled = true;
    },
  });
  return { app, res: new Response(body, { headers: { "content-type": "text/event-stream", "x-app": "kept" } }) };
}

async function drain(res: Response, within: number) {
  const reader = res.body!.getReader();
  const started = Date.now();
  let events = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) return { events, ms: Date.now() - started };
    events += 1;
    if (Date.now() - started > within) throw new Error("still streaming");
  }
}

describe("endable", () => {
  it("ends an event stream when it expires, and cancels the app's side", async () => {
    const { app, res } = events();
    let ended = 0;
    const made = endable(res, Date.now() + 300, () => ended++)!;
    expect(made.res.headers.get("x-app")).toBe("kept");
    const { events: got, ms } = await drain(made.res, 2000);
    expect(got).toBeGreaterThan(1);
    expect(ms).toBeGreaterThanOrEqual(250);
    expect(ms).toBeLessThan(1000);
    expect(app.cancelled).toBe(true);
    expect(ended).toBe(1);
  });

  it("ends one that has expired already at once", async () => {
    const { app, res } = events();
    const made = endable(res, Date.now() - 1000)!;
    expect((await drain(made.res, 500)).ms).toBeLessThan(200);
    expect(app.cancelled).toBe(true);
  });

  it("ends on cut(), and once however it ends", async () => {
    const { app, res } = events();
    let ended = 0;
    const made = endable(res, Date.now() + 60_000, () => ended++)!;
    setTimeout(made.cut, 100);
    expect((await drain(made.res, 2000)).ms).toBeLessThan(1000);
    made.cut();
    expect(app.cancelled).toBe(true);
    expect(ended).toBe(1);
  });

  it("lets a stream that ends by itself end, and leaves other answers as they are", async () => {
    let ended = 0;
    const made = endable(new Response("data: 1\n\n", { headers: { "content-type": "text/event-stream" } }), Date.now() + 60_000, () => ended++)!;
    expect(await made.res.text()).toBe("data: 1\n\n");
    expect(ended).toBe(1);
    expect(endable(new Response("pkg", { headers: { "content-type": "application/gzip" } }), Date.now())).toBeUndefined();
    expect(endable(new Response(null, { status: 204, headers: { "content-type": "text/event-stream" } }), Date.now())).toBeUndefined();
  });
});
