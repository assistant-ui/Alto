// node --test workers/cloud/mint-unlist.test.ts
// Only a store's owner unlists and relists its apps (workers/cloud/mint.ts), in workerd (Miniflare) with the cloud
// Worker as it is deployed. An unlisted app is off the store's catalog and its feed lists nothing, while its DID
// document still resolves, so installed copies keep verifying.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { build } from "esbuild-wasm";
import { packFiles } from "../dashboard/src/lib/pack.ts";

const OWNER = "user_owner";
const STRANGER = "user_stranger";

let mf: { dispatchFetch(url: string, init?: RequestInit): Promise<Response>; dispose(): Promise<void> };

/** A Mint call as `user`, through its one door (mintCall): its answer, or "<status> <code>" for a refusal. */
async function call(user: string, op: string, input: Record<string, unknown> = {}): Promise<any> {
  const res = await mf.dispatchFetch(`http://cloud/call?user=${user}`, { method: "POST", body: JSON.stringify({ op, input }) });
  const body = (await res.json()) as any;
  return res.ok ? body : `${res.status} ${body.code}`;
}

/** The same call straight to the store `store`'s object, past mintCall's routing. */
async function storeCall(store: string, user: string, op: string, input: Record<string, unknown> = {}): Promise<any> {
  const res = await mf.dispatchFetch(`http://cloud/store?store=${store}&user=${user}`, { method: "POST", body: JSON.stringify({ op, input }) });
  const body = (await res.json()) as any;
  return res.ok ? body : `${res.status} ${body.code}`;
}

async function deploy(user: string, app: string, version: string): Promise<any> {
  const bytes = packFiles([
    { path: "/index.html", body: `<!doctype html><link rel="manifest" href="/manifest.webmanifest">` },
    { path: "/manifest.webmanifest", body: JSON.stringify({ name: "Notes", version }) },
  ]);
  const res = await mf.dispatchFetch(`http://cloud/deploy?user=${user}&app=${app}`, { method: "POST", body: bytes as Uint8Array<ArrayBuffer> });
  const body = (await res.json()) as any;
  assert.ok(res.ok, JSON.stringify(body));
  return body.deployment;
}

/** A public file (/mint/<store>/…), as Mint serves it: its JSON, or null for none. */
async function file(store: string, app: string | undefined, name: string): Promise<any> {
  return (await mf.dispatchFetch(`http://cloud/public?store=${store}&file=${name}${app ? `&app=${app}` : ""}`)).json();
}

before(async () => {
  const cloud = (await build({ stdin: { contents: `export * as cloud from "./worker.ts"; export * as mint from "./mint.ts";`, resolveDir: "workers/cloud", loader: "ts" }, bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser", "import"], external: ["cloudflare:*", "node:*"], logLevel: "error" })).outputFiles[0].text;
  const classes = ["AppRunner", "AppStore", "KeyStore", "Inbox", "LiveFile", "FileQuota", "AiAccount", "HookRelay", "SignInRenewals", "Drive", "Directory", "OAuthClients", "Workspace", "GithubAccount", "MintStore", "DbatStore"];
  const entrypoints = ["Gateway", "Tail", "InstanceApi", "AppEntry", "ShellEntry"];
  const main = `import { cloud, mint } from "./cloud.js";
${[...classes, ...entrypoints].map((c) => `export const ${c} = cloud.${c};`).join("\n")}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const q = url.searchParams;
    const user = q.get("user");
    try {
      if (url.pathname === "/call") {
        const { op, input } = await request.json();
        return Response.json(await mint.mintCall(ctx.exports, user, op, input));
      }
      if (url.pathname === "/store") {
        const { op, input } = await request.json();
        const r = await ctx.exports.MintStore.getByName("s:" + q.get("store")).call(user, op, input);
        return "ok" in r ? Response.json(r.ok) : Response.json(r.refused, { status: r.refused.status });
      }
      if (url.pathname === "/public") return Response.json(await mint.mintPublic(ctx.exports, q.get("store"), q.get("app") ?? undefined, q.get("file")));
      return Response.json(await mint.mintDeploy(ctx.exports, user, { app: q.get("app"), bytes: new Uint8Array(await request.arrayBuffer()) }));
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
            APPOS_SHELL_ORIGINS: { type: "text", value: "https://appos.example.com" },
            AUI_ISSUER: { type: "text", value: "https://accounts.example.test" },
            AUI_AUDIENCE: { type: "text", value: "https://appos.example.com" },
          },
          exports: Object.fromEntries(classes.map((c) => [c, { type: "durable-object", storage: "sqlite" }])),
        },
        // Mint's own DID documents are read from its store; nothing here goes out.
        dev: { outboundService: { type: "fetcher", handler: () => new Response("not found", { status: 404 }) } },
      },
    ],
  });
  assert.equal((await call(OWNER, "create-store", { store: "acme" })).store.slug, "acme");
  const d = await deploy(OWNER, "notes", "1.0.0");
  assert.equal((await call(OWNER, "promote", { app: "notes", deployment: d.id })).production.build, 1);
});
after(() => mf?.dispose());

test("only the store's owner unlists and relists its apps", async () => {
  // A stranger's call goes to their own store, never the owner's: with none, there is nothing to act on.
  assert.equal(await call(STRANGER, "unlist", { app: "notes" }), "404 no-store");
  await call(STRANGER, "create-store", { store: "other" });
  assert.equal(await call(STRANGER, "unlist", { app: "notes" }), "404 no-app");
  // The owner's store refuses them too, reached as it is.
  assert.equal(await storeCall("acme", STRANGER, "unlist", { app: "notes" }), "403 forbidden");
  assert.equal((await file("acme", undefined, "catalog.json")).apps.length, 1);

  assert.equal(typeof (await call(OWNER, "unlist", { app: "notes" })).app.unlisted, "number");
  assert.equal((await call(OWNER, "unlist", { app: "notes" })).unchanged, true);
  assert.equal(await call(STRANGER, "relist", { app: "notes" }), "404 no-app");
  assert.equal(await storeCall("acme", STRANGER, "relist", { app: "notes" }), "403 forbidden");
  assert.equal((await file("acme", undefined, "catalog.json")).apps.length, 0);

  const relisted = await call(OWNER, "relist", { app: "notes" });
  assert.equal(relisted.app.unlisted, undefined);
  assert.equal(relisted.unchanged, undefined);
  assert.equal((await file("acme", undefined, "catalog.json")).apps.length, 1);
});

test("an unlisted app leaves the catalog and its feed, and its DID document still resolves", async () => {
  const listed = await call(OWNER, "app", { app: "notes" });
  const doc = await file("acme", "notes", "did.json");
  assert.equal(doc.id, listed.app.did);
  const entry = (await file("acme", undefined, "catalog.json")).apps[0];
  assert.equal(entry.id, listed.app.did);
  assert.equal((await file("acme", "notes", "updates.json")).versions[0].build, 1);

  await call(OWNER, "unlist", { app: "notes" });
  assert.deepEqual(await file("acme", undefined, "catalog.json"), { name: "acme", apps: [] });
  assert.deepEqual(await file("acme", "notes", "updates.json"), { versions: [] });
  assert.deepEqual(await file("acme", "notes", "did.json"), doc);
  assert.equal(typeof (await call(OWNER, "apps")).apps[0].unlisted, "number");

  // The app is still the owner's to build: a deploy verifies against the same DID document, and promoting it goes live
  // when the app is listed again.
  const d = await deploy(OWNER, "notes", "1.0.1");
  assert.equal((await call(OWNER, "promote", { app: "notes", deployment: d.id })).production.build, 2);
  assert.deepEqual(await file("acme", "notes", "updates.json"), { versions: [] });

  await call(OWNER, "relist", { app: "notes" });
  assert.equal((await file("acme", "notes", "updates.json")).versions[0].build, 2);
  assert.equal((await file("acme", undefined, "catalog.json")).apps[0].bundle, (await call(OWNER, "app", { app: "notes" })).app.production.links.bundle);
  assert.deepEqual(await file("acme", "notes", "did.json"), doc);
});
