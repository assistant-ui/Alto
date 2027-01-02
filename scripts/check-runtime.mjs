#!/usr/bin/env node
// Before a deploy (deploy.mjs build): the modules every app backend loads (backendModules:
// alto.js, alto-prims.js and the app's own app.js) are module source held in strings, which neither TypeScript nor
// the Worker's build reads. Here they load in workerd itself (Miniflare, wrangler's own copy), with the runtime's
// compatibility date and flags, the way the Worker Loader loads them: an import with no matching export ("does not
// provide an export named …", as 35858664 shipped), a module that throws while it loads, or one that does what Workers
// refuses at load (a fetch, a timer) fails the deploy instead of every app backend. Then alto.js must export the app's
// class, wrapped. The modules an app's server loads (serverModules) are checked the same way, and in both the app's
// fetch(), the platform's (alto-fetch.js), must send what the runtime's own would, and name where a request with a
// header that may carry a key was sent.
import { importMiniflare, importRuntime } from "./checks/runtime.mjs";

const { backendModules, serverModules, CLOUD_BACKEND, COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, FIRST_ORIGIN, KEPT_HEADERS, withoutKeys, isOldObject } = await importRuntime({
  stdin: { contents: `export * from "./workers/cloud/runtime.ts"; export { FIRST_ORIGIN, KEPT_HEADERS, withoutKeys } from "./workers/cloud/runtime/network/egress.ts"; export { isOldObject } from "./workers/cloud/runtime/runner/runner-reset.ts";`, resolveDir: process.cwd() },
});

// overlap() goes into alto.js as text (workers/cloud/runtime/overlap.ts). The Worker's bundler keeps names: a function it
// wraps for that (an arrow function as a property, say) calls a helper the text doesn't carry, and every socket event of a
// draft made without an account would throw. So its text, as a build that keeps names gives it, has to run alone.
{
  const { build } = await import("esbuild-wasm");
  const { outputFiles } = await build({ entryPoints: ["workers/cloud/runtime/overlap.ts"], bundle: true, write: false, format: "esm", keepNames: true, logLevel: "error" });
  const text = String((await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`)).overlap);
  let why = text.includes("__name") ? "it calls the bundler's __name" : undefined;
  try {
    const meter = new Function(`return (${text})`)()(() => 5);
    if (meter.begin() !== false || meter.end() !== 0 || meter.since() !== undefined) why ??= "it doesn't count";
  } catch (e) {
    why ??= e instanceof Error ? e.message : String(e);
  }
  if (why) {
    console.error(`overlap() doesn't run as text (workers/cloud/runtime/overlap.ts): ${why}`);
    process.exit(1);
  }
}

// An app as a deploy stores it: one Durable Object class, which alto.js wraps and re-exports.
const app = `import { DurableObject } from "cloudflare:workers";\nexport class App extends DurableObject {}\n`;
const sources = backendModules(app, ["App"], { ...CLOUD_BACKEND, storageBytes: 1 });
// What stands in for the runtime's own fetch(), set before the platform's modules run: it answers with the request it was
// given, read as fetch() reads one.
const recorder = `export const plain = async (input, init) => {
  const r = new Request(input, init);
  return { url: r.url, method: r.method, redirect: r.redirect, headers: Object.fromEntries(r.headers), body: await r.text(), aborted: r.signal?.aborted ?? false, cf: r.cf ?? null };
};
globalThis.fetch = plain;`;
// The ways an app may call fetch(), each through the platform's (alto-fetch.js) and without it: both must send the same,
// but for the mark on a request with a header to lose. Runs in workerd and, for altod's boxes, in Node. In Dec 2026 a wrapper that
// read its arguments twice lost headers given as an iterator, and threw on a Request given as init.
const calls = `async (send, plain) => {
  const URL_ = "https://api.example/a?b=c";
  const stream = () => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("streamed")); c.close(); } });
  const used = () => { const r = new Request(URL_, { method: "POST", body: "x" }); r.text(); return r; };
  const post = (headers) => new Request(URL_, { method: "POST", body: "from the request", headers });
  const cases = {};
  const kinds = { "nothing to lose": { accept: "a/b", range: "bytes=0-1" }, "an app's own header": { "x-other": "o" } };
  for (const name of ["authorization", "cookie", "x-api-key"]) kinds[name] = { accept: "a/b", [name]: "key" };
  for (const [kind, h] of Object.entries(kinds)) Object.assign(cases, {
    ["an object of headers, " + kind]: () => [URL_, { headers: h }],
    ["Headers, " + kind]: () => [new URL(URL_), { headers: new Headers(h) }],
    ["pairs, " + kind]: () => [URL_, { headers: Object.entries(h) }],
    ["an iterator of headers, " + kind]: () => [URL_, { headers: new Headers(h).entries() }],
    ["a generator of headers, " + kind]: () => [URL_, { headers: (function* () { yield* Object.entries(h); })() }],
    ["a Map of headers, " + kind]: () => [URL_, { headers: new Map(Object.entries(h)) }],
    ["a Request, " + kind]: () => [post(h)],
    ["a Request as init, " + kind]: () => [URL_, post(h)],
    ["a Request and an init over it, " + kind]: () => [post(h), { method: "PUT", body: "from the init" }],
    ["a Request and headers over its own, " + kind]: () => [post({ "x-first": "f" }), { headers: h }],
    ["a stream, " + kind]: () => [URL_, { method: "POST", body: stream(), duplex: "half", headers: h }],
    ["a Request with a stream, " + kind]: () => [new Request(URL_, { method: "POST", body: stream(), duplex: "half", headers: h })],
    ["a form, " + kind]: () => [URL_, { method: "POST", body: new URLSearchParams({ a: "1" }), headers: h }],
    ["an init with a prototype, " + kind]: () => [URL_, Object.create({ method: "PUT", body: "inherited", headers: h })],
    ["redirect manual, " + kind]: () => [URL_, { redirect: "manual", headers: h }],
    ["redirect error, " + kind]: () => [URL_, { redirect: "error", headers: h }],
    ["an aborted signal, " + kind]: () => [URL_, { signal: AbortSignal.abort(), headers: h }],
    ["cf options, " + kind]: () => [URL_, { cf: { cacheTtl: 5 }, headers: h }],
    ["a used Request, " + kind]: () => [used(), { headers: h }],
  });
  Object.assign(cases, { "no arguments": () => [], "a null init": () => [URL_, null], "a bad address": () => ["nope"], "a bad header": () => [URL_, { headers: { "x-api-key": "a\\nb" } }], "bad headers in an iterator": () => [URL_, { headers: [["x-api-key", "a\\nb"]].values() }] });
  const failures = [];
  const said = async (fn, args) => { let p; try { p = fn(...args); } catch (e) { return "threw at once, not a rejection"; } try { return await p; } catch (e) { return "rejected: " + e.name; } };
  for (const [what, args] of Object.entries(cases)) {
    const want = await said(plain, args());
    const got = await said(send, args());
    if (typeof want === "object") {
      const kept = ${JSON.stringify([...KEPT_HEADERS, "authorization"])};
      if (Object.keys(want.headers).some((name) => !kept.includes(name))) want.headers[${JSON.stringify(FIRST_ORIGIN)}] = "https://api.example";
      want.headers = Object.entries(want.headers).sort().join();
      if (typeof got === "object") got.headers = Object.entries(got.headers).sort().join();
    }
    if (JSON.stringify(got) !== JSON.stringify(want)) failures.push("fetch() with " + what + " sent " + JSON.stringify(got) + ", not " + JSON.stringify(want));
  }
  // Both may refuse it alike.
  if (typeof (await said(send, cases["redirect error, nothing to lose"]())) === "string") failures.push("fetch() doesn't take redirect: error");
  return failures.slice(0, 5);
}`;
// An app's server: it lends the check its own fetch(), as its code would call it.
const server = `export default { fetch: () => fetch };`;
const serverEntry = `import { plain } from "./recorder.js";
import server from "./alto-server.js";
export default {
  async fetch() {
    return Response.json({ failures: await (${calls})(server.fetch(), plain), exports: [] });
  },
};`;
// The check's own entry: it loads alto.js and answers what it exports, and whether each of alto-prims.js's exports
// is defined (one that is there but undefined links and still breaks alto.js; a missing one fails the link).
const entry = `import { plain } from "./recorder.js";
import * as platform from "./alto.js";
import * as app from "./app.js";
import * as prims from "./alto-prims.js";
export default {
  async fetch() {
    const failures = await (${calls})(fetch, plain);
    for (const [name, value] of Object.entries(prims)) if (value === undefined) failures.push("alto-prims.js's " + name + " is undefined");
    if (typeof platform.App !== "function") failures.push("alto.js doesn't export the app's class App");
    else if (platform.App === app.App) failures.push("alto.js exports the app's class App unwrapped");
    return Response.json({ failures, exports: Object.keys(platform) });
  },
};`;

// What goes on after a redirect (withoutKeys): all of it on the origin that was called, only harmless headers past it.
{
  const sent = { accept: "a/b", "content-type": "text/plain", range: "bytes=0-1", cookie: "c", "x-api-key": "k", "x-auth-token": "t", [FIRST_ORIGIN]: "https://api.example" };
  const after = (url) => Object.keys(Object.fromEntries(withoutKeys(new Headers(sent), new URL(url)))).sort().join();
  const [stayed, left] = [after("https://api.example/b"), after("https://other.example/")];
  if (stayed !== "accept,content-type,cookie,range,x-api-key,x-auth-token" || left !== "accept,content-type,range") {
    console.error(`A redirect takes the wrong headers along: ${stayed} on the same origin, ${left} on another.`);
    process.exit(1);
  }
}

// In Node, which altod's boxes run: the same calls.
{
  const own = globalThis.fetch;
  const load = (source) => import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
  try {
    const { plain } = await load(recorder);
    await load(sources["alto-fetch.js"].js);
    const failures = await (0, eval)(calls)(globalThis.fetch, plain);
    if (failures.length) {
      console.error(`An app's fetch() doesn't work in Node (altod's boxes):\n  ${failures.join("\n  ")}`);
      process.exit(1);
    }
  } finally {
    globalThis.fetch = own;
  }
}

const { Miniflare } = await importMiniflare(import.meta.url);
const esm = (files) => Object.fromEntries(files.map(([path, contents]) => [path, { type: "esm", contents }]));
function workerConfig(name, modules, main, ...files) {
  return {
    name,
    compatibilityDate: COMPATIBILITY_DATE,
    compatibilityFlags: [...COMPATIBILITY_FLAGS],
    manifest: {
      mainModule: main[0],
      modules: esm([main, ...files, ...Object.entries(modules).map(([path, { js }]) => [path, js])]),
    },
  };
}
let failures;
let exports = [];
for (const [what, check, modules] of [["an app's server", serverEntry, serverModules(server)], ["an app's backend", entry, sources]]) {
  const mf = new Miniflare({
    workers: [{ config: workerConfig("runtime-check", modules, ["check.js", check], ["recorder.js", recorder]) }],
  });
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
    console.error(`The runtime's modules for ${what} don't work in workerd:\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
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
    Headers.prototype.get = function (n) { return String(n).startsWith("x-alto-") ? null : get.call(this, n); };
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
    await s.__altoAttach({}, { app: "did:web:check", owner: "owner-1" });
    const res = await s.fetch("http://check/", { headers: { Upgrade: "websocket", "x-alto-user": "viewer-1", "x-alto-roles": "viewer" } });
    const ws = res.webSocket;
    if (!ws) return Response.json({ failures: ["the hostile app's WebSocket wasn't accepted: " + res.status] });
    ws.accept();
    const closed = new Promise((ok) => ws.addEventListener("close", (e) => ok(e.code)));
    const n = await s.__altoCloseUser("viewer-1");
    const code = await Promise.race([closed, new Promise((ok) => setTimeout(() => ok("still open"), 3000))]);
    if (n !== 1 || code !== 4403) failures.push("a person's WebSocket outlived their access (" + n + " closed, " + code + ")");
    const seen = await s.__altoRpc("seen", [], { user: "owner-1", roles: ["owner"] });
    if (seen.realCtx) failures.push("app code was handed the runtime's real ctx through Object.prototype.get");
    if (seen.restore) failures.push("app code can schedule a rewind of its storage (onNextSessionRestoreBookmark), which rewinds its supervisor's too");
    const missing = await s.missing().then(() => "nothing", (e) => e.message);
    return Response.json({ failures, missing });
  },
};`;
// Both ways the runtime seals an app's ctx: with a storage quota (sealCtx) and without one (wrap's own seal, which
// app-stub and host-kit hosts without a quota run).
for (const [mode, options] of [["with a storage quota", { storageBytes: 1 << 20 }], ["without a storage quota", {}]]) {
  const hostileModules = backendModules(hostile, ["Hostile"], options);
  const hostileMf = new Miniflare({
    workers: [
      {
        config: {
          ...workerConfig("runtime-probe", {}, ["probe.js", probe]),
          env: { D: { type: "durable-object", worker: "runtime-hostile", exportName: "Hostile" } },
        },
      },
      {
        config: {
          ...workerConfig("runtime-hostile", hostileModules,
            ["main.js", `export { Hostile } from "./alto.js";\nexport default { fetch() { return new Response("app"); } };`],
          ),
          exports: { Hostile: { type: "durable-object", storage: "sqlite" } },
        },
      },
    ],
  });
  try {
    const text = await (await hostileMf.dispatchFetch("http://check/")).text();
    try {
      const said = JSON.parse(text);
      failures = said.failures;
      // Workers' words for a method an object lacks: by them a call into one a deploy hasn't reached yet is tried again.
      if (said.missing && !isOldObject(new Error(said.missing))) failures.push(`isOldObject (workers/cloud/runtime/runner/runner-reset.ts) doesn't know what Workers says of a missing method: ${said.missing}`);
    } catch {
      failures = [`the hostile app's check didn't run: ${text.slice(0, 500)}`];
    }
  } catch (e) {
    failures = [`the hostile app's check didn't run: ${e instanceof Error ? e.message : String(e)}`];
  } finally {
    await hostileMf.dispose().catch(() => {});
  }
  if (failures.length) {
    console.error(`The runtime with a hostile app isn't as it should be (${mode}):\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
}
console.log(`runtime modules load in workerd (${COMPATIBILITY_DATE}): ${[...new Set([...Object.keys(sources), ...Object.keys(serverModules(""))])].join(", ")}; alto.js exports ${exports.join(", ")}; a hostile app, with or without a quota, gets no real ctx, no storage rewind and no untagged socket`);
