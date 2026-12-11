// @assistant-ui/appos: the AI wire between an embedded app, the host page and the
// host's gateway, and the bundle checks the host runs before booting.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AiError, sanitizeAiOptions } from "../../packages/appos-host/src/ai-call";
import { aiBudget, aiGateway, serveAiPort, type AiBudget, type AiService, type SpendStore } from "../../packages/appos-host/src/ai";
import { aiErrorResponse, aiResponse } from "../../packages/appos-host/src/server";
import { EmbedError, loadBundle, sandboxOrigin } from "../../packages/appos-host/src/embed";
import { didKeyFor, labelForId } from "../../src/lib/swbn/identity";
import { signBundle, webCryptoSigner } from "../../src/lib/swbn/integrity";
import { packFiles } from "../../src/lib/pack";

const scratch = mkdtempSync(join(tmpdir(), "appos-pack-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const prompt = [{ role: "user", content: [{ type: "text", text: "Hi" }] }];

describe("sanitizeAiOptions", () => {
  it("keeps call options and drops the rest", () => {
    const out = sanitizeAiOptions({
      prompt,
      maxOutputTokens: 10,
      headers: { authorization: "x" },
      abortSignal: "nope",
      providerOptions: { anthropic: { container: "c", mcpServers: [], thinking: { type: "enabled" } } },
    });
    expect(out).toEqual({ prompt, maxOutputTokens: 10, providerOptions: { anthropic: { thinking: { type: "enabled" } } } });
  });

  it("refuses calls without a prompt, and huge ones", () => {
    expect(() => sanitizeAiOptions({})).toThrow(AiError);
    expect(() => sanitizeAiOptions(null)).toThrow(/call options/);
    expect(() => sanitizeAiOptions({ prompt: ["x".repeat(4 * 1024 * 1024)] })).toThrow(expect.objectContaining({ code: "too-large" }));
  });
});

/** A fake LanguageModelV4 that streams `parts`. */
function fakeModel(parts: Record<string, unknown>[], seen: Record<string, unknown>[] = []) {
  return {
    async doStream(options: Record<string, unknown>) {
      seen.push(options);
      return {
        stream: new ReadableStream({
          start(c) {
            for (const p of parts) c.enqueue(p);
            c.close();
          },
        }),
      };
    },
  };
}

async function collect(service: AiService, options: Record<string, unknown> = { prompt }) {
  const out: Record<string, unknown>[] = [];
  for await (const p of service({ options, signal: new AbortController().signal }) as AsyncIterable<Record<string, unknown>>) out.push(p);
  return out;
}

/** aiGateway against aiResponse, with `fetch` going straight to `handler`. */
function wire(handler: (body: unknown) => Promise<Response>) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => handler(JSON.parse(String(init.body)))) as typeof fetch;
  return () => (globalThis.fetch = realFetch);
}

describe("aiGateway + aiResponse", () => {
  it("streams parts from the gateway's model, filtered, in order", async () => {
    const seen: Record<string, unknown>[] = [];
    const hints: (string | undefined)[] = [];
    const model = fakeModel(
      [
        { type: "stream-start", warnings: [] },
        { type: "response-metadata", timestamp: new Date(0) },
        { type: "raw", rawValue: { secret: 1 } },
        { type: "text-delta", id: "1", delta: "Hi " },
        { type: "text-delta", id: "1", delta: "there" },
        { type: "finish", finishReason: "stop", usage: {} },
      ],
      seen,
    );
    const restore = wire((body) =>
      aiResponse(body, {
        model: (hint) => {
          hints.push(hint);
          return model as never;
        },
      }),
    );
    try {
      const parts = await collect(async function* (req) {
        yield* aiGateway({ url: "/api/ai" })({ ...req, model: "claude-x" }) as AsyncIterable<never>;
      });
      expect(parts.map((p) => p.type)).toEqual(["stream-start", "response-metadata", "text-delta", "text-delta", "finish"]);
      expect(parts[1].timestamp).toBeInstanceOf(Date);
      expect(hints).toEqual(["claude-x"]);
      expect(seen[0].prompt).toEqual(prompt);
      expect(seen[0].abortSignal).toBeInstanceOf(AbortSignal);
    } finally {
      restore();
    }
  });

  it("passes a 429 through with its code and message", async () => {
    const restore = wire(async () => aiErrorResponse(429, "rate-limited", "Too many requests. Try again in 20 s.", { "retry-after": "20" }));
    try {
      await expect(collect(aiGateway({ url: "/api/ai" }))).rejects.toMatchObject({ code: "rate-limited", message: "Too many requests. Try again in 20 s." });
    } finally {
      restore();
    }
  });

  it("calls a 429 without a body rate-limited too", async () => {
    const restore = wire(async () => new Response("slow down", { status: 429 }));
    try {
      await expect(collect(aiGateway({ url: "/api/ai" }))).rejects.toMatchObject({ code: "rate-limited" });
    } finally {
      restore();
    }
  });

  it("answers 400 to a bad call, without calling the model", async () => {
    let called = false;
    const res = await aiResponse({ options: { nope: 1 } }, { model: () => ((called = true), fakeModel([])) as never });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: "bad-request", message: "ai needs a prompt." } });
    expect(called).toBe(false);
  });

  it("ends the stream with the model's error", async () => {
    const res = await aiResponse(
      { options: { prompt } },
      {
        model: () => ({
          doStream: async () => {
            throw Object.assign(new Error("overloaded"), { statusCode: 529 });
          },
        }),
      },
    );
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toEqual([{ error: { code: "provider", message: "overloaded" } }]);
  });
});

/** Runs serveAiPort on one end of a channel and a call from the other. */
async function call(service: AiService | undefined, allowed: () => Promise<boolean>, budget?: AiBudget) {
  const ch = new MessageChannel();
  serveAiPort(ch.port1, service, allowed, budget);
  const got: Record<string, unknown>[] = [];
  return new Promise<Record<string, unknown>[]>((resolve) => {
    ch.port2.onmessage = (e) => {
      got.push(e.data);
      if (e.data.done || e.data.error) {
        ch.port2.close();
        resolve(got);
      }
    };
    ch.port2.postMessage({ op: "stream", options: { prompt, headers: { a: "b" } }, model: "m" });
  });
}

describe("serveAiPort", () => {
  const echo: AiService = async function* ({ options, model }) {
    yield { type: "text-delta", id: "1", delta: `${model}:${Object.keys(options).join(",")}` };
  };

  it("serves a granted call with the host's service", async () => {
    expect(await call(echo, async () => true)).toEqual([{ part: { type: "text-delta", id: "1", delta: "m:prompt" } }, { done: true }]);
  });

  it("refuses when the permission is denied, before calling the service", async () => {
    let called = false;
    const got = await call(async function* () {
      called = true;
    }, async () => false);
    expect(got).toEqual([{ error: { code: "denied", message: expect.any(String) } }]);
    expect(called).toBe(false);
  });

  it("says unavailable when the host has no AI service", async () => {
    expect(await call(undefined, async () => true)).toEqual([{ error: { code: "unavailable", message: expect.any(String) } }]);
  });

  it("passes the service's error code to the app", async () => {
    const got = await call(async function* () {
      throw new AiError("rate-limited", "Slow down.");
    }, async () => true);
    expect(got).toEqual([{ error: { code: "rate-limited", message: "Slow down." } }]);
  });
});

describe("an embed's AI spend limit", () => {
  const memory = (): SpendStore & { value: string | null } => ({
    value: null,
    get() {
      return this.value;
    },
    set(v) {
      this.value = v;
    },
  });
  // Haiku 5.5 at $0.10 in, $0.50 out per 1M tokens: 1,000 in and 1,000 out is 600 micro-dollars.
  const priced: AiService = async function* () {
    yield { type: "response-metadata", modelId: "claude-haiku-5-5-20261101" };
    yield { type: "text-delta", id: "1", delta: "hi" };
    yield { type: "finish", finishReason: "stop", usage: { inputTokens: { total: 1000 }, outputTokens: { total: 1000 } } };
  };

  it("meters each call at the served model's price and refuses once the app spent its limit today", async () => {
    const store = memory();
    let limit: number | null = 0.01;
    const budget = aiBudget("did:key:a", () => limit, store);
    for (let i = 0; i < 17; i++) expect((await call(priced, async () => true, budget)).at(-1)).toEqual({ done: true });
    // 17 calls are $0.0102: the 18th doesn't start.
    let called = false;
    const got = await call(async function* () {
      called = true;
    }, async () => true, budget);
    expect(got).toEqual([{ error: { code: "over-limit", message: "This app reached its AI spend limit for today on this site ($0.01/day)." } }]);
    expect(called).toBe(false);
    expect(JSON.parse(store.value!).apps).toEqual({ "did:key:a": 17 * 600 });
    // Another app on the same site has its own; no limit runs again.
    expect((await call(priced, async () => true, aiBudget("did:key:b", () => 0.01, store))).at(-1)).toEqual({ done: true });
    limit = null;
    expect((await call(priced, async () => true, budget)).at(-1)).toEqual({ done: true });
  });

  it("starts each UTC day over, and prices an unknown model as the dearest", async () => {
    const store = memory();
    store.set(JSON.stringify({ day: "2000-01-01", apps: { "did:key:a": 1e12 } }));
    const budget = aiBudget("did:key:a", () => 5, store);
    const unknown: AiService = async function* () {
      yield { type: "finish", finishReason: "stop", usage: { inputTokens: { total: 1000 }, outputTokens: { total: 1000 } } };
    };
    expect((await call(unknown, async () => true, budget)).at(-1)).toEqual({ done: true });
    // The call's hint ("m") isn't in the price table: $10 in, $50 out.
    expect(JSON.parse(store.value!).apps).toEqual({ "did:key:a": 60_000 });
  });
});

describe("loadBundle", () => {
  async function signed() {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const did = didKeyFor(raw);
    const wbn = packFiles([{ path: "/index.html", body: "<!doctype html><title>Hi</title>" }]);
    return { did, bytes: await signBundle(wbn, did, [webCryptoSigner(pair.privateKey, raw)]) };
  }

  it("reads the identity and origin label of a signed bundle", async () => {
    const { did, bytes } = await signed();
    const b = await loadBundle(bytes);
    expect(b.id).toBe(did);
    expect(b.signed).toBe(true);
    expect(b.key).toBe(await labelForId(did));
    expect(b.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(sandboxOrigin("https://{key}.apps.auiusercontent.com", b.key)).toBe(`https://${b.key}.apps.auiusercontent.com`);
  });

  it("refuses unsigned and tampered bundles", async () => {
    const wbn = packFiles([{ path: "/index.html", body: "x" }]);
    // Unsigned bytes have no URL to be.
    await expect(loadBundle(wbn)).rejects.toMatchObject({ code: "unsigned" });
    const { bytes } = await signed();
    const tampered = bytes.slice();
    tampered[tampered.length - 5] ^= 1;
    await expect(loadBundle(tampered)).rejects.toBeInstanceOf(EmbedError);
    await expect(loadBundle(tampered)).rejects.toMatchObject({ code: "bad-signature" });
  });

  it("needs {key} in the sandbox template", () => {
    expect(() => sandboxOrigin("https://apps.example.com", "abc")).toThrow(/\{key\}/);
  });
});

describe("pack", () => {
  it("packs a built folder into a .wbn, with the hash in the name", async () => {
    const { mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { Bundle } = await import("wbn");
    const { pack } = await import("../../packages/appos-client/src/pack");
    const dir = mkdtempSync(join(scratch, "pack-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>Packed</title>");
    writeFileSync(join(dir, "assets", "app.js"), "console.log(1)");
    writeFileSync(join(dir, ".DS_Store"), "junk");
    const r = await pack({ dir, out: join(dir, "out", "app.[hash].wbn") });
    expect(r.out).toBe(join(dir, "out", `app.${r.hash.slice(0, 12)}.wbn`));
    expect(r.files).toBe(2);
    const bundle = new Bundle(readFileSync(r.out));
    expect(bundle.urls.sort()).toEqual(["/", "/assets/app.js", "/index.html"]);
    expect(bundle.getResponse("/assets/app.js").headers["content-type"]).toMatch(/javascript/);
  });

  it("leaves out the declarations a library build (aui-build) writes beside its JavaScript", async () => {
    const { mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { Bundle } = await import("wbn");
    const { pack } = await import("../../packages/appos-client/src/pack");
    const dir = mkdtempSync(join(scratch, "pack-"));
    mkdirSync(join(dir, "lib"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>Packed</title>");
    writeFileSync(join(dir, "lib", "index.js"), "export const x = 1;");
    writeFileSync(join(dir, "lib", "index.d.ts"), "export declare const x = 1;");
    writeFileSync(join(dir, "lib", "index.d.ts.map"), "{}");
    writeFileSync(join(dir, "lib", "node.d.cts"), "export {};");
    const r = await pack({ dir, out: join(dir, "out", "app.wbn") });
    expect(new Bundle(readFileSync(r.out)).urls.sort()).toEqual(["/", "/index.html", "/lib/index.js"]);
  });
});

describe("the Vite plugin", () => {
  /** A Vite app in a new folder: index.html, a script and a public/ manifest. */
  async function app() {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const root = mkdtempSync(join(scratch, "vite-"));
    mkdirSync(join(root, "public"));
    writeFileSync(join(root, "index.html"), '<!doctype html><title>Vite app</title><script type="module" src="/main.ts"></script>');
    writeFileSync(join(root, "main.ts"), 'document.title = "ran";');
    writeFileSync(join(root, "public", "manifest.webmanifest"), '{"name":"Vite app"}');
    return root;
  }

  it("packs what vite build writes into out, relative to the root, with [hash] in the name", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { Bundle } = await import("wbn");
    const { build } = await import("vite");
    const { appos } = await import("../../packages/appos-client/src/vite");
    const root = await app();
    await build({ root, configFile: false, logLevel: "silent", plugins: [appos({ out: "../packed/app.[hash].wbn" })] });
    const packed = join(root, "..", "packed");
    const [name] = readdirSync(packed);
    expect(name).toMatch(/^app\.[0-9a-f]{12}\.wbn$/);
    const urls = new Bundle(readFileSync(join(packed, name))).urls.sort();
    expect(urls).toEqual(expect.arrayContaining(["/", "/index.html", "/manifest.webmanifest"]));
    expect(urls.some((u) => /^\/assets\/index-[\w-]+\.js$/.test(u))).toBe(true);
  });

  it("writes dist/app.wbn by default, the only file in dist/, and leaves a failed build and vite dev alone", async () => {
    const { existsSync, mkdirSync, readdirSync, writeFileSync } = await import("node:fs");
    const { build, createServer } = await import("vite");
    const { appos } = await import("../../packages/appos-client/src/vite");
    const root = await app();
    mkdirSync(join(root, "dist"));
    writeFileSync(join(root, "dist", "index.html"), "a build from before");
    await build({ root, configFile: false, logLevel: "silent", plugins: [appos()] });
    expect(readdirSync(join(root, "dist"))).toEqual(["app.wbn"]);
    expect(existsSync(join(root, "node_modules/.appos/dist/index.html"))).toBe(true);

    // build.outDir names the folder; an out elsewhere leaves it alone.
    await build({ root, configFile: false, logLevel: "silent", build: { outDir: "web" }, plugins: [appos()] });
    expect(readdirSync(join(root, "web"))).toEqual(["app.wbn"]);
    await build({ root, configFile: false, logLevel: "silent", plugins: [appos({ out: "elsewhere/app.wbn" })] });
    expect(readdirSync(join(root, "dist"))).toEqual(["app.wbn"]);
    expect(existsSync(join(root, "elsewhere/app.wbn"))).toBe(true);

    const broken = await app();
    writeFileSync(join(broken, "main.ts"), 'import "./missing.ts";');
    await expect(build({ root: broken, configFile: false, logLevel: "silent", plugins: [appos()] })).rejects.toThrow(/missing\.ts/);
    expect(existsSync(join(broken, "dist", "app.wbn"))).toBe(false);

    const dev = await app();
    const server = await createServer({ root: dev, configFile: false, logLevel: "silent", server: { port: 0 }, plugins: [appos()] });
    try {
      await server.listen();
      await server.transformRequest("/main.ts");
    } finally {
      await server.close();
    }
    expect(existsSync(join(dev, "dist", "app.wbn"))).toBe(false);
  });

  it("writes, links and serves a manifest for an app whose source has none, named for its <title> or package.json", async () => {
    const { readFileSync, rmSync, writeFileSync } = await import("node:fs");
    const { Bundle } = await import("wbn");
    const { build, createServer } = await import("vite");
    const { appos } = await import("../../packages/appos-client/src/vite");
    const { readManifest } = await import("../../src/lib/swbn/manifest");
    const root = await app();
    rmSync(join(root, "public", "manifest.webmanifest"));
    writeFileSync(join(root, "index.html"), '<!doctype html><title> Tom &amp; Jerry </title><script type="module" src="/main.ts"></script>');
    await build({ root, configFile: false, logLevel: "silent", plugins: [appos()] });
    expect(JSON.parse(readFileSync(join(root, "node_modules/.appos/dist", "manifest.webmanifest"), "utf8"))).toEqual({ name: "Tom & Jerry", start_url: "/" });
    expect(readFileSync(join(root, "node_modules/.appos/dist", "index.html"), "utf8")).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    const wbn = readFileSync(join(root, "dist", "app.wbn"));
    expect(new Bundle(wbn).urls).toContain("/manifest.webmanifest");
    expect(readManifest(wbn).did).toBeUndefined();

    // No <title>: the package's name, without its scope.
    writeFileSync(join(root, "index.html"), '<!doctype html><script type="module" src="/main.ts"></script>');
    writeFileSync(join(root, "package.json"), '{"name":"@acme/todo"}');
    await build({ root, configFile: false, logLevel: "silent", plugins: [appos()] });
    expect(JSON.parse(readFileSync(join(root, "node_modules/.appos/dist", "manifest.webmanifest"), "utf8")).name).toBe("todo");

    const server = await createServer({ root, configFile: false, logLevel: "silent", server: { port: 0, host: "127.0.0.1" }, plugins: [appos()] });
    try {
      await server.listen();
      const base = server.resolvedUrls!.local[0];
      expect(await (await fetch(new URL("manifest.webmanifest", base))).json()).toEqual({ name: "todo", start_url: "/" });
      expect(await (await fetch(base)).text()).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    } finally {
      await server.close();
    }
  });

  it("keeps the app's own manifest, linking public/'s when the page links none, and writes none", async () => {
    const { existsSync, readFileSync, renameSync, writeFileSync } = await import("node:fs");
    const { build } = await import("vite");
    const { appos } = await import("../../packages/appos-client/src/vite");
    const root = await app();
    await build({ root, configFile: false, logLevel: "silent", plugins: [appos()] });
    expect(readFileSync(join(root, "node_modules/.appos/dist", "manifest.webmanifest"), "utf8")).toBe('{"name":"Vite app"}');
    expect(readFileSync(join(root, "node_modules/.appos/dist", "index.html"), "utf8")).toContain('<link rel="manifest" href="/manifest.webmanifest">');

    const json = await app();
    renameSync(join(json, "public", "manifest.webmanifest"), join(json, "public", "manifest.json"));
    await build({ root: json, configFile: false, logLevel: "silent", plugins: [appos()] });
    expect(existsSync(join(json, "node_modules/.appos/dist", "manifest.webmanifest"))).toBe(false);
    expect(readFileSync(join(json, "node_modules/.appos/dist", "index.html"), "utf8")).toContain('<link rel="manifest" href="/manifest.json">');

    const linked = await app();
    renameSync(join(linked, "public", "manifest.webmanifest"), join(linked, "public", "site.json"));
    writeFileSync(join(linked, "index.html"), '<!doctype html><link rel="manifest" href="/site.json"><script type="module" src="/main.ts"></script>');
    await build({ root: linked, configFile: false, logLevel: "silent", plugins: [appos()] });
    expect(existsSync(join(linked, "node_modules/.appos/dist", "manifest.webmanifest"))).toBe(false);
    expect(readFileSync(join(linked, "node_modules/.appos/dist", "index.html"), "utf8").match(/rel="manifest"/g)).toHaveLength(1);
  });

  it("adds, writes and serves no manifest with manifest: false", async () => {
    const { existsSync, readFileSync, rmSync } = await import("node:fs");
    const { build } = await import("vite");
    const { appos } = await import("../../packages/appos-client/src/vite");
    const root = await app();
    rmSync(join(root, "public", "manifest.webmanifest"));
    await build({ root, configFile: false, logLevel: "silent", plugins: [appos({ manifest: false })] });
    expect(existsSync(join(root, "node_modules/.appos/dist", "manifest.webmanifest"))).toBe(false);
    expect(readFileSync(join(root, "node_modules/.appos/dist", "index.html"), "utf8")).not.toContain('rel="manifest"');

    // Nor a link to public/'s.
    const own = await app();
    await build({ root: own, configFile: false, logLevel: "silent", plugins: [appos({ manifest: false })] });
    expect(readFileSync(join(own, "node_modules/.appos/dist", "index.html"), "utf8")).not.toContain('rel="manifest"');
  });
});
