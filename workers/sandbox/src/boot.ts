import { asTrust, bundleUrlId, canOpenCached, checkIdentity, PUBLISHER_REQUIRED, PublisherUnavailableError, IdentityError, KeysChangedError, chainOf, labelIn, labelInChain, takesSalt, type Trust, type VerifiedIdentity } from "../../dashboard/src/lib/swbn/identity";
import { readFragment, SALT_RE } from "../../dashboard/src/lib/fragment";
import { browserDidFetch, DID_CORS_HEADER, prefetchDid } from "../../dashboard/src/lib/swbn/did-fetch";
import { isSigned, isWebBundle } from "../../dashboard/src/lib/swbn/integrity";
import { formatKey } from "../../dashboard/src/lib/swbn/keys";
import { normalizeAppUrl } from "../../dashboard/src/lib/remote";
import { FRAME_TOKEN_KEY, KEEP_LABEL, OPEN_PATH, SW_PATH, originLabel } from "./config";
import { frameParent, type FrameParent } from "./frame-policy";
import { eraseCompanion } from "./companion";
import { eraseOrigin } from "./erase";
import { fromOldOrigin, moveIn } from "./move";
import { appPath } from "./app-path";
import {
  clearBundle,
  openStore,
  parseBundle,
  raiseFloor,
  readKeptSalt,
  readOriginMeta,
  readBundleBytes,
  writeBinding,
  writeUrlBundle,
  writeIdentity,
  writeKeptSalt,
  writeMoved,
  writeRange,
  writeRemote,
  type OriginBinding,
  type RangeMeta,
} from "./store";
import { asRelease, ranAfter, ranRefuses, withFloor, type RanBuilds, type Release } from "../../dashboard/src/lib/swbn/release";
import { keepFloor } from "./floor";
import { identitySummary, verifyRangeHead, verifyStoredHead, VerifyError } from "../../dashboard/src/lib/swbn/verify";
import { FILES_ATTRIBUTE, HEAD_READ, HttpRangeSource, KeptSource, RangeBundle, rangeHash, rangeManifest, readHead, seedParts, wholeHead, BundleRangeError, type KeptPart, type RangeHead } from "../../dashboard/src/lib/swbn/range";
import { hex, sha256Hex, sha512Hex } from "../../dashboard/src/lib/swbn/digest";
import { bootManifestInfo } from "../../dashboard/src/lib/swbn/boot-manifest";
import { bundleBatch, cacheStorageBytes, checkedBundleUrl, DEV_ORIGINS, primeScripts } from "./range";

// Protocol with the appOS parent:
//   boot   -> parent  appos:ready   to any page around it: it says nothing else. The parent's first message
//                     names the parent (its origin), and frame-policy.ts says whether it may frame apps.
//   Every parent may send every message below (AUI-856: no trusted shells). Each acts on the parent's own copy only:
//   an app runs here only when this origin's label is labelIn(its id, the parent's origin), or
//   labelInChain(id, chainOf(parent's origin, key)) with the app's key from the parent's salt in this page's fragment
//   (labelFor).
//   parent -> boot    appos:prepare { did }       optional work during the parent's download, no reply or launch
//   parent -> boot    appos:open { hash, bundleHash?, path? }  (or appos:load { bundle })
//                     `bundleHash` pins the build (SHA-512 of its .wbn, as its signed list says): the stored head
//                     must be that build, whatever label the origin keeps it under (the app's code writes those).
//   boot   -> parent  appos:need-bundle           if the stored hash or build differs
//   parent -> boot    appos:load { bundle, path?, takeover? }
//   `path` (optional) is where to land instead of the primary document; dev
//   reloads use it to stay on the page the app was showing.
//   `takeover: true` accepts a bundle signed by keys this origin hasn't
//   trusted before (the user chose to replace the app); the origin's data
//   is erased first.
//   boot   -> parent  appos:loaded { hash, primaryPath, identity }, then
//                     navigates once the parent answers
//   parent -> boot    appos:loaded:reply   the parent took it (or LOADED_WAIT_MS passed)
//   boot   -> parent  appos:error { message, code }   code "keys-changed" can be
//                     retried with takeover
//   parent -> boot    appos:stage { bundle, apply, current?, trust? }  an update
//                     (workers/dashboard/src/lib/updates.ts, appos-host's stageApp): the same checks as
//                     appos:load, and the build must be newer than `current` (the release the parent runs,
//                     { version, build? }) when it sends one; this origin's own record (checkRan) is checked
//                     apart. With `apply` it is stored; without, only checked (the app is running). No
//                     takeover, no navigation.
//   boot   -> parent  appos:staged { hash, primaryPath, version, build?, identity, applied }
//   parent -> boot    appos:remote { url, start, path? }  an app from a URL (workers/dashboard/src/lib/remote.ts):
//                     this origin's label must be labelIn(url, parent); then the
//                     service worker serves that server's paths
//   parent -> boot    appos:load-url { bundle, url, path? }  an unsigned
//                     .wbn (@assistant-ui/appos-host embeds): `url` must be on the parent's
//                     own origin, https (or http on localhost or 127.0.0.1), and this
//                     origin's label labelIn(url, parent). Whoever controls that
//                     URL controls the app. appos:open finds it again by hash.
//   parent -> boot    appos:load-range { url, hash?, path?, takeover? }
//                     a signed .swbn at `url`, on any host that answers Range
//                     requests (workers/dashboard/src/lib/swbn/range.ts): its head is read fresh and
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
//   parent -> boot    appos:erase { id }          erases the parent's copy of `id` (its DID, or URL): the origin,
//                     whole (erase.ts), what the sandbox kept there too
//   boot   -> parent  appos:erased
//   parent -> boot    appos:keep-salt { salt }, on the keep origin (KEEP_LABEL): the salt kept for the parent's origin
//                     (the first it gave), or `salt` kept now; boot -> parent appos:salt { salt? }
//
// `trust` (on appos:open, appos:load, appos:load-range, appos:stage; identity.ts Trust): what the parent keeps for its
// copy, the identity it trusts (pinned keys, when the DID was last read). When a parent sends it, it is all this page
// checks keys against: the app could pin its own keys, or put off the next read of its DID for ever. appos:loaded and
// appos:staged answer with `trust` to keep, and `bundleHash`, the build the service worker serves (sw.ts's quick
// open). A parent that sends none gets nothing from this origin's identity record: every bundle is checked as on a
// first install. Which builds may run is this origin's own record instead (checkRan): the parent can't roll a copy back.
// `trust.highest` is the build that runs there: appos-host's stageApp sends it back as appos:stage's `current`, so it
// still gates which update stages (copies.ts).
//
// `bundle` is a Signed Web Bundle (.swbn). It is stored only after its
// signatures and identity check out for this origin (verify.ts), and
// checked again from storage on every open.

const status = document.getElementById("status")!;
/** This origin's label: the hash of the app it may run and its parent (labelIn), with the parent's salt (labelInSalted). */
const label = originLabel(location.hostname);

/**
 * What the parent put in this page's fragment (workers/dashboard/src/lib/fragment.ts): the app's key. The fragment is
 * cleared from the address at once. Never the parent's salt: the app runs on this origin, and can read a boot page's
 * address beside it before this line runs.
 */
const sent = readFragment(location.hash);
if (sent) history.replaceState(history.state, "", `${location.pathname}${location.search}`);
/** The app's key from the parent's salt (copyKey), when the parent opened this origin as an app's salted copy. */
const key = sent?.k;

/** How long the boot page waits for appos:loaded:reply before it navigates anyway. */
const LOADED_WAIT_MS = 1000;

function say(text: string) {
  status.textContent = text;
}

function reply(origin: string, data: unknown) {
  window.parent.postMessage(data, origin);
}

/**
 * The service worker, registered once this page is asked to run an app. The hidden pages that only keep a salt, copy
 * an app's data or erase it never register one, nor does appos:prepare: those frames can be removed at any moment, and
 * in Linux WebKit a registration cut off by its frame's removal leaves the origin's next one never ready, so the app
 * opened there next never ran.
 */
let registration: Promise<ServiceWorkerRegistration> | undefined;
const workerReady = () => (registration ??= navigator.serviceWorker.register(SW_PATH, { scope: "/" }).then(() => navigator.serviceWorker.ready));

const pageLoaded =
  document.readyState === "complete"
    ? Promise.resolve()
    : new Promise((r) => addEventListener("load", r, { once: true }));

let busy = false;
// One hint per boot document. A slow install still gets a fresh publisher check.
let preparing = false;
let prepared: { did: string; at: number; fetcher: typeof browserDidFetch } | undefined;
/** appos:prepare's lookup of `did`'s publisher, if it was for that DID and is under 5 seconds old. */
const preparedFor = (did: unknown) => (prepared && prepared.did === did && performance.now() - prepared.at < 5000 ? prepared.fetcher : undefined);
/** Resolves the wait in navigate() when the parent answers appos:loaded. */
let loadedTaken: (() => void) | undefined;

/** What appos:loaded tells the parent. */
interface Loaded {
  hash: string;
  primaryPath: string;
  identity?: unknown;
  /** A range-loaded bundle's release: the parent's record follows its URL's newest. */
  version?: string;
  build?: number;
  /** The build this origin now serves (its signed list's SHA-512 of the .wbn; an unsigned one's; "remote:" and its URL). */
  bundleHash?: string;
  /** What the parent keeps (Trust), when it sent its own. */
  trust?: Trust;
}

interface WarmHandoff {
  bundle: RangeBundle;
  parts: KeptPart[];
  /** True when Cache Storage already holds the prefetched files (e.g. after a takeover reset). */
  persisted?: boolean;
}

function bindingDelta(origin: string, known?: OriginBinding): OriginBinding {
  return {
    ...(known?.parent !== origin ? { parent: origin } : {}),
    ...(key && boundId && known?.bound !== boundId ? { bound: boundId } : {}),
    ...(boundChain && known?.chain !== boundChain ? { chain: boundChain } : {}),
  };
}

function appliedBinding(origin: string, known?: OriginBinding): OriginBinding {
  return {
    parent: origin,
    bound: key && boundId ? boundId : known?.bound,
    chain: key && boundId ? boundChain : known?.chain,
  };
}

async function warmServiceWorker(reg: ServiceWorkerRegistration, hash: string, warm: WarmHandoff): Promise<void> {
  const sw = reg.active;
  if (sw && warm.parts.length > 0) {
    const ok = await new Promise<boolean>((resolve) => {
      const { port1, port2 } = new MessageChannel();
      const timer = setTimeout(() => {
        port1.close();
        resolve(false);
      }, 1500);
      port1.onmessage = (e) => {
        clearTimeout(timer);
        port1.close();
        resolve(e.data === true);
      };
      sw.postMessage({ type: "appos:warm-range", hash, parts: warm.parts }, [port2]);
    });
    if (ok) return;
  }
  if (!warm.persisted) {
    await warm.bundle.storePrefetched(cacheStorageBytes());
  }
}

/**
 * Says appos:loaded, then goes to the app (`path`, else its primary document).
 * Only once the parent has taken the message (or LOADED_WAIT_MS passed): one
 * that reaches a busy parent after this page is gone comes with no source, and
 * the parent drops it, so the frame would stay hidden and the launch would lose
 * its identity.
 */
async function navigate(
  origin: string,
  loaded: Loaded,
  path: string | undefined,
  known?: OriginBinding,
  warm?: WarmHandoff,
  head?: RangeHead,
) {
  const delta = bindingDelta(origin, known);
  const writeMeta =
    delta.parent || delta.bound || delta.chain
      ? // The service worker serves this origin's files only for this parent (sw.ts), and its pages stop under others
        // (inject.ts). It has no key: on a salted origin it serves the app this page checked (writeBinding).
        openStore().then((db) => writeBinding(db, delta).finally(() => db.close()))
      : Promise.resolve();
  const [, reg] = await Promise.all([writeMeta, workerReady(), pageLoaded]);
  const taken = new Promise<void>((r) => {
    loadedTaken = r;
    setTimeout(r, LOADED_WAIT_MS);
  });
  reply(origin, { type: "appos:loaded", ...loaded });
  await Promise.all([taken, warm ? warmServiceWorker(reg, loaded.hash, warm) : undefined]);
  // A copy on a new origin (AUI-941): the app's data from its old one, before the app's first page here.
  await moveIn(say).catch(() => {});
  // Only local requests: the service worker answers each from what it keeps.
  if (head) await primeScripts(head).catch(() => {});
  markFrame(origin);
  location.replace(checkedOpen(loaded, path ?? loaded.primaryPath));
}

/**
 * The app's page by the service worker's quick open (sw.ts quickOpen), for the build this page checked: the worker
 * opens it only if this origin still serves that build, and serves the page from the record it checked, so a page of
 * another build on this origin (a popup of the old one) can't write its own records back in between. A record that
 * changed answers appos:empty, and the parent boots again.
 */
function checkedOpen(loaded: Loaded, path: string): string {
  if (!loaded.bundleHash) return path;
  const signers = (loaded.identity as { signers?: unknown } | undefined)?.signers;
  const keys = Array.isArray(signers) ? signers.filter((k): k is string => typeof k === "string") : [];
  const query = new URLSearchParams({ bundle: loaded.bundleHash, path });
  for (const k of keys) query.append("key", k);
  return `${OPEN_PATH}?${query}`;
}

/**
 * Names this frame with this origin's frame token and its parent's origin (inject.ts reads both), so the app's pages
 * run only in a frame this page, which checked the parent, put them in. A frame another page makes has a name that
 * page chose, and the token stays in this origin's sessionStorage, which no other origin reads.
 */
function markFrame(parentOrigin: string) {
  try {
    let token = sessionStorage.getItem(FRAME_TOKEN_KEY);
    if (!token) sessionStorage.setItem(FRAME_TOKEN_KEY, (token = crypto.randomUUID()));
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
  if (!(await owns(id))) throw Object.assign(new Error(`${location.host} is not the origin of ${id} for ${parentOrigin()}.`), { code: "wrong-origin" });
  return id;
}

function fail(origin: string, error: unknown) {
  busy = false;
  const code = (error as { code?: unknown })?.code;
  // An app opening on a device: the device's words, not the checker's (verify.ts names the DID document it missed).
  let message = code === "publisher-unavailable" ? PUBLISHER_REQUIRED : error instanceof Error ? error.message : String(error);
  if (error instanceof PublisherUnavailableError && navigator.onLine) {
    message = `${error.message} The publisher must allow browser access with ${DID_CORS_HEADER}.`;
  }
  say(`Could not load app: ${message}`);
  reply(origin, { type: "appos:error", message, code: typeof code === "string" ? code : undefined });
}

/**
 * The page cannot renew the sandbox's clock, nor can the app renew the page's. Either expired record, or an
 * explicit revocation check, requires a live publisher. Only a stored head with these same signers gets a grace period.
 */
async function recheck(
  db: IDBDatabase,
  stored: RangeMeta,
  head: RangeHead,
  previous: VerifiedIdentity,
  force: boolean,
  release: Release,
): Promise<VerifiedIdentity> {
  const id = head.signed.webBundleId;
  const signers = head.signed.signatures.map((sig) => formatKey(sig.key));
  const fresh = (identity: VerifiedIdentity) =>
    canOpenCached(id, identity) && identity.signers.length === signers.length && signers.every((key, i) => key === identity.signers[i]);
  if (!force && stored.bundleHash === hex(head.list.wbn) && fresh(previous) && fresh(stored.identity)) return previous;
  try {
    await labelFor(id);
    const next = await checkIdentity(id, signers, { previous });
    await writeIdentity(db, stored, next);
    // A floor raised since this build was stored stops it here: the parent then moves the app to its newest build.
    await keepFloor((f) => raiseFloor(db, f), next, release);
    return next;
  } catch (error) {
    if (error instanceof IdentityError && !(error instanceof KeysChangedError)) await clearBundle(db, stored);
    throw error;
  }
}

/**
 * Erases this origin whole, the sandbox's own records and the boot page's cache too, its companion origin
 * (companion.ts) and what its origin from before AUI-941 kept, which would otherwise move in later (move.ts). The service
 * worker goes with it: the next app opened here registers it again.
 */
async function eraseAppData() {
  const dropped = await fromOldOrigin(true).catch(() => false);
  await eraseCompanion(location.origin);
  await eraseOrigin();
  registration = undefined;
  // The old origin couldn't be reached: this one never takes its data, which stays there unreachable.
  if (!dropped) await openStore().then((db) => writeMoved(db).finally(() => db.close()));
}

/**
 * A takeover's reset (appos:load-range, appos:load): this page's own connection goes first, or the store couldn't be
 * deleted; then the origin is erased whole (eraseAppData) and its store opened again, empty. The records the service
 * worker serves by go with it, and so do the builds it ran: the caller forgets both.
 */
async function takeOver(db: IDBDatabase): Promise<IDBDatabase> {
  db.close();
  await eraseAppData();
  return openStore();
}

/**
 * Stores a verified head as the app this origin runs, once checkRan let it: the record the service worker serves by
 * (writeRange), from `url` ("" for a bundle sent whole), and the builds run here with this one (ranAfter).
 */
function storeVerified(
  db: IDBDatabase,
  ran: RanBuilds | undefined,
  verified: Awaited<ReturnType<typeof verifyRangeHead>>,
  hash: string,
  url: string,
  binding?: OriginBinding,
): Promise<void> {
  const { head, release, bundleHash, identity } = verified;
  return writeRange(
    db,
    { url, block: head.block, hash, bundleHash, primaryPath: head.list.primary, identity },
    ranAfter(ran, release, bundleHash, verified.manifest.minimumBuild),
    binding,
  );
}

/**
 * Who drives this page: any page that may frame apps (frame-policy.ts), named by its first message. It stays that one:
 * a later message from another origin is ignored.
 */
let parent: FrameParent | undefined;
const parentOrigin = () => (parent && !("refused" in parent) ? parent.origin : "");

/**
 * The label a bundle signed as `id` (or an unsigned one's URL) is checked against here: id's own label, once this
 * origin's is id's for this parent, labelIn(id, parent) or, salted, labelInChain(id, chainOf(parent, key)). Every check
 * after it (signatures, appos.did, keys, release) then runs as anywhere and accepts nothing but `id`.
 */
async function labelFor(id: string): Promise<string | undefined> {
  if (!id) return label;
  const p = parentOrigin();
  if (label && key && takesSalt(id)) {
    const chain = await chainOf(p, key);
    if (label === (await labelInChain(id, chain).catch(() => ""))) {
      boundId = id;
      boundChain = chain;
      return labelIn(id);
    }
  }
  if (label && label === (await labelIn(id, p).catch(() => ""))) return labelIn(id);
  throw new Error(`${id} doesn't run on this origin for ${p}: a page's copy of an app runs on the origin made for that page${key ? " and its salt" : ""}.`);
}

/**
 * Whether this origin is the parent's copy of `id`: its label says so. The parent names the app; nothing this origin
 * stores is asked, since the app writes it.
 */
async function owns(id: unknown): Promise<boolean> {
  return typeof id === "string" && !!(await labelFor(id).catch(() => undefined));
}

/**
 * Refuses a build this copy may not run: below its floor, another bundle as a build that ran, or none once one ran. `ran` is
 * the origin's own record (OriginMeta.ran, release.ts RanBuilds). Who is trusted with it: the app is, with its own
 * copy's storage (it could only hurt itself); the page around it (the parent, the host) is not. So the floor lives
 * here, out of the parent's reach: a parent that sends no record, or an old one, still can't put a lower build in,
 * nor another bundle under a build that ran. Erasing the copy (or a takeover, which erases it) takes the floor with
 * it, as it takes the data the floor protects.
 */
function checkRan(ran: RanBuilds | undefined, release: Release, bundleHash: string) {
  const refused = ranRefuses(ran, release, bundleHash);
  if (refused) throw new VerifyError(refused.message, refused.code);
}

/**
 * A stored head, checked by `previous`'s pinned keys (verifyStoredHead), may open only as a build this copy may run
 * (checkRan) and, when the parent pins one, as that build.
 */
function keptBuild(head: RangeHead, ran: RanBuilds | undefined, pin?: string) {
  if (pin && hex(head.list.wbn) !== pin) throw new BundleRangeError("This origin holds another build than the one this app runs.", "mismatch");
  const release: Release = { version: head.list.version, ...(head.list.build !== undefined ? { build: head.list.build } : {}) };
  checkRan(ran, release, hex(head.list.wbn));
  return release;
}

/** The Trust to answer with: the identity checked now, and (for pages that still keep it) the build that runs. */
// `sources: []` is for appos-host 0.0.42 and earlier, whose asTrust refuses an identity without it (0.0.43 reads none):
// it goes with `highest`, after Dec 19 2026.
const nextTrust = (identity: VerifiedIdentity, release: Release): Trust => ({ identity: Object.assign({ sources: [] as string[] }, identity), highest: release });

/** The app id this origin's label matched with the key, recorded for the service worker as the app opens. */
let boundId: string | undefined;
/** On a salted origin, the chain it matched on (labelInChain), recorded for the app's proof (sw.ts PROOF_PATH). */
let boundChain: string | undefined;

/**
 * Verifies a whole signed .swbn in memory using the unified range/integrity-block path (apposFiles + ByteCache).
 * Throws VerifyError for unsigned/non-bundle bytes, and for one signed without a file list: every signer writes the
 * list, so a bundle without one is signed again (appos resign). One installed before that is still read (store.ts).
 */
async function verifyWholeSigned(
  bytes: Uint8Array,
  options: { previous?: VerifiedIdentity; newerThan?: Release; takeover?: boolean },
) {
  if (!isSigned(bytes)) {
    throw new VerifyError(
      isWebBundle(bytes) ? "This app is not signed. appOS runs only signed bundles (.swbn)." : "This is not an app bundle.",
    );
  }
  const head = await wholeHead(bytes);
  if (!head.signed.blockAttributes.has(FILES_ATTRIBUTE)) {
    throw new VerifyError("This app was signed without a file list. Sign it again with a current appos (appos resign).");
  }
  await labelFor(head.signed.webBundleId);
  const source = new KeptSource(undefined, [{ start: 0, bytes }]);
  // The manifest is already in memory. Open the cache only when installing, after any approved key change has
  // cleared the old origin. A Cache opened before that reset can no longer take writes.
  const bundle = new RangeBundle(source, head);
  const manifest = bootManifestInfo(await rangeManifest(bundle));
  const verified = await verifyRangeHead(head, manifest, { ...options, fetcher: browserDidFetch });
  return { head, bundle, verified };
}
/**
 * Loads the signed bundle at `raw` by range reads (appos:load-range). Returns
 * what appos:loaded says.
 */
async function loadRange(
  raw: unknown,
  takeover: boolean,
  pinned: string | undefined,
  seed: unknown,
  didHint: unknown,
  trust: Trust | undefined,
  forceRecheck: boolean,
  origin: string,
): Promise<{ loaded: Loaded; known: OriginBinding; warm?: WarmHandoff; head?: RangeHead }> {
  const url = checkedBundleUrl(raw);
  // `pinned`: the build the shell's record names (a host's bundle by hash, a feed's build). Another is refused.
  const pin = typeof pinned === "string" && /^[0-9a-f]{128}$/.test(pinned) ? pinned : undefined;
  // Start registering the service worker in parallel while boot.ts reads and verifies directly (connect-src 'self' https:).
  // navigate() awaits workerReady() before navigating to the app.
  workerReady().catch(() => {});
  // Bytes the shell read already, when it just added the app: checked like any read, never trusted for being handed over.
  const seeded = seedParts(seed);
  const http = new HttpRangeSource(url);
  const source = new KeptSource(http, seeded);
  const previous = trust?.identity;
  // First-ever open on this origin (no parent trust): start the bundle stream and publisher DID lookup immediately so
  // they overlap with creating/opening IndexedDB below.
  let earlyHinted: typeof browserDidFetch | undefined;
  let earlyStart: Promise<void> | undefined;
  if (!previous) {
    earlyHinted = preparedFor(didHint) ?? prefetchDid(didHint);
    prepared = undefined;
    if (seeded.length === 0) {
      earlyStart = http.start();
      earlyStart.catch(() => {});
    }
  }
  let db = await openStore().catch((error) => {
    http.stop();
    throw error;
  });
  try {
    const meta = await readOriginMeta(db);
    const stored = meta.range;
    let ran = meta.ran;
    let known: OriginBinding = { parent: meta.parent, bound: meta.bound, chain: meta.chain };
    // What this origin holds from the same URL, if `previous` (the parent's, when it sent its own) signs it.
    const kept = stored?.url === url && previous ? stored : undefined;
    const reopen = async (why?: unknown) => {
      if (!kept || !previous) throw why;
      await labelFor(previous.id);
      const head = await verifyStoredHead(kept.block, previous);
      const release = keptBuild(head, ran, pin);
      const identity = await recheck(db, kept, head, previous, forceRecheck, release);
      const loaded = { hash: kept.hash, primaryPath: head.list.primary, identity: identitySummary(identity), ...release, bundleHash: hex(head.list.wbn) };
      return { loaded: { ...loaded, ...(trust ? { trust: nextTrust(identity, release) } : {}) }, known, head };
    };
    // The build this origin checked already, at the same URL: opened from what it keeps, with no read. One the parent's
    // records don't open (its keys changed, an older release) is read and checked whole below, which says why, and
    // which a takeover can answer.
    const reopened = () => reopen().catch((error) => {
      if (error instanceof IdentityError || error instanceof PublisherUnavailableError) throw error;
      return undefined;
    });
    if (pin && kept?.bundleHash === pin) {
      const done = await reopened();
      if (done) return done;
    }
    say("Checking signature…");
    // Stream the bundle on a cold open without a seed. Otherwise we likely only need the head.
    // Fetch the publisher's DID document from the parent's hint in parallel (verified against the signed head).
    const cold = !kept || (pin !== undefined && kept.bundleHash !== pin);
    const hint = cold ? didHint : undefined;
    const hinted = earlyHinted ?? preparedFor(hint) ?? prefetchDid(hint);
    prepared = undefined;
    // An update, from a host that answers BatchRead: its head by range, then the files this origin lacks of it in one
    // compressed request (AUI-913). Otherwise a cold open streams the bundle, as on a first open.
    const batch = stored && !earlyStart ? bundleBatch(url) : undefined;
    let head;
    try {
      if (earlyStart) await earlyStart;
      else if (cold && seeded.length === 0 && !batch) await http.start();
      head = await readHead(source, batch && stored ? Math.min(HEAD_READ, stored.block.length * 2) : HEAD_READ);
    } catch (error) {
      // Offline, or the host is down: the copy this origin checked last still opens. A bad bundle doesn't.
      if (error instanceof VerifyError || error instanceof BundleRangeError) throw error;
      return await reopen(error);
    }
    if (pin && hex(head.list.wbn) !== pin) throw new BundleRangeError(`${new URL(url).host} served another build than the one this app runs.`, "mismatch");
    const hash = await rangeHash(head.block);
    if (kept?.hash === hash) {
      const done = await reopened();
      if (done) return done;
    }
    await labelFor(head.signed.webBundleId);
    // On a missing or wrong hint, resolve the actual publisher alongside the file reads.
    const fetcher = head.signed.webBundleId === hint ? hinted : prefetchDid(head.signed.webBundleId);
    const bundle = new RangeBundle(source, head, cacheStorageBytes(), batch);
    // Verify the app's startup files in memory; the active service worker warms its own memo and writes Cache Storage in
    // the background, from the parts read here. Files a batch read are kept here, as no part holds them.
    // A streamed bundle is read straight through, kept files too: one compressed response costs less than raw ranges
    // for the gaps between the files this origin lacks (AUI-798).
    await bundle.prefetch({ skipCachePut: !batch, fromCache: !http.streaming });
    const manifest = bootManifestInfo(await rangeManifest(bundle));
    http.stop();
    const options = { previous, fetcher };
    let verified;
    let persisted = false;
    try {
      verified = await verifyRangeHead(head, manifest, options);
    } catch (error) {
      if (!(takeover && error instanceof KeysChangedError)) throw error;
      verified = await verifyRangeHead(head, manifest, { ...options, takeover });
      db = await takeOver(db);
      known = {};
      ran = undefined;
      await bundle.storePrefetched(cacheStorageBytes());
      persisted = true;
    }
    const release = verified.release;
    await keepFloor((f) => raiseFloor(db, f), verified.identity, release);
    ran = withFloor(ran, verified.identity.floor);
    checkRan(ran, release, verified.bundleHash);
    await storeVerified(db, ran, verified, hash, url, bindingDelta(origin, known));
    const loaded = { hash, primaryPath: head.list.primary, identity: identitySummary(verified.identity), ...release, bundleHash: verified.bundleHash };
    return {
      loaded: { ...loaded, ...(trust ? { trust: nextTrust(verified.identity, release) } : {}) },
      known: appliedBinding(origin, known),
      warm: { bundle, parts: source.parts, persisted },
      head,
    };
  } finally {
    http.stop();
    db.close();
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  if (!parent) {
    // The browser sets event.origin: the parent's own. Whether it is the top page is all this page learns above it.
    parent = frameParent(event.origin, window.parent === window.top);
    if ("refused" in parent) {
      say(parent.refused);
      // Tell the page why, so it can show it (@assistant-ui/appos-host does).
      reply(event.origin, { type: "appos:error", message: parent.refused, code: "refused-parent" });
      return;
    }
  }
  if ("refused" in parent || event.origin !== parent.origin) return;
  void handle(event.origin, event.data);
});

/** One message from the parent, `origin`, already checked: from the frame's parent, which may send it. */
async function handle(origin: string, message: unknown) {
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
    trust?: unknown;
    recheck?: unknown;
  };
  const path = appPath(data?.path);
  // What a bundle is checked against: the parent's Trust, and nothing this origin stores, which is the app's to write. A
  // parent that sends none, or one with no identity, opens nothing stored: the bundle is checked as on a first install.
  const trust = asTrust(data?.trust);
  const forceRecheck = data?.recheck === true;
  if (busy) return;

  if (data?.type === "appos:prepare") {
    const { did } = message as { did?: unknown };
    if (preparing || typeof did !== "string" || !did) return;
    preparing = true;
    if (!(await owns(did)) || busy) return;
    // Only the publisher lookup: the worker registers on appos:open/load, since the shell may still drop this frame.
    prepared = { did, at: performance.now(), fetcher: prefetchDid(did) };
    return;
  }

  if (data?.type === "appos:keep-salt") {
    // The keep origin holds each page's salt, by the page's origin, in case it loses its own (workers/dashboard/src/lib/origins.ts). No
    // app runs here.
    try {
      if (label !== KEEP_LABEL) throw new Error("Only the keep origin keeps a salt.");
      const given = (data as { salt?: unknown }).salt;
      const fresh = typeof given === "string" && SALT_RE.test(given) ? given : undefined;
      const db = await openStore();
      try {
        let kept = await readKeptSalt(db, origin);
        if (!kept && fresh) {
          // The first salt stays: a page that lost its own gets it back rather than replacing it.
          await writeKeptSalt(db, origin, fresh);
          kept = fresh;
        }
        reply(origin, { type: "appos:salt", salt: kept });
      } finally {
        db.close();
      }
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type === "appos:erase") {
    // The parent erases its copy: the origin goes whole, the stored bundle with it (it sends it again if it opens it).
    busy = true;
    try {
      if (!(await owns((data as { id?: unknown }).id))) throw Object.assign(new Error(`This origin isn't ${origin}'s copy of that app.`), { code: "not-yours" });
      await eraseAppData();
      reply(origin, { type: "appos:erased" });
    } catch (error) {
      fail(origin, error);
    }
    busy = false;
    return;
  }

  if (data?.type === "appos:remote") {
    // An app from a URL: this origin's label must be the hash of its URL.
    busy = true;
    workerReady().catch(() => {});
    try {
      const { url, start } = data as { url?: unknown; start?: unknown };
      const base = normalizeAppUrl(url, DEV_ORIGINS);
      if (typeof base !== "string") throw new Error(base.error);
      // An app from a URL takes no salt.
      const ok = base === url && !!label && label === (await labelIn(base, origin));
      if (!ok) throw Object.assign(new Error(`${location.host} is not the origin of ${String(url)} for ${origin}.`), { code: "wrong-origin" });
      const startPath = appPath(start) ?? new URL(base).pathname;
      const db = await openStore();
      await writeRemote(db, { base, start: startPath }, bindingDelta(origin));
      db.close();
      await navigate(
        origin,
        { hash: `remote:${base}`, primaryPath: startPath, bundleHash: `remote:${base}` },
        path,
        appliedBinding(origin),
      );
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type === "appos:load-range") {
    busy = true;
    try {
      const { loaded, known, warm, head } = await loadRange(
        (data as { url?: unknown }).url,
        data.takeover === true,
        (data as { hash?: unknown }).hash as string | undefined,
        (data as { seed?: unknown }).seed,
        (data as { did?: unknown }).did,
        trust,
        forceRecheck,
        origin,
      );
      await navigate(origin, loaded, path, known, warm, head);
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type === "appos:open" && typeof data.hash === "string") {
    busy = true;
    workerReady().catch(() => {});
    try {
      const db = await openStore();
      const meta = await readOriginMeta(db);
      const stored = meta.range;
      const ran = meta.ran;
      const known: OriginBinding = { parent: meta.parent, bound: meta.bound, chain: meta.chain };
      const previous = trust?.identity;
      // The build the parent runs: `hash` is only the label this origin stored it under, which the app's code can
      // write, so the stored head itself must be this build (keptBuild).
      const raw = (data as { bundleHash?: unknown }).bundleHash;
      const pin = typeof raw === "string" && /^[0-9a-f]{128}$/.test(raw) ? raw : undefined;
      // Checked again from storage: signatures, label, identity, the pinned build, and its build against those that
      // ran (checkRan). One that doesn't open (its keys changed, a lower build, another build) is asked for whole, and
      // checked as an install, which says why, and which a takeover can answer.
      const kept =
        stored?.hash === data.hash && previous
          ? await (async () => {
              await labelFor(previous.id);
              const head = await verifyStoredHead(stored.block, previous, await readBundleBytes(db, stored.bundleHash));
              return { head, release: keptBuild(head, ran, pin) };
            })().catch(() => undefined)
          : undefined;
      if (stored && kept && previous) {
        const { head, release } = kept;
        const identity = await recheck(db, stored, head, previous, forceRecheck, release).finally(() => db.close());
        const loaded = { hash: stored.hash, primaryPath: head.list.primary, identity: identitySummary(identity), bundleHash: hex(head.list.wbn) };
        await navigate(origin, { ...loaded, ...(trust ? { trust: nextTrust(identity, release) } : {}) }, path, known, undefined, head);
      } else {
        const unsigned = meta.urlBundle;
        db.close();
        if (unsigned?.hash === data.hash && (!pin || unsigned.bundleHash === pin)) {
          await urlBundleAllowed(unsigned.url, origin);
          const identity = { id: unsigned.url, method: "url" };
          await navigate(origin, { hash: unsigned.hash, primaryPath: unsigned.primaryPath, identity, bundleHash: unsigned.bundleHash }, path, known);
          return;
        }
        busy = false;
        reply(origin, { type: "appos:need-bundle" });
      }
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type === "appos:stage") {
    if (!(data.bundle instanceof ArrayBuffer)) {
      reply(origin, { type: "appos:error", message: "bundle missing" });
      return;
    }
    busy = true;
    let db: IDBDatabase | undefined;
    try {
      say("Checking update…");
      const bytes = new Uint8Array(data.bundle);
      const [hash, opened] = await Promise.all([sha256Hex(bytes), openStore()]);
      db = opened;
      const previous = trust?.identity;
      // The release it must be newer than: the parent's (whether it is an update is the parent's to ask; whether it may
      // run here is checkRan's).
      const current: Release | undefined = data.current === undefined ? undefined : asRelease(data.current);
      const [{ head, bundle, verified }, originMeta] = await Promise.all([
        verifyWholeSigned(bytes, { previous, newerThan: current }),
        readOriginMeta(db),
      ]);
      const release = verified.release;
      await keepFloor((f) => raiseFloor(opened, f), verified.identity, release);
      const ran = withFloor(originMeta.ran, verified.identity.floor);
      checkRan(ran, release, verified.bundleHash);
      if (data.apply === true) {
        await bundle.storeAll(bytes, cacheStorageBytes());
        await storeVerified(db, ran, verified, hash, "");
      }
      db.close();
      busy = false;
      say("");
      reply(origin, {
        type: "appos:staged",
        hash,
        primaryPath: head.list.primary,
        ...verified.release,
        identity: identitySummary(verified.identity),
        applied: data.apply === true,
        bundleHash: verified.bundleHash,
        ...(trust ? { trust: nextTrust(verified.identity, release) } : {}),
      });
    } catch (error) {
      db?.close();
      fail(origin, error);
    }
    return;
  }

  // Each branch that runs an app registers its worker as the app loads. (appos:stage, the hidden update page, runs none
  // and closes as soon as it answers, so it never does; nor does a message no branch takes.)
  if (data?.type === "appos:load-url") {
    if (!(data.bundle instanceof ArrayBuffer)) {
      reply(origin, { type: "appos:error", message: "bundle missing" });
      return;
    }
    busy = true;
    workerReady().catch(() => {});
    try {
      const url = await urlBundleAllowed((data as { url?: unknown }).url, origin);
      const bytes = new Uint8Array(data.bundle);
      if (isSigned(bytes)) throw new Error("This bundle is signed: send it with appos:load, so its signature is checked.");
      if (!isWebBundle(bytes)) throw new Error("Not a Web Bundle (.wbn).");
      say("Installing…");
      const parsed = parseBundle(bytes);
      const [hash, bundleHash, db] = await Promise.all([sha256Hex(bytes), sha512Hex(bytes), openStore()]);
      await writeUrlBundle(db, parsed, { url, hash, bundleHash, primaryPath: parsed.primaryPath }, bytes, bindingDelta(origin));
      db.close();
      await navigate(
        origin,
        { hash, primaryPath: parsed.primaryPath, identity: { id: url, method: "url" }, bundleHash },
        path,
        appliedBinding(origin),
      );
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type !== "appos:load") return;
  if (!(data.bundle instanceof ArrayBuffer)) {
    reply(origin, { type: "appos:error", message: "bundle missing" });
    return;
  }
  busy = true;
  workerReady().catch(() => {});
  let db: IDBDatabase | undefined;
  try {
    say("Checking signature…");
    const bytes = new Uint8Array(data.bundle);
    const takeover = data.takeover === true;
    const [hash, opened] = await Promise.all([sha256Hex(bytes), openStore()]);
    db = opened;
    const originMeta = await readOriginMeta(db);
    let ran = originMeta.ran;
    let known: OriginBinding = { parent: originMeta.parent, bound: originMeta.bound, chain: originMeta.chain };
    const previous = trust?.identity;
    // Verified every time, even when the bytes match what is stored: the
    // DID's keys may have changed. A takeover only applies when the keys
    // really changed, so a parent can't use it to erase data for nothing.
    let res;
    try {
      res = await verifyWholeSigned(bytes, { previous });
    } catch (error) {
      if (!(takeover && error instanceof KeysChangedError)) throw error;
      res = await verifyWholeSigned(bytes, { previous, takeover });
      db = await takeOver(db);
      known = {};
      ran = undefined;
    }
    const release = res.verified.release;
    await keepFloor((f) => raiseFloor(db!, f), res.verified.identity, release);
    ran = withFloor(ran, res.verified.identity.floor);
    checkRan(ran, release, res.verified.bundleHash);
    say("Installing…");
    await res.bundle.storeAll(bytes, cacheStorageBytes());
    await storeVerified(db, ran, res.verified, hash, "", bindingDelta(origin, known));
    db.close();
    const loaded = {
      hash,
      primaryPath: res.head.list.primary,
      identity: identitySummary(res.verified.identity),
      bundleHash: res.verified.bundleHash,
      ...(trust ? { trust: nextTrust(res.verified.identity, release) } : {}),
    };
    await navigate(origin, loaded, path, appliedBinding(origin, known));
  } catch (error) {
    // A keys-changed reply can be retried in this very frame. Its first connection must not block the reset.
    db?.close();
    fail(origin, error);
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
