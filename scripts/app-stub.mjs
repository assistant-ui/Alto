// pnpm app:stub <app>: an app's page (apps/<app>) on Vite's dev server, against the app's own LiveWorker running in
// this process, so a change can be seen and screenshotted live with no appOS shell, cloud or real file.
//
//   - The page is served with the app's own Vite config. Its "@assistant-ui/appos" is scripts/app-stub-client.ts: the real
//     client with the shell's side stood in for (appos.embed and appos.setSelection are kept on window.apposStub; the
//     Files app's appos.files.* is a small index in memory, scripts/app-stub-files.ts). ?role=editor (or viewer) makes the
//     page and its requests to the LiveWorker someone else's with that role.
//   - The LiveWorker is the class the manifest's appos.actors names, from the app's backend, wrapped as the platform
//     wraps it (workers/cloud/runtime.ts), over an in-memory SQLite as a Durable Object's storage (packages/host-kit/durable-sql.ts).
//     "react" in its src/ is tap's react-shim, as in its build.
//   - <url>/__appos/actor/stub/<path> reaches it. A request comes in as the owner, as from the page, unless it carries
//     x-appos-* headers of its own (an agent through its host: x-appos-user simon, x-appos-roles owner,host). Answers
//     stream, so Statewire's /sw/stream works. <url>/__appos/h is its webhook URL (env.appos.webhookUrl()).
//   - Its blobs (env.appos.blobs) are workers/cloud/blobs.ts's rules over memory, with the cloud's limits, and fail as the
//     cloud's do ("<code>: <message>"); they are gone when the stub stops.
//   - <url>/__appos/actor/stub/_rpc takes the page's liveWorker.call(method, …args), as the runner does: the class's
//     method, with the same caller.
//   - <url>/__appos/actor/stub/_oauth and <url>/dbcr/<DID>/start and /callback are host-owned sign-in
//     (workers/cloud/oauth-signin.ts), with this stub as the host and the owner always the one signed in: the clients the
//     page gives and the flows are kept in memory, and the way back from the callback is the page itself.
//   - <url>/__appos/actor/kept/<path> reaches a second LiveWorker of the class, made when first asked for, with storage
//     of its own (startStub's `kept()` answers it): another of the app's files, for a page that reads one (Draw).
//   - Its schedules never come due, and signUrl() has no address to sign at.
//   - appOS's connections are one stand-in for the page (appos.connections, appos.github: the client's appos:connections
//     asks go to <url>/__appos/connections) and the LiveWorker (env.appos.connections, env.appos.github) alike:
//     startStub's `platform.connections`, else none connected: an empty list, and GitHub or atproto "not-connected".
//
// An app with no LiveWorker in its manifest gets its page alone, on a local file (appos.liveFile() has no actor).
//
// <url>/__appos/shell[?<the page's query>] is the page inside a stand-in for appOS's shell: the page framed, and the
// shell's real embeds.ts and embed-file.ts showing what it embeds (appos.embedFile; appos.embed's pages are none here).
// An address is a file when startStub's `files` ({ address: url }, the CLI's address=url after the app) names a page
// for it, another stub's, as appOS's cloud would find the file for the person; any other address is refused, as one
// they can't open. The file's app is that stub's (its manifest at <its url>/__appos/manifest): one without
// appos.embeddableFiles is refused, and one with it runs read-only, its page given ?role=viewer as the shell caps its
// role. A shown page's hello says it is shown. appos.keep and appos.kept go to the shell's real kept.ts, in the stub
// origin's "appos-kept" IndexedDB: clear the rest of the origin's storage to see a Safari quit.
//
// It listens on the app's dev port, or the next free one, and prints the page's URL. The LiveWorker's env is the app's
// apps/<app>/.env, if it has one (git ignores it): the secrets `appos secrets` gives it in the cloud, Calendar's
// GOOGLE_* for a fake Google, say. A check script can import startStub(app, { env }) instead, which
// answers { url, close }, and `storage`, the LiveWorker's ctx.storage, for an app that has one (`kept()`: the second one's).
// Its `platform` adds to or replaces what the stub's platform gives the LiveWorker: `connections(ticket, op, input)`, say,
// for a GitHub that answers as the request's x-appos-ticket names its caller (the page's come with none).
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createServer, normalizePath } from "vite";
import { backendReactShim } from "../apps/static-app.vite.ts";

const repo = resolve(import.meta.dirname, "..");
const OWNER = "simon";

export async function startStub(app, { env = {}, platform: more = {}, files = {} } = {}) {
  const root = join(repo, "apps", app);
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  // An app with no LiveWorker (appos.actors) is its page alone, on a local file of its own.
  const [className] = Object.keys(manifest.appos.actors ?? {});
  const entry = ["backend/src/index.ts", "backend/index.ts"].map((p) => join(root, p)).find((p) => existsSync(p));

  // The platform's module (appos.js) around the app's (app.js), as workers/cloud/runtime.ts's backendModules() makes them.
  let modules;
  const facetModules = {
    name: "app-stub-facet",
    resolveId: (id, importer) => (id === "virtual:app-stub" ? "\0app-stub/appos.js" : importer === "\0app-stub/appos.js" && id.startsWith("./") && modules[id.slice(2)] ? "\0app-stub/" + id.slice(2) : null),
    load: (id) => (id.startsWith("\0app-stub/") ? modules[id.slice("\0app-stub/".length)].js : null),
  };
  const cloudflareWorkers = {
    name: "app-stub-cloudflare",
    enforce: "pre",
    resolveId: (id) => (id === "cloudflare:workers" ? join(repo, "packages/host-kit/cloudflare-workers.ts") : null),
  };

  let worker;
  let kept;
  let url;
  async function door(req, res, webhook, to = worker) {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    if (webhook) {
      for (const k of [...headers.keys()]) if (k.startsWith("x-appos-")) headers.delete(k);
      headers.set("x-appos-webhook", "1");
    } else if (![...headers.keys()].some((k) => k.startsWith("x-appos-"))) {
      headers.set("x-appos-user", OWNER);
      headers.set("x-appos-roles", "owner");
    }
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(await Array.fromAsync(req));
    if (!webhook && /^\/_oauth(\?|$)/.test(req.url)) return oauthCall(req, res, body);
    // A LiveWorker's call (liveWorker.call), as the runner makes it: the class's method, with the caller, for { result }.
    if (!webhook && req.url === "/_rpc" && req.method === "POST") {
      const { method, args } = JSON.parse(body.toString("utf8") || "{}");
      const caller = { user: headers.get("x-appos-user"), roles: (headers.get("x-appos-roles") ?? "").split(",").filter(Boolean) };
      try {
        const result = await to.__apposRpc(method, Array.isArray(args) ? args : [], caller);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ result: result === undefined ? null : result }));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "rpc-error", message: e instanceof Error ? e.message : String(e) }));
      }
      return;
    }
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const answer = await to.fetch(new Request(url + req.url, { method: req.method, headers, body, signal: gone.signal }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.flushHeaders();
    if (answer.body) await pipeline(Readable.fromWeb(answer.body), res).catch(() => {});
    else res.end();
  }
  // Host-owned sign-in (workers/cloud/oauth-signin.ts), as AppRunner's _oauth and ShellEntry's /dbcr/<DID>/start and
  // /callback do it, over memory: the clients the page gives (by config name), the flows. This stub is the host: the
  // redirect URI is on its own origin, and the person signed in is the file's owner.
  let oauth;
  // The host's sealing key for this app, for the stub's run: 32 random bytes, base64url.
  const STUB_SEAL_KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const oauthClients = new Map();
  const flows = new Map();
  const flowStore = { get: (k) => flows.get(k), put: (k, v) => void flows.set(k, v), delete: (k) => void flows.delete(k) };
  const FILE = () => `cloud-${className}-stub`;
  const sendJson = (res, status, data) => (res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }), res.end(JSON.stringify(data)));
  const sendResponse = async (res, r) => {
    const headers = {};
    for (const [k, v] of r.headers) headers[k] = k === "set-cookie" ? r.headers.getSetCookie() : v;
    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  };
  async function oauthCall(req, res, body) {
    if (req.method !== "POST") return sendJson(res, 405, { error: "method" });
    const { op, client, input } = JSON.parse(body.toString("utf8") || "{}");
    const def = oauth.oauthDefinition(client);
    if (typeof def === "string") return sendJson(res, 400, { error: "bad-client", message: def });
    const refused = oauth.networkRefusal(def, manifest.appos.network);
    if (refused) return sendJson(res, 400, { error: "bad-client", message: refused });
    const redirectUri = oauth.redirectUriFor(url, manifest.appos.did);
    const state = async () => {
      const r = await worker.__apposOAuth("state", def, {});
      return sendJson(res, 200, r.status === "needs-client" ? { status: r.status, redirectUri } : r);
    };
    if (op === "state") return state();
    if (op === "set-client") {
      const c = oauth.clientInput(def, input);
      if (typeof c === "string") return sendJson(res, 400, { error: "bad-request", message: c });
      oauthClients.set(def.clientId, oauth.keptClient(def, c));
      return state();
    }
    if (op === "forget-client" || op === "sign-out") {
      if (op === "forget-client") oauthClients.delete(def.clientId);
      await worker.__apposOAuth("sign-out", def, {});
      return state();
    }
    if (op !== "start") return sendJson(res, 400, { error: "bad-op" });
    const flowNonce = oauth.newNonce();
    const stateNonce = oauth.newNonce();
    const stateValue = oauth.fileRef(FILE(), stateNonce);
    const r = await worker.__apposOAuth("start", def, { state: stateValue, redirectUri });
    if (!r.url) return sendJson(res, 409, { error: "needs-client", message: "Give this app an OAuth client first.", redirectUri });
    oauth.keepFlow(flowStore, flowNonce, { owner: OWNER, state: stateValue, url: r.url, at: Date.now() }, stateNonce);
    sendJson(res, 200, { startUrl: `${url}/dbcr/${manifest.appos.did}/start?${new URLSearchParams({ flow: oauth.fileRef(FILE(), flowNonce) })}` });
  }
  async function dbcr(req, res) {
    const u = new URL(req.originalUrl ?? req.url, url);
    const route = oauth.dbcrRoute(u.pathname);
    const ref = oauth.parseFileRef(route?.route === "start" ? u.searchParams.get("flow") : u.searchParams.get("state"));
    if (!route || route.app !== manifest.appos.did || !ref || ref.file !== FILE()) return sendResponse(res, oauth.callbackPage("not-found"));
    if (route.route === "start") {
      const r = oauth.startFlow(flowStore, ref.nonce, OWNER, undefined);
      if ("refused" in r) return sendResponse(res, oauth.callbackPage(r.refused));
      return sendResponse(res, new Response(null, { status: 302, headers: { location: r.url, "set-cookie": oauth.flowCookie(ref.nonce) } }));
    }
    const cookie = oauth.cookieOf(req.headers.cookie ?? null, oauth.FLOW_COOKIE);
    const taken = oauth.takeFlow(flowStore, ref.nonce, cookie, OWNER);
    let outcome;
    if ("refused" in taken) outcome = taken.refused;
    else {
      const code = u.searchParams.get("code");
      const error = u.searchParams.get("error");
      const r = await worker.__apposOAuth("finish", null, code && error === null ? { state: taken.flow.state, code } : { state: taken.flow.state, error: oauth.errorCode(error) });
      outcome = r.ok ? "done" : r.error === "denied" ? "access_denied" : "failed";
    }
    // No shell here: back to the page itself, which asks its file how it went.
    return sendResponse(res, new Response(null, { status: 302, headers: { location: `${url}/?dbcr=${encodeURIComponent(outcome)}`, "set-cookie": oauth.flowCookie(null) } }));
  }
  const doors = {
    name: "app-stub-doors",
    configureServer(s) {
      s.middlewares.use("/__appos/actor/stub", served((req, res) => door(req, res, false)));
      s.middlewares.use("/__appos/actor/kept", served((req, res) => door(req, res, false, kept().worker)));
      s.middlewares.use("/__appos/h", served((req, res) => door(req, res, true)));
      s.middlewares.use("/dbcr", served(dbcr));
    },
  };

  // appOS's connections, for the page (appos:connections, which the stub client sends to /__appos/connections) and the
  // LiveWorker (env.appos.connections, env.appos.github) alike: startStub's platform.connections, else none connected.
  let connections;
  async function connectionsCall(req, res) {
    if (req.method !== "POST") return sendJson(res, 405, { error: "method" });
    const { op, input } = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString("utf8") || "{}");
    sendJson(res, 200, await connections(req.headers["x-appos-ticket"] ?? null, op, input));
  }
  // @assistant-ui/appos's ask(), the one way a page asks appOS's shell, offers each ask to the stub client's stand-ins first
  // (window.apposStub.ask): appOS's connections, whichever of the client's calls asks (appos.github.fetch, say).
  // Vite's ids are forward-slashed on every OS.
  const clientIndex = normalizePath(join(repo, "packages/appos/src/index.ts"));
  const shellAsks = {
    name: "app-stub-asks",
    enforce: "pre",
    transform(code, id) {
      if (id.split("?")[0] !== clientIndex) return null;
      const at = "\nfunction ask<T>(";
      if (code.split(at).length !== 2) throw new Error(`app-stub: no one ask() in ${clientIndex} to stand in for.`);
      return `${code.replace(at, "\nfunction shellAsk<T>(")}
function ask<T>(type: string, data: Record<string, unknown> = {}, timeoutMs?: number, transfer?: Transferable[]): Promise<T> {
  const stub = (globalThis as { apposStub?: { ask(type: string, data: Record<string, unknown>): Promise<T> | undefined } }).apposStub;
  return stub?.ask(type, data) ?? shellAsk<T>(type, data, timeoutMs, transfer);
}
`;
    },
  };

  // The stand-in shell around the page (above).
  const shellDoor = {
    name: "app-stub-shell",
    configureServer(s) {
      // The app's manifest, for another stub's shell that shows one of its files (embed-file.ts reads its say).
      s.middlewares.use("/__appos/manifest", (_req, res) => {
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
        res.end(JSON.stringify(manifest));
      });
      s.middlewares.use("/__appos/connections", served(connectionsCall));
      s.middlewares.use("/__appos/shell", (req, res) => {
        const query = new URL(req.originalUrl ?? req.url, "http://stub").search;
        const by = { did: manifest.appos.did ?? "stub", name: manifest.short_name ?? manifest.name ?? app };
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(stubShell(`/${query}`, by, files));
      });
    },
  };

  const server = await createServer({
    configFile: join(root, "vite.config.ts"),
    // Its own deps cache: two stubs in one run (a page and a file it shows) would each re-optimize the other's.
    cacheDir: join(repo, "node_modules/.vite", `app-stub-${app}`),
    logLevel: "warn",
    server: { strictPort: false },
    resolve: { alias: [{ find: /^@assistant-ui\/appos$/, replacement: join(repo, "scripts/app-stub-client.ts") }] },
    define: { __APPOS_STUB_ACTOR__: JSON.stringify(className !== undefined) },
    plugins: [backendReactShim(), cloudflareWorkers, facetModules, shellAsks, shellDoor, ...(className ? [doors] : [])],
  });
  const { PROVIDER_REFUSALS, CUSTOM_REFUSALS } = await server.ssrLoadModule(join(repo, "workers/cloud/connections.ts"));
  // With none given, as a host answers a person with nothing connected (workers/cloud/app-runner.ts): an empty list, and
  // a fetch through GitHub or atproto "not-connected", through any other id "not-found".
  const refused = (code, words = CUSTOM_REFUSALS) => ({ refused: code, message: words[code] });
  connections =
    more.connections ??
    (async (_ticket, op, input) =>
      op === "list" ? { list: [] } : op !== "fetch" ? refused("bad-request") : Object.hasOwn(PROVIDER_REFUSALS, input?.id) ? refused("not-connected", PROVIDER_REFUSALS[input.id]) : refused("not-found"));
  if (!className) {
    await server.listen();
    return { url: `http://127.0.0.1:${server.httpServer.address().port}`, close: () => server.close() };
  }
  const { backendModules } = await server.ssrLoadModule(join(repo, "workers/cloud/runtime.ts"));
  const { durableStorage } = await server.ssrLoadModule(join(repo, "packages/host-kit/durable-sql.ts"));
  const { Blobs, BlobError, memoryBlobObjects } = await server.ssrLoadModule(join(repo, "workers/cloud/blobs.ts"));
  oauth = await server.ssrLoadModule(join(repo, "workers/cloud/oauth-signin.ts"));
  modules = backendModules(`export * from ${JSON.stringify(entry)};`, [className]);
  const LiveWorker = (await server.ssrLoadModule("virtual:app-stub"))[className];
  const storage = durableStorage(new DatabaseSync(":memory:"));
  worker = new LiveWorker({ storage }, { ...env });

  await server.listen();
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  let schedules = 0;
  const blobDb = new DatabaseSync(":memory:");
  const blobs = new Blobs({
    exec: (sql, ...params) => (/^\s*SELECT/i.test(sql) ? blobDb.prepare(sql).all(...params) : (blobDb.prepare(sql).run(...params), [])),
    objects: memoryBlobObjects(),
  });
  const asCloud = (f) => async (...args) => {
    try {
      return await f(...args);
    } catch (e) {
      throw e instanceof BlobError ? new Error(`${e.code}: ${e.message}`) : e;
    }
  };
  const platform = {
    profiles: async () => [{ id: OWNER, role: "owner", name: "Simon" }],
    members: async () => ({ owner: OWNER, members: [], roles: {} }),
    webhookUrl: async () => `${url}/__appos/h`,
    oauthClient: async (name) => oauthClients.get(name),
    sealKey: async () => STUB_SEAL_KEY,
    schedule: async () => `stub-${++schedules}`,
    blobPut: asCloud((key, bytes, options) => blobs.put(key, new Uint8Array(bytes), options)),
    blobHead: async (key) => blobs.head(key),
    blobPart: async (key, n) => (await blobs.part(key, n))?.slice().buffer ?? null,
    blobDelete: asCloud((key) => blobs.delete(key)),
    blobList: async (options) => blobs.list(options ?? {}),
    ...more,
    connections,
  };
  const attach = (w, name) => w.__apposAttach(platform, { app: manifest.appos.did, owner: OWNER, version: "0", instance: { className, name, owner: OWNER }, origins: [url] });
  attach(worker, "stub");
  let other;
  kept = () => {
    if (!other) {
      const storage = durableStorage(new DatabaseSync(":memory:"));
      other = { storage, worker: new LiveWorker({ storage }, { ...env }) };
      attach(other.worker, "kept");
    }
    return other;
  };
  return { url, storage, kept: () => kept().storage, close: () => server.close() };
}

/** A door's middleware: what it throws answers 500 with the stack. */
const served = (f) => (req, res) =>
  f(req, res).catch((e) => {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end(String(e?.stack ?? e));
  });

/** The stand-in shell's page: the app's page at `src` framed, its embeds served by appOS's embeds.ts. */
function stubShell(src, by, files) {
  const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<!doctype html>
<meta charset="utf-8">
<title>${by.name.replace(/[<&]/g, "")} in the stub's shell</title>
<style>html, body { margin: 0; height: 100%; } iframe { border: 0; display: block; width: 100%; height: 100%; }</style>
<iframe class="app" src="${src.replace(/"/g, "&quot;")}"></iframe>
<script type="module">
import { serveEmbeds } from "/@fs${join(repo, "workers/dashboard/src/lib/embeds.ts")}";
import { fileToEmbed } from "/@fs${join(repo, "workers/dashboard/src/lib/embed-file.ts")}";
import { ask as askKept, keep } from "/@fs${join(repo, "workers/dashboard/src/lib/kept.ts")}";
const by = ${json(by)};
const files = ${json(files)};
const frame = document.querySelector("iframe.app");
const post = (msg) => frame.contentWindow?.postMessage(msg, "*");
const answer = (to, d, body) => to.postMessage({ type: d.type + ":reply", id: d.id, ...body }, "*");
const refusal = { error: "unavailable", message: "The stub's shell doesn't do that." };
// The files' frames it shows, each with what embeds.ts gave it.
const shown = new Set();
const embeds = serveEmbeds(frame, by, post, {
  find: async () => null,
  mount: () => () => {},
  report: (text) => console.warn("[stub shell]", text),
  async openFile(box, address, embed, { loaded, refuse }) {
    const url = files[address];
    let origin = location.origin;
    try {
      origin = new URL(address).origin;
    } catch {}
    // As appOS's shell finds it (sandbox.ts embedShell): the cloud's file at the address, then the app that opens it.
    const file = await fileToEmbed(address, {
      origin,
      resolve: async () => {
        if (!url) throw Object.assign(new Error("not-found"), { code: "not-found" });
        return { app: "stub", id: "stub", role: new URL(url).searchParams.get("role") ?? "owner" };
      },
      app: async () => ({ ...(await (await fetch(new URL("/__appos/manifest", url))).json()).appos }),
    });
    if ("refused" in file) {
      refuse(file.refused);
      return () => {};
    }
    // The role it runs as is the shell's, whatever the person's: the stub's page reads it from ?role.
    const src = new URL(url);
    src.searchParams.set("role", file.role);
    const f = document.createElement("iframe");
    f.src = src.href;
    box.append(f);
    f.addEventListener("load", () => loaded(true), { once: true });
    const page = { f, embed };
    shown.add(page);
    const off = embed.selection.subscribe(() => f.contentWindow?.postMessage({ type: "appos:selection", selection: embed.selection.get() }, "*"));
    return () => (off(), shown.delete(page), f.remove());
  },
});
frame.addEventListener("load", () => embeds.reset());
addEventListener("message", (e) => {
  const d = e.data;
  if (!d || typeof d.type !== "string") return;
  if (e.source === frame.contentWindow) {
    if (d.type === "appos:embed" || d.type === "appos:embed-end" || d.type === "appos:selection") return embeds.handle(d);
    // appos.keep and appos.kept, in this page's IndexedDB as in appOS's.
    if (d.type === "appos:keep") return void keep(by.did, d);
    if (d.type === "appos:keep-ask") return void askKept(by.did, d).then((values) => answer(e.source, d, { values }), () => answer(e.source, d, refusal));
    if (d.id !== undefined) answer(e.source, d, d.type === "appos:hello" ? { did: by.did, name: by.name, version: "0" } : refusal);
    return;
  }
  const page = [...shown].find((p) => p.f.contentWindow === e.source);
  if (!page) return;
  if (d.type === "appos:embed-size" && typeof d.height === "number") return page.embed.onSize(Math.round(d.height));
  if (d.id === undefined) return;
  if (d.type !== "appos:hello") return answer(e.source, d, refusal);
  answer(e.source, d, { did: "stub", name: "", version: "0", embedded: { app: page.embed.by, ...(page.embed.role && { role: page.embed.role }) }, selection: page.embed.selection.get() });
});
</script>
`;
}

if (import.meta.main) {
  const app = process.argv[2];
  if (!app) {
    console.error("pnpm app:stub <app>: an app in apps/ (blueprints, harvest, riff)");
    process.exit(2);
  }
  const dotenv = join(repo, "apps", app, ".env");
  // <address>=<url>: a file the stub's shell shows at that address, another stub's page (the url starts http).
  const files = Object.fromEntries(process.argv.slice(3).flatMap((a) => (a.includes("=http") ? [[a.slice(0, a.indexOf("=http")), a.slice(a.indexOf("=http") + 1)]] : [])));
  const { url } = await startStub(app, { env: existsSync(dotenv) ? parseEnv(readFileSync(dotenv, "utf8")) : {}, files });
  console.log(`${app} on ${url}`);
}
