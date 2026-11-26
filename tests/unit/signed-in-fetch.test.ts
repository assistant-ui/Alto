// A signed-in feed request whose answer never arrives is sent again inside accounts' 60-second grace, instead of
// leaving the browser with a spent refresh token until the next check (src/lib/cloud.ts signedInFetch, LIFE-3042).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SIGNED_IN_ANSWER_MS } from "../../src/lib/cloud";
import { proxyFetch } from "../../src/lib/updates";

const FEED = "https://appos.example/apps/board/did-web/updates.json";
const app = { key: "board" } as never;

/** A fetch whose answers are scripted: "lost" never answers (until aborted), "down" fails to connect. */
function scripted(plan: ("lost" | "down" | "ok")[]) {
  const calls: { at: number; credentials?: RequestCredentials }[] = [];
  const fetcher = vi.fn((_url: string, init: RequestInit = {}) => {
    calls.push({ at: Date.now(), credentials: init.credentials });
    const step = plan.shift() ?? "ok";
    if (step === "down") return Promise.reject(new TypeError("Failed to fetch"));
    if (step === "ok") return Promise.resolve(Response.json({ builds: [] }));
    return new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
  });
  return { fetcher, calls };
}

describe("a signed-in update check (LIFE-3042)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("location", { origin: "https://appos.example" });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("an answer that never arrives is asked for again inside accounts' grace, and the check gets its answer", async () => {
    const { fetcher, calls } = scripted(["lost", "ok"]);
    vi.stubGlobal("fetch", fetcher);
    let settled: Response | undefined;
    void proxyFetch(app, "manifest", FEED).then((r) => (settled = r));
    await vi.advanceTimersByTimeAsync(SIGNED_IN_ANSWER_MS + 100);
    expect(settled?.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.at - calls[0]!.at).toBeLessThan(60_000);
    expect(calls.every((c) => c.credentials === "same-origin")).toBe(true);
  });

  test("no connection: sent once more at once", async () => {
    const { fetcher, calls } = scripted(["down", "ok"]);
    vi.stubGlobal("fetch", fetcher);
    const res = await proxyFetch(app, "manifest", FEED);
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  test("lost twice: the check fails rather than waiting for ever", async () => {
    const { fetcher, calls } = scripted(["lost", "lost"]);
    vi.stubGlobal("fetch", fetcher);
    const outcome = proxyFetch(app, "manifest", FEED).then(
      () => "ok",
      (e: Error) => e.message,
    );
    await vi.advanceTimersByTimeAsync(2 * SIGNED_IN_ANSWER_MS + 100);
    expect(await outcome).toMatch(/Could not reach the update server/);
    expect(calls).toHaveLength(2);
  });

  test("a feed on another origin goes through the sandbox, without the sign-in, as before", async () => {
    const { fetcher, calls } = scripted(["ok"]);
    vi.stubGlobal("fetch", fetcher);
    await proxyFetch(app, "manifest", "https://example.com/app/updates.json");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.credentials).toBe("omit");
  });
});
