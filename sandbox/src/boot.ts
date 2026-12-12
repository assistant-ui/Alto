import { bundleUrlId, checkIdentity, IdentityError, KeysChangedError, labelIn, labelForUrl, labelSalted, type VerifiedIdentity } from "../../src/lib/swbn/identity";
import { readFragment } from "../../src/lib/fragment";
import { exportData, hasData, importData } from "./move";
import { isSigned, isWebBundle, parseSignedBundle } from "../../src/lib/swbn/integrity";
import { normalizeAppUrl } from "../../src/lib/remote";
import { ALLOWED_PARENTS, APP_HOST_SUFFIXES, KEEP_LABEL, originLabel } from "./config";
import { frameParent, type FrameParent } from "./frame-policy";
import { appPath } from "./app-path";
import {
  clearBundle,
  openStore,
  parseBundle,
  readHighest,
  readKeptSalt,
  readMeta,
  readRange,
  readSignedBundle,
  readUrlBundle,
  sha256Hex,
  sha512Hex,
  writeBound,
  writeBundle,
  writeUrlBundle,
  writeIdentity,
  writeKeptSalt,
  writeNested,
  writeRange,
  writeRemote,
} from "./store";
import { asRelease, type Release } from "../../src/lib/swbn/release";
import { identitySummary, verifyBundle, verifyRangeHead, verifyStored, verifyStoredHead, VerifyError } from "../../src/lib/swbn/verify";
import { bundleKey, hex, KeptSource, RangeBundle, rangeManifest, readHead, sha256, BundleRangeError, type KeptPart } from "../../src/lib/swbn/range";
import { bundleUrl, cacheStorageBytes, WorkerSource } from "./range";

// Protocol with the appOS parent:
//   boot   -> parent  appos:ready   to any page around it: it says nothing else. The parent's first message
//                     names the parent (its event.origin), and frame-policy.ts decides what it may do.
//   parent -> boot    appos:open { hash, path?, ack? }  (or appos:load { bundle })
//   boot   -> parent  appos:need-bundle           if the stored hash differs
//   parent -> boot    appos:load { bundle, hash, path?, takeover?, ack? }
//   `path` (optional) is where to land instead of the primary document; dev
//   reloads use it to stay on the page the app was showing.
//   `takeover: true` accepts a bundle signed by keys this origin hasn't
//   trusted before (the user chose to replace the app); the origin's data
//   is erased first.
//   `ack: true` (on appos:open, appos:load, appos:load-url, appos:remote):
//   the parent answers appos:loaded with appos:loaded:reply.
//   boot   -> parent  appos:loaded { hash, primaryPath, cached, identity }, then
//                     navigates; with `ack`, only once the parent answers
//   parent -> boot    appos:loaded:reply   the parent took it (or LOADED_WAIT_MS passed)
//   boot   -> parent  appos:error { message, code }   code "keys-changed" can be
//                     retried with takeover
//   parent -> boot    appos:stage { bundle, hash, apply, current? }  an update
//                     (src/lib/updates.ts): the same checks as appos:load, and
//                     the build must be higher than the stored one (or
//                     `current` { version, build } or a version string, if no
//                     bundle is stored). With `apply` it is stored; without,
//                     only checked (the app is running). No takeover, no
//                     navigation.
//   boot   -> parent  appos:staged { hash, primaryPath, version, build?, identity, applied }
//   parent -> boot    appos:remote { url, start, path? }  an app from a URL (src/lib/remote.ts):
//                     this origin's label must be labelForUrl(url); then the
//                     service worker serves that server's paths
//   parent -> boot    appos:load-url { bundle, url, hash, path? }  an unsigned
//                     .wbn (@assistant-ui/appos-host embeds): `url` must be on the parent's
//                     own origin, https (or http on localhost or 127.0.0.1), and this
//                     origin's label labelForUrl(url). Whoever controls that
//                     URL controls the app. appos:open finds it again by hash.
//   parent -> boot    appos:load-range { url, hash?, path?, takeover?, ack? }
//                     a signed .swbn at `url`, on any host that answers Range
//                     requests (src/lib/swbn/range.ts): its head is read fresh and
//                     checked like appos:load (signatures over its signed file
//                     list, appos.did, label, no older release than ran here,
//                     the DID's keys), then the service worker serves each file
//                     by a range read checked against that list. An unchanged
//                     head, or a host that can't be reached, opens the stored one.
//                     `hash` pins the build (SHA-512 of its .wbn): another is
//                     refused, and the one stored from the same URL opens with
//                     no read at all. `seed` ([{ start, bytes }]) is what the
//                     shell read of it as it added the app: reads it holds are
//                     answered from it, and checked all the same.
//   parent -> boot    appos:erase                 the user deleted the app's last
//                     local file: erases the origin's data and stored bundle
//   boot   -> parent  appos:erased
//
// `bundle` is a Signed Web Bundle (.swbn). It is stored only after its
// signatures and identity check out for this origin (verify.ts), and
// checked again from storage on every open.

const status = document.getElementById("status")!;
/** This origin's label: the hash of the only DID it may run (labelForId), or of it and a salt (labelSalted), or of it and a parent (labelIn). */
const label = originLabel(location.hostname);

/**
 * What appOS put in this page's fragment (src/lib/fragment.ts): the salt, and the app's own fragment.
 * Read first, and the address goes back to the app's own fragment at once, so nothing that runs on this origin later
 * (the app, from its history) sees the salt.
 */
const sent = readFragment(location.hash);
if (sent) history.replaceState(history.state, "", `${location.pathname}${location.search}${sent.h ?? ""}`);
/** This appOS install's salt, when appOS opened this origin as an app's salted origin. Never stored here. */
const salt = sent?.s;

/** How often a cached did:web/did:plc app's keys are re-checked, when online. */
const RECHECK_MS = 10 * 60 * 1000;
/** A re-check never holds up an open for longer than this. */
const RECHECK_WAIT_MS = 2000;
const STORE_DB = "appos-sandbox";
/** Local test servers apps from a URL may come from (set at build time; never in production). */
const DEV_REMOTE_ORIGINS = location.hostname.endsWith(".localhost")
  ? ((import.meta.env?.VITE_APPOS_DEV_REMOTE_ORIGINS as string | undefined) ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : [];
const BOOT_CACHE = "appos-boot";
/** With `ack`, how long the boot page waits for appos:loaded:reply before it navigates anyway. */
const LOADED_WAIT_MS = 1000;

function say(text: string) {
  status.textContent = text;
}

function reply(origin: string, data: unknown) {
  window.parent.postMessage(data, origin);
}

/**
 * The service worker, registered once this page is asked to run an app. The hidden pages that only keep a salt, copy
 * an app's data or erase it never register one: they close as soon as they answer, and in Linux WebKit a registration
 * cut off by its frame's removal leaves the origin's next one never ready, so the app opened there next never ran.
 */
let registration: Promise<ServiceWorkerRegistration> | undefined;
const workerReady = () => (registration ??= navigator.serviceWorker.register("/__appos/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready));

const pageLoaded =
  document.readyState === "complete"
    ? Promise.resolve()
    : new Promise((r) => addEventListener("load", r, { once: true }));

let busy = false;
/** Resolves the wait in navigate() when the parent answers appos:loaded. */
let loadedTaken: (() => void) | undefined;

/** What appos:loaded tells the parent. */
interface Loaded {
  hash: string;
  primaryPath: string;
  cached: boolean;
  identity?: unknown;
  /** A range-loaded bundle's release: the parent's record follows its URL's newest. */
  version?: string;
  build?: number;
}

/**
 * Says appos:loaded, then goes to the app (`path`, else its primary document).
 * With `ack`, only once the parent has taken the message: one that reaches a
 * busy parent after this page is gone comes with no source, and the parent
 * drops it, so the frame would stay hidden and the launch would lose its
 * identity. A parent that doesn't ask for it gets no wait.
 */
async function navigate(origin: string, loaded: Loaded, path: string | undefined, ack: boolean) {
  if (nested) {
    // The service worker serves this origin's files only for these pages (sw.ts), and its pages stop under others (inject.ts).
    const db = await openStore();
    await writeNested(db, nested).finally(() => db.close());
  } else if (salt && boundId) {
    // The service worker has no salt: it serves the app this page checked (sw.ts).
    const db = await openStore();
    await writeBound(db, boundId).finally(() => db.close());
  }
  await workerReady();
  // The parent treats the next iframe load event as the app's, so this
  // page's own load event must already be behind us.
  await pageLoaded;
  const taken = ack
    ? new Promise<void>((r) => {
        loadedTaken = r;
        setTimeout(r, LOADED_WAIT_MS);
      })
    : undefined;
  reply(origin, { type: "appos:loaded", ...loaded });
  await taken;
  markFrame(origin);
  location.replace(path ?? loaded.primaryPath);
}

/**
 * Names this frame with this origin's frame token and its parent's origin (inject.ts reads both), so the app's pages
 * run only in a frame this page, which checked the parent, put them in. A frame another page makes has a name that
 * page chose, and the token stays in this origin's sessionStorage, which no other origin reads.
 */
function markFrame(parentOrigin: string) {
  try {
    let token = sessionStorage.getItem("appos:frame-token");
    if (!token) sessionStorage.setItem("appos:frame-token", (token = crypto.randomUUID()));
    window.name = `appos-frame:${token} ${parentOrigin}`;
  } catch {
    // Storage blocked: the app's pages then stop.
  }
}

/** An unsigned bundle at `url` may run here for `parent`: its own origin, and this origin's label. */
async function urlBundleAllowed(url: unknown, parent: string): Promise<string> {
  const id = bundleUrlId(url);
  if (!id || id !== url) throw new Error("An unsigned bundle needs an https URL (or http on localhost, *.localhost or 127.0.0.1), with no query.");
  const from = new URL(id).origin;
  if (from !== parent) throw new Error(`An unsigned bundle must come from the embedding site's own origin (${parent}), not ${from}.`);
  if ((await labelFor(id).catch(() => undefined)) !== (await labelForUrl(id))) throw new Error(`${location.host} is not the origin of ${id}${nested ? ` inside ${nested}` : ""}.`);
  return id;
}

function fail(origin: string, error: unknown) {
  busy = false;
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown })?.code;
  say(`Could not load app: ${message}`);
  reply(origin, { type: "appos:error", message, code: typeof code === "string" ? code : undefined });
}

/**
 * Re-checks a stored app against its DID document's current keys. Offline
 * or slow answers keep the cached list. A document that no longer lists the
 * signing key revokes the app: the stored copy is dropped.
 */
async function recheck(db: IDBDatabase, identity: VerifiedIdentity): Promise<VerifiedIdentity> {
  if (identity.method === "key" || !navigator.onLine) return identity;
  if (Date.now() - identity.verifiedAt < RECHECK_MS) return identity;
  const fresh = checkIdentity(identity.id, identity.signers, await labelFor(identity.id), { previous: identity });
  const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), RECHECK_WAIT_MS));
  try {
    const next = await Promise.race([fresh, timeout]);
    if (!next) {
      // Finish in the background if we can; the open goes ahead.
      void fresh.then((i) => writeIdentity(db, i)).catch(() => {});
      return identity;
    }
    if (!next.offline) await writeIdentity(db, next);
    return next;
  } catch (error) {
    if (error instanceof IdentityError) await clearBundle(db);
    throw error;
  }
}

/** Erases everything this origin stores, except the sandbox's own records. */
async function eraseAppData() {
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Storage may be blocked; nothing to erase then.
  }
  for (const db of (await indexedDB.databases?.()) ?? []) {
    if (db.name && db.name !== STORE_DB) {
      await new Promise((r) => {
        const del = indexedDB.deleteDatabase(db.name!);
        del.onsuccess = del.onerror = del.onblocked = () => r(undefined);
      });
    }
  }
  for (const name of await caches.keys()) if (name !== BOOT_CACHE) await caches.delete(name);
  try {
    const root = await navigator.storage.getDirectory();
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) {
      await root.removeEntry(name, { recursive: true });
    }
  } catch {
    // No OPFS.
  }
  for (const c of document.cookie.split(";")) {
    const name = c.split("=")[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

/**
 * Who drives this page: an appOS shell, or an embedding site or app (frame-policy.ts), named by its first message.
 * It stays that one: a later message from another origin is ignored.
 */
let parent: FrameParent | undefined;
/** The parent's origin, when the app runs on an origin of its own for that parent (labelIn, frame-policy.ts). */
let nested: string | undefined;

/**
 * The label a bundle signed as `id` (or an unsigned one's URL) is checked against here. On an app's own origin, this
 * origin's. Nested, this origin's label must be labelIn(id, nested), so only `id` and only inside these very pages;
 * the bundle is then checked against id's own label, so every check after it (signatures, appos.did, keys, release)
 * runs as it does anywhere and accepts nothing but `id`.
 */
async function labelFor(id: string): Promise<string | undefined> {
  if (!id) return label;
  if (nested) {
    if (!label || label !== (await labelIn(id, nested).catch(() => ""))) {
      throw new Error(`${id} doesn't run on this origin inside ${nested}: an app inside another page gets an origin of its own for that page.`);
    }
    return labelIn(id);
  }
  if (salt && label && label === (await labelSalted(id, salt).catch(() => ""))) {
    boundId = id;
    return labelIn(id);
  }
  // An app's own origin (labelForId), the only other origin it runs on outside other pages: checked as before.
  return label;
}
/** The app id this origin's label matched with the salt, recorded for the service worker as the app opens. */
let boundId: string | undefined;
/** The id a bundle says it is signed as, or "" for one that isn't signed (verifyBundle then says why it is refused). */
function signedId(bytes: Uint8Array): string {
  try {
    return parseSignedBundle(bytes).webBundleId;
  } catch {
    return "";
  }
}
/**
 * Loads the signed bundle at `raw` by range reads (appos:load-range). Returns
 * what appos:loaded says.
 */
/** The shell's seed (appos:load-range): at most this much, as parts { start, bytes }. */
const MAX_SEED = 16 * 1024 * 1024;

function seedParts(raw: unknown): KeptPart[] {
  if (!Array.isArray(raw)) return [];
  const parts: KeptPart[] = [];
  let total = 0;
  for (const p of raw.slice(0, 256) as { start?: unknown; bytes?: unknown }[]) {
    if (!Number.isSafeInteger(p?.start) || (p.start as number) < 0 || !(p.bytes instanceof ArrayBuffer)) continue;
    total += p.bytes.byteLength;
    if (total > MAX_SEED) break;
    parts.push({ start: p.start as number, bytes: new Uint8Array(p.bytes) });
  }
  return parts;
}

async function loadRange(raw: unknown, takeover: boolean, pinned?: string, seed?: unknown): Promise<Loaded> {
  const url = bundleUrl(raw, DEV_REMOTE_ORIGINS);
  // `pinned`: the build the shell's record names (a host's bundle by hash, a feed's build). Another is refused.
  const pin = typeof pinned === "string" && /^[0-9a-f]{128}$/.test(pinned) ? pinned : undefined;
  const worker = (await workerReady()).active;
  if (!worker) throw new Error("The sandbox's service worker isn't running.");
  // Bytes the shell read already, when it just added the app: checked like any read, never trusted for being handed over.
  const source = new KeptSource(new WorkerSource(url, worker), seedParts(seed));
  const db = await openStore();
  try {
    const [stored, meta, highest] = await Promise.all([readRange(db), readMeta(db), readHighest(db)]);
    const reopen = async (why?: unknown) => {
      if (!stored || stored.url !== url) throw why;
      await verifyStoredHead(stored.block, await labelFor(stored.identity.id), stored.identity);
      const identity = await recheck(db, stored.identity);
      const release = { version: stored.version, ...(stored.build !== undefined ? { build: stored.build } : {}) };
      return { hash: stored.hash, primaryPath: stored.primaryPath, cached: true, identity: identitySummary(identity), ...release };
    };
    // The build this origin checked already, at the same URL: opened from what it keeps, with no read.
    if (pin && stored?.url === url && stored.bundleHash === pin) return await reopen();
    say("Checking signature…");
    let head;
    try {
      head = await readHead(source);
    } catch (error) {
      // Offline, or the host is down: the copy this origin checked last still opens. A bad bundle doesn't.
      if (error instanceof VerifyError || error instanceof BundleRangeError) throw error;
      return await reopen(error);
    }
    if (pin && hex(head.list.wbn) !== pin) throw new BundleRangeError(`${new URL(url).host} served another build than the one this app runs.`, "mismatch");
    const hash = `range:${hex(await sha256(head.block))}`;
    if (stored?.url === url && stored.hash === hash) return await reopen();
    const bundle = new RangeBundle(source, head, cacheStorageBytes(bundleKey(head)));
    // The app's small files in one go, checked and cached: the page then loads them from the cache, as from an install.
    await bundle.prefetch();
    const manifest = await rangeManifest(bundle);
    const options = { previous: stored?.identity ?? meta?.identity, highest };
    let verified;
    try {
      verified = await verifyRangeHead(head, manifest, await labelFor(head.signed.webBundleId), options);
    } catch (error) {
      if (!(takeover && error instanceof KeysChangedError)) throw error;
      verified = await verifyRangeHead(head, manifest, await labelFor(head.signed.webBundleId), { ...options, takeover });
      await eraseAppData();
    }
    const primaryPath = head.list.primary;
    await writeRange(
      db,
      {
        url,
        block: head.block,
        hash,
        bundleHash: verified.bundleHash,
        primaryPath,
        version: verified.version,
        ...(verified.build !== undefined ? { build: verified.build } : {}),
        identity: verified.identity,
      },
      verified.highest,
    );
    const release = { version: verified.version, ...(verified.build !== undefined ? { build: verified.build } : {}) };
    return { hash, primaryPath, cached: false, identity: identitySummary(verified.identity), ...release };
  } finally {
    db.close();
  }
}

/** What an embedding site may ask: open or load a bundle. Takeover, updates, URL apps and erase are appOS's. */
const EMBED_MESSAGES = new Set(["appos:open", "appos:load", "appos:load-url", "appos:loaded:reply"]);

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  if (!parent) {
    // The browser sets event.origin: the parent's own. Whether it is the top page is all this page learns above it.
    parent = frameParent(event.origin, window.parent === window.top, ALLOWED_PARENTS, APP_HOST_SUFFIXES);
    if (!("trusted" in parent)) {
      say(parent.refused);
      // Tell the page why, so it can show it (@assistant-ui/appos-host does).
      reply(event.origin, { type: "appos:error", message: parent.refused, code: "refused-parent" });
      return;
    }
    if (parent.nested) nested = parent.origin;
  }
  if (!("trusted" in parent) || event.origin !== parent.origin) return;
  if (!parent.trusted && !EMBED_MESSAGES.has((event.data as { type?: string } | null)?.type ?? "")) return;
  void handle(event.origin, event.data, [...event.ports]);
});

/** One message from the parent, `origin`, already checked: from the frame's parent, which may send it. */
async function handle(origin: string, message: unknown, ports: MessagePort[]) {
  const event = { origin };
  const trusted = !!parent && "trusted" in parent && parent.trusted;
  if ((message as { type?: unknown } | null)?.type === "appos:loaded:reply") {
    loadedTaken?.();
    return;
  }
  const data = message as {
    type?: string;
    bundle?: unknown;
    hash?: unknown;
    path?: unknown;
    takeover?: unknown;
    apply?: unknown;
    current?: unknown;
    ack?: unknown;
  };
  const path = appPath(data?.path);
  const ack = data?.ack === true;
  if (busy) return;

  if (trusted && (data?.type === "appos:keep-salt" || data?.type === "appos:recall-salt")) {
    // The keep origin holds the shell's salt, in case the shell loses its own (src/lib/origins.ts). No app runs here.
    try {
      if (label !== KEEP_LABEL) throw new Error("Only the keep origin keeps a salt.");
      const db = await openStore();
      try {
        const kept = await readKeptSalt(db);
        const given = (data as { salt?: unknown }).salt;
        // The first salt stays: a shell that lost its own gets it back rather than replacing it.
        if (data.type === "appos:keep-salt" && !kept && typeof given === "string") await writeKeptSalt(db, given);
        reply(event.origin, { type: "appos:salt", salt: kept ?? (data.type === "appos:keep-salt" ? given : undefined) });
      } finally {
        db.close();
      }
    } catch (error) {
      fail(event.origin, error);
    }
    return;
  }

  if (trusted && (data?.type === "appos:export-data" || data?.type === "appos:import-data")) {
    // Copying an app's data to its salted origin (move.ts): this origin's side, on the port the shell hands over.
    const port = ports[0];
    if (!port) {
      reply(event.origin, { type: "appos:error", message: "port missing" });
      return;
    }
    busy = true;
    try {
      if (data.type === "appos:export-data") {
        say("Copying…");
        const summary = await exportData(port);
        reply(event.origin, { type: "appos:exported", ...summary });
      } else {
        if (await hasData()) {
          // Never over data: unless the shell says a copy here started and didn't finish, this origin keeps its own.
          if ((data as { replace?: unknown }).replace !== true) {
            port.close();
            reply(event.origin, { type: "appos:error", message: "This origin holds data already.", code: "not-empty" });
            busy = false;
            return;
          }
          await eraseAppData();
        }
        say("Copying…");
        let summary;
        try {
          summary = await importData(port);
        } catch (error) {
          // Half a copy is nobody's data: it goes, so the next try starts clean. (The old origin is never touched.)
          await eraseAppData().catch(() => {});
          throw error;
        }
        reply(event.origin, { type: "appos:imported", ...summary });
      }
      say("");
    } catch (error) {
      fail(event.origin, error);
    }
    busy = false;
    return;
  }

  if (data?.type === "appos:erase") {
    // The user deleted the app's last local file in appOS: its data goes,
    // and so does the stored bundle (appOS sends it again if it is opened).
    busy = true;
    try {
      await eraseAppData();
      const db = await openStore();
      await clearBundle(db);
      db.close();
      reply(event.origin, { type: "appos:erased" });
    } catch (error) {
      fail(event.origin, error);
    }
    busy = false;
    return;
  }

  if (data?.type === "appos:remote") {
    // An app from a URL: this origin's label must be the hash of its URL.
    busy = true;
    try {
      const { url, start } = data as { url?: unknown; start?: unknown };
      const base = normalizeAppUrl(url, DEV_REMOTE_ORIGINS);
      if (typeof base !== "string") throw new Error(base.error);
      if (base !== url || !label || label !== (await labelForUrl(base))) {
        throw new Error(`${location.host} is not the origin of ${String(url)}.`);
      }
      const startPath = appPath(start) ?? new URL(base).pathname;
      const db = await openStore();
      await writeRemote(db, { base, start: startPath });
      db.close();
      await navigate(event.origin, { hash: `remote:${base}`, primaryPath: startPath, cached: false }, path, ack);
    } catch (error) {
      fail(event.origin, error);
    }
    return;
  }

  if (data?.type === "appos:load-range") {
    busy = true;
    try {
      const loaded = await loadRange((data as { url?: unknown }).url, data.takeover === true && trusted, (data as { hash?: unknown }).hash as string | undefined, (data as { seed?: unknown }).seed);
      await navigate(event.origin, loaded, path, ack);
    } catch (error) {
      fail(event.origin, error);
    }
    return;
  }

  if (data?.type === "appos:open" && typeof data.hash === "string") {
    busy = true;
    try {
      const db = await openStore();
      const meta = await readMeta(db);
      if (meta?.hash === data.hash) {
        // Checked again from storage: signatures, hash, label.
        await verifyStored(await readSignedBundle(db, meta.bundleHash), meta.bundleHash, await labelFor(meta.identity.id), meta.identity);
        const identity = await recheck(db, meta.identity);
        db.close();
        const loaded = { hash: meta.hash, primaryPath: meta.primaryPath, cached: true, identity: identitySummary(identity) };
        await navigate(event.origin, loaded, path, ack);
      } else {
        const unsigned = await readUrlBundle(db);
        db.close();
        if (unsigned?.hash === data.hash) {
          await urlBundleAllowed(unsigned.url, event.origin);
          const identity = { id: unsigned.url, method: "url" };
          await navigate(event.origin, { hash: unsigned.hash, primaryPath: unsigned.primaryPath, cached: true, identity }, path, ack);
          return;
        }
        busy = false;
        reply(event.origin, { type: "appos:need-bundle" });
      }
    } catch (error) {
      fail(event.origin, error);
    }
    return;
  }

  if (data?.type === "appos:stage") {
    if (!(data.bundle instanceof ArrayBuffer)) {
      reply(event.origin, { type: "appos:error", message: "bundle missing" });
      return;
    }
    busy = true;
    try {
      say("Checking update…");
      const bytes = new Uint8Array(data.bundle);
      const [hash, db] = await Promise.all([sha256Hex(bytes), openStore()]);
      const meta = await readMeta(db);
      const highest = await readHighest(db);
      const current: Release | undefined = meta
        ? { version: meta.version, build: meta.build }
        : data.current === undefined
          ? undefined
          : asRelease(data.current as Release | string);
      const verified = await verifyBundle(bytes, await labelFor(signedId(bytes)), { previous: meta?.identity, highest, newerThan: current });
      const parsed = parseBundle(verified.inner);
      if (data.apply === true) {
        await writeBundle(db, parsed, hash, verified.identity, {
          swbn: bytes,
          bundleHash: verified.bundleHash,
          version: verified.version,
          build: verified.build,
          highest: verified.highest,
        });
      }
      db.close();
      busy = false;
      say("");
      reply(event.origin, {
        type: "appos:staged",
        hash,
        primaryPath: parsed.primaryPath,
        version: verified.version,
        ...(verified.build !== undefined ? { build: verified.build } : {}),
        identity: identitySummary(verified.identity),
        applied: data.apply === true,
      });
    } catch (error) {
      fail(event.origin, error);
    }
    return;
  }

  // Every message from here runs an app: its worker registers while the app loads. (Those above register it as they
  // run one; appos:stage, the hidden update page, runs none and closes as soon as it answers, so it never does.)
  workerReady().catch(() => {});

  if (data?.type === "appos:load-url") {
    if (!(data.bundle instanceof ArrayBuffer)) {
      reply(event.origin, { type: "appos:error", message: "bundle missing" });
      return;
    }
    busy = true;
    try {
      const url = await urlBundleAllowed((data as { url?: unknown }).url, event.origin);
      const bytes = new Uint8Array(data.bundle);
      if (isSigned(bytes)) throw new Error("This bundle is signed: send it with appos:load, so its signature is checked.");
      if (!isWebBundle(bytes)) throw new Error("Not a Web Bundle (.wbn).");
      say("Installing…");
      const parsed = parseBundle(bytes);
      const [hash, bundleHash, db] = await Promise.all([sha256Hex(bytes), sha512Hex(bytes), openStore()]);
      await writeUrlBundle(db, parsed, { url, hash, bundleHash, primaryPath: parsed.primaryPath }, bytes);
      db.close();
      await navigate(event.origin, { hash, primaryPath: parsed.primaryPath, cached: false, identity: { id: url, method: "url" } }, path, ack);
    } catch (error) {
      fail(event.origin, error);
    }
    return;
  }

  if (data?.type !== "appos:load") return;
  if (!(data.bundle instanceof ArrayBuffer)) {
    reply(event.origin, { type: "appos:error", message: "bundle missing" });
    return;
  }
  busy = true;
  try {
    say("Checking signature…");
    const bytes = new Uint8Array(data.bundle);
    const takeover = data.takeover === true && trusted;
    const [hash, db] = await Promise.all([sha256Hex(bytes), openStore()]);
    const meta = await readMeta(db);
    const highest = await readHighest(db);
    // Verified every time, even when the bytes match what is stored: the
    // DID's keys may have changed. A takeover only applies when the keys
    // really changed, so a parent can't use it to erase data for nothing.
    let verified;
    try {
      verified = await verifyBundle(bytes, await labelFor(signedId(bytes)), { previous: meta?.identity, highest });
    } catch (error) {
      if (!(takeover && error instanceof KeysChangedError)) throw error;
      verified = await verifyBundle(bytes, await labelFor(signedId(bytes)), { previous: meta?.identity, highest, takeover });
      await eraseAppData();
    }
    say("Installing…");
    const parsed = parseBundle(verified.inner);
    await writeBundle(db, parsed, hash, verified.identity, {
      swbn: bytes,
      bundleHash: verified.bundleHash,
      version: verified.version,
      build: verified.build,
      highest: verified.highest,
    });
    db.close();
    const loaded = { hash, primaryPath: parsed.primaryPath, cached: meta?.hash === hash, identity: identitySummary(verified.identity) };
    await navigate(event.origin, loaded, path, ack);
  } catch (error) {
    fail(event.origin, error);
  }
}

if (window.parent === window) {
  say("This sandbox only runs apps opened from appOS or embedded in a site.");
} else if (!label) {
  say("This origin does not belong to an app.");
  window.parent.postMessage({ type: "appos:error", message: `${location.host} is not a per-app origin, so it cannot run apps.` }, "*");
} else {
  // Nothing in it but that this page is ready, so it may go to whatever page frames it.
  window.parent.postMessage({ type: "appos:ready" }, "*");
}
