import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BundleBuilder } from "wbn";
import { APP_HOST_SUFFIXES, companionApp, companionOrigin, companionPair } from "../../sandbox/src/config";
import { agentScript, companionRelayScript } from "../../sandbox/src/inject";
import { pageCsp } from "../../sandbox/worker";
import { bundleDigests, matchesBundle, openStore, parseBundle, readMeta, writeBundle, writeRange, type StoredResponse } from "../../sandbox/src/store";
import { hex, parseHead, sha256 } from "../../src/lib/swbn/range";
import { didKeyFor, isAppLabel, labelForId } from "../../src/lib/swbn/identity";
import { signBundle, webCryptoSigner } from "../../src/lib/swbn/integrity";
import { verifyBundle } from "../../src/lib/swbn/verify";

// The sandbox's service worker (sandbox/src/sw.ts), run in a stand-in worker scope on fake IndexedDB: what it serves
// from a verified bundle, what it refuses, and what it does on an app's companion origin.

const HTML = "<!doctype html><html><head><title>A</title></head><body>a</body></html>";

async function signedApp(version = "1") {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const did = didKeyFor(raw);
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html" }, HTML);
  b.addExchange("/app.js", 200, { "content-type": "text/javascript" }, "console.log('app')");
  b.addExchange("/ext/host.html", 200, { "content-type": "text/html" }, HTML);
  b.addExchange("/other.html", 200, { "content-type": "text/html" }, HTML);
  b.addExchange("/manifest.json", 200, { "content-type": "application/json" }, JSON.stringify({ version, appos: { companion: ["/ext/host.html"] } }));
  b.setPrimaryURL("/");
  const swbn = await signBundle(b.createBundle(), did, [webCryptoSigner(pair.privateKey, raw)]);
  return { swbn, label: await labelForId(did) };
}

/** Stores a signed bundle as boot.ts (or, on a companion origin, companion.ts) does. */
async function install(swbn: Uint8Array, label: string, highest?: { version: string }) {
  const verified = await verifyBundle(swbn, label);
  const db = await openStore();
  await writeBundle(db, parseBundle(verified.inner), "h", verified.identity, { swbn, bundleHash: verified.bundleHash, version: verified.version, highest: highest ?? verified.highest });
  return { db, bundleHash: verified.bundleHash };
}

const RANGE_URL = "https://host.example/app.swbn";

/** Makes the origin a range-loaded app as boot.ts does: only the head is stored, the files stay at RANGE_URL. */
async function installRange(swbn: Uint8Array, label: string) {
  const verified = await verifyBundle(swbn, label);
  const { block } = parseHead(swbn);
  const hash = `range:${hex(await sha256(block))}`;
  const db = await openStore();
  await writeRange(db, { url: RANGE_URL, block, hash, bundleHash: verified.bundleHash, primaryPath: "/", version: verified.version, identity: verified.identity }, verified.highest);
  return { db, block, hash };
}

/** Overwrites a stored row, as code on the origin could. */
function put(db: IDBDatabase, store: string, value: unknown, key?: IDBValidKey) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value, key);
    tx.oncomplete = resolve;
    tx.onerror = reject;
  });
}
const tamper = (db: IDBDatabase, path: string, type: string, body: string) =>
  put(db, "responses", { path, status: 200, headers: { "content-type": type }, body: new TextEncoder().encode(body) });

type Listener = (event: unknown) => void;

/** A page of the origin as clients.matchAll finds it, answering the worker's pin question with `hash`. */
const windowClient = (hash: string) => ({ type: "window", postMessage: (_m: unknown, [port]: MessagePort[]) => port.postMessage(hash) });

/**
 * Loads sw.ts as the worker of `origin`; `fetch` answers what it sends on, `request` what a page or worker asks it.
 * `windows` are the origin's pages, `cache` the boot cache's entries, `hosted` a .swbn at RANGE_URL that answers Range
 * requests.
 */
async function loadWorker(origin: string, { windows = [] as unknown[], cache = new Map<string, string>(), hosted = undefined as Uint8Array | undefined } = {}) {
  const listeners = new Map<string, Listener>();
  const asked: unknown[] = [];
  vi.stubGlobal("self", {
    location: new URL(`${origin}/__appos/sw.js`),
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    skipWaiting: () => Promise.resolve(),
    clients: {
      claim: () => Promise.resolve(),
      get: () => Promise.resolve(undefined),
      matchAll: (options: { type?: string }) => (asked.push(options), Promise.resolve(windows.filter((c) => (c as { type: string }).type === options.type))),
    },
  });
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (path: string) => (cache.has(path) ? new Response(cache.get(path)) : undefined),
      put: async () => {},
      delete: async (path: string) => cache.delete(path),
    }),
  });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get("range") ?? "");
    if (hosted && url === RANGE_URL && range) return new Response(hosted.slice(+range[1], +range[2] + 1), { status: 206, headers: { "content-range": `bytes ${range[1]}-${range[2]}/${hosted.length}` } });
    return new Response(`network: ${url}`);
  });
  vi.resetModules();
  await import("../../sandbox/src/sw");
  /** The worker's response, or undefined when it lets the request through. */
  const request = async (url: string, mode: RequestMode = "cors", headers: HeadersInit = {}) => {
    let answer: Promise<Response> | undefined;
    listeners.get("fetch")!({ request: { url, method: "GET", mode, headers: new Headers(headers) }, clientId: "", respondWith: (p: Promise<Response>) => (answer = p), waitUntil() {} });
    return answer && (await answer);
  };
  const allow = (nonce: string, bundleHash: string, source: unknown = { type: "window" }) =>
    new Promise((resolve) => {
      listeners.get("message")!({ data: { type: "appos:companion-allow", nonce, bundleHash }, source, ports: [{ postMessage: resolve }] });
      setTimeout(() => resolve(false), 50);
    });
  return { request, allow, asked };
}

beforeEach(() => {
  indexedDB = new IDBFactory();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the sandbox pages' frame-ancestors (worker.ts)", () => {
  const label = "a".repeat(52);
  const ancestors = (origin: string) => /frame-ancestors ([^;]*)/.exec(pageCsp(origin))![1].split(" ");
  it("let a companion origin's page open in a frame of its app, on a local sandbox too", () => {
    expect(ancestors(`http://${label}-companion.localhost:10072`)).toContain(`http://${label}.localhost:10072`);
    expect(ancestors(`https://${label}-companion.apps.auiusercontent.com`)).toContain(`https://${label}.apps.auiusercontent.com`);
  });
  it("name no app for an app's own pages, which frame only its companion", () => {
    expect(ancestors(`http://${label}.localhost:10072`).some((a) => a.includes(label))).toBe(false);
    expect(pageCsp(`http://${label}.localhost:10072`)).toContain(`frame-src http://${label}-companion.localhost:10072`);
    expect(pageCsp(`http://${label}-companion.localhost:10072`)).toContain("frame-src 'none'");
  });
});

describe("companion origins (config.ts)", () => {
  const app = `http://${"a".repeat(52)}.localhost:10032`;
  const companion = `http://${"a".repeat(52)}-companion.localhost:10032`;

  it("pair an app's origin with one companion origin and back", () => {
    expect(companionOrigin(app)).toBe(companion);
    expect(companionApp(companion)).toBe(app);
    expect(companionOrigin("https://bbbb.apps.auiusercontent.com")).toBeUndefined();
    expect(companionOrigin(`https://${"b".repeat(52)}.apps.auiusercontent.com`)).toBe(`https://${"b".repeat(52)}-companion.apps.auiusercontent.com`);
  });

  it("are never apps, have no companions of their own, and live only under the sandbox's hosts", () => {
    expect(companionApp(app)).toBeUndefined();
    expect(companionOrigin(companion)).toBeUndefined();
    expect(companionApp("http://dev-x-companion.localhost:10032")).toBeUndefined();
    expect(companionApp(`https://${"a".repeat(52)}-companion.evil.example`)).toBeUndefined();
    expect(companionApp(`https://${"a".repeat(52)}-companion.x.localhost`)).toBeUndefined();
    expect(companionApp("https://example.com")).toBeUndefined();
  });

  it("take exactly the labels that can belong to an app identity", () => {
    for (const label of ["a".repeat(52), "a".repeat(51), "a".repeat(53), `${"a".repeat(51)}1`, `${"a".repeat(51)}A`]) {
      expect(!!companionPair(`https://${label}.localhost`, APP_HOST_SUFFIXES, false)).toBe(isAppLabel(label));
    }
  });

  it("work as a copy with no outer names, as the extension host page runs it", () => {
    const copy = new Function(`return (${companionPair.toString()})`)() as typeof companionPair;
    expect(copy(companion, APP_HOST_SUFFIXES, true)).toBe(app);
  });
});

describe("bundleDigests and matchesBundle", () => {
  it("pass only the bundle's own response at each path", async () => {
    const b = new BundleBuilder("b2");
    b.addExchange("/a.js", 200, { "content-type": "text/javascript" }, "a");
    const wbn = b.createBundle();
    const digests = await bundleDigests(wbn);
    const [row] = parseBundle(wbn).records as [StoredResponse];
    expect(await matchesBundle(row, digests)).toBe(true);
    expect(await matchesBundle({ ...row, body: new TextEncoder().encode("evil") }, digests)).toBe(false);
    expect(await matchesBundle({ ...row, headers: { "content-type": "text/html" } }, digests)).toBe(false);
    expect(await matchesBundle({ ...row, status: 404 }, digests)).toBe(false);
    expect(await matchesBundle({ ...row, path: "/b.js" }, digests)).toBe(false);
  });
});

describe("the service worker on an app's origin", () => {
  it("serves the verified bundle, with the agent and the companion responder in its pages", async () => {
    const { swbn, label } = await signedApp();
    await install(swbn, label);
    const sw = await loadWorker(`http://${label}.localhost:10032`);
    expect(await (await sw.request(`http://${label}.localhost:10032/app.js`))!.text()).toBe("console.log('app')");
    const page = await (await sw.request(`http://${label}.localhost:10032/`, "navigate"))!.text();
    expect(page).toContain("appos:log");
    expect(page).toContain(`"http://${label}-companion.localhost:10032"`);
  });

  it("answers a Range request with just those bytes, as a range-loaded bundle does", async () => {
    const { swbn, label } = await signedApp();
    await install(swbn, label);
    const sw = await loadWorker(`http://${label}.localhost:10032`);
    const part = (await sw.request(`http://${label}.localhost:10032/app.js`, "cors", { range: "bytes=0-6" }))!;
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 0-6/18");
    expect(await part.text()).toBe("console");
    expect((await sw.request(`http://${label}.localhost:10032/app.js`, "cors", { range: "bytes=-3" }))!.status).toBe(206);
    expect((await sw.request(`http://${label}.localhost:10032/app.js`, "cors", { range: "bytes=99-" }))!.status).toBe(416);
    expect(await (await sw.request(`http://${label}.localhost:10032/app.js`))!.text()).toBe("console.log('app')");
  });

  it("refuses a row changed after the bundle was verified, and drops the stored bundle", async () => {
    const { swbn, label } = await signedApp();
    const { db } = await install(swbn, label);
    const sw = await loadWorker(`http://${label}.localhost:10032`);
    expect((await sw.request(`http://${label}.localhost:10032/app.js`))!.status).toBe(200);
    // What code on this origin could do: overwrite a row.
    await tamper(db, "/app.js", "text/javascript", "evil()");
    const res = (await sw.request(`http://${label}.localhost:10032/app.js`))!;
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("doesn't match the app's signed bundle");
    expect(await readMeta(db)).toBeUndefined();
  });

  it("boots the app again for a page that was changed", async () => {
    const { swbn, label } = await signedApp();
    const { db } = await install(swbn, label);
    const sw = await loadWorker(`http://${label}.localhost:10032`);
    await tamper(db, "/", "text/html", "<script>evil()</script>");
    // The server's "no app here" page, which has appOS install the app again.
    expect(await (await sw.request(`http://${label}.localhost:10032/`, "navigate"))!.text()).toMatch(/^network: /);
    expect(await readMeta(db)).toBeUndefined();
  });

  it("serves no release older than the highest this origin ran", async () => {
    const { swbn, label } = await signedApp("1.0.0");
    await install(swbn, label, { version: "2.0.0" });
    const sw = await loadWorker(`http://${label}.localhost:10032`);
    expect((await sw.request(`http://${label}.localhost:10032/app.js`))!.status).toBe(404);
    expect(await (await sw.request(`http://${label}.localhost:10032/`, "navigate"))!.text()).toMatch(/^network: /);
  });

  it("hands the app's companion its bundle, or only the record when it has it or asks for no more", async () => {
    const { swbn, label } = await signedApp();
    const { bundleHash } = await install(swbn, label);
    const sw = await loadWorker(`http://${label}.localhost:10032`);
    const res = (await sw.request(`http://${label}.localhost:10032/__appos/companion`))!;
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(swbn);
    const record = JSON.parse(decodeURIComponent(res.headers.get("x-appos-companion")!));
    expect(record).toMatchObject({ kind: "signed", meta: { bundleHash } });
    expect((await sw.request(`http://${label}.localhost:10032/__appos/companion?have=${bundleHash}`))!.status).toBe(204);
    expect((await sw.request(`http://${label}.localhost:10032/__appos/companion?have=&record=1`))!.status).toBe(204);
  });

  it("hands a range-loaded app's companion its checked head, never a whole bundle", async () => {
    const { swbn, label } = await signedApp();
    const { block, hash } = await installRange(swbn, label);
    const sw = await loadWorker(`http://${label}.localhost:10032`, { hosted: swbn });
    const res = (await sw.request(`http://${label}.localhost:10032/__appos/companion`))!;
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(block);
    const record = JSON.parse(decodeURIComponent(res.headers.get("x-appos-companion")!));
    expect(record).toMatchObject({ kind: "range", meta: { hash, url: RANGE_URL } });
    expect(record.meta.block).toBeUndefined();
    expect((await sw.request(`http://${label}.localhost:10032/__appos/companion?have=${hash}`))!.status).toBe(204);
  });

  it("serves a cached boot file only while it is the one this build shipped", async () => {
    const good = "<!doctype html><title>boot</title>";
    vi.stubGlobal("__APPOS_BOOT_DIGESTS__", { "/__appos/boot.html": createHash("sha256").update(good).digest("hex") });
    const cache = new Map([["/__appos/boot.html", good]]);
    const sw = await loadWorker("http://k1.localhost:10032", { cache });
    expect(await (await sw.request("http://k1.localhost:10032/__appos/boot.html", "navigate"))!.text()).toBe(good);
    // What a page of this origin could put there.
    cache.set("/__appos/boot.html", "<script>evil()</script>");
    expect(await (await sw.request("http://k1.localhost:10032/__appos/boot.html", "navigate"))!.text()).toMatch(/^network: /);
    expect(cache.has("/__appos/boot.html")).toBe(false);
  });
});

describe("the service worker on an app's companion origin", () => {
  const origins = (label: string) => ({ app: `http://${label}.localhost:10032`, companion: `http://${label}-companion.localhost:10032` });

  it("serves the app's bundle at its own URLs and the app's, once a page pinned it, and nothing else", async () => {
    const { swbn, label } = await signedApp();
    const { bundleHash } = await install(swbn, label);
    const { app, companion } = origins(label);
    const sw = await loadWorker(companion);
    // Nothing pinned yet: no page of this origin opened through companion.ts.
    expect((await sw.request(`${app}/app.js`))!.status).toBe(404);
    await sw.allow("n1", bundleHash);
    expect((await sw.request(`${companion}/ext/host.html?appos-companion=n1`, "navigate"))!.status).toBe(200);
    expect(await (await sw.request(`${app}/app.js`))!.text()).toBe("console.log('app')");
    expect(await (await sw.request(`${companion}/app.js`))!.text()).toBe("console.log('app')");
    expect(await sw.request(`${companion}/__appos/boot.html`)).toBeUndefined();
    expect(await sw.request("https://open-vsx.org/x.js")).toBeUndefined();
    // No bundle of its own to share.
    expect(await sw.request(`${companion}/__appos/companion`)).toBeUndefined();
  });

  it("opens only a page the app declares, once per nonce, with its relay instead of the agent", async () => {
    const { swbn, label } = await signedApp();
    const { bundleHash } = await install(swbn, label);
    const { companion } = origins(label);
    const sw = await loadWorker(companion);
    const page = `${companion}/ext/host.html?id=1&appos-companion=n1`;
    expect(await sw.request(page, "navigate")).toBeUndefined();
    await sw.allow("n1", bundleHash);
    const html = await (await sw.request(page, "navigate"))!.text();
    expect(html).toContain('<script src="/__appos/companion-relay.js"></script>');
    expect(html).not.toContain("appos:log");
    expect(await sw.request(page, "navigate")).toBeUndefined();
    // A page the manifest doesn't name (appos.companion), even with a good nonce.
    await sw.allow("n2", bundleHash);
    expect((await sw.request(`${companion}/other.html?appos-companion=n2`, "navigate"))!.status).toBe(403);
    // Only this origin's pages can let a navigation through, not its workers.
    expect(await sw.allow("n3", bundleHash, { type: "worker" })).toBe(false);
    expect(await sw.request(`${companion}/ext/host.html?appos-companion=n3`, "navigate")).toBeUndefined();
    expect(await (await sw.request(`${companion}/__appos/companion-relay.js`))!.text()).toBe(companionRelayScript(origins(label).app));
  });

  it("trusts none of its stored records: bytes that aren't the bundle the app sent are dropped", async () => {
    const { swbn, label } = await signedApp();
    const { db, bundleHash } = await install(swbn, label);
    // An extension's swap: another bundle, under the hash the app vouches for, with metadata to match.
    const other = await signedApp("2");
    await put(db, "bundles", other.swbn, bundleHash);
    const { companion } = origins(label);
    const sw = await loadWorker(companion);
    await sw.allow("n1", bundleHash);
    expect(await (await sw.request(`${companion}/ext/host.html?appos-companion=n1`, "navigate"))!.text()).toMatch(/^network: /);
    expect(await readMeta(db)).toBeUndefined();
  });

  it("serves a range-loaded app's files from its URL, checked against the head the app pinned", async () => {
    const { swbn, label } = await signedApp();
    const { hash } = await installRange(swbn, label);
    const { app, companion } = origins(label);
    const sw = await loadWorker(companion, { hosted: swbn });
    await sw.allow("n1", hash);
    expect((await sw.request(`${companion}/ext/host.html?appos-companion=n1`, "navigate"))!.status).toBe(200);
    expect(await (await sw.request(`${app}/app.js`))!.text()).toBe("console.log('app')");
    await sw.allow("n2", hash);
    expect((await sw.request(`${companion}/other.html?appos-companion=n2`, "navigate"))!.status).toBe(403);
  });

  it("serves nothing of a range-loaded app whose stored head isn't the one the app pinned", async () => {
    const { swbn, label } = await signedApp();
    const { db, hash } = await installRange(swbn, label);
    // An extension's swap: another app's head, under the hash the app vouches for.
    const other = await signedApp("2");
    const meta = await new Promise<Record<string, unknown>>((resolve) => (db.transaction("meta").objectStore("meta").get("range").onsuccess = (e) => resolve((e.target as IDBRequest).result)));
    await put(db, "meta", { ...meta, block: parseHead(other.swbn).block }, "range");
    const { app, companion } = origins(label);
    const sw = await loadWorker(companion, { hosted: other.swbn });
    await sw.allow("n1", hash);
    expect(await (await sw.request(`${companion}/ext/host.html?appos-companion=n1`, "navigate"))!.text()).toMatch(/^network: /);
    expect((await sw.request(`${app}/app.js`))!.status).toBe(404);
  });

  it("asks a page of its own for the pin after a restart, never a worker", async () => {
    const { swbn, label } = await signedApp();
    const { bundleHash } = await install(swbn, label);
    const { app, companion } = origins(label);
    const sw = await loadWorker(companion, { windows: [{ type: "worker", postMessage: () => {} }, windowClient(bundleHash)] });
    expect(await (await sw.request(`${app}/app.js`))!.text()).toBe("console.log('app')");
    expect(sw.asked).toEqual([{ type: "window" }]);
  });

  it("serves nothing when a page answers with a hash that isn't the stored bundle's", async () => {
    const { swbn, label } = await signedApp();
    await install(swbn, label);
    const { app, companion } = origins(label);
    const sw = await loadWorker(companion, { windows: [windowClient("0".repeat(128))] });
    expect((await sw.request(`${app}/app.js`))!.status).toBe(404);
  });
});

describe("the companion responder (inject.ts)", () => {
  const APP = `http://${"a".repeat(52)}.localhost:10032`;
  const COMPANION = companionOrigin(APP)!;

  /** Runs the injected script in a top-level page on APP; `hello` delivers a message to it and returns what came back. */
  function page(response: Response) {
    let onMessage: ((e: unknown) => Promise<void>) | undefined;
    const fetched: string[] = [];
    const window = { parent: undefined as unknown, addEventListener: (type: string, fn: typeof onMessage) => type === "message" && (onMessage = fn) };
    window.parent = window;
    const script = agentScript([], undefined, COMPANION).slice("<script>".length, -"</script>".length);
    const fetchStub = async (url: string) => (fetched.push(url), response.clone());
    new Function("window", "fetch", "location", script)(window, fetchStub, { origin: APP, ancestorOrigins: [] });
    const hello = async (origin: string, data: unknown) => {
      const sent: unknown[][] = [];
      await onMessage?.({ origin, data, source: { postMessage: (...args: unknown[]) => sent.push(args) } });
      return sent;
    };
    return { hello, fetched };
  }

  it("answers a companion frame's hello with the bundle, transferred", async () => {
    const record = { kind: "signed", meta: { bundleHash: "b" } };
    const { hello, fetched } = page(new Response(new Uint8Array([1, 2]), { headers: { "x-appos-companion": encodeURIComponent(JSON.stringify(record)) } }));
    const [[message, target, transfer]] = (await hello(COMPANION, { type: "appos:companion-hello", have: "a" })) as [[{ bundle: ArrayBuffer }, string, ArrayBuffer[]]];
    expect(fetched).toEqual(["/__appos/companion?have=a"]);
    expect(target).toBe(COMPANION);
    expect(message).toMatchObject({ type: "appos:companion-bundle", companion: record });
    expect(transfer).toEqual([message.bundle]);
    await hello(COMPANION, { type: "appos:companion-hello", record: true });
    expect(fetched[1]).toBe("/__appos/companion?have=&record=1");
  });

  it("ignores everyone else", async () => {
    const { hello, fetched } = page(new Response(null, { status: 204 }));
    expect(await hello("https://evil.example", { type: "appos:companion-hello" })).toEqual([]);
    expect(await hello(COMPANION, { type: "other" })).toEqual([]);
    expect(fetched).toEqual([]);
  });

  it("isn't in the pages of an origin with no companion", () => {
    expect(agentScript([])).not.toContain("appos:companion-hello");
  });
});
