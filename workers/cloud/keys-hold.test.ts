// node --test workers/cloud/keys-hold.test.ts
// A stored build runs only while its DID lists a key that signed it (AppStore keysHold), in workerd (Miniflare, wrangler's
// own copy) with the cloud Worker as it is deployed: its server (AppStore serverCode, what AppEntry runs) and a LiveWorker
// on it (AppRunner #facet). The DID document is served by the test (outboundService), and the clock moved by an offset
// on Date.now, so the 10-minute re-read and the 7-day grace come round. A floor (appos.minimumBuild) counts only while
// the DID lists a key of the build that set it.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { build } from "esbuild-wasm";
import { packFiles } from "../dashboard/src/lib/pack.ts";
import { didKeyFor } from "../dashboard/src/lib/swbn/identity.ts";
import { signBundle, webCryptoSigner } from "../dashboard/src/lib/swbn/integrity.ts";
import { verifyBundle } from "../dashboard/src/lib/swbn/verify.ts";

const DID = "did:web:keys.example.com";
const DOC_URL = "https://keys.example.com/.well-known/did.json";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const BACKEND = String.raw`
import { DurableObject } from "cloudflare:workers";
export class Notes extends DurableObject {
  async fetch() { return Response.json({ ran: true }); }
}`;
const SERVER = String.raw`export default { fetch() { return new Response("server"); } };`;

async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { raw, did: didKeyFor(raw), signer: webCryptoSigner(pair.privateKey, raw) };
}
type Key = Awaited<ReturnType<typeof newKey>>;

/** A build of the app with appos.server and one actor, signed as `did` by `key`. */
async function signed(did: string, key: Key, build: number, minimumBuild?: number) {
  const wbn = packFiles([
    { path: "/index.html", body: `<!doctype html><link rel="manifest" href="/manifest.webmanifest">` },
    {
      path: "/manifest.webmanifest",
      body: JSON.stringify({
        name: "Keys",
        version: `1.0.${build}`,
        appos: { build, ...(minimumBuild ? { minimumBuild } : {}), actors: { Notes: { main: "backend.js" } }, server: { main: "_appos/server.js", routes: ["/api/x"] } },
      }),
    },
    { path: "/backend.js", body: BACKEND },
    { path: "/_appos/server.js", body: SERVER },
  ]);
  const swbn = await signBundle(wbn, did, [key.signer]);
  // The test's own check of it serves the DID document with its key.
  const fetcher = async () => new Response(JSON.stringify(didDoc([key])), { headers: { "content-type": "application/did+json" } });
  return { did, swbn, hash: (await verifyBundle(swbn, { fetcher })).bundleHash, version: `1.0.${build}` };
}
type Build = Awaited<ReturnType<typeof signed>>;

/** The DID document's keys, as the test serves it: null answers 503 (the publisher can't be reached). */
let listed: Key[] | null = [];
const didDoc = (keys: Key[]) => ({
  id: DID,
  verificationMethod: keys.map((k, i) => ({ id: `${DID}#k${i}`, type: "Multikey", controller: DID, publicKeyMultibase: k.did.slice("did:key:".length) })),
  assertionMethod: keys.map((_, i) => `${DID}#k${i}`),
});

let mf: { dispatchFetch(url: string, init?: RequestInit): Promise<Response>; dispose(): Promise<void> };
let k1: Key, k2: Key;
let old1: Build, leaked: Build, current2: Build, ownKey: Build;

const skew = async (ms: number) => assert.equal((await mf.dispatchFetch(`http://cloud/skew?ms=${ms}`)).status, 200);
async function put(b: Build) {
  const res = await mf.dispatchFetch(`http://cloud/put?did=${encodeURIComponent(b.did)}`, { method: "POST", body: b.swbn as Uint8Array<ArrayBuffer> });
  assert.equal(res.status, 200, await res.text());
}
/** What serverCode answers for a build: "runs", or the refusal's error, or "retired <floor>". */
async function server(b: Build): Promise<string> {
  const out = (await (await mf.dispatchFetch(`http://cloud/server?did=${encodeURIComponent(b.did)}&hash=${b.hash}`)).json()) as any;
  if (out.code) return "runs";
  if (out.retired) return `retired ${out.retired}`;
  return `${out.refused.status} ${out.refused.error}`;
}
/** A call on a LiveWorker made on `b`, as AppEntry hands it to the runner: its status and error. */
async function call(b: Build, name: string, init: { call?: string } = {}) {
  const c = {
    app: b.did,
    user: "user_owner",
    target: { kind: "actor", className: "Notes", name, ...(init.call ? { call: init.call } : {}), path: "/" },
    client: { version: b.version, hash: b.hash },
  };
  const res = await mf.dispatchFetch("http://cloud/", { method: init.call ? "POST" : "GET", headers: { "x-appos-call": JSON.stringify(c) } });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return `${res.status}${body.error ? ` ${body.error}` : ""}`;
}

before(async () => {
  k1 = await newKey();
  k2 = await newKey();
  old1 = await signed(DID, k1, 2);
  // K1 leaks: its holder signs a build that raises the server floor past every real one.
  leaked = await signed(DID, k1, 9, 9);
  current2 = await signed(DID, k2, 3);
  const own = await newKey();
  ownKey = await signed(own.did, own, 1);

  // Date.now moved by the test (/skew): every object of the Worker runs in this one isolate.
  const banner = `{ const now = Date.now; globalThis.__skew = 0; Date.now = () => now() + globalThis.__skew; }`;
  const cloud = (await build({ stdin: { contents: `export * as cloud from "./worker.ts"; export { instanceName } from "./routing.ts";`, resolveDir: "workers/cloud", loader: "ts" }, bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser", "import"], external: ["cloudflare:*", "node:*"], logLevel: "error", banner: { js: banner } })).outputFiles[0].text;
  const classes = ["AppRunner", "AppData", "AppStore", "KeyStore", "Inbox", "LiveFile", "FileQuota", "AiAccount", "HookRelay", "SignInRenewals", "Drive", "Directory", "OAuthClients", "Workspace", "GithubAccount", "MintStore", "DbatStore"];
  const entrypoints = ["Gateway", "Tail", "InstanceApi", "AppEntry", "ShellEntry"];
  const main = `import { cloud, instanceName } from "./cloud.js";
${[...classes, ...entrypoints].map((c) => `export const ${c} = cloud.${c};`).join("\n")}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const store = () => ctx.exports.AppStore.getByName(url.searchParams.get("did"));
    try {
      if (url.pathname === "/skew") { globalThis.__skew = Number(url.searchParams.get("ms")); return Response.json({}); }
      if (url.pathname === "/put") return Response.json(await store().put(new Uint8Array(await request.arrayBuffer()), url.searchParams.get("did")));
      if (url.pathname === "/server") return Response.json((await store().serverCode(url.searchParams.get("hash"))) ?? {});
      const call = JSON.parse(request.headers.get("x-appos-call"));
      return await ctx.exports.AppRunner.getByName(instanceName(call.app, call.target)).fetch(new Request("http://cloud" + call.target.path, { method: request.method, headers: request.headers }));
    } catch (e) {
      return new Response(String((e && e.stack) || e), { status: 500 });
    }
  },
};`;
  const { Miniflare } = await import(createRequire(createRequire(import.meta.url).resolve("wrangler/package.json")).resolve("miniflare"));
  mf = new Miniflare({
    workers: [
      {
        config: {
          name: "cloud",
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["nodejs_compat", "experimental"],
          manifest: { mainModule: "main.js", modules: { "main.js": { type: "esm", contents: main }, "cloud.js": { type: "esm", contents: cloud } } },
          env: {
            LOADER: { type: "worker-loader" },
            BLOBS: { type: "r2", name: "blobs" },
            BUNDLES: { type: "r2", name: "bundles" },
            APPOS_SHELL_ORIGINS: { type: "text", value: "https://appos.example.test" },
            AUI_ISSUER: { type: "text", value: "https://accounts.example.test" },
            AUI_AUDIENCE: { type: "text", value: "https://appos.example.test" },
            APPOS_AI_KEYS_SECRET: { type: "text", value: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64") },
          },
          exports: Object.fromEntries(classes.map((c) => [c, { type: "durable-object", storage: "sqlite" }])),
        },
        // The DID document, as its host serves it: every other fetch is a 404.
        dev: {
          outboundService: {
            type: "fetcher",
            handler: (request: Request) => {
              if (request.url !== DOC_URL) return new Response("not found", { status: 404 });
              if (!listed) return new Response("down", { status: 503 });
              return new Response(JSON.stringify(didDoc(listed)), { headers: { "content-type": "application/did+json" } });
            },
          },
        },
      },
    ],
  });
  listed = [k1, k2];
  for (const b of [old1, leaked, current2, ownKey]) await put(b);
});
after(() => mf?.dispose());

test("a removed key stops its builds; the floor it set goes with it; an unreachable DID runs on its grace", async () => {
  // Both keys listed: every build runs, and the leaked build's floor retires the real ones below it.
  assert.equal(await server(old1), "retired 9");
  assert.equal(await server(current2), "retired 9");
  assert.equal(await server(leaked), "runs");
  assert.equal(await call(old1, "file-a", { call: "_create" }), "201");
  assert.equal(await call(old1, "file-a"), "200");

  // The publisher drops K1. Within 10 minutes of the last read nothing is read again.
  listed = [k2];
  await skew(5 * MIN);
  assert.equal(await server(leaked), "runs");
  assert.equal(await call(old1, "file-a"), "200");

  // Past it: K1's builds are refused, at their server and their LiveWorker, and K2's runs, K1's floor no longer counting.
  await skew(11 * MIN);
  assert.equal(await server(leaked), "403 keys-revoked");
  assert.equal(await server(old1), "403 keys-revoked");
  assert.equal(await call(old1, "file-a"), "403 keys-revoked");
  assert.equal(await server(current2), "runs");

  // The DID can't be read: a confirmed removal stays refused, and a listed key's build runs on its last read for 7 days.
  listed = null;
  await skew(30 * MIN);
  assert.equal(await server(leaked), "403 keys-revoked");
  assert.equal(await call(old1, "file-a"), "403 keys-revoked");
  assert.equal(await server(current2), "runs");
  await skew(8 * DAY);
  assert.equal(await server(current2), "503 publisher-unavailable");

  // K1 listed again: its builds run again, and its floor is back.
  listed = [k1, k2];
  await skew(8 * DAY + 11 * MIN);
  assert.equal(await call(old1, "file-a"), "200");
  assert.equal(await server(leaked), "runs");
  assert.equal(await server(current2), "retired 9");
});

test("a did:key build never reads anything and always runs", async () => {
  listed = null;
  await skew(30 * DAY);
  assert.equal(await server(ownKey), "runs");
});
