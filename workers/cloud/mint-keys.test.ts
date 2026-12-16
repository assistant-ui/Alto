// node --test workers/cloud/mint-keys.test.ts
// Mint signs an app's .wbn with a key it holds for the app (AUI-854: mintSign, key-add and the rest in workers/cloud/mint.ts),
// in workerd (Miniflare) with the cloud Worker as it is deployed. The app's DID document is served by the test
// (outboundService), with test keys only, and the clock moved by an offset on Date.now (/skew).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { build } from "esbuild-wasm";
import { packFiles } from "../dashboard/src/lib/pack.ts";
import { didKeyFor } from "../dashboard/src/lib/swbn/identity.ts";
import { parseSignedBundle } from "../dashboard/src/lib/swbn/integrity.ts";
import { fromBase64, toBase64Url } from "../dashboard/src/lib/swbn/keys.ts";
import { partsProof } from "../dashboard/src/lib/swbn/parts.ts";
import { verifyBundle } from "../dashboard/src/lib/swbn/verify.ts";

const DID = "did:web:held.example.com";
const DOC_URL = "https://held.example.com/.well-known/did.json";
const OTHER = "did:web:other.example.com";
const OWNER = "user_owner";
const STRANGER = "user_stranger";

async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  return { raw, pkcs8, multikey: didKeyFor(raw).slice("did:key:".length), publicKey: pair.publicKey };
}
type Key = Awaited<ReturnType<typeof newKey>>;

const didDoc = (keys: Key[]) => ({
  id: DID,
  verificationMethod: keys.map((k, i) => ({ id: `${DID}#k${i}`, type: "Multikey", controller: DID, publicKeyMultibase: k.multikey })),
  assertionMethod: keys.map((_, i) => `${DID}#k${i}`),
});

/** The app's .wbn: its manifest names `did` (none when undefined). */
const wbn = (did: string | undefined, build = 1) =>
  packFiles([
    { path: "/index.html", body: `<!doctype html><link rel="manifest" href="/manifest.webmanifest">` },
    { path: "/manifest.webmanifest", body: JSON.stringify({ name: "Held", version: `1.0.${build}`, appos: { ...(did ? { did } : {}), build } }) },
  ]);

let listed: Key[] = [];
let mf: { dispatchFetch(url: string, init?: RequestInit): Promise<Response>; dispose(): Promise<void> };
let appKey: Key;

/** A Mint call as `user`: its answer, or "<status> <code>" for a refusal. */
async function call(user: string, op: string, input: Record<string, unknown>): Promise<any> {
  const res = await mf.dispatchFetch(`http://cloud/call?user=${user}`, { method: "POST", body: JSON.stringify({ op, input }) });
  const body = (await res.json()) as any;
  return res.ok ? body : `${res.status} ${body.code}`;
}

/** A sign as `user`: the signed bundle and its headers, or "<status> <code>". */
async function sign(user: string, bytes: Uint8Array): Promise<{ swbn: Uint8Array; hash: string; proof: string; did: string } | string> {
  const res = await mf.dispatchFetch(`http://cloud/sign?user=${user}`, { method: "POST", body: bytes as Uint8Array<ArrayBuffer> });
  if (!res.ok) { const t = await res.text(); try { return `${res.status} ${JSON.parse(t).code}`; } catch { return t.slice(0, 600); } }
  return { swbn: new Uint8Array(await res.arrayBuffer()), hash: res.headers.get("x-hash")!, proof: res.headers.get("x-proof")!, did: res.headers.get("x-did")! };
}

before(async () => {
  appKey = await newKey();
  const cloud = (await build({ stdin: { contents: `export * as cloud from "./worker.ts"; export * as mint from "./mint.ts";`, resolveDir: "workers/cloud", loader: "ts" }, bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser", "import"], external: ["cloudflare:*", "node:*"], logLevel: "error", banner: { js: `{ const now = Date.now; globalThis.__skew = 0; Date.now = () => now() + globalThis.__skew; }` } })).outputFiles[0].text;
  const classes = ["AppRunner", "AppStore", "KeyStore", "Inbox", "LiveFile", "FileQuota", "AiAccount", "HookRelay", "SignInRenewals", "Drive", "Directory", "OAuthClients", "Workspace", "GithubAccount", "MintStore", "DbatStore"];
  const entrypoints = ["Gateway", "Tail", "InstanceApi", "AppEntry", "ShellEntry"];
  const main = `import { cloud, mint } from "./cloud.js";
${[...classes, ...entrypoints].map((c) => `export const ${c} = cloud.${c};`).join("\n")}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const user = url.searchParams.get("user");
    try {
      if (url.pathname === "/skew") { globalThis.__skew = Number(url.searchParams.get("ms")); return Response.json({}); }
      if (url.pathname === "/handle") return Response.json(await ctx.exports.Directory.getByName("all").claim(user, url.searchParams.get("h"), Date.now()));
      if (url.pathname === "/call") {
        const { op, input } = await request.json();
        return Response.json(await mint.mintCall(ctx.exports, user, op, input));
      }
      const s = await mint.mintSign(ctx.exports, user, new Uint8Array(await request.arrayBuffer()));
      return new Response(s.swbn, { headers: { "x-hash": s.hash, "x-proof": s.proof, "x-did": s.did } });
    } catch (e) {
      if (e && e.code && e.status) return Response.json({ code: e.code, message: e.message }, { status: e.status });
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
        // The app's DID document, as its host serves it: every other fetch is a 404.
        dev: {
          outboundService: {
            type: "fetcher",
            handler: (request: Request) =>
              request.url === DOC_URL ? new Response(JSON.stringify(didDoc(listed)), { headers: { "content-type": "application/did+json" } }) : new Response("not found", { status: 404 }),
          },
        },
      },
    ],
  });
  listed = [appKey];
  for (const [user, h] of [[OWNER, "owner"], [STRANGER, "stranger"]]) await mf.dispatchFetch(`http://cloud/handle?user=${user}&h=${h}`, { method: "POST" });
});
after(() => mf?.dispose());

test("key-add takes only a key the app's DID lists, under one owner", async () => {
  const unlisted = await newKey();
  assert.equal(await call(OWNER, "key-add", { did: DID, key: toBase64Url(unlisted.pkcs8) }), "403 not-listed");
  assert.equal(await call(OWNER, "key-add", { did: DID, key: "not a key" }), "400 bad-key");
  assert.equal(await call(OWNER, "key-add", { did: "calendar", key: toBase64Url(appKey.pkcs8) }), "400 bad-did");
  const added = await call(OWNER, "key-add", { did: DID, key: toBase64Url(appKey.pkcs8) });
  assert.deepEqual(added, { did: DID, key: appKey.multikey });
  // The answer names the public half only.
  assert.ok(!JSON.stringify(added).includes(toBase64Url(appKey.pkcs8)));
  // Holding the key too isn't enough to take it over: its owner removes it first.
  assert.equal(await call(STRANGER, "key-add", { did: DID, key: toBase64Url(appKey.pkcs8) }), "409 held");
  assert.deepEqual(await call(OWNER, "key-add", { did: DID, key: toBase64Url(appKey.pkcs8) }), { did: DID, key: appKey.multikey, replaced: true });
});

test("the owner's build comes back signed as the app, verifying with its DID document's key, with the upload's proof", async () => {
  const s = await sign(OWNER, wbn(DID));
  assert.equal(typeof s, "object", String(s));
  if (typeof s === "string") return;
  assert.equal(s.did, DID);
  assert.equal(parseSignedBundle(s.swbn).webBundleId, DID);
  const verified = await verifyBundle(s.swbn, { fetcher: async () => new Response(JSON.stringify(didDoc([appKey])), { headers: { "content-type": "application/did+json" } }) });
  assert.equal(verified.bundleHash, s.hash);
  assert.equal(verified.release.build, 1);
  // The proof the App Store upload takes (scripts/app-store.mjs upload), by the app's key, for this bundle.
  const q = new URLSearchParams(s.proof);
  const text = partsProof(DID, s.swbn.length, s.hash, Number(q.get("at")));
  assert.ok(await crypto.subtle.verify({ name: "Ed25519" }, appKey.publicKey, fromBase64(q.get("sig")!) as Uint8Array<ArrayBuffer>, new TextEncoder().encode(text)));
  // A .swbn signs as its contents.
  assert.equal(typeof (await sign(OWNER, s.swbn)), "object");
});

test("anyone but the owner is refused, as if Mint held no key; a member signs but doesn't manage", async () => {
  assert.equal(await sign(STRANGER, wbn(DID)), "404 not-held");
  assert.equal(await sign(OWNER, wbn(OTHER)), "404 not-held");
  assert.equal(await call(STRANGER, "key-share", { did: DID, member: "@stranger" }), "404 not-held");
  assert.equal(await call(STRANGER, "key-remove", { did: DID }), "404 not-held");
  assert.deepEqual(await call(OWNER, "key-share", { did: DID, member: "@stranger" }), { did: DID, members: 1 });
  assert.equal(typeof (await sign(STRANGER, wbn(DID, 2))), "object");
  assert.equal(await call(STRANGER, "key-remove", { did: DID }), "403 forbidden");
  assert.equal(await call(STRANGER, "key-share", { did: DID, member: "@owner" }), "403 forbidden");
  assert.equal(await call(OWNER, "key-share", { did: DID, member: "@nobody-here" }), "404 no-person");
  assert.deepEqual(await call(OWNER, "key-unshare", { did: DID, member: "@stranger" }), { did: DID, members: 0 });
  assert.equal(await sign(STRANGER, wbn(DID, 3)), "404 not-held");
});

test("Mint refuses what isn't the app's runnable bundle", async () => {
  assert.equal(await sign(OWNER, new TextEncoder().encode("not a bundle")), "400 not-a-bundle");
  assert.equal(await sign(OWNER, wbn(undefined)), "400 no-did");
  assert.equal(await sign(OWNER, new Uint8Array(30 * 1024 * 1024 + 1)), "413 too-big");
  // The DID no longer lists the key: what Mint signed wouldn't run, so nothing comes back.
  listed = [await newKey()];
  assert.equal(await sign(OWNER, wbn(DID, 4)), "400 refused");
  listed = [appKey];
});

test("a removed key signs nothing more", async () => {
  assert.deepEqual(await call(OWNER, "key-remove", { did: DID }), { did: DID, removed: true });
  assert.equal(await sign(OWNER, wbn(DID, 5)), "404 not-held");
  assert.equal(await call(OWNER, "key-remove", { did: DID }), "404 not-held");
});

test("a key the app rotated out gives way to the key its DID document lists now; one still listed doesn't", async () => {
  listed = [appKey];
  await call(OWNER, "key-add", { did: DID, key: toBase64Url(appKey.pkcs8) });
  const next = await newKey();
  // Both listed: the held key is still the app's.
  listed = [appKey, next];
  assert.equal(await call(STRANGER, "key-add", { did: DID, key: toBase64Url(next.pkcs8) }), "409 held");
  // The app drops the held key: the listed one takes its place, under its own holder.
  listed = [next];
  assert.deepEqual(await call(STRANGER, "key-add", { did: DID, key: toBase64Url(next.pkcs8) }), { did: DID, key: next.multikey, replaced: true });
  assert.equal(await sign(OWNER, wbn(DID, 6)), "404 not-held");
  assert.equal(await call(OWNER, "key-remove", { did: DID }), "404 not-held");
  assert.equal(typeof (await sign(STRANGER, wbn(DID, 6))), "object");
  // The rotated-out key can't come back while the document doesn't list it.
  assert.equal(await call(OWNER, "key-add", { did: DID, key: toBase64Url(appKey.pkcs8) }), "403 not-listed");
  listed = [appKey];
});

const MIN = 60 * 1000;
const skew = async (ms: number) => assert.equal((await mf.dispatchFetch(`http://cloud/skew?ms=${ms}`)).status, 200);

/** A challenge from key-challenge, as `user`, and its signature by `key` (as mint key create --key makes it). */
async function proof(user: string, key: Key) {
  const { challenge } = await call(user, "key-challenge", { did: DID });
  const priv = await crypto.subtle.importKey("pkcs8", key.pkcs8 as Uint8Array<ArrayBuffer>, { name: "Ed25519" }, false, ["sign"]);
  return { challenge, sig: toBase64Url(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, priv, new TextEncoder().encode(challenge)))) };
}
const create = async (user: string, key: Key) => call(user, "key-create", { did: DID, ...(await proof(user, key)) });

test("key-create: Mint makes the key for whoever proves control of the DID; it signs once the document lists it", async () => {
  await call(STRANGER, "key-remove", { did: DID });
  listed = [appKey];
  const made = await create(OWNER, appKey);
  assert.equal(made.did, DID);
  assert.match(made.key, /^z6Mk/);
  assert.equal(await create(OWNER, appKey), "409 has-key");
  // Not listed yet: what it signs wouldn't run, so nothing comes back.
  assert.equal(await sign(OWNER, wbn(DID, 7)), "400 refused");
  // Listed beside the publisher's own key: it signs, and the build verifies with the DID document.
  listed = [appKey, { ...appKey, multikey: made.key }];
  const s = await sign(OWNER, wbn(DID, 7));
  assert.equal(typeof s, "object", String(s));
  if (typeof s === "string") return;
  await verifyBundle(s.swbn, { fetcher: async () => new Response(JSON.stringify(didDoc(listed)), { headers: { "content-type": "application/did+json" } }) });
  // Listed, it's the app's: another controller can't take its place.
  assert.equal(await create(STRANGER, appKey), "409 held");
  assert.equal(await sign(STRANGER, wbn(DID, 8)), "404 not-held");
  listed = [appKey];
  await call(OWNER, "key-remove", { did: DID });
});

test("key-create needs a fresh proof by a key the DID lists: a stranger can't create or block, and a proof works once", async () => {
  listed = [appKey];
  const stray = await newKey();
  // No proof, or a proof by a key the DID doesn't list: refused, and nothing is held that could block the owner.
  assert.equal(await call(STRANGER, "key-create", { did: DID }), "403 no-proof");
  assert.equal(await create(STRANGER, stray), "403 bad-proof");
  const p = await proof(OWNER, appKey);
  // Another account can't use the owner's challenge.
  assert.equal(await call(STRANGER, "key-create", { did: DID, ...p }), "403 bad-proof");
  const made = await call(OWNER, "key-create", { did: DID, ...p });
  assert.match(made.key, /^z6Mk/);
  // Replayed: refused.
  await call(OWNER, "key-remove", { did: DID });
  assert.equal(await call(OWNER, "key-create", { did: DID, ...p }), "403 bad-proof");
  // Expired: refused.
  const late = await proof(OWNER, appKey);
  await skew(6 * MIN);
  assert.equal(await call(OWNER, "key-create", { did: DID, ...late }), "403 bad-proof");
  // A key Mint made that the document never listed gives way to another controller's proof; its holder signs nothing more.
  assert.match((await create(OWNER, appKey)).key, /^z6Mk/);
  const second = await newKey();
  listed = [appKey, second];
  const theirs = await create(STRANGER, second);
  assert.equal(theirs.replaced, true);
  assert.equal(await sign(OWNER, wbn(DID, 9)), "404 not-held");
  await call(STRANGER, "key-remove", { did: DID });
  listed = [appKey];
});

test("another account asking for challenges in a loop never takes the place of the owner's", async () => {
  listed = [appKey];
  const p = await proof(OWNER, appKey);
  for (let i = 0; i < 40; i++) await call(STRANGER, "key-challenge", { did: DID });
  assert.match((await call(OWNER, "key-create", { did: DID, ...p })).key, /^z6Mk/);
  // An account's own are capped: its oldest go first.
  const first = await proof(STRANGER, appKey);
  for (let i = 0; i < 5; i++) await call(STRANGER, "key-challenge", { did: DID });
  assert.equal(await call(STRANGER, "key-create", { did: DID, ...first }), "403 bad-proof");
  await call(OWNER, "key-remove", { did: DID });
});
