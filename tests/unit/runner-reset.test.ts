// A deploy resets the AppRunners that are running (cloud/runner-reset.ts): a read cut off goes once more on a new
// stub, anything else is answered 503 with Retry-After, never 500. The reset is simulated: Cloudflare's error, thrown
// by the stub or caught by the runner (resetAnswer).
import { describe, expect, it } from "vitest";
import { RUNNER_RESET, isCodeReset, resetAnswer, toRunner } from "../../cloud/runner-reset";

const RESET = "Durable Object reset because its code was updated.";

/** Stubs that answer from `answers` in turn (an Error is thrown), counting the stubs made and the requests seen. */
function runner(...answers: (Response | Error)[]) {
  const seen: Request[] = [];
  let stubs = 0;
  return {
    seen,
    stubs: () => stubs,
    stub: () => {
      stubs++;
      return {
        fetch: async (request: Request) => {
          seen.push(request);
          const next = answers.shift();
          if (!next) throw new Error("no more answers");
          if (next instanceof Error) throw next;
          return next;
        },
      };
    },
  };
}

const get = () => new Request("https://runner.invalid/api/workspace/session");
const post = () => new Request("https://runner.invalid/api/items", { method: "POST", body: "{}" });

describe("a deploy's reset of an AppRunner", () => {
  it("knows Cloudflare's error, and nothing else", () => {
    expect(isCodeReset(new Error(RESET))).toBe(true);
    expect(isCodeReset(Object.assign(new Error(RESET), { retryable: true }))).toBe(true);
    expect(isCodeReset(Object.assign(new Error(RESET), { overloaded: true }))).toBe(false);
    expect(isCodeReset(new Error("Durable Object is overloaded."))).toBe(false);
    expect(isCodeReset(RESET)).toBe(false);
  });

  it("sends a read again once, on a new stub, when the stub throws the reset", async () => {
    const r = runner(new Error(RESET), new Response("the session"));
    const res = await toRunner(r.stub, get);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("the session");
    expect(r.stubs()).toBe(2);
    expect(r.seen.map((q) => q.method)).toEqual(["GET", "GET"]);
  });

  it("sends a read again when the runner caught the reset itself", async () => {
    const r = runner(resetAnswer(), new Response("tree"));
    const res = await toRunner(r.stub, () => new Request("https://runner.invalid/api/tree", { method: "HEAD" }));
    expect(res.status).toBe(200);
    expect(r.stubs()).toBe(2);
  });

  it("answers 503 with Retry-After, without its own marker, for a write or a second reset", async () => {
    for (const [r, make] of [
      [runner(new Error(RESET)), post],
      [runner(resetAnswer()), post],
      [runner(new Error(RESET), resetAnswer()), get],
    ] as const) {
      const res = await toRunner(r.stub, make);
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("1");
      expect(res.headers.has(RUNNER_RESET)).toBe(false);
      expect(await res.json()).toEqual({ error: "restarting", message: "appOS was updating. Try again." });
    }
  });

  it("leaves every other answer and error as it was", async () => {
    const plain = new Response("nope", { status: 500 });
    expect(await toRunner(runner(plain).stub, get)).toBe(plain);
    await expect(toRunner(runner(new Error("boom")).stub, get)).rejects.toThrow("boom");
    const r = runner(Object.assign(new Error(RESET), { overloaded: true }));
    await expect(toRunner(r.stub, get)).rejects.toThrow(RESET);
    expect(r.stubs()).toBe(1);
  });
});
