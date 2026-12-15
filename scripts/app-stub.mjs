// pnpm app:stub <app>: an app's page (apps/<app>) on Vite's dev server, against the app's own LiveWorker running in
// this process, so a change can be seen and screenshotted live with no appOS shell, cloud or real file.
//
//   - The page is served with the app's own Vite config. Its "@assistant-ui/appos" is scripts/app-stub-client.ts: the real
//     client with the shell's side stood in for (appos.embed and appos.setSelection are kept on window.apposStub).
//   - The LiveWorker is the class the manifest's appos.actors names, from the app's backend, wrapped as the platform
//     wraps it (workers/cloud/runtime.ts), over an in-memory SQLite as a Durable Object's storage (scripts/durable-sql.ts).
//     "react" in its src/ is tap's react-shim, as in its build.
//   - <url>/__appos/actor/stub/<path> reaches it. A request comes in as the owner, as from the page, unless it carries
//     x-appos-* headers of its own (an agent through its host: x-appos-user simon, x-appos-roles owner,host). Answers
//     stream, so Statewire's /sw/stream works. <url>/__appos/h is its webhook URL (env.appos.webhookUrl()).
//   - Its blobs (env.appos.blobs) are workers/cloud/blobs.ts's rules over memory, with the cloud's limits, and fail as the
//     cloud's do ("<code>: <message>"); they are gone when the stub stops.
//   - <url>/__appos/actor/stub/_rpc takes the page's liveWorker.call(method, …args), as the runner does: the class's
//     method, with the same caller.
//   - Its schedules never come due, and signUrl() has no address to sign at.
//
// An app with no LiveWorker in its manifest gets its page alone, on a local file (appos.liveFile() has no actor).
//
// It listens on the app's dev port, or the next free one, and prints the page's URL. The LiveWorker's env is the app's
// apps/<app>/.env, if it has one (git ignores it): the secrets `appos secrets` gives it in the cloud, Google Calendar
// Connector's GOOGLE_* for a dummy Google, say. A check script can import startStub(app, { env }) instead, which
// answers { url, close }.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createServer } from "vite";
import { backendReactShim } from "../apps/static-app.vite.ts";

const repo = resolve(import.meta.dirname, "..");
const OWNER = "simon";

export async function startStub(app, { env = {} } = {}) {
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
    resolveId: (id) => (id === "cloudflare:workers" ? "\0cloudflare:workers" : null),
    load: (id) => (id === "\0cloudflare:workers" ? "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }" : null),
  };

  let worker;
  let url;
  async function door(req, res, webhook) {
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
    // A LiveWorker's call (liveWorker.call), as the runner makes it: the class's method, with the caller, for { result }.
    if (!webhook && req.url === "/_rpc" && req.method === "POST") {
      const { method, args } = JSON.parse(body.toString("utf8") || "{}");
      const caller = { user: headers.get("x-appos-user"), roles: (headers.get("x-appos-roles") ?? "").split(",").filter(Boolean) };
      try {
        const result = await worker.__apposRpc(method, Array.isArray(args) ? args : [], caller);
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
    const answer = await worker.fetch(new Request(url + req.url, { method: req.method, headers, body, signal: gone.signal }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.flushHeaders();
    if (answer.body) await pipeline(Readable.fromWeb(answer.body), res).catch(() => {});
    else res.end();
  }
  const doors = {
    name: "app-stub-doors",
    configureServer(s) {
      const serve = (webhook) => (req, res) =>
        door(req, res, webhook).catch((e) => {
          if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
          res.end(String(e?.stack ?? e));
        });
      s.middlewares.use("/__appos/actor/stub", serve(false));
      s.middlewares.use("/__appos/h", serve(true));
    },
  };

  const server = await createServer({
    configFile: join(root, "vite.config.ts"),
    logLevel: "warn",
    server: { strictPort: false },
    resolve: { alias: [{ find: /^@assistant-ui\/appos$/, replacement: join(repo, "scripts/app-stub-client.ts") }] },
    define: { __APPOS_STUB_ACTOR__: JSON.stringify(className !== undefined) },
    plugins: [backendReactShim(), cloudflareWorkers, facetModules, ...(className ? [doors] : [])],
  });
  if (!className) {
    await server.listen();
    return { url: `http://127.0.0.1:${server.httpServer.address().port}`, close: () => server.close() };
  }
  const { backendModules } = await server.ssrLoadModule(join(repo, "workers/cloud/runtime.ts"));
  const { durableStorage } = await server.ssrLoadModule(join(repo, "scripts/durable-sql.ts"));
  const { Blobs, BlobError, memoryBlobObjects } = await server.ssrLoadModule(join(repo, "workers/cloud/blobs.ts"));
  modules = backendModules(`export * from ${JSON.stringify(entry)};`, [className]);
  const LiveWorker = (await server.ssrLoadModule("virtual:app-stub"))[className];
  worker = new LiveWorker({ storage: durableStorage(new DatabaseSync(":memory:")) }, { ...env });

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
    webhookUrl: async () => `${url}/__appos/h`,
    schedule: async () => `stub-${++schedules}`,
    blobPut: asCloud((key, bytes, options) => blobs.put(key, new Uint8Array(bytes), options)),
    blobHead: async (key) => blobs.head(key),
    blobPart: async (key, n) => (await blobs.part(key, n))?.slice().buffer ?? null,
    blobDelete: asCloud((key) => blobs.delete(key)),
    blobList: async (options) => blobs.list(options ?? {}),
  };
  worker.__apposAttach(platform, { app: manifest.appos.did, owner: OWNER, version: "0", instance: { className, name: "stub", owner: OWNER }, origins: [url] });
  return { url, close: () => server.close() };
}

if (import.meta.main) {
  const app = process.argv[2];
  if (!app) {
    console.error("pnpm app:stub <app>: an app in apps/ (blueprints, harvest, riff)");
    process.exit(2);
  }
  const dotenv = join(repo, "apps", app, ".env");
  const { url } = await startStub(app, { env: existsSync(dotenv) ? parseEnv(readFileSync(dotenv, "utf8")) : {} });
  console.log(`${app} on ${url}`);
}
