// AI spend (src/lib/ai-spend.ts): prices, limits; users' keys at rest
// (cloud/ai-keys.ts); and the shell's own meter and limit when signed out
// (src/lib/ai-budget.ts, src/lib/capabilities/ai.ts).
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { AI_PRICES, DEFAULT_LIMIT, UNKNOWN_MODEL_PRICE, costMicros, formatLimit, formatMicros, limitMicros, parseLimit, priceOf } from "../../src/lib/ai-spend";
import { isAiKey, keyHint, keysKey, openKey, sealKey } from "../../cloud/ai-keys";
import { resetDb } from "../../src/lib/db";

describe("prices", () => {
  it("prices a model by the longest family it starts with, and an unknown one as the dearest", () => {
    expect(priceOf("claude-haiku-5-5")).toBe(AI_PRICES["claude-haiku-5-5"]);
    expect(priceOf("claude-sonnet-4-5")).toBe(AI_PRICES["claude-sonnet-4"]);
    expect(priceOf("claude-sonnet-4-6")).toBe(AI_PRICES["claude-sonnet-4-6"]);
    expect(priceOf("claude-opus-5-5")).toBe(AI_PRICES["claude-opus-5-5"]);
    expect(priceOf("claude-opus-5")).toBe(AI_PRICES["claude-opus-5"]);
    expect(priceOf("gpt-5")).toBe(UNKNOWN_MODEL_PRICE);
    const dearest = Math.max(...Object.values(AI_PRICES).map((p) => p.output));
    expect(UNKNOWN_MODEL_PRICE.output).toBeGreaterThanOrEqual(dearest);
  });

  it("costs a call from its usage, cache reads and writes at their rates", () => {
    // Opus 5.5: $4 in, $20 out per million tokens.
    expect(costMicros("claude-opus-5-5", { inputTokens: { total: 1000, noCache: 1000 }, outputTokens: { total: 500 } })).toBe(4000 + 10_000);
    expect(costMicros("claude-opus-5-5", { inputTokens: { total: 1000, cacheRead: 600, cacheWrite: 400 }, outputTokens: { total: 0 } })).toBe(
      Math.ceil(600 * 0.4 + 400 * 5),
    );
    // Flat counts (older usage shapes) and nothing at all.
    expect(costMicros("claude-haiku-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(600_000);
    expect(costMicros("claude-haiku-5-5", undefined)).toBe(0);
  });

  it("reads and shows limits", () => {
    expect(DEFAULT_LIMIT).toBe(5);
    expect(parseLimit(null)).toBeNull();
    expect(parseLimit(2.499)).toBe(2.5);
    expect(parseLimit(0)).toBeUndefined();
    expect(parseLimit(-1)).toBeUndefined();
    expect(parseLimit("5")).toBeUndefined();
    expect(parseLimit(1e9)).toBeUndefined();
    expect(limitMicros(5)).toBe(5_000_000);
    expect(limitMicros(null)).toBe(Infinity);
    expect(formatLimit(5)).toBe("$5/day");
    expect(formatLimit(2.5)).toBe("$2.50/day");
    expect(formatLimit(null)).toBe("No limit");
    expect(formatMicros(120_000)).toBe("$0.12");
    expect(formatMicros(0)).toBe("$0");
  });
});

describe("users' AI keys at rest", () => {
  const secret = Buffer.from(new Uint8Array(32).fill(7)).toString("base64");

  it("seals a key that opens only for its user", async () => {
    const key = await keysKey(secret);
    const sealed = await sealKey(key, "alice", "sk-ant-api03-abcdefghijklmnop");
    expect(sealed.ct).not.toContain("abcdef");
    expect(await openKey(key, "alice", sealed)).toBe("sk-ant-api03-abcdefghijklmnop");
    await expect(openKey(key, "bob", sealed)).rejects.toThrow();
  });

  it("needs the secret", () => {
    expect(() => keysKey(undefined)).toThrow("APPOS_AI_KEYS_SECRET");
    expect(() => keysKey(Buffer.from("short").toString("base64"))).toThrow("32 bytes");
  });

  it("knows a key's shape and shows only its end", () => {
    expect(isAiKey("sk-ant-api03-abcdefghijklmnop")).toBe(true);
    expect(isAiKey("sk-ant-x")).toBe(false);
    expect(isAiKey("sk-ant-api03-abc defghijklmnop")).toBe(false);
    expect(isAiKey(42)).toBe(false);
    expect(keyHint("sk-ant-api03-abcdefghijklmnop")).toBe("…mnop");
  });
});

describe("the shell's AI, signed out", () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    resetDb();
    vi.resetModules();
  });

  /** serveAi with a fake provider model; the account signed out. */
  async function run(did: string) {
    vi.doMock("../../src/lib/cloud", () => ({ loadAccount: async () => ({ status: "signed-out" }) }));
    vi.doMock("@ai-sdk/anthropic", () => ({
      createAnthropic: () => () => ({
        modelId: "claude-opus-5-5",
        doStream: async () => ({
          stream: new ReadableStream({
            start(c) {
              c.enqueue({ type: "text-delta", id: "1", delta: "hi" });
              c.enqueue({ type: "finish", finishReason: "stop", usage: { inputTokens: { total: 1000, noCache: 1000 }, outputTokens: { total: 500 } } });
              c.close();
            },
          }),
        }),
      }),
    }));
    const { saveAiSettings } = await import("../../src/lib/capabilities/settings");
    await saveAiSettings({ anthropicKey: "sk-ant-local-key-abcdefghij" });
    const { serveAi } = await import("../../src/lib/capabilities/ai");
    const overLimit = vi.fn();
    const { port1, port2 } = new MessageChannel();
    const out: Record<string, unknown>[] = [];
    const done = new Promise<void>((resolve) => {
      port1.onmessage = (e) => {
        out.push(e.data);
        if (e.data.done || e.data.error) resolve();
      };
    });
    serveAi(port2, did, { allowed: async () => true, onOverLimit: overLimit });
    port1.postMessage({ op: "stream", options: { prompt: [{ role: "user", content: [{ type: "text", text: "x" }] }] } });
    await done;
    port1.close();
    return { out, overLimit };
  }

  it("meters each call against the app's limit, and refuses once it is reached", async () => {
    const budget = await import("../../src/lib/ai-budget");
    expect(await budget.limitOf("did:key:z1")).toBe(5);
    await budget.setLimit("did:key:z1", 0.02);

    const first = await run("did:key:z1");
    expect(first.out.at(-1)).toEqual({ done: true });
    // $4 + $10 per million: 14,000 micro-dollars, under $0.02.
    await vi.waitFor(async () => expect(await (await import("../../src/lib/ai-budget")).localSpent("did:key:z1")).toBe(14_000));

    const second = await run("did:key:z1");
    expect(second.out.at(-1)).toEqual({ done: true });
    const third = await run("did:key:z1");
    expect(third.out.at(-1)).toMatchObject({ error: { code: "over-limit" } });
    expect(String((third.out.at(-1) as { error: { message: string } }).error.message)).toContain("$0.02/day");
    expect(third.overLimit).toHaveBeenCalled();
    // Another app has its own.
    expect((await run("did:key:z2")).out.at(-1)).toEqual({ done: true });
  });

  it("lets an app with no limit run on", async () => {
    const budget = await import("../../src/lib/ai-budget");
    await budget.setLimit("did:key:z3", null);
    await budget.addLocalSpend("did:key:z3", 1e12);
    expect((await run("did:key:z3")).out.at(-1)).toEqual({ done: true });
  });
});
