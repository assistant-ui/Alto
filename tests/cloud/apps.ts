// Test apps for the cloud suites: signed bundles with a small backend, made
// in the test process (no build step).
import { expect, type Frame, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { didKeyFor, labelForId } from "../../src/lib/swbn/identity";
import { innerBundle, signBundle, webCryptoSigner, type Signer } from "../../src/lib/swbn/integrity";
import { toMultikey } from "../../src/lib/swbn/keys";
import { packFiles } from "../../src/lib/pack";
import { ports } from "./ports";

export { DASHBOARD, MOCK } from "./ports";
export const SANDBOX_PORT = ports.sandbox;
export const appOrigin = async (did: string) => `http://${await labelForId(did)}.localhost:${SANDBOX_PORT}`;

export async function newSigner(): Promise<Signer> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return webCryptoSigner(pair.privateKey, raw);
}

export const didKeyOf = (s: Signer) => didKeyFor(s.key.raw);

export function didDocument(did: string, signers: Signer[], feed?: string) {
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: did,
    verificationMethod: signers.map((s, i) => ({
      id: `${did}#k${i}`,
      type: "Multikey",
      controller: did,
      publicKeyMultibase: toMultikey(s.key),
    })),
    assertionMethod: signers.map((_, i) => `${did}#k${i}`),
    ...(feed ? { service: [{ id: `${did}#updates`, type: "AppOSUpdates", serviceEndpoint: feed }] } : {}),
  };
}

/** A backend class with a few RPC methods the security tests use. */
export const PROBE_BACKEND = (version: string) => `
import { DurableObject } from "cloudflare:workers";
export class Probe extends DurableObject {
  // The file's MCP server, for an app that declares appos.mcp (agents.spec.ts): who called, at what path.
  onMcp(request) {
    return Response.json({ mcp: true, path: new URL(request.url).pathname, caller: this.env.appos.caller() ?? null });
  }
  async fetch(request) {
    const url = new URL(request.url);
    // Answers without reading the body, as Statewire's /frames does for a stale lease.
    if (url.pathname === "/early") return new Response("early", { status: 423 });
    // HTML that would run a script, with a policy that would let it: the platform's sandbox must win (agents.spec.ts).
    if (url.pathname === "/page") return new Response("<!doctype html><script>parent.postMessage('ran', '*')</script>", { headers: { "content-type": "text/html", "content-security-policy": "script-src *" } });
    // A hibernatable WebSocket that echoes, for the access tests (revoking closes it).
    if (url.pathname === "/ws" && request.headers.get("upgrade") === "websocket") {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === "/length") return Response.json({ bytes: (await request.arrayBuffer()).byteLength, length: request.headers.get("content-length") });
    // CPU and nothing else, ?n= rounds of it (a Worker's clock stands still meanwhile).
    if (url.pathname === "/burn") {
      let x = 0;
      for (let i = 0, n = Number(url.searchParams.get("n")); i < n; i++) x = (x * 31 + i) % 1000003;
      return Response.json({ x });
    }
    if (url.pathname === "/echo" || url.pathname === "/info/refs" || url.pathname === "/git-upload-pack" || url.pathname === "/git-receive-pack") {
      // ?events: the event stream instead, at an address the open web reaches.
      if (url.searchParams.has("events")) return this.events();
      // What a request from the open web (git at a file's address) or anyone brings: its path, body's size,
      // Authorization, any x-appos-* header, and who the platform says it is. Answers with headers the platform must
      // not pass on (or must say itself: x-appos-role), and with ?status= when asked (an app's refusal).
      const bytes = request.method === "GET" ? 0 : (await request.arrayBuffer()).byteLength;
      const id = this.env.appos.identity;
      return Response.json(
        { path: url.pathname, method: request.method, bytes, auth: request.headers.get("authorization"), cookie: request.headers.get("cookie"), appos: [...request.headers.keys()].filter((k) => k.startsWith("x-appos-")), caller: this.env.appos.caller() ?? null, identity: { user: id.user ?? null, roles: id.roles }, ...(url.searchParams.has("passport") ? { principal: await this.env.appos.passport.validate(request) } : {}) },
        { status: Number(url.searchParams.get("status")) || 200, headers: { "set-cookie": "s=1", "x-appos-leak": "1", "x-appos-role": "owner", "x-app": "kept" } },
      );
    }
    if (request.method === "POST") {
      this.ctx.storage.kv.put("note", await request.text());
      return new Response("saved");
    }
    // env.appos.signUrl (docs/backend.md, "Signed URLs"): ?path=, &ttl= seconds.
    if (url.pathname === "/sign") {
      try {
        const ttl = url.searchParams.get("ttl");
        const signed = await this.env.appos.signUrl(url.searchParams.get("path"), ttl ? { ttlSeconds: Number(ttl) } : undefined);
        return Response.json({ url: signed ?? null });
      } catch (e) {
        return Response.json({ error: e.message }, { status: 400 });
      }
    }
    // Headers a signed URL's answer never carries (signed-url.spec.ts), beside one it keeps.
    if (url.pathname === "/cached") {
      return new Response("cached", {
        headers: { "cache-control": "public, max-age=600", "cdn-cache-control": "max-age=600", "cloudflare-cdn-cache-control": "max-age=600", "surrogate-control": "max-age=600", expires: "Wed, 01 Jan 2099 00:00:00 GMT", "clear-site-data": '"cookies"', refresh: "0; url=https://elsewhere.example/", link: "<https://elsewhere.example/x.js>; rel=preload; as=script", "access-control-allow-origin": "*", "access-control-allow-credentials": "true", "x-app": "kept" },
      });
    }
    if (url.pathname === "/claims") return Response.json(this.env.appos.identity);
    // env.appos.passport and env.appos.origins, as an app (or appos-statewire) reads them.
    if (url.pathname === "/passport") return Response.json({ principal: await this.env.appos.passport.validate(request), origins: this.env.appos.origins ?? null });
    if (url.pathname === "/caller") return Response.json(this.env.appos.caller() ?? null);
    if (url.pathname === "/events") return this.events();
    if (url.pathname.startsWith("/blob/")) {
      // env.appos.blobs: PUT a part (?append=1 for the next one), GET the whole blob as a stream, DELETE, HEAD as JSON at /blobinfo/.
      const key = decodeURIComponent(url.pathname.slice(6));
      const blobs = this.env.appos.blobs;
      try {
        if (request.method === "PUT") return Response.json(await blobs.put(key, await request.arrayBuffer(), { type: request.headers.get("content-type"), append: url.searchParams.has("append") }));
        if (request.method === "DELETE") return Response.json({ deleted: await blobs.delete(key) });
        const got = await blobs.get(key);
        return got ? new Response(got.body, { headers: { "content-type": got.type, "x-size": String(got.size), "x-parts": String(got.parts) } }) : new Response("no blob", { status: 404 });
      } catch (e) {
        return Response.json({ error: String(e.message).split(":")[0], message: e.message }, { status: 400 });
      }
    }
    if (url.pathname === "/blobs") {
      // ?limit=&after=<the last blob of a page, as JSON>: one page.
      const limit = url.searchParams.get("limit"), after = url.searchParams.get("after");
      return Response.json(await this.env.appos.blobs.list({ ...(limit ? { limit: Number(limit) } : {}), ...(after ? { after: JSON.parse(after) } : {}) }));
    }
    return Response.json({ path: url.pathname, note: this.ctx.storage.kv.get("note") ?? null, user: request.headers.get("x-appos-user") });
  }
  webSocketMessage(ws, message) { ws.send("echo " + message); }
  identity() { return this.env.appos.identity; }
  instance() { return this.env.appos.instance; }
  version() { return ${JSON.stringify(version)}; }
  upgraded() { return this.ctx.storage.kv.get("upgraded") ?? null; }
  onUpgrade(from, to) { this.ctx.storage.kv.put("upgraded", from + "->" + to); }
  async tryFetch(url) {
    try { const r = await fetch(url); return "status " + r.status; } catch (e) { return "error: " + e.message; }
  }
  async later(ms) { return this.env.appos.schedule(ms, { hello: "world" }); }
  onSchedule(data, info) {
    // { failTimes: n }: throws on the first n tries, to test at-least-once delivery.
    const tries = [...(this.ctx.storage.kv.get("tries") ?? []), info];
    this.ctx.storage.kv.put("tries", tries);
    if (data && typeof data.failTimes === "number" && tries.length <= data.failTimes) throw new Error("not this time");
    this.ctx.storage.kv.put("scheduled", data);
    this.ctx.storage.kv.put("scheduledAt", Date.now());
  }
  async laterWith(ms, data, options) { return this.env.appos.schedule(ms, data, options); }
  tries() { return this.ctx.storage.kv.get("tries") ?? []; }
  async profiles() { return this.env.appos.profiles(); }
  async hookUrl() { return this.env.appos.webhookUrl(); }
  hooks() { return this.ctx.storage.kv.get("hooks") ?? []; }
  async onWebhook(request) {
    // Checks the sender itself: a shared secret in a header, as a real handler checks a signature.
    if (request.headers.get("x-test-signature") !== "sesame") return new Response("bad signature", { status: 401 });
    const hooks = [...(this.ctx.storage.kv.get("hooks") ?? []), { body: await request.text(), event: request.headers.get("x-github-event"), caller: this.env.appos.caller() ?? null, user: request.headers.get("x-appos-user"), cookie: request.headers.get("cookie") }];
    this.ctx.storage.kv.put("hooks", hooks);
    return Response.json({ ok: true, n: hooks.length }, { headers: { "x-leak": "no" } });
  }
  events() {
    // A stream a CLI can hold: one SSE event now, then one every 200 ms.
    const enc = new TextEncoder();
    let n = 0, timer;
    return new Response(new ReadableStream({
      start(c) { c.enqueue(enc.encode("data: 0\\n\\n")); timer = setInterval(() => c.enqueue(enc.encode("data: " + (++n) + "\\n\\n")), 200); },
      cancel() { clearInterval(timer); },
    }), { headers: { "content-type": "text/event-stream" } });
  }
  scheduled() { return this.ctx.storage.kv.get("scheduled") ?? null; }
  scheduledAt() { return this.ctx.storage.kv.get("scheduledAt") ?? null; }
  async notifyMe(title) { return this.env.appos.notify({ title }); }
  // This facet instance (new after a restart), and n env.appos calls.
  boot() { return (this.bootId ??= crypto.randomUUID()); }
  // The runtime discards this facet (as when it evicts its isolate): its next call starts a new one.
  reset() { this.ctx.abort(new Error("reset by the test")); }
  async platformCalls(n) { for (let i = 0; i < n; i++) await this.env.appos.members(); return n; }
  // Who calls, as the platform says; what it heard about access; everyone who held a role.
  caller() { return this.env.appos.caller() ?? null; }
  async people() { return this.env.appos.people(); }
  accessEvents() { return this.ctx.storage.kv.get("access") ?? []; }
  failAccess(n) { this.ctx.storage.kv.put("fail-access", n); }
  onAccess(event) {
    const left = this.ctx.storage.kv.get("fail-access") ?? 0;
    if (left > 0) { this.ctx.storage.kv.put("fail-access", left - 1); throw new Error("not now"); }
    this.ctx.storage.kv.put("access", [...(this.ctx.storage.kv.get("access") ?? []), { ...event, caller: this.env.appos.caller() ?? null }]);
  }
}
`;

export interface AppSpec {
  signer: Signer;
  /** Defaults to the signer's did:key. */
  did?: string;
  version: string;
  /** appos.build. */
  build?: number;
  name?: string;
  backend?: string;
  classes?: string[];
  network?: "none" | "public" | string[];
  update?: string;
  /** Extra appos manifest members, or a broken backend declaration. */
  appos?: Record<string, unknown>;
  /** An appos.server module (server.js) and its routes; with it and no classes, the app has no LiveWorkers. */
  server?: { code: string; routes: string[] };
  /** More files in the bundle, as they are. */
  files?: { path: string; body: Uint8Array }[];
  /** The manifest's description. */
  description?: string;
}

/** A signed app bundle (.swbn) with a backend. */
export async function makeApp(spec: AppSpec): Promise<{ swbn: Uint8Array; did: string; hash: string }> {
  const did = spec.did ?? didKeyOf(spec.signer);
  const manifest = {
    name: spec.name ?? "Probe",
    ...(spec.description ? { description: spec.description } : {}),
    version: spec.version,
    start_url: "/",
    appos: {
      did,
      ...(spec.build !== undefined ? { build: spec.build } : {}),
      ...(spec.server && !spec.classes ? {} : { actors: Object.fromEntries((spec.classes ?? ["Probe"]).map((c) => [c, { main: "backend.js" }])) }),
      ...(spec.server ? { server: { main: "server.js", routes: spec.server.routes } } : {}),
      network: spec.network ?? "none",
      ...(spec.update ? { update: spec.update } : {}),
      ...spec.appos,
    },
  };
  const enc = new TextEncoder();
  const wbn = packFiles([
    {
      path: "/index.html",
      body: enc.encode(`<!doctype html><link rel="manifest" href="/manifest.webmanifest"><title>${manifest.name}</title><p>probe</p>`),
    },
    { path: "/manifest.webmanifest", body: enc.encode(JSON.stringify(manifest)) },
    { path: "/backend.js", body: enc.encode(spec.backend ?? PROBE_BACKEND(spec.version)) },
    ...(spec.server ? [{ path: "/server.js", body: enc.encode(spec.server.code) }] : []),
    ...(spec.files ?? []),
  ]);
  const swbn = await signBundle(wbn, did, [spec.signer]);
  return { swbn, did, hash: await sha512Hex(innerBundle(swbn)) };
}

/**
 * A makeApp app's own page (its "probe" paragraph) in `page`, as a Frame for evaluate, once it runs. An app's frame
 * shows the sandbox's boot page first (or an empty page that sends it there), which then navigates to the app: code
 * evaluated there dies with it ("Execution context was destroyed"), so a sandbox URL alone isn't enough.
 */
export async function probePage(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(
      async () => {
        found = undefined;
        for (const f of page.frames()) {
          if (f === page.mainFrame() || !/\.localhost:\d+/.test(f.url())) continue;
          if (await f.locator("p", { hasText: "probe" }).count().catch(() => 0)) return Boolean((found = f));
        }
        return false;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

export async function sha512Hex(bytes: Uint8Array) {
  const d = await crypto.subtle.digest("SHA-512", bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

