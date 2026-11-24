// A Next.js app's server in the appOS cloud (docs/nextjs.md): appos.server in
// the manifest and at deploy, the signed secrets upload, and appOS's AI
// gateway speaking the Vercel AI Gateway protocol to the AI SDK's own
// gateway provider. The cloud suite runs them end to end (tests/cloud/api.spec.ts).
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { createGateway, generateText, streamText } from "../../examples/next-hello/node_modules/ai/dist/index.js";
import { gatewayResponse, isApposGatewayCall, modelFor, refusalResponse, MAX_OUTPUT_TOKENS, type CallBudget } from "../../cloud/ai";
import { costMicros } from "../../src/lib/ai-spend";
import { verifyDeploy } from "../../cloud/deploy";
import { parseTarget } from "../../cloud/routing";
import { verifySecrets } from "../../cloud/secrets";
import { parseBackend } from "../../src/lib/swbn/manifest";
import { makeApp, newSigner } from "../cloud/apps";
import { fakeAnthropicResponse, type FakeCall } from "../cloud/fake-anthropic";

const SERVER = `export default { fetch: () => new Response("hi") };`;

describe("appos.server", () => {
  it("parses main and routes, and refuses anything else", () => {
    expect(parseBackend({ server: { main: "/_appos/server.js", routes: ["/api/chat", "/api/items/[id]"] } })).toMatchObject({
      server: { main: "_appos/server.js", routes: ["/api/chat", "/api/items/[id]"] },
    });
    expect(parseBackend({ server: { main: "../x.js", routes: ["/a"] } }).backendError).toMatch("appos.server");
    expect(parseBackend({ server: { main: "s.js", routes: [] } }).backendError).toMatch("routes");
    expect(parseBackend({ server: { main: "s.js", routes: ["api"] } }).backendError).toMatch("routes");
  });

  it("deploys an app with a server and no LiveWorkers", async () => {
    const app = await makeApp({ signer: await newSigner(), version: "1.0.0", server: { code: SERVER, routes: ["/api/chat"] } });
    const { record, serverCode } = await verifyDeploy(app.swbn, undefined);
    expect(record.backend).toBeUndefined();
    expect(record.server).toMatchObject({ main: "server.js", routes: ["/api/chat"] });
    expect(record.server!.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(serverCode).toBe(SERVER);
  });

  it("routes /v1/server/<rest> to the server", () => {
    expect(parseTarget("/v1/server/api/chat")).toEqual({ kind: "server", path: "/api/chat" });
    expect(parseTarget("/v1/server")).toBeUndefined();
  });
});

describe("server secrets", () => {
  const did = async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
    const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
    const { didKeyFor } = await import("../../src/lib/swbn/identity");
    return { privateKey, raw, did: didKeyFor(raw) };
  };
  const upload = (k: { privateKey: crypto.KeyObject; raw: Buffer }, payload: unknown) => {
    const bytes = Buffer.from(JSON.stringify(payload));
    return { payload: bytes.toString("base64url"), sig: crypto.sign(null, bytes, k.privateKey).toString("base64url"), key: k.raw.toString("base64url") };
  };

  it("accepts an upload signed by the app's key", async () => {
    const k = await did();
    const now = Date.now();
    const out = await verifySecrets(upload(k, { type: "appos-secrets", did: k.did, iat: now, secrets: { OPENAI_KEY: "s" } }), k.did, { now });
    expect(out).toEqual({ secrets: { OPENAI_KEY: "s" }, iat: now });
  });

  it("refuses another key, another app, old uploads and public names", async () => {
    const k = await did();
    const other = await did();
    const now = Date.now();
    const ok = { type: "appos-secrets", did: k.did, iat: now, secrets: { A: "1" } };
    await expect(verifySecrets(upload(other, ok), k.did, { now })).rejects.toThrow();
    await expect(verifySecrets(upload(k, ok), other.did, { now })).rejects.toThrow("not for");
    await expect(verifySecrets(upload(k, { ...ok, iat: now - 3_600_000 }), k.did, { now })).rejects.toThrow("too old");
    await expect(verifySecrets(upload(k, { ...ok, secrets: { NEXT_PUBLIC_X: "1" } }), k.did, { now })).rejects.toThrow("public");
    const forged = { ...upload(k, ok), payload: Buffer.from(JSON.stringify({ ...ok, secrets: { A: "2" } })).toString("base64url") };
    await expect(verifySecrets(forged, k.did, { now })).rejects.toThrow("Bad signature");
  });
});

describe("appOS's AI gateway", () => {
  /** The AI SDK's own gateway provider, its requests answered by gatewayResponse with `budget`. */
  function setup(budget: Partial<CallBudget> = {}) {
    const calls: FakeCall[] = [];
    const spent: { model: string; micros: number }[] = [];
    const keys: string[] = [];
    const anthropic = (async (_url: unknown, init?: RequestInit) => {
      keys.push(new Headers(init!.headers).get("x-api-key") ?? "");
      return fakeAnthropicResponse(JSON.parse(String(init!.body)), calls);
    }) as typeof fetch;
    const gateway = createGateway({
      apiKey: "appos",
      fetch: (async (url: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(url, init);
        expect(isApposGatewayCall(request)).toBe(true);
        return gatewayResponse(request, {
          authorize: async () => ({ apiKey: "sk-ant-user-key" }),
          spend: async (model, usage) => void spent.push({ model, micros: costMicros(model, usage) }),
          ...budget,
          fetch: anthropic,
        });
      }) as typeof fetch,
    });
    return { gateway, calls, spent, keys };
  }

  it("streams and generates for the stock gateway provider, with the user's key, and meters both", async () => {
    const { gateway, calls, spent, keys } = setup();
    const streamed = streamText({ model: gateway("openai/gpt-5"), prompt: "Say hi" });
    expect(await streamed.text).toBe("fake reply to Say hi");
    const generated = await generateText({ model: gateway("anthropic/claude-sonnet-4.5"), prompt: "Again", maxOutputTokens: 100_000 });
    expect(generated.text).toBe("fake reply to Again");
    expect(calls).toEqual([
      { model: "claude-haiku-5-5", max_tokens: MAX_OUTPUT_TOKENS, stream: true, text: "Say hi" },
      { model: "claude-sonnet-4-5", max_tokens: MAX_OUTPUT_TOKENS, stream: false, text: "Again" },
    ]);
    expect(keys).toEqual(["sk-ant-user-key", "sk-ant-user-key"]);
    // The fake's usage: 5 input and 4 output tokens.
    expect(spent).toEqual([
      { model: "claude-haiku-5-5", micros: Math.ceil(5 * 0.1 + 4 * 0.5) },
      { model: "claude-sonnet-4-5", micros: 5 * 3 + 4 * 15 },
    ]);
  });

  it("answers a refusal as the gateway's error, with appOS's code, and calls nothing", async () => {
    const { gateway, calls, spent } = setup({
      authorize: async () => ({ status: 429, type: "rate_limit_exceeded", code: "over-limit", message: "This app reached its AI spend limit for today ($5/day)." }),
    });
    await expect(generateText({ model: gateway("openai/gpt-5"), prompt: "x", maxRetries: 0 })).rejects.toThrow("spend limit");
    const noKey = setup({ authorize: async () => ({ status: 403, type: "invalid_request_error", code: "no-key", message: "Add your AI key in appOS Settings." }) });
    await expect(generateText({ model: noKey.gateway("openai/gpt-5"), prompt: "x", maxRetries: 0 })).rejects.toThrow("Add your AI key");
    expect(calls).toEqual([]);
    expect(spent).toEqual([]);
  });

  it("puts the code next to the gateway's error type", async () => {
    const res = refusalResponse({ status: 403, type: "invalid_request_error", code: "no-key", message: "Add your AI key in appOS Settings." });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { message: "Add your AI key in appOS Settings.", type: "invalid_request_error", code: "no-key" } });
  });

  it("maps model ids", () => {
    expect(modelFor("anthropic/claude-haiku-5-5")).toBe("claude-haiku-5-5");
    expect(modelFor("openai/gpt-5")).toBe("claude-haiku-5-5");
    expect(modelFor(null)).toBe("claude-haiku-5-5");
  });
});
