import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BundleBuilder } from "wbn";
import { eraseCompanion, startCompanion } from "../../sandbox/src/companion";
import { openStore, readMeta, readRange, type BundleMeta, type RangeMeta } from "../../sandbox/src/store";
import { hex, parseHead, sha256 } from "../../src/lib/swbn/range";
import { didKeyFor, labelForId } from "../../src/lib/swbn/identity";
import { signBundle, webCryptoSigner } from "../../src/lib/swbn/integrity";
import { verifyBundle } from "../../src/lib/swbn/verify";

// A companion origin's page (sandbox/src/companion.ts) in a stand-in frame: what it takes from its app, what it tells
// its service worker, and how it erases itself when the app's boot page asks.

async function appBundle(pair?: CryptoKeyPair, page = "<!doctype html>") {
  pair ??= (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const did = didKeyFor(raw);
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html" }, page);
  const swbn = await signBundle(b.createBundle(), did, [webCryptoSigner(pair.privateKey, raw)]);
  const label = await labelForId(did);
  const verified = await verifyBundle(swbn, label);
  const meta: BundleMeta = { hash: "h", bundleHash: verified.bundleHash, primaryPath: "/", version: verified.version, identity: verified.identity };
  return { swbn, label, meta, pair };
}

/** The record a range-loaded app's page sends (sw.ts companionBundle), and the integrity block that travels as its bytes. */
async function rangeRecord(pair?: CryptoKeyPair, page?: string) {
  const app = await appBundle(pair, page);
  const { swbn, label, meta } = app;
  const { block } = parseHead(swbn);
  const range: Omit<RangeMeta, "block"> = { ...meta, url: "https://host.example/app.swbn", hash: `range:${hex(await sha256(block))}` };
  return { label, range, block, pair: app.pair };
}

/** Runs startCompanion on `label`'s companion origin with a stand-in parent that answers its hello with `answer`. */
async function run(label: string, answer: (hello: unknown) => { origin: string; data: unknown }) {
  const app = `http://${label}.localhost:10032`;
  const listeners: ((e: unknown) => void)[] = [];
  const toParent: unknown[] = [];
  const toWorker: unknown[] = [];
  const replaced: string[] = [];
  const unregistered: string[] = [];
  const cachesDeleted: string[] = [];
  const parent = {
    postMessage(data: unknown, target: string) {
      toParent.push({ data, target });
      if ((data as { type?: string }).type !== "appos:companion-hello") return;
      const { origin, data: reply } = answer(data);
      queueMicrotask(() => listeners.forEach((l) => l({ source: parent, origin, data: reply })));
    },
  };
  const active = { postMessage: (data: unknown, [port]: MessagePort[]) => (toWorker.push(data), port.postMessage(true)) };
  vi.stubGlobal("window", { parent, addEventListener: (_type: string, fn: (e: unknown) => void) => listeners.push(fn) });
  vi.stubGlobal("location", { href: `http://${label}-companion.localhost:10032/ext/host.html?id=1`, replace: (url: URL) => replaced.push(String(url)) });
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register: () => Promise.resolve(),
      ready: Promise.resolve({ active }),
      getRegistrations: async () => [{ unregister: async () => unregistered.push("sw") }],
    },
  });
  vi.stubGlobal("caches", { keys: async () => ["appos-boot"], delete: async (name: string) => cachesDeleted.push(name) });
  const said: string[] = [];
  await startCompanion(app, (text) => said.push(text));
  return { app, toParent, toWorker, replaced, unregistered, cachesDeleted, said };
}

beforeEach(() => {
  indexedDB = new IDBFactory();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllGlobals());

describe("a companion origin's page", () => {
  it("stores the app's bundle once it checks out, then opens its page with the hash the app sent", async () => {
    const { swbn, label, meta } = await appBundle();
    const r = await run(label, () => ({ origin: `http://${label}.localhost:10032`, data: { type: "appos:companion-bundle", companion: { kind: "signed", meta }, bundle: swbn.buffer } }));
    expect(r.toParent[0]).toEqual({ data: { type: "appos:companion-hello", have: undefined }, target: r.app });
    expect((await readMeta(await openStore()))?.bundleHash).toBe(meta.bundleHash);
    const [allow] = r.toWorker as [{ type: string; nonce: string; bundleHash: string }];
    expect(allow).toMatchObject({ type: "appos:companion-allow", bundleHash: meta.bundleHash });
    expect(r.replaced).toEqual([`http://${label}-companion.localhost:10032/ext/host.html?id=1&appos-companion=${allow.nonce}`]);
  });

  it("stores a range-loaded app's head once it checks out, and pins the head's hash", async () => {
    const { label, range, block } = await rangeRecord();
    const r = await run(label, () => ({ origin: `http://${label}.localhost:10032`, data: { type: "appos:companion-bundle", companion: { kind: "range", meta: range }, bundle: block.slice().buffer } }));
    expect((await readRange(await openStore()))?.block).toEqual(block);
    expect(r.toWorker[0]).toMatchObject({ type: "appos:companion-allow", bundleHash: range.hash });
    expect(r.replaced).toHaveLength(1);
  });

  it("refuses a head that isn't the one the app's record names", async () => {
    const { label, range, pair } = await rangeRecord();
    // The same app's other build: signed by its key, so only the record's hash tells them apart.
    const other = await rangeRecord(pair, "<!doctype html><title>2</title>");
    const r = await run(label, () => ({ origin: `http://${label}.localhost:10032`, data: { type: "appos:companion-bundle", companion: { kind: "range", meta: range }, bundle: other.block.slice().buffer } }));
    expect(r.replaced).toEqual([]);
    expect(r.said.at(-1)).toMatch(/^Could not load/);
    expect(await readRange(await openStore())).toBeUndefined();
  });

  it("refuses a bundle that isn't its app's, and opens nothing", async () => {
    const { label } = await appBundle();
    const other = await appBundle();
    const r = await run(label, () => ({ origin: `http://${label}.localhost:10032`, data: { type: "appos:companion-bundle", companion: { kind: "signed", meta: other.meta }, bundle: other.swbn.buffer } }));
    expect(r.replaced).toEqual([]);
    expect(r.said.at(-1)).toMatch(/^Could not load/);
    expect(await readMeta(await openStore())).toBeUndefined();
  });

  it("erases everything it stores when the app's boot page answers with appos:companion-erase", async () => {
    const { label } = await appBundle();
    // What an extension kept here.
    await new Promise<void>((resolve) => {
      const open = indexedDB.open("extension-data");
      open.onsuccess = () => (open.result.close(), resolve());
    });
    const r = await run(label, () => ({ origin: `http://${label}.localhost:10032`, data: { type: "appos:companion-erase" } }));
    expect(await indexedDB.databases()).toEqual([]);
    expect(r.cachesDeleted).toEqual(["appos-boot"]);
    expect(r.unregistered).toEqual(["sw"]);
    expect(r.toParent.at(-1)).toEqual({ data: { type: "appos:companion-erased" }, target: r.app });
    expect(r.replaced).toEqual([]);
  });

  it("hears only its app", async () => {
    const { label } = await appBundle();
    const done = run(label, () => ({ origin: "https://evil.example", data: { type: "appos:companion-erase" } }));
    const outcome = await Promise.race([done.then(() => "answered"), new Promise((r) => setTimeout(() => r("waiting"), 100))]);
    expect(outcome).toBe("waiting");
  });
});

describe("erasing an app (the boot page's side)", () => {
  /** A stand-in document whose frame, once appended, says hello from `origin` and then answers erase with `erased`. */
  function page(origin: string, erased: boolean) {
    const listeners = new Set<(e: unknown) => void>();
    const sent: unknown[] = [];
    const frame = {
      hidden: false,
      src: "",
      removed: false,
      remove() {
        this.removed = true;
      },
      contentWindow: {
        postMessage(data: { type: string }, target: string) {
          sent.push({ data, target });
          if (data.type === "appos:companion-erase" && erased) queueMicrotask(() => listeners.forEach((l) => l({ source: frame.contentWindow, origin, data: { type: "appos:companion-erased" } })));
        },
      },
    };
    vi.stubGlobal("window", { addEventListener: (_t: string, fn: (e: unknown) => void) => listeners.add(fn), removeEventListener: (_t: string, fn: (e: unknown) => void) => listeners.delete(fn) });
    vi.stubGlobal("document", {
      createElement: () => frame,
      body: { append: () => queueMicrotask(() => listeners.forEach((l) => l({ source: frame.contentWindow, origin, data: { type: "appos:companion-hello" } }))) },
    });
    return { frame, sent, listeners };
  }
  const label = "a".repeat(52);
  const app = `http://${label}.localhost:10032`;
  const companion = `http://${label}-companion.localhost:10032`;

  it("frames the app's companion origin and tells it to erase, then waits for it", async () => {
    const { frame, sent, listeners } = page(companion, true);
    await eraseCompanion(app);
    expect(frame).toMatchObject({ hidden: true, src: `${companion}/`, removed: true });
    expect(sent).toEqual([{ data: { type: "appos:companion-erase" }, target: companion }]);
    expect(listeners.size).toBe(0);
  });

  it("tells no other origin, and gives up on one that never answers", async () => {
    vi.useFakeTimers();
    try {
      const { frame, sent } = page("https://evil.example", false);
      const done = eraseCompanion(app);
      await vi.advanceTimersByTimeAsync(10_000);
      await done;
      expect(sent).toEqual([]);
      expect(frame.removed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing for an origin with no companion", async () => {
    await expect(eraseCompanion("https://example.com")).resolves.toBeUndefined();
  });
});
