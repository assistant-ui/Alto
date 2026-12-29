// What an app's page keeps on this device, kept by the shell too (`alto:keep`). An app runs
// on its own sandbox origin, another site than the shell, and WebKit (Safari, every iOS web view) keeps a cross-site
// frame's localStorage and IndexedDB in memory only: a reload of the page finds them, a restart of Safari or of the app
// doesn't. The shell's page is first-party, so its IndexedDB lasts; the page tells it what must survive (the Board: its
// replies on their way, the files they wait to upload, its draft, its view's choices) and asks for it back when its
// own storage starts without it.
//
// - `keep(appId, { key, value })`: a string, a Blob, or null (dropped). One past its limit isn't kept, and the one
//   before it under that key goes too: an older copy must never come back in its place.
// - `ask(appId, { keys? })`: every string kept (no keys), or the values of `keys`, Blobs too. Rejects when the storage
//   can't be reached, so the shell refuses the ask and the page keeps nothing with it.
// - `forgetKept(appId)`: everything an app kept here, with its origin's data (eraseAppData).
//
// Per app (its id), in the order its messages came, on this device only: nothing of it goes to the cloud.
//
// A private contract with the Board (its apps/board/src/ui/keep-frame.ts is the page's side), so @alto-os/sdk has no
// call for it, and this header is its description. It becomes an SDK function when a second app needs it.
//
// The page's device key (`alto:keep-key`, AUI-512; the Board's key that signs its owner's words for their agent),
// apart from the rest:
//
// - `keepKey(appId, user, { key })`: the CryptoKey pair itself, as structured clone carries it, so its private key
//   stays unextractable (nothing here can read it out). Only a pair as the page makes it (`isDeviceKey`). One per app
//   and signed-in person, in place of the one before. The shell never signs with it, exports it or sends it anywhere.
// - `askKey(appId, user)`: that pair, or null.
// - `forgetKeys()`: every app's, every person's (sign-out). `forgetKept(appId)` takes the app's too.
//
// Kept this way, a shell that later signs for every app with a device key of its own can take
// this one as it: the same key, so the device needs no new pairing.
//
// The shell's own device key (`shellKey`), kept beside them under a name no app has: made here, on first use, for the
// starts of agents the person signs (device-key.ts). It goes at sign-out with the others.

import { connection } from "../../lib/db.ts";
import { nameFor } from "./storage-move";

const MAX_KEY = 256;
/** The longest string kept (characters). */
const MAX_CHARS = 1024 * 1024;
/** The largest file kept (bytes), and an app's files together. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_BYTES = 50 * 1024 * 1024;
/** The most keys an app keeps. */
const MAX_KEYS = 500;
/** The most keys one ask names. */
const MAX_ASK = 50;

type Kept = { value: string | Blob; size: number; at: number };

type KeptKey = { privateKey: CryptoKey; publicKey: CryptoKey; at: number };

const DB = "alto-kept";
const STORE = "kept";
/** The pages' device keys, by app and person (version 2). */
const KEYS = "keys";
/** An app's keys: its id, then a character no page key has. */
const SEP = "\u0000";

const keptDb = connection(
  () => {
    const req = indexedDB.open(nameFor(DB), 2);
    req.onupgradeneeded = () => {
      for (const name of [STORE, KEYS]) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    };
    return req;
  },
  { failBlocked: true },
);

/** One transaction on `store`; resolves with `fn`'s result once it's in. */
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => () => T, store = STORE): Promise<T> {
  const tx = await keptDb.transaction(store, mode);
  return new Promise<T>((resolve, reject) => {
    const result = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(result());
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB failed."));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB aborted."));
  });
}

const rangeOf = (appId: string) => IDBKeyRange.bound(appId + SEP, `${appId}${SEP}￿`);

async function all(appId: string): Promise<[string, Kept][]> {
  return run("readonly", (s) => {
    const keys = s.getAllKeys(rangeOf(appId));
    const values = s.getAll(rangeOf(appId));
    return () => keys.result.map((k, i): [string, Kept] => [String(k).slice(appId.length + 1), values.result[i] as Kept]);
  });
}

const keyOf = (key: unknown): string | null =>
  // eslint-disable-next-line no-control-regex
  typeof key === "string" && key.length > 0 && key.length <= MAX_KEY && !/[\u0000-\u001f\u007f]/.test(key) ? key : null;
const isBlob = (v: unknown): v is Blob => typeof Blob !== "undefined" && v instanceof Blob;

/** Each app's messages, one at a time in the order they came, so an ask finds every keep before it. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(appId: string, fn: () => Promise<T>): Promise<T> {
  const p = (turns.get(appId) ?? Promise.resolve()).then(fn, fn);
  turns.set(appId, p.catch(() => {}));
  return p;
}

/** The page's `alto:keep`: kept, replaced, or dropped. Never rejects. */
export function keep(appId: string, d: { key?: unknown; value?: unknown }): Promise<void> {
  const key = keyOf(d.key);
  const v = d.value;
  if (!key || (v !== null && typeof v !== "string" && !isBlob(v))) return Promise.resolve();
  const id = appId + SEP + key;
  return inTurn(appId, async () => {
    if (v === null) return run("readwrite", (s) => (s.delete(id), () => {}));
    const size = isBlob(v) ? v.size : v.length * 2;
    let fits = isBlob(v) ? v.size <= MAX_FILE_BYTES : v.length <= MAX_CHARS;
    if (fits) {
      const others = (await all(appId)).filter(([k]) => k !== key);
      const files = others.reduce((n, [, e]) => n + (isBlob(e.value) ? e.size : 0), 0);
      fits = others.length < MAX_KEYS && (!isBlob(v) || files + size <= MAX_FILES_BYTES);
    }
    const kept: Kept = { value: v, size, at: Date.now() };
    return run("readwrite", (s) => (fits ? s.put(kept, id) : s.delete(id), () => {}));
  }).catch(() => {});
}

/** The page's `alto:keep-ask`: what the app kept. Rejects when the storage can't be reached. */
export function ask(appId: string, d: { keys?: unknown }): Promise<Record<string, string | Blob>> {
  return inTurn(appId, async () => {
    const out: Record<string, string | Blob> = {};
    if (Array.isArray(d.keys)) {
      const keys = d.keys.slice(0, MAX_ASK).flatMap((k) => keyOf(k) ?? []);
      const got = await run("readonly", (s) => {
        const reqs = keys.map((k) => s.get(appId + SEP + k));
        return () => reqs.map((r) => r.result as Kept | undefined);
      });
      keys.forEach((k, i) => {
        const e = got[i];
        if (e) out[k] = e.value;
      });
      return out;
    }
    for (const [k, e] of await all(appId)) if (typeof e.value === "string") out[k] = e.value;
    return out;
  });
}

/** Forgets everything the app kept here, its device key too (its data is being erased). */
export function forgetKept(appId: string): Promise<void> {
  return Promise.all([
    inTurn(appId, () => run("readwrite", (s) => (s.delete(rangeOf(appId)), () => {}))),
    inTurn(keyTurn(appId), () => run("readwrite", (s) => (s.delete(rangeOf(appId)), () => {}), KEYS)),
  ]).then(
    () => {},
    () => {},
  );
}

/**
 * A key pair as the Board's page makes its device key: ECDSA, both halves on one curve, the private key unextractable
 * and for signing. The curve is the page's choice (P-384 since the Board's AUI-738), not checked here: a copy of the
 * page's rule once kept only P-256, dropped every P-384 key, and each restart of the iPhone app made a new, unpaired one.
 */
function isDeviceKey(v: unknown): v is CryptoKeyPair {
  if (typeof CryptoKey === "undefined" || !v || typeof v !== "object") return false;
  const { privateKey: k, publicKey: p } = v as Partial<CryptoKeyPair>;
  if (!(k instanceof CryptoKey) || !(p instanceof CryptoKey) || k.algorithm.name !== "ECDSA" || p.algorithm.name !== "ECDSA") return false;
  const curve = (key: CryptoKey) => (key.algorithm as EcKeyAlgorithm).namedCurve;
  return k.type === "private" && !k.extractable && k.usages.includes("sign") && p.type === "public" && curve(k) === curve(p);
}

/** The device key's own turn, so its ask never waits behind a file being kept. */
const keyTurn = (appId: string) => `${appId}${SEP}key`;

/** The page's `alto:keep-key`: its device key, for this app and `user` (the signed-in person), in place of any before. Never rejects. */
export function keepKey(appId: string, user: string, d: { key?: unknown }): Promise<void> {
  const pair = d.key;
  if (!isDeviceKey(pair)) return Promise.resolve();
  const kept: KeptKey = { privateKey: pair.privateKey, publicKey: pair.publicKey, at: Date.now() };
  return inTurn(keyTurn(appId), () => run("readwrite", (s) => (s.put(kept, appId + SEP + user), () => {}), KEYS)).catch(() => {});
}

/** The page's `alto:keep-key-ask`: the pair kept for this app and `user`, or null. Rejects when the storage can't be reached. */
export function askKey(appId: string, user: string): Promise<CryptoKeyPair | null> {
  return inTurn(keyTurn(appId), async () => {
    const kept = await run(
      "readonly",
      (s) => {
        const r = s.get(appId + SEP + user);
        return () => r.result as KeptKey | undefined;
      },
      KEYS,
    );
    const pair = kept && { privateKey: kept.privateKey, publicKey: kept.publicKey };
    return isDeviceKey(pair) ? pair : null;
  });
}

/** The shell's own name among the apps' ids (an app's is a UUID). */
const SHELL = "alto-shell";

/** The shell's own device key for `user`, made the first time. Rejects when the storage can't be reached. */
export async function shellKey(user: string): Promise<CryptoKeyPair> {
  const had = await askKey(SHELL, user);
  if (had) return had;
  const made = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-384" }, false, ["sign", "verify"]);
  // Another tab may have made one since: the first kept is the device's.
  return run(
    "readwrite",
    (s) => {
      let pair: CryptoKeyPair = made;
      const r = s.get(SHELL + SEP + user);
      r.onsuccess = () => {
        const kept = r.result as KeptKey | undefined;
        if (kept) pair = { privateKey: kept.privateKey, publicKey: kept.publicKey };
        else s.put({ privateKey: made.privateKey, publicKey: made.publicKey, at: Date.now() } satisfies KeptKey, SHELL + SEP + user);
      };
      return () => pair;
    },
    KEYS,
  );
}

/** The passkey `user` confirms the starts of agents with in this browser (device-key.ts): its id, and its public key. */
export interface ShellPasskey {
  id: string;
  key: string;
}
const passkeyAt = (user: string) => `${SHELL}${SEP}${user}${SEP}passkey`;
export function shellPasskey(user: string): Promise<ShellPasskey | undefined> {
  return run(
    "readonly",
    (s) => {
      const r = s.get(passkeyAt(user));
      return () => r.result as ShellPasskey | undefined;
    },
    KEYS,
  );
}
export const keepShellPasskey = (user: string, passkey: ShellPasskey): Promise<void> => run("readwrite", (s) => (s.put(passkey, passkeyAt(user)), () => {}), KEYS);

/** Forgets every app's device key and the shell's own, for everyone (signing out). */
export function forgetKeys(): Promise<void> {
  return run("readwrite", (s) => (s.clear(), () => {}), KEYS).catch(() => {});
}

