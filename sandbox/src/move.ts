// Copies what an app keeps on one origin to another (AUI-844 step 6: an app's data moves to its salted origin). The
// shell opens the boot page of both and hands them the two ends of one MessageChannel: the old origin streams its data
// (exportData), the new one writes it (importData), each item acknowledged before the next, so neither holds more than
// one item. Both then compute the same digest of what they hold (digestData), and the shell compares them: the app
// moves only when they match. Nothing is ever deleted from the old origin.
//
// What an app can keep on its origin, and what is copied:
//   IndexedDB       every database but the sandbox's own (appos-sandbox): version, stores, indexes, records
//   localStorage    every key
//   Cache API       every cache but the sandbox's (appos-boot, appos-range-*): each request and its response
//   OPFS            every directory and file
//   cookies         name and value (document.cookie shows nothing else); set again for path /
// Not copied: sessionStorage (per tab, gone with it), the service worker (the sandbox's own, made again by the boot
// page). What can't be copied makes the move fail, and the app stays where it is: an opaque or unreadable cached
// response, a storage bucket (navigator.storageBuckets), a cookie that can't be set again.

const SANDBOX_DB = "appos-sandbox";
const BATCH = 200;

const ownCache = (name: string) => name === "appos-boot" || name.startsWith("appos-range-");

export type Item =
  | { k: "idb"; name: string; version: number; stores: StoreSchema[] }
  | { k: "rows"; db: string; store: string; keys: IDBValidKey[]; values: unknown[] }
  | { k: "local"; entries: [string, string][] }
  | { k: "cache"; name: string; url: string; status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer }
  | { k: "dir"; path: string }
  | { k: "file"; path: string; type: string; lastModified: number; body: ArrayBuffer }
  | { k: "cookies"; entries: [string, string][] }
  | { k: "uncopyable"; what: string };

interface StoreSchema {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }[];
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

function openExisting(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name);
    // A database that disappeared since it was listed: none is made in its place.
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error(`Could not open ${name}.`));
  });
}

async function databaseNames(): Promise<string[]> {
  const list = await indexedDB.databases();
  return list.map((d) => d.name).filter((n): n is string => !!n && n !== SANDBOX_DB).sort();
}

/** Every item this origin's app data makes, in a fixed order, so two origins holding the same data make the same items. */
export async function* readData(): AsyncGenerator<Item> {
  const buckets = (navigator as { storageBuckets?: { keys(): Promise<string[]> } }).storageBuckets;
  if (buckets) {
    const names = await buckets.keys().catch(() => []);
    for (const name of names.sort()) yield { k: "uncopyable", what: `storage bucket ${name}` };
  }

  for (const name of await databaseNames()) {
    const db = await openExisting(name);
    try {
      const storeNames = [...db.objectStoreNames].sort();
      const stores: StoreSchema[] = [];
      if (storeNames.length) {
        const tx = db.transaction(storeNames, "readonly");
        for (const s of storeNames) {
          const store = tx.objectStore(s);
          stores.push({
            name: s,
            keyPath: store.keyPath as string | string[] | null,
            autoIncrement: store.autoIncrement,
            indexes: [...store.indexNames].sort().map((i) => {
              const index = store.index(i);
              return { name: i, keyPath: index.keyPath as string | string[], unique: index.unique, multiEntry: index.multiEntry };
            }),
          });
        }
      }
      yield { k: "idb", name, version: db.version, stores };
      for (const s of storeNames) {
        let after: IDBValidKey | undefined;
        for (;;) {
          // One short transaction per batch: it would end while the other side writes.
          const store = db.transaction(s, "readonly").objectStore(s);
          const range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
          const [keys, values] = await Promise.all([req(store.getAllKeys(range, BATCH)), req(store.getAll(range, BATCH))]);
          if (!keys.length) break;
          yield { k: "rows", db: name, store: s, keys, values };
          if (keys.length < BATCH) break;
          after = keys[keys.length - 1];
        }
      }
    } finally {
      db.close();
    }
  }

  const entries: [string, string][] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key !== null) entries.push([key, localStorage.getItem(key) ?? ""]);
  }
  if (entries.length) yield { k: "local", entries: entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) };

  for (const name of (await caches.keys()).filter((n) => !ownCache(n)).sort()) {
    const cache = await caches.open(name);
    const requests = [...(await cache.keys())].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
    for (const request of requests) {
      const response = await cache.match(request);
      if (!response || response.type === "opaque" || response.type === "opaqueredirect" || request.method !== "GET") {
        yield { k: "uncopyable", what: `cached ${request.url} in ${name}` };
        continue;
      }
      // This origin's own URLs by path, so they land on the other origin's own; others as they are.
      const url = request.url.startsWith(`${location.origin}/`) ? request.url.slice(location.origin.length) : request.url;
      yield { k: "cache", name, url, status: response.status, statusText: response.statusText, headers: [...response.headers], body: await response.arrayBuffer() };
    }
  }

  const root = await navigator.storage?.getDirectory?.().catch(() => undefined);
  if (root) yield* readDirectory(root, "");

  const cookies = document.cookie
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c): [string, string] => {
      const i = c.indexOf("=");
      return i < 0 ? ["", c] : [c.slice(0, i), c.slice(i + 1)];
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (cookies.length) yield { k: "cookies", entries: cookies };
}

async function* readDirectory(dir: FileSystemDirectoryHandle, path: string): AsyncGenerator<Item> {
  const children: [string, FileSystemHandle][] = [];
  for await (const entry of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) children.push(entry);
  children.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [name, handle] of children) {
    const at = path ? `${path}/${name}` : name;
    if (handle.kind === "directory") {
      yield { k: "dir", path: at };
      yield* readDirectory(handle as FileSystemDirectoryHandle, at);
    } else {
      const file = await (handle as FileSystemFileHandle).getFile();
      // The OPFS keeps no type, and sets lastModified as it writes: neither is compared.
      yield { k: "file", path: at, type: "", lastModified: 0, body: await file.arrayBuffer() };
    }
  }
}

/** Whether the origin keeps any app data (anything readData would copy, or fail on). */
export async function hasData(): Promise<boolean> {
  for await (const item of readData()) {
    void item;
    return true;
  }
  return false;
}

/** Writes one item here. Throws when it can't, so the move fails. */
export async function writeItem(item: Item): Promise<void> {
  switch (item.k) {
    case "idb": {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(item.name, item.version);
        open.onupgradeneeded = () => {
          const db = open.result;
          for (const s of item.stores) {
            const store = db.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
            for (const i of s.indexes) store.createIndex(i.name, i.keyPath, { unique: i.unique, multiEntry: i.multiEntry });
          }
        };
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => reject(open.error);
        open.onblocked = () => reject(new Error(`${item.name} is open elsewhere.`));
      });
      return;
    }
    case "rows": {
      const db = await openExisting(item.db);
      try {
        const tx = db.transaction(item.store, "readwrite");
        const store = tx.objectStore(item.store);
        const inline = store.keyPath !== null;
        item.keys.forEach((key, i) => (inline ? store.put(item.values[i]) : store.put(item.values[i], key)));
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error ?? new Error("aborted"));
        });
      } finally {
        db.close();
      }
      return;
    }
    case "local":
      for (const [k, v] of item.entries) localStorage.setItem(k, v);
      return;
    case "cache": {
      const cache = await caches.open(item.name);
      const nullBody = [101, 204, 205, 304].includes(item.status);
      await cache.put(new URL(item.url, location.origin).href, new Response(nullBody ? null : item.body, { status: item.status, statusText: item.statusText, headers: item.headers }));
      return;
    }
    case "dir":
    case "file": {
      const root = await navigator.storage.getDirectory();
      const parts = item.path.split("/");
      const last = parts.pop()!;
      let dir = root;
      for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
      if (item.k === "dir") {
        await dir.getDirectoryHandle(last, { create: true });
        return;
      }
      const writable = await (await dir.getFileHandle(last, { create: true })).createWritable();
      await writable.write(item.body);
      await writable.close();
      return;
    }
    case "cookies":
      for (const [name, value] of item.entries) {
        const cookie = name ? `${name}=${value}` : value;
        document.cookie = `${cookie}; path=/`;
        // A frame inside another site may only keep a partitioned cookie (Chrome without third-party cookies).
        if (!document.cookie.split(";").some((c) => c.trim() === cookie)) document.cookie = `${cookie}; path=/; Secure; SameSite=None; Partitioned`;
      }
      return;
    case "uncopyable":
      throw new Error(`Some of its data can't be copied: ${item.what}.`);
  }
}

// --- The digest: SHA-256 over every item's canonical form, in order. Binary data goes in as its own SHA-256.

const hexOf = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (bytes: BufferSource) => hexOf(await crypto.subtle.digest("SHA-256", bytes));

/** A value as a string that two structured clones of it share: types, order and bytes. */
export async function canonical(v: unknown, seen = new Set<unknown>()): Promise<string> {
  if (v === null) return "null";
  switch (typeof v) {
    case "undefined":
      return "u";
    case "boolean":
      return v ? "t" : "f";
    case "number":
      return Object.is(v, -0) ? "n:-0" : `n:${v}`;
    case "bigint":
      return `b:${v}`;
    case "string":
      return `s:${JSON.stringify(v)}`;
  }
  if (typeof v !== "object") return `?:${typeof v}`;
  if (seen.has(v)) return "cycle";
  seen.add(v);
  try {
    if (v instanceof Date) return `d:${v.getTime()}`;
    if (v instanceof RegExp) return `r:${v.source}/${v.flags}`;
    if (v instanceof ArrayBuffer) return `ab:${v.byteLength}:${await sha(v)}`;
    if (ArrayBuffer.isView(v)) {
      const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice();
      return `${Object.prototype.toString.call(v)}:${v.byteLength}:${await sha(bytes)}`;
    }
    if (typeof Blob !== "undefined" && v instanceof Blob) {
      const name = typeof File !== "undefined" && v instanceof File ? `${JSON.stringify(v.name)}:${v.lastModified}` : "";
      return `blob:${v.type}:${name}:${v.size}:${await sha(await v.arrayBuffer())}`;
    }
    if (v instanceof Map) return `map{${(await Promise.all([...v].map(async ([k, x]) => `${await canonical(k, seen)}=>${await canonical(x, seen)}`))).join(",")}}`;
    if (v instanceof Set) return `set{${(await Promise.all([...v].map((x) => canonical(x, seen)))).join(",")}}`;
    if (v instanceof Error) return `err:${v.name}:${JSON.stringify(v.message)}`;
    if (Array.isArray(v)) return `[${(await Promise.all(Array.from(v, (x) => canonical(x, seen)))).join(",")}]`;
    const tag = Object.prototype.toString.call(v);
    if (tag !== "[object Object]") {
      // CryptoKey and the like: what can be read of them.
      const k = v as { type?: unknown; extractable?: unknown; algorithm?: unknown; usages?: unknown };
      return `${tag}:${await canonical([k.type, k.extractable, k.algorithm, k.usages], seen)}`;
    }
    const keys = Object.keys(v).sort();
    return `{${(await Promise.all(keys.map(async (k) => `${JSON.stringify(k)}:${await canonical((v as Record<string, unknown>)[k], seen)}`))).join(",")}}`;
  } finally {
    seen.delete(v);
  }
}

/** The digest of a stream of items, and how many there were. */
export async function digestOf(items: AsyncIterable<Item>): Promise<{ digest: string; items: number; uncopyable: string[] }> {
  let digest = "";
  let count = 0;
  const uncopyable: string[] = [];
  for await (const item of items) {
    if (item.k === "uncopyable") uncopyable.push(item.what);
    digest = await sha(new TextEncoder().encode(digest + (await canonical(item))));
    count++;
  }
  return { digest, items: count, uncopyable };
}

/** Tees a stream of items into a digest as it goes. */
async function* counted(items: AsyncIterable<Item>, into: { digest: string; items: number; uncopyable: string[] }): AsyncGenerator<Item> {
  for await (const item of items) {
    if (item.k === "uncopyable") into.uncopyable.push(item.what);
    into.digest = await sha(new TextEncoder().encode(into.digest + (await canonical(item))));
    into.items++;
    yield item;
  }
}

type Wire = { op: "item"; item: Item } | { op: "end" } | { op: "ack" } | { op: "error"; message: string };

/** Streams this origin's data on `port`, one item per acknowledgement. Resolves to its digest once the other side has all. */
export async function exportData(port: MessagePort): Promise<{ digest: string; items: number; uncopyable: string[] }> {
  const summary = { digest: "", items: 0, uncopyable: [] as string[] };
  const next = () =>
    new Promise<void>((resolve, reject) => {
      port.onmessage = (e) => {
        const m = e.data as Wire;
        if (m?.op === "ack") resolve();
        else reject(new Error(m?.op === "error" ? m.message : "The other origin stopped."));
      };
    });
  try {
    for await (const item of counted(readData(), summary)) {
      const transfer = item.k === "cache" || item.k === "file" ? [item.body] : [];
      const acked = next();
      port.postMessage({ op: "item", item } satisfies Wire, transfer);
      await acked;
    }
    const acked = next();
    port.postMessage({ op: "end" } satisfies Wire);
    await acked;
    return summary;
  } catch (error) {
    port.postMessage({ op: "error", message: error instanceof Error ? error.message : String(error) } satisfies Wire);
    throw error;
  } finally {
    port.close();
  }
}

/** Writes what arrives on `port` here, then resolves to the digest of what this origin holds after. */
export function importData(port: MessagePort): Promise<{ digest: string; items: number; uncopyable: string[] }> {
  return new Promise((resolve, reject) => {
    let chain = Promise.resolve();
    port.onmessage = (e) => {
      const m = e.data as Wire;
      chain = chain.then(async () => {
        if (m?.op === "item") {
          try {
            await writeItem(m.item);
            port.postMessage({ op: "ack" } satisfies Wire);
          } catch (error) {
            port.postMessage({ op: "error", message: error instanceof Error ? error.message : String(error) } satisfies Wire);
            port.close();
            reject(error);
          }
        } else if (m?.op === "end") {
          port.postMessage({ op: "ack" } satisfies Wire);
          port.close();
          resolve(await digestOf(readData()));
        } else {
          port.close();
          reject(new Error(m?.op === "error" ? m.message : "The old origin stopped."));
        }
      });
    };
  });
}
