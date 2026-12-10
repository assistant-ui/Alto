// The shell's sign-in read and what app backend calls say about access (AUI-323): every app's backend call waits on
// the read, so it never waits for good, a read that couldn't reach the sign-in is read again soon, and the answers a
// frame's calls get name what's wrong (signed out, the sign-in not readable, not a member of the file).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

type Step = "lost" | "down" | "503" | "not-configured" | "signed-in" | "signed-out";

/** A fetch whose answers to /api/auth/session are scripted; "lost" never answers (until aborted). */
function session(plan: Step[]) {
  const calls: number[] = [];
  const fetcher = vi.fn((_url: string, init: RequestInit = {}) => {
    calls.push(Date.now());
    const step = plan.shift() ?? "signed-in";
    if (step === "down") return Promise.reject(new TypeError("Failed to fetch"));
    if (step === "503") return Promise.resolve(new Response("busy", { status: 503 }));
    if (step === "not-configured") return Promise.resolve(Response.json({ error: "sign-in-not-configured" }, { status: 503 }));
    if (step === "signed-in") return Promise.resolve(Response.json({ user: { id: "u1", email: "a@b.c", name: "A", image: null } }));
    if (step === "signed-out") return Promise.resolve(Response.json({ user: null }));
    return new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
  });
  return { fetcher, calls };
}

/** A fresh copy of cloud.ts: its sign-in state is the module's. */
const fresh = async () => {
  vi.resetModules();
  return import("../../src/lib/cloud");
};

describe("the sign-in read", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("an answer that never comes is asked for once more at once, then read as unreachable: no wait for good", async () => {
    const { fetcher, calls } = session(["lost", "lost"]);
    vi.stubGlobal("fetch", fetcher);
    const { loadAccount, SESSION_ANSWER_MS } = await fresh();
    let got: unknown;
    void loadAccount().then((a) => (got = a));
    await vi.advanceTimersByTimeAsync(2 * SESSION_ANSWER_MS + 50);
    expect(got).toEqual({ status: "unavailable", unreachable: true });
    expect(calls).toHaveLength(2);
    // Inside accounts' 60-second grace (a read may renew the sign-in: signedInFetch).
    expect(calls[1]! - calls[0]!).toBeLessThan(60_000);
  });

  test("a read that couldn't reach the sign-in (a deploy's 503) is read again by the next ask, and the person is back", async () => {
    const { fetcher, calls } = session(["503", "signed-in"]);
    vi.stubGlobal("fetch", fetcher);
    const { loadAccount, SESSION_RETRY_MS } = await fresh();
    expect(await loadAccount()).toEqual({ status: "unavailable", unreachable: true });
    // Asked again at once: the same answer, no new read.
    expect(await loadAccount()).toEqual({ status: "unavailable", unreachable: true });
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SESSION_RETRY_MS);
    expect(await loadAccount()).toMatchObject({ status: "signed-in", user: { email: "a@b.c" } });
    expect(calls).toHaveLength(2);
  });

  test("no sign-in here (a dev dashboard) stays unavailable without reading again", async () => {
    const { fetcher, calls } = session(["not-configured"]);
    vi.stubGlobal("fetch", fetcher);
    const { loadAccount, SESSION_RETRY_MS } = await fresh();
    expect(await loadAccount()).toEqual({ status: "unavailable" });
    await vi.advanceTimersByTimeAsync(SESSION_RETRY_MS * 3);
    expect(await loadAccount()).toEqual({ status: "unavailable" });
    expect(calls).toHaveLength(1);
  });

  test("signed out and signed in are kept, as before", async () => {
    const { fetcher, calls } = session(["signed-out"]);
    vi.stubGlobal("fetch", fetcher);
    const { loadAccount, SESSION_RETRY_MS } = await fresh();
    expect(await loadAccount()).toEqual({ status: "signed-out" });
    await vi.advanceTimersByTimeAsync(SESSION_RETRY_MS * 3);
    expect(await loadAccount()).toEqual({ status: "signed-out" });
    expect(calls).toHaveLength(1);
  });
});

describe("what a frame's backend call says about access", () => {
  const json = (status: number, body: unknown) => Response.json(body, { status });
  test("signed out, unreachable and not a member of a LiveWorker; an answer is ok", async () => {
    const { accessOf } = await import("../../src/lib/backend");
    expect(await accessOf(json(401, { error: "signed-out" }), "/actor/cloud-Board-k/_info")).toEqual({ state: "signed-out", liveWorker: "cloud-Board-k" });
    expect(await accessOf(json(503, { error: "unreachable" }), "/actors")).toEqual({ state: "unreachable" });
    expect(await accessOf(json(403, { error: "not-member" }), "/actor/cloud-Board-k/_info")).toEqual({ state: "not-member", liveWorker: "cloud-Board-k" });
    expect(await accessOf(json(200, {}), "/actor/cloud-Board-k/_info")).toEqual({ state: "ok", liveWorker: "cloud-Board-k" });
    expect(await accessOf(json(200, {}), "/actors")).toEqual({ state: "ok" });
  });

  test("an answer from a LiveWorker with x-appos-role says the role; anything but a role says none", async () => {
    const { accessOf } = await import("../../src/lib/backend");
    const withRole = (role: string) => Response.json({}, { headers: { "x-appos-role": role } });
    expect(await accessOf(withRole("editor"), "/actor/cloud-Board-k/x")).toEqual({ state: "ok", liveWorker: "cloud-Board-k", role: "editor" });
    expect(await accessOf(withRole("admin"), "/actor/cloud-Board-k/x")).toEqual({ state: "ok", liveWorker: "cloud-Board-k" });
    // Not a LiveWorker's answer: no role to say.
    expect(await accessOf(withRole("owner"), "/actors")).toEqual({ state: "ok" });
  });

  test("other refusals say nothing about access", async () => {
    const { accessOf } = await import("../../src/lib/backend");
    expect(await accessOf(json(403, { error: "forbidden" }), "/actor/cloud-Board-k/_members")).toBeUndefined();
    expect(await accessOf(json(503, { error: "actor-down" }), "/actor/cloud-Board-k/_info")).toBeUndefined();
    expect(await accessOf(json(401, { error: "bad-token" }), "/actor/cloud-Board-k/_info")).toBeUndefined();
    expect(await accessOf(json(404, { error: "no-actor" }), "/actor/cloud-Board-k/_info")).toBeUndefined();
  });
});
