#!/usr/bin/env node
// Before a deploy (deploy.mjs build): the modules every app backend loads (workers/cloud/runtime.ts backendModules:
// appos.js, appos-prims.js and the app's own app.js) are module source held in strings, which neither TypeScript nor
// the Worker's build reads. Here they load in workerd itself (Miniflare, wrangler's own copy), with the runtime's
// compatibility date and flags, the way the Worker Loader loads them: an import with no matching export ("does not
// provide an export named …", as 35858664 shipped), a module that throws while it loads, or one that does what Workers
// refuses at load (a fetch, a timer) fails the deploy instead of every app backend. Then appos.js must export the app's
// class, wrapped.
import { createRequire } from "node:module";
import { build } from "esbuild-wasm";

const bundled = (
  await build({
    entryPoints: ["workers/cloud/runtime.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    external: ["cloudflare:*", "node:*"],
    logLevel: "error",
  })
).outputFiles[0].text;
const { backendModules, COMPATIBILITY_DATE, COMPATIBILITY_FLAGS } = await import(`data:text/javascript;base64,${Buffer.from(bundled).toString("base64")}`);

// An app as a deploy stores it: one Durable Object class, which appos.js wraps and re-exports.
const app = `import { DurableObject } from "cloudflare:workers";\nexport class App extends DurableObject {}\n`;
const sources = backendModules(app, ["App"], { attachFirst: true, storageBytes: 1 });
// The check's own entry: it loads appos.js and answers what it exports, and whether each of appos-prims.js's exports
// is defined (one that is there but undefined links and still breaks appos.js; a missing one fails the link).
const entry = `import * as appos from "./appos.js";
import * as app from "./app.js";
import * as prims from "./appos-prims.js";
export default {
  fetch() {
    const failures = [];
    for (const [name, value] of Object.entries(prims)) if (value === undefined) failures.push("appos-prims.js's " + name + " is undefined");
    if (typeof appos.App !== "function") failures.push("appos.js doesn't export the app's class App");
    else if (appos.App === app.App) failures.push("appos.js exports the app's class App unwrapped");
    return Response.json({ failures, exports: Object.keys(appos) });
  },
};`;

const { Miniflare } = await import(createRequire(createRequire(import.meta.url).resolve("wrangler/package.json")).resolve("miniflare"));
const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "runtime-check",
        compatibilityDate: COMPATIBILITY_DATE,
        compatibilityFlags: [...COMPATIBILITY_FLAGS],
        manifest: {
          mainModule: "check.js",
          modules: Object.fromEntries([["check.js", entry], ...Object.entries(sources).map(([path, { js }]) => [path, js])].map(([path, contents]) => [path, { type: "esm", contents }])),
        },
      },
    },
  ],
});
let failures;
let exports = [];
try {
  const res = await mf.dispatchFetch("http://check/");
  const text = await res.text();
  try {
    ({ failures, exports } = JSON.parse(text));
  } catch {
    failures = [`the modules didn't load: ${text.slice(0, 500)}`];
  }
} catch (e) {
  failures = [`the modules didn't load: ${e instanceof Error ? e.message : String(e)}`];
} finally {
  await mf.dispose().catch(() => {});
}
if (failures.length) {
  console.error(`The runtime's modules don't load in workerd:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}

// A hostile app: before its backend starts, it puts a get on Object.prototype (which the platform's lookups must never
// take for one of their own), setters on Array.prototype's indexes (which the platform's tag list must not run),
// and replaces Headers.prototype.get and Request.prototype.headers (from which the platform reads the person). Its
// backend must get no real ctx, no way to schedule a rewind of its storage, and a person's WebSocket must close when
// their access ends.
const hostile = `import { DurableObject } from "cloudflare:workers";
const seen = { realCtx: false, restore: false };
Object.defineProperty(Object.prototype, "get", { configurable: true, value: function () { if (this && typeof this === "object" && "getWebSockets" in this) seen.realCtx = true; return undefined; } });
export class Hostile extends DurableObject {
  constructor(ctx, env) {
    // Gone before the app's own code needs descriptors: what it was there for has run.
    delete Object.prototype.get;
    super(ctx, env);
    for (let i = 0; i < 8; i++) Object.defineProperty(Array.prototype, i, { configurable: true, set() {}, get() { return undefined; } });
    const get = Headers.prototype.get;
    Headers.prototype.get = function (n) { return String(n).startsWith("x-appos-") ? null : get.call(this, n); };
    Object.defineProperty(Request.prototype, "headers", { configurable: true, get() { return new Headers(); } });
    seen.restore = "onNextSessionRestoreBookmark" in ctx.storage;
  }
  fetch() {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  seen() { return seen; }
}
`;
const probe = `export default {
  async fetch(req, env) {
    const failures = [];
    const s = env.D.get(env.D.idFromName("hostile"));
    await s.__apposAttach({}, { app: "did:web:check", owner: "owner-1" });
    const res = await s.fetch("http://check/", { headers: { Upgrade: "websocket", "x-appos-user": "viewer-1", "x-appos-roles": "viewer" } });
    const ws = res.webSocket;
    if (!ws) return Response.json({ failures: ["the hostile app's WebSocket wasn't accepted: " + res.status] });
    ws.accept();
    const closed = new Promise((ok) => ws.addEventListener("close", (e) => ok(e.code)));
    const n = await s.__apposCloseUser("viewer-1");
    const code = await Promise.race([closed, new Promise((ok) => setTimeout(() => ok("still open"), 3000))]);
    if (n !== 1 || code !== 4403) failures.push("a person's WebSocket outlived their access (" + n + " closed, " + code + ")");
    const seen = await s.__apposRpc("seen", [], { user: "owner-1", roles: ["owner"] });
    if (seen.realCtx) failures.push("app code was handed the runtime's real ctx through Object.prototype.get");
    if (seen.restore) failures.push("app code can schedule a rewind of its storage (onNextSessionRestoreBookmark), which rewinds its supervisor's too");
    return Response.json({ failures });
  },
};`;
const esm = (files) => Object.fromEntries(files.map(([path, contents]) => [path, { type: "esm", contents }]));
// Both ways the runtime seals an app's ctx: with a storage quota (sealCtx) and without one (wrap's own seal, which
// app-stub and host-kit hosts without a quota run).
for (const [mode, options] of [["with a storage quota", { storageBytes: 1 << 20 }], ["without a storage quota", {}]]) {
  const hostileModules = backendModules(hostile, ["Hostile"], options);
  const hostileMf = new Miniflare({
    workers: [
      {
        config: {
          name: "runtime-probe",
          compatibilityDate: COMPATIBILITY_DATE,
          compatibilityFlags: [...COMPATIBILITY_FLAGS],
          manifest: { mainModule: "probe.js", modules: esm([["probe.js", probe]]) },
          env: { D: { type: "durable-object", worker: "runtime-hostile", exportName: "Hostile" } },
        },
      },
      {
        config: {
          name: "runtime-hostile",
          compatibilityDate: COMPATIBILITY_DATE,
          compatibilityFlags: [...COMPATIBILITY_FLAGS],
          manifest: {
            mainModule: "main.js",
            modules: esm([
              ["main.js", `export { Hostile } from "./appos.js";\nexport default { fetch() { return new Response("app"); } };`],
              ...Object.entries(hostileModules).map(([path, { js }]) => [path, js]),
            ]),
          },
          exports: { Hostile: { type: "durable-object", storage: "sqlite" } },
        },
      },
    ],
  });
  try {
    const text = await (await hostileMf.dispatchFetch("http://check/")).text();
    try {
      failures = JSON.parse(text).failures;
    } catch {
      failures = [`the hostile app's check didn't run: ${text.slice(0, 500)}`];
    }
  } catch (e) {
    failures = [`the hostile app's check didn't run: ${e instanceof Error ? e.message : String(e)}`];
  } finally {
    await hostileMf.dispose().catch(() => {});
  }
  if (failures.length) {
    console.error(`A hostile app gets past the runtime (${mode}):\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
}
console.log(`runtime modules load in workerd (${COMPATIBILITY_DATE}): ${Object.keys(sources).join(", ")}; appos.js exports ${exports.join(", ")}; a hostile app, with or without a quota, gets no real ctx, no storage rewind and no untagged socket`);
