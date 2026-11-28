// What an app's page keeps, kept by the shell too (src/lib/kept.ts, docs/host-contract.md §8 `appos:keep`): the page's
// frame is another site than the shell, and WebKit keeps such a frame's storage in memory only, so a restart of Safari
// or of the app lost the Board's queued replies and its draft. Kept per app, in the order the page said it; null drops
// it; past a limit nothing is kept (and the one before goes); files come back only when asked by key.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { ask, askKey, forgetKept, forgetKeys, isDeviceKey, keep, keepKey, MAX_CHARS, MAX_FILE_BYTES, MAX_FILES_BYTES, MAX_KEY, resetKept } from "../../src/lib/kept";

const QUEUE = "host:send-queue:board-1";
const record = JSON.stringify({ v: 1, replies: [{ thread: "LIFE-7", clientId: "c_one", text: "Typed offline", at: 1, state: "sending" }] });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetKept();
});

describe("the shell's copy of what an app keeps", () => {
  it("keeps it under the page's key and gives it back; null drops it; an ask finds every keep before it", async () => {
    // Not awaited: the page's messages come one after another, and each is handled in turn.
    void keep("board", { key: QUEUE, value: record });
    void keep("board", { key: "host:composer-draft", value: '{"v":1,"text":"Half a reply","at":1}' });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record, "host:composer-draft": '{"v":1,"text":"Half a reply","at":1}' });
    void keep("board", { key: QUEUE, value: null });
    expect(await ask("board", {})).toEqual({ "host:composer-draft": '{"v":1,"text":"Half a reply","at":1}' });
  });

  it("is each app's own, and goes with the app's data", async () => {
    await keep("board", { key: QUEUE, value: record });
    await keep("notes", { key: QUEUE, value: "the other app's" });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record });
    expect(await ask("notes", {})).toEqual({ [QUEUE]: "the other app's" });
    // An app whose id starts with another's isn't that one.
    expect(await ask("boar", {})).toEqual({});
    await forgetKept("board");
    expect(await ask("board", {})).toEqual({});
    expect(await ask("notes", {})).toEqual({ [QUEUE]: "the other app's" });
  });

  it("keeps files, leaves them out of the ask for everything, and gives them back by key", async () => {
    await keep("board", { key: "file:p1", value: new Blob(["photo"], { type: "image/jpeg" }) });
    await keep("board", { key: QUEUE, value: record });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record });
    const got = await ask("board", { keys: ["file:p1", "file:none", 7] });
    expect(Object.keys(got)).toEqual(["file:p1"]);
    expect(got["file:p1"]).toBeInstanceOf(Blob);
    expect((got["file:p1"] as Blob).size).toBe(5);
  });

  it("changes nothing for a key that isn't one or a value that's neither a string, a Blob nor null", async () => {
    await keep("board", { key: QUEUE, value: record });
    for (const key of [undefined, 3, "", "x".repeat(MAX_KEY + 1), "a\nb", "a\u0000b"]) await keep("board", { key, value: "x" });
    for (const value of [undefined, 3, { text: "an object" }]) await keep("board", { key: QUEUE, value });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record });
  });

  it("past a limit keeps nothing, and the one before it under that key goes too", async () => {
    await keep("board", { key: QUEUE, value: record });
    await keep("board", { key: QUEUE, value: "x".repeat(MAX_CHARS + 1) });
    expect(await ask("board", {})).toEqual({});
    await keep("board", { key: "file:big", value: new Blob(["a"]) });
    await keep("board", { key: "file:big", value: new Blob([new Uint8Array(MAX_FILE_BYTES + 1)]) });
    expect(await ask("board", { keys: ["file:big"] })).toEqual({});
    const each = new Blob([new Uint8Array(MAX_FILE_BYTES)]);
    for (let i = 0; i < MAX_FILES_BYTES / MAX_FILE_BYTES; i++) await keep("board", { key: `file:f${i}`, value: each });
    await keep("board", { key: "file:one-more", value: new Blob(["x"]) });
    expect(await ask("board", { keys: ["file:one-more", "file:f0"] })).toEqual({ "file:f0": expect.any(Blob) });
  });

  it("refuses the ask where IndexedDB can't be opened (the page then keeps nothing here), and a keep does nothing", async () => {
    // @ts-expect-error: a browser without IndexedDB (a locked-down web view)
    globalThis.indexedDB = undefined;
    resetKept();
    await keep("board", { key: QUEUE, value: record });
    await expect(ask("board", {})).rejects.toBeTruthy();
    await keepKey("board", "u_ada", { key: await pairOf() });
    await expect(askKey("board", "u_ada")).rejects.toBeTruthy();
  });
});

const pairOf = async (extractable = false, namedCurve = "P-256") =>
  (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve }, extractable, ["sign", "verify"])) as CryptoKeyPair;
const idOf = async (pair: CryptoKeyPair | null) => (pair ? Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("hex") : null);

// The page's device key (AUI-512, `appos:keep-key`): the Board's key that signs its owner's words, kept as the
// CryptoKey pair itself so the private key stays unextractable. Nothing here prints a key.
describe("the shell's copy of an app's device key", () => {
  it("keeps the pair for its app and person, gives it back still unextractable and still signing", async () => {
    expect(await askKey("board", "u_ada")).toBe(null);
    const pair = await pairOf();
    void keepKey("board", "u_ada", { key: pair });
    const back = await askKey("board", "u_ada");
    expect(await idOf(back)).toBe(await idOf(pair));
    expect(back!.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("pkcs8", back!.privateKey)).rejects.toBeTruthy();
    const words = new TextEncoder().encode("words");
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, back!.privateKey, words);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, sig, words)).toBe(true);
    // Another person signed in, or another app: nothing.
    expect(await askKey("board", "u_grace")).toBe(null);
    expect(await askKey("notes", "u_ada")).toBe(null);
    expect(await askKey("boar", "u_ada")).toBe(null);
    // Not among what the app keeps otherwise.
    expect(await ask("board", {})).toEqual({});
    // A newer one takes its place.
    const next = await pairOf();
    await keepKey("board", "u_ada", { key: next });
    expect(await idOf(await askKey("board", "u_ada"))).toBe(await idOf(next));
  });

  it("takes only an unextractable ECDSA P-256 pair", async () => {
    const pair = await pairOf();
    await keepKey("board", "u_ada", { key: pair });
    for (const key of [await pairOf(true), await pairOf(false, "P-384"), { privateKey: pair.publicKey, publicKey: pair.publicKey }, { privateKey: "k", publicKey: "k" }, "a string", null, undefined]) {
      await keepKey("board", "u_ada", { key });
    }
    expect(await idOf(await askKey("board", "u_ada"))).toBe(await idOf(pair));
    expect(isDeviceKey(pair)).toBe(true);
    expect(isDeviceKey(await pairOf(true))).toBe(false);
  });

  it("goes with the app's data, and every one goes on sign-out", async () => {
    await keepKey("board", "u_ada", { key: await pairOf() });
    await keepKey("notes", "u_ada", { key: await pairOf() });
    await forgetKept("board");
    expect(await askKey("board", "u_ada")).toBe(null);
    expect(await askKey("notes", "u_ada")).not.toBe(null);
    await keepKey("board", "u_grace", { key: await pairOf() });
    await forgetKeys();
    expect(await askKey("notes", "u_ada")).toBe(null);
    expect(await askKey("board", "u_grace")).toBe(null);
  });

  it("a device whose store was made before keys were kept keeps what it had and keeps keys too", async () => {
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open("appos-kept", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kept");
      r.onsuccess = () => {
        const tx = r.result.transaction("kept", "readwrite");
        tx.objectStore("kept").put({ value: record, size: record.length * 2, at: 1 }, `board\u0000${QUEUE}`);
        tx.oncomplete = () => (r.result.close(), resolve());
        tx.onerror = () => reject(tx.error);
      };
      r.onerror = () => reject(r.error);
    });
    resetKept();
    expect(await ask("board", {})).toEqual({ [QUEUE]: record });
    const pair = await pairOf();
    await keepKey("board", "u_ada", { key: pair });
    expect(await idOf(await askKey("board", "u_ada"))).toBe(await idOf(pair));
  });
});
