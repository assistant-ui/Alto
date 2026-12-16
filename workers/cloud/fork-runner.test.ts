// node --test workers/cloud/fork-runner.test.ts
// POST /actor/<id>/_fork on the cloud's own runner (AppRunner #forkCall), in workerd (Miniflare, wrangler's own copy)
// with the cloud Worker as it is deployed: real Durable Objects, facets, the Worker Loader and R2. An app's file is
// forked as a duplicate and into a fork of the app; only its owner may, from appOS's own page; the copy has the data
// (database and blobs) and none of the vault, sharing or web access; the original is untouched.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { build } from "esbuild-wasm";
import { forkWbn } from "../dashboard/src/lib/fork-bundle.ts";
import { packFiles } from "../dashboard/src/lib/pack.ts";
import { didKeyFor } from "../dashboard/src/lib/swbn/identity.ts";
import { signBundle, webCryptoSigner } from "../dashboard/src/lib/swbn/integrity.ts";
import { verifyBundle } from "../dashboard/src/lib/swbn/verify.ts";

const BACKEND = String.raw`
import { DurableObject } from "cloudflare:workers";
export class Notes extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL)");
  }
  async fetch(request) {
    const url = new URL(request.url);
    const sql = this.ctx.storage.sql;
    if (url.pathname === "/roles") return Response.json({ roles: request.headers.get("x-appos-roles") });
    if (url.pathname === "/add") {
      sql.exec("INSERT INTO notes (text) VALUES (?)", await request.text());
      return Response.json({ ok: true });
    }
    if (url.pathname === "/attach") {
      const bytes = new Uint8Array(await request.arrayBuffer());
      const key = url.searchParams.get("key");
      // Two parts, so a blob's later parts are copied too.
      await this.env.appos.blobs.put(key, bytes, { type: "text/plain" });
      await this.env.appos.blobs.put(key, bytes, { append: true });
      return Response.json({ ok: true });
    }
    if (url.pathname === "/vault") {
      // The host's vault, as runtime.ts keeps it in the file's own database: a sign-in.
      sql.exec("CREATE TABLE IF NOT EXISTS _appos_oauth (name TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)");
      sql.exec("INSERT OR REPLACE INTO _appos_oauth VALUES ('tokens:google', 'sealed', 1)");
      return Response.json({ ok: true });
    }
    if (url.pathname === "/seal") {
      // What the app keeps sealed: under the host's key for this app and owner.
      const key = await this.env.appos.sealKey();
      this.ctx.storage.kv.put("sealed-with", key);
      return Response.json({ key });
    }
    if (url.pathname === "/read") {
      const blobs = [];
      for (const b of await this.env.appos.blobs.list()) {
        const got = await this.env.appos.blobs.get(b.key);
        blobs.push([b.key, b.size, b.type, b.parts, await new Response(got.body).text()]);
      }
      const vault = sql.exec("SELECT name FROM sqlite_master WHERE name = '_appos_oauth'").toArray().length ? sql.exec("SELECT name FROM _appos_oauth").toArray() : null;
      return Response.json({
        notes: sql.exec("SELECT id, text FROM notes ORDER BY id").toArray(),
        blobs,
        sealedWith: this.ctx.storage.kv.get("sealed-with") ?? null,
        key: await this.env.appos.sealKey(),
        vault,
        owner: this.env.appos.instance.owner,
      });
    }
    return new Response("not found", { status: 404 });
  }
}`;

async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { did: didKeyFor(raw), signer: webCryptoSigner(pair.privateKey, raw) };
}

const OWNER = "user_owner";
const EDITOR = "user_editor";
let mf: { dispatchFetch(url: string, init?: RequestInit): Promise<Response>; dispose(): Promise<void> };
let app: { did: string; hash: string; swbn: Uint8Array };
let fork: { did: string; hash: string; swbn: Uint8Array };
let stranger: { did: string; hash: string; swbn: Uint8Array };

/** A signed build: `wbn` signed as a new did:key, with its hash. */
async function signed(wbn: Uint8Array) {
  const key = await newKey();
  const swbn = await signBundle(wbn, key.did, [key.signer]);
  return { did: key.did, swbn, hash: (await verifyBundle(swbn)).bundleHash };
}

before(async () => {
  const wbn = packFiles([
    { path: "/index.html", body: `<!doctype html><link rel="manifest" href="/manifest.webmanifest">` },
    { path: "/manifest.webmanifest", body: JSON.stringify({ name: "Notes", version: "1.0.0", appos: { build: 3, actors: { Notes: { main: "backend.js" } } } }) },
    { path: "/backend.js", body: BACKEND },
  ]);
  app = await signed(wbn);
  // A fork of it, as the shell makes one, and the same build under a key that claims no heritage.
  fork = await signed(forkWbn(wbn, { did: app.did, name: "Notes", version: "1.0.0", build: 3 })!);
  stranger = await signed(wbn);

  const cloud = (await build({ stdin: { contents: `export * as cloud from "./worker.ts"; export { instanceName } from "./routing.ts"; export { sha256B64 } from "./oauth.ts";`, resolveDir: "workers/cloud", loader: "ts" }, bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser", "import"], external: ["cloudflare:*", "node:*"], logLevel: "error" })).outputFiles[0].text;
  // The test's own way in: the cloud's objects, called as AppEntry calls them once it has checked a token.
  const classes = ["AppRunner", "AppStore", "KeyStore", "Inbox", "LiveFile", "FileQuota", "AiAccount", "HookRelay", "SignInRenewals", "Drive", "Directory", "OAuthClients", "Workspace", "GithubAccount", "MintStore", "DbatStore"];
  const entrypoints = ["Gateway", "Tail", "InstanceApi", "AppEntry", "ShellEntry"];
  const main = `import { cloud, instanceName, sha256B64 } from "./cloud.js";
${[...classes, ...entrypoints].map((c) => `export const ${c} = cloud.${c};`).join("\n")}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/put") return Response.json(await ctx.exports.AppStore.getByName(url.searchParams.get("did")).put(new Uint8Array(await request.arrayBuffer()), url.searchParams.get("did")));
      if (url.pathname === "/files") return Response.json(await ctx.exports.AppStore.getByName(url.searchParams.get("did")).liveWorkersOf(url.searchParams.get("user")));
      if (url.pathname === "/drive") return Response.json(await ctx.exports.Drive.getByName(url.searchParams.get("user")).list());
      if (url.pathname === "/name") return Response.json(await ctx.exports.Drive.getByName(url.searchParams.get("user")).add(url.searchParams.get("did"), url.searchParams.get("id"), url.searchParams.get("name")));
      if (url.pathname === "/link") return Response.json((await ctx.exports.AppStore.getByName(url.searchParams.get("did")).acceptInvite(url.searchParams.get("owner"), url.searchParams.get("user"))) ?? null);
      if (url.pathname === "/home") return Response.json(await ctx.exports.AppStore.getByName(url.searchParams.get("did")).homeOf(url.searchParams.get("user")));
      if (url.pathname === "/sethome") return Response.json(await ctx.exports.AppStore.getByName(url.searchParams.get("did")).setHome(url.searchParams.get("user"), "Notes", url.searchParams.get("name")));
      if (url.pathname === "/agent") {
        // An agent a person let in on a file, as the consent page and the token endpoint make one (a device grant): its grant id.
        const [app, user, className, name] = ["did", "user", "class", "name"].map((k) => url.searchParams.get(k));
        const runner = ctx.exports.AppRunner.getByName(instanceName(app, { className, name }));
        const client = "https://agent.example.test/client.json";
        const code = crypto.randomUUID();
        const made = await runner.platformAgentConsent({ app, className, user, client, name: "Agent", kind: "cimd", via: "mcp", resource: "https://appos.example.test/f", deviceCode: { hash: await sha256B64(code), expiresAt: Date.now() + 600000 } });
        if (made.error) return Response.json(made, { status: 403 });
        const redeemed = await runner.platformAgentRedeem({ app, className, grant: made.grant, secret: code, client, device: true });
        return Response.json({ grant: made.grant, ...redeemed }, { status: redeemed.error ? 403 : 200 });
      }
      const call = JSON.parse(request.headers.get("x-appos-call"));
      return await ctx.exports.AppRunner.getByName(instanceName(call.app, call.target)).fetch(new Request("http://cloud" + call.target.path + url.search, { method: request.method, headers: request.headers, body: request.body }));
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
      },
    ],
  });
  for (const b of [app, fork, stranger]) {
    const res = await mf.dispatchFetch(`http://cloud/put?did=${encodeURIComponent(b.did)}`, { method: "POST", body: b.swbn as Uint8Array<ArrayBuffer> });
    assert.equal(res.status, 200, await res.text());
  }
});
after(() => mf?.dispose());

type Who = { user?: string; shell?: boolean; via?: "cli"; app?: typeof app; cap?: "viewer" };
/** A call on a file as AppEntry hands it to the runner: who it is for, and whether appOS's own page made it. */
async function call(id: { className: string; name: string }, path: string, { user = OWNER, shell = false, via, app: as = app, cap }: Who = {}, init: RequestInit & { call?: string } = {}) {
  const c = {
    app: as.did,
    user,
    target: { kind: "actor", className: id.className, name: id.name, ...(init.call ? { call: init.call } : {}), path: init.call ? "/" : path.split("?")[0] },
    client: { version: "1.0.0", hash: as.hash },
    ...(shell ? { shell: true } : {}),
    ...(via ? { via } : {}),
    ...(cap ? { cap } : {}),
  };
  const res = await mf.dispatchFetch(`http://cloud/${path.includes("?") ? `?${path.split("?")[1]}` : ""}`, { method: init.method ?? "GET", headers: { "x-appos-call": JSON.stringify(c), ...(init.body && typeof init.body === "string" && init.call ? { "content-type": "application/json" } : {}) }, body: init.body });
  const text = await res.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, role: res.headers.get("x-appos-role") };
}
const key = (id: string) => ({ className: "Notes", name: id.split("-").slice(2).join("-") });
const forkCall = (file: { className: string; name: string }, body: unknown, who: Who = { shell: true }) => call(file, "/", who, { method: "POST", call: "_fork", body: JSON.stringify(body) });
/** _fork until the copy is whole (202s in between). */
async function forkWhole(file: { className: string; name: string }, body: Record<string, unknown>) {
  let r = await forkCall(file, body);
  let steps = 1;
  while (r.status === 202) {
    r = await forkCall(file, { ...(body.app ? { app: body.app } : {}), fork: r.body.fork });
    steps++;
  }
  return { ...r, steps };
}

test("_fork is owner only, from appOS's page, and copies the data and nothing else", async () => {
  const file = { className: "Notes", name: "original-file-key" };
  const made = await call(file, "/", {}, { method: "POST", call: "_create" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  // Its name in its owner's files, as AppEntry gives a new file one.
  assert.equal((await mf.dispatchFetch(`http://cloud/name?did=${encodeURIComponent(app.did)}&user=${OWNER}&id=cloud-Notes-${file.name}&name=Plan`)).status, 200);
  for (const text of ["first", "second", "third"]) assert.equal((await call(file, "/add", {}, { method: "POST", body: text })).status, 200);
  assert.equal((await call(file, "/attach?key=report.txt", {}, { method: "POST", body: "attached " })).status, 200);
  assert.equal((await call(file, "/seal", {}, { method: "POST" })).status, 200);
  assert.equal((await call(file, "/vault", {}, { method: "POST" })).status, 200);
  // Shared with an editor (someone the owner shared with before), who can read it through the app.
  assert.equal((await mf.dispatchFetch(`http://cloud/link?did=${encodeURIComponent(app.did)}&owner=${OWNER}&user=${EDITOR}`)).status, 200);
  assert.equal((await call(file, "/", { shell: true }, { method: "POST", call: "_members", body: JSON.stringify({ user: EDITOR, role: "editor" }) })).status, 200);
  const original = (await call(file, "/read")).body;
  assert.deepEqual(original.notes.map((n: { text: string }) => n.text), ["first", "second", "third"]);
  assert.deepEqual(original.blobs, [["report.txt", 18, "text/plain", 2, "attached attached "]]);
  assert.deepEqual(original.vault, [{ name: "tokens:google" }]);
  assert.equal(original.sealedWith, original.key);

  // Who may not: an editor (even from appOS's page), the app's own call, a CLI.
  assert.deepEqual([(await forkCall(file, {}, { user: EDITOR, shell: true })).status, (await forkCall(file, {}, { user: EDITOR, shell: true })).body.error], [403, "forbidden"]);
  assert.equal((await forkCall(file, {}, { user: "user_stranger", shell: true })).status, 403);
  assert.equal((await forkCall(file, {}, {})).body.error, "shell-only");
  assert.equal((await forkCall(file, {}, { shell: true, via: "cli" })).body.error, "shell-only");
  // Nor into an app that isn't a fork of this one, or one this host has no build of.
  assert.equal((await forkCall(file, { app: stranger.did, hash: stranger.hash })).body.error, "not-a-fork");
  assert.equal((await forkCall(file, { app: fork.did, hash: "0".repeat(128) })).body.error, "bundle-unknown");
  assert.equal((await mf.dispatchFetch(`http://cloud/files?did=${encodeURIComponent(app.did)}&user=${OWNER}`).then((r) => r.json()) as unknown[]).length, 1, "a refused fork leaves no file");

  // A duplicate, under the same app.
  const dup = await forkWhole(file, {});
  assert.equal(dup.status, 201, JSON.stringify(dup.body));
  assert.equal(dup.body.app, app.did);
  assert.equal(dup.body.title, "Plan (2)");
  const copy = (await call(key(dup.body.id), "/read")).body;
  assert.deepEqual(copy.notes, original.notes);
  assert.deepEqual(copy.blobs, original.blobs);
  assert.equal(copy.vault, null, "the vault is never copied");
  assert.equal(copy.owner, OWNER);
  // One member, its owner: the editor of the original isn't on the copy.
  assert.equal((await call(key(dup.body.id), "/read", { user: EDITOR })).status, 403);
  assert.equal((await call(file, "/read", { user: EDITOR })).status, 200);

  // Into a fork of the app: its own file, of the fork's DID.
  const forked = await forkWhole(file, { app: fork.did, hash: fork.hash });
  assert.equal(forked.status, 201, JSON.stringify(forked.body));
  assert.equal(forked.body.app, fork.did);
  assert.equal(forked.body.title, "Plan (3)");
  const inFork = (await call(key(forked.body.id), "/read", { app: fork })).body;
  assert.deepEqual(inFork.notes, original.notes);
  assert.deepEqual(inFork.blobs, original.blobs);
  assert.equal(inFork.vault, null);
  // What the original sealed is there as bytes, but the fork's key is another: it can't open them.
  assert.equal(inFork.sealedWith, original.key);
  assert.notEqual(inFork.key, original.key);
  // The fork's file is not the original app's: that app's token finds nothing there.
  assert.equal((await call(key(forked.body.id), "/read")).status, 404);

  // The copies are files of their own: a change in one is in no other.
  assert.equal((await call(key(forked.body.id), "/add", { app: fork }, { method: "POST", body: "in the fork" })).status, 200);
  assert.equal((await call(key(dup.body.id), "/add", {}, { method: "POST", body: "in the duplicate" })).status, 200);
  const ids = (r: { body: { notes: { id: number; text: string }[] } }) => r.body.notes.map((n) => `${n.id}:${n.text}`);
  assert.deepEqual(ids(await call(key(forked.body.id), "/read", { app: fork })), ["1:first", "2:second", "3:third", "4:in the fork"]);
  assert.deepEqual(ids(await call(key(dup.body.id), "/read")), ["1:first", "2:second", "3:third", "4:in the duplicate"]);
  // The original: as it was, vault, sharing and all.
  assert.deepEqual((await call(file, "/read")).body, original);
  const files = async (b: typeof app) => ((await (await mf.dispatchFetch(`http://cloud/files?did=${encodeURIComponent(b.did)}&user=${OWNER}`)).json()) as unknown[]).length;
  assert.deepEqual([await files(app), await files(fork)], [2, 1]);
});

test("a call capped to viewer (a file another app shows, appos.embedFile) runs as a viewer, its owner's too", async () => {
  const file = { className: "Notes", name: "capped-file-key" };
  assert.equal((await call(file, "/", {}, { method: "POST", call: "_create" })).status, 201);
  // Uncapped, the owner is the owner everywhere.
  const own = await call(file, "/roles");
  assert.deepEqual([own.body.roles, own.role], ["owner", "owner"]);
  // Capped: the app's fetch(), the answer's x-appos-role and _info all say viewer, and _info shows no grants.
  const capped = await call(file, "/roles", { cap: "viewer" });
  assert.deepEqual([capped.status, capped.body.roles, capped.role], [200, "viewer", "viewer"]);
  const info = await call(file, "/", { cap: "viewer" }, { call: "_info" });
  assert.deepEqual([info.body.roles, info.body.isOwner, info.body.grants], [["viewer"], false, undefined]);
  // The owner's own platform calls are refused: no fork, no members, no Trash.
  assert.equal((await forkCall(file, {}, { shell: true, cap: "viewer" })).status, 403);
  assert.equal((await call(file, "/", { shell: true, cap: "viewer" }, { method: "POST", call: "_members", body: JSON.stringify({ user: EDITOR, role: "editor" }) })).status, 403);
  assert.equal((await call(file, "/", { shell: true, cap: "viewer" }, { method: "POST", call: "_delete" })).status, 403);
  // Someone with no role stays out: the cap lowers a role, never gives one.
  assert.equal((await call(file, "/roles", { user: "user_stranger", cap: "viewer" })).status, 403);
  assert.equal((await call(file, "/roles")).body.roles, "owner");
});

test("a file another app shows can't be left from its frame, so its owner's agents stay; a member still leaves", async () => {
  const file = { className: "Notes", name: "leave-file-key" };
  assert.equal((await call(file, "/", {}, { method: "POST", call: "_create" })).status, 201);
  assert.equal((await mf.dispatchFetch(`http://cloud/link?did=${encodeURIComponent(app.did)}&owner=${OWNER}&user=${EDITOR}`)).status, 200);
  assert.equal((await call(file, "/", { shell: true }, { method: "POST", call: "_members", body: JSON.stringify({ user: EDITOR, role: "editor" }) })).status, 200);
  const agentOf = async (user: string) => {
    const res = await mf.dispatchFetch(`http://cloud/agent?did=${encodeURIComponent(app.did)}&user=${user}&class=${file.className}&name=${file.name}`);
    const body = (await res.json()) as { grant: string };
    assert.equal(res.status, 200, JSON.stringify(body));
    return body.grant;
  };
  const ownerAgent = await agentOf(OWNER);
  const editorAgent = await agentOf(EDITOR);
  const agents = async () => ((await call(file, "/", { shell: true }, { call: "_agents" })).body.agents as { id: string }[]).map((a) => a.id).sort();
  assert.deepEqual(await agents(), [ownerAgent, editorAgent].sort());
  // DELETE _members { user: <self> }, as any app's own code may send it, with the cap an embed's frame sends.
  const leave = (user: string, cap?: "viewer") => call(file, "/", { user, cap }, { method: "DELETE", call: "_members", body: JSON.stringify({ user }) });

  // Capped, its owner doesn't leave their own file, and their agent keeps its grant.
  const owner = await leave(OWNER, "viewer");
  assert.equal(owner.status, 403, JSON.stringify(owner.body));
  // Nor does a member: nothing done in the slot changes who is on the file.
  assert.equal((await leave(EDITOR, "viewer")).status, 403);
  assert.deepEqual(await agents(), [ownerAgent, editorAgent].sort());
  assert.deepEqual((await call(file, "/", {}, { call: "_members" })).body, { owner: OWNER, roles: { [EDITOR]: "editor" }, invited: {} });

  // Uncapped, the owner still can't leave, and a member leaves with their agents.
  assert.equal((await leave(OWNER)).status, 400);
  const left = await leave(EDITOR);
  assert.deepEqual([left.status, left.body], [200, { left: true }]);
  assert.equal((await call(file, "/roles", { user: EDITOR })).status, 403);
  assert.deepEqual(await agents(), [ownerAgent]);
});

test("a file with many blob parts is forked over several calls", async () => {
  const file = { className: "Notes", name: "big-file-key" };
  assert.equal((await call(file, "/", {}, { method: "POST", call: "_create" })).status, 201);
  for (let i = 0; i < 60; i++) assert.equal((await call(file, `/attach?key=b${String(i).padStart(2, "0")}`, {}, { method: "POST", body: `blob ${i} ` })).status, 200);
  const first = await forkCall(file, {});
  assert.equal(first.status, 202, JSON.stringify(first.body));
  // Not a file until it is whole: nothing lists it, nothing opens it.
  assert.equal((await call(key(first.body.fork), "/read")).status, 404);
  const done = await forkWhole(file, {});
  assert.equal(done.status, 201);
  assert.ok(done.steps > 1);
  const whole = await forkCall(file, { fork: first.body.fork });
  assert.equal(whole.status, 201, JSON.stringify(whole.body));
  const copy = (await call(key(whole.body.id), "/read")).body;
  assert.equal(copy.blobs.length, 60);
  assert.deepEqual(copy.blobs[59], ["b59", 16, "text/plain", 2, "blob 59 blob 59 "]);
});
