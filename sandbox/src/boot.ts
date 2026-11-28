import { bundleUrlId, checkIdentity, IdentityError, KeysChangedError, labelForUrl, type VerifiedIdentity } from "../../src/lib/swbn/identity";
import { isSigned, isWebBundle } from "../../src/lib/swbn/integrity";
import { normalizeAppUrl } from "../../src/lib/remote";
import { RESERVED_PREFIX, originLabel } from "./config";
import { parentFrame } from "./parent";
import {
  clearBundle,
  openStore,
  parseBundle,
  readHighest,
  readMeta,
  readSignedBundle,
  readUrlBundle,
  sha256Hex,
  sha512Hex,
  writeBundle,
  writeUrlBundle,
  writeIdentity,
  writeRemote,
} from "./store";
import { asRelease, type Release } from "../../src/lib/swbn/release";
import { identitySummary, verifyBundle, verifyStored } from "../../src/lib/swbn/verify";

// Protocol with the appOS parent:
//   boot   -> parent  appos:ready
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
//                     .wbn (appos-host embeds): `url` must be on the parent's
//                     own origin, https (or http on localhost), and this
//                     origin's label labelForUrl(url). Whoever controls that
//                     URL controls the app. appos:open finds it again by hash.
//   parent -> boot    appos:erase                 the user deleted the app's last
//                     local file: erases the origin's data and stored bundle
//   boot   -> parent  appos:erased
//   parent -> boot    appos:color-scheme { scheme: "light" | "dark" }  any
//                     time, embedders too: kept in sessionStorage so the
//                     app's first paint has it (inject.ts); app pages get
//                     the same message after that.
//
// `bundle` is a Signed Web Bundle (.swbn). It is stored only after its
// signatures and identity check out for this origin (verify.ts), and
// checked again from storage on every open.

const status = document.getElementById("status")!;
/** This origin's label: the hash of the only DID it may run. */
const label = originLabel(location.hostname);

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
/** How long the boot page waits for appos:loaded:reply before it navigates anyway: a parent that never answers. */
const LOADED_WAIT_MS = 1000;

function say(text: string) {
  status.textContent = text;
}

function reply(origin: string, data: unknown) {
  window.parent.postMessage(data, origin);
}

const registration = navigator.serviceWorker
  .register("/__appos/sw.js", { scope: "/" })
  .then(() => navigator.serviceWorker.ready);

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
}

/**
 * Says appos:loaded, then goes to the app (`path`, else its primary document).
 * With `ack`, only once the parent has taken the message: one that reaches a
 * busy parent after this page is gone comes with no source, and the parent
 * drops it, so the frame would stay hidden and the launch would lose its
 * identity. A parent that doesn't ask for it gets no wait.
 */
async function navigate(origin: string, loaded: Loaded, path: string | undefined, ack: boolean) {
  await registration;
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
  location.replace(path ?? loaded.primaryPath);
}

/** A same-origin app path to land on, or undefined. */
function landingPath(path: unknown): string | undefined {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) {
    return undefined;
  }
  if (path.startsWith(RESERVED_PREFIX)) return undefined;
  return path;
}

/** An unsigned bundle at `url` may run here for `parent`: its own origin, and this origin's label. */
async function urlBundleAllowed(url: unknown, parent: string): Promise<string> {
  const id = bundleUrlId(url);
  if (!id || id !== url) throw new Error("An unsigned bundle needs an https URL (or http on localhost), with no query.");
  const from = new URL(id).origin;
  if (from !== parent) throw new Error(`An unsigned bundle must come from the embedding site's own origin (${parent}), not ${from}.`);
  if (!label || label !== (await labelForUrl(id))) throw new Error(`${location.host} is not the origin of ${id}.`);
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
  const fresh = checkIdentity(identity.id, identity.signers, label, { previous: identity });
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

/** Who may drive this page: an appOS shell, or an embedding site (frame-policy.ts). */
const parent = parentFrame();
/** What an embedding site may ask: open or load a bundle. Takeover, updates, URL apps and erase are appOS's. */
const EMBED_MESSAGES = new Set(["appos:open", "appos:load", "appos:load-url", "appos:loaded:reply", "appos:color-scheme"]);

/** Light or dark: shown here, and kept for the app's first paint (inject.ts reads it). */
function setColorScheme(scheme: unknown) {
  if (scheme !== "light" && scheme !== "dark") return;
  document.documentElement.style.colorScheme = scheme;
  document.documentElement.dataset.scheme = scheme;
  try {
    sessionStorage.setItem("appos:color-scheme", scheme);
  } catch {
    // Storage blocked: the app falls back to its media query.
  }
}

window.addEventListener("message", async (event) => {
  if (event.source !== window.parent) return;
  if (!parent || !("trusted" in parent) || event.origin !== parent.origin) return;
  if (!parent.trusted && !EMBED_MESSAGES.has((event.data as { type?: string } | null)?.type ?? "")) return;
  if ((event.data as { type?: unknown } | null)?.type === "appos:color-scheme") {
    setColorScheme((event.data as { scheme?: unknown }).scheme);
    return;
  }
  if ((event.data as { type?: unknown } | null)?.type === "appos:loaded:reply") {
    loadedTaken?.();
    return;
  }
  const data = event.data as {
    type?: string;
    bundle?: unknown;
    hash?: unknown;
    path?: unknown;
    takeover?: unknown;
    apply?: unknown;
    current?: unknown;
    ack?: unknown;
  };
  const path = landingPath(data?.path);
  const ack = data?.ack === true;
  if (busy) return;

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
      const startPath = landingPath(start) ?? new URL(base).pathname;
      const db = await openStore();
      await writeRemote(db, { base, start: startPath });
      db.close();
      await navigate(event.origin, { hash: `remote:${base}`, primaryPath: startPath, cached: false }, path, ack);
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
        await verifyStored(await readSignedBundle(db, meta.bundleHash), meta.bundleHash, label, meta.identity);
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
      const verified = await verifyBundle(bytes, label, { previous: meta?.identity, highest, newerThan: current });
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
    const takeover = data.takeover === true && parent.trusted;
    const [hash, db] = await Promise.all([sha256Hex(bytes), openStore()]);
    const meta = await readMeta(db);
    const highest = await readHighest(db);
    // Verified every time, even when the bytes match what is stored: the
    // DID's keys may have changed. A takeover only applies when the keys
    // really changed, so a parent can't use it to erase data for nothing.
    let verified;
    try {
      verified = await verifyBundle(bytes, label, { previous: meta?.identity, highest });
    } catch (error) {
      if (!(takeover && error instanceof KeysChangedError)) throw error;
      verified = await verifyBundle(bytes, label, { previous: meta?.identity, highest, takeover });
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
});

if (!parent) {
  say("This sandbox only runs apps opened from appOS or embedded in a site.");
} else if (!("trusted" in parent)) {
  say(parent.refused);
  // Tell the page why, so it can show it (appos-host does).
  if (parent.origin) window.parent.postMessage({ type: "appos:error", message: parent.refused, code: "refused-parent" }, parent.origin);
} else if (!label) {
  say("This origin does not belong to an app.");
  window.parent.postMessage(
    { type: "appos:error", message: `${location.host} is not a per-app origin, so it cannot run apps.` },
    parent.origin,
  );
} else {
  window.parent.postMessage({ type: "appos:ready" }, parent.origin);
}
