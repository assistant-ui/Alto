import { asTrust, bundleUrlId, canOpenCached, checkIdentity, PUBLISHER_REQUIRED, PUBLISHER_UNREACHED, PublisherUnavailableError, IdentityError, labelIn, SALT_RE, type Trust, type VerifiedIdentity } from "../../../packages/app-bundle/src/swbn/identity";
import { browserDidFetch, DID_CORS_HEADER, prefetchDid } from "../../../packages/app-bundle/src/swbn/did-fetch";
import { BUNDLE_HASH, isSigned, isWebBundle } from "../../../packages/app-bundle/src/swbn/integrity";
import { formatKey } from "../../../packages/app-bundle/src/swbn/keys";
import { normalizeAppUrl } from "../../../packages/protocol/src/remote-app-url";
import { STORAGE_BLOCKED, STORAGE_BLOCKED_MESSAGE } from "../../../packages/protocol/src/storage-blocked";
import type { EmptyMessage } from "../../../packages/protocol/src/empty-reason";
import { BOOT_LOCK, BOOT_VERSION, FRAME_TOKEN_KEY, KEEP_LABEL, OPEN_PATH, originLabel, sealedHost } from "./config";
import { hold, type Hold } from "./sealed";
import { registerAppWorker } from "./service-worker";
import { frameParent, type FrameParent } from "./frame-policy";
import { copyOf, eraseCopy } from "./erase-copy";
import { carryIn } from "./carry";
import { appPath } from "./app-path";
import {
  clearBundle,
  openStore,
  parseBundle,
  raiseFloor,
  readKeptSalt,
  readOriginMeta,
  writeBinding,
  writeUrlBundle,
  writeIdentity,
  writeKeptSalt,
  writeRange,
  writeRemote,
  type OriginBinding,
  type RangeMeta,
} from "./store";
import { asRelease, ranAfter, ranRefuses, withFloor, type RanBuilds, type Release } from "../../../packages/app-bundle/src/swbn/release";
import { keepFloor } from "./floor";
import { identitySummary, verifyRangeHead, verifyStoredHead } from "../../../packages/app-bundle/src/swbn/verify";
import { VerifyError } from "../../../packages/app-bundle/src/swbn/verify-error";
import { HEAD_READ, HttpRangeSource, keptParts, KeptSource, parseHead, RangeBundle, rangeHash, rangeManifest, readHead, BundleRangeError, outage, type KeptPart, type RangeHead } from "../../../packages/app-bundle/src/swbn/range";
import { hex, sha256Hex, sha512Hex } from "../../../packages/app-bundle/src/swbn/digest";
import { bootManifestInfo } from "../../../packages/app-bundle/src/swbn/boot-manifest";
import { bundleBatch, cacheStorageBytes, checkedBundleUrl, DEV_ORIGINS, primeScripts } from "./range";

// Protocol with the Alto parent:
//   boot   -> parent  alto:ready { boot }  to any page around it: it says nothing else but what it can read
//                     (config.ts BOOT_VERSION; none before Dec 16, 2026). The parent's first message
//                     names the parent (its origin), and frame-policy.ts says whether it may frame apps.
//   Every parent may send every message below (AUI-856: no trusted shells). Each acts on the parent's own copy only:
//   an app runs here only when this origin's label is labelIn(its id, the parent's origin), or
//   labelInChain(id, chainOf(parent's origin, key)) with the app's key from the parent's salt sent in `key`
//   (labelFor).
//   parent -> boot    alto:prepare { did, key? }  optional work during the parent's download, no reply or launch
//   parent -> boot    alto:open { hash, bundleHash?, key?, path? }  (or alto:load { bundle, key? })
//                     `bundleHash` pins the build (its build hash, as its signed head says): the stored head
//                     must be that build, whatever label the origin keeps it under (the app's code writes those).
//   boot   -> parent  alto:need-bundle           if the stored hash or build differs
//   parent -> boot    alto:load { bundle, path? }
//   `path` (optional) is where to land instead of the primary document; dev
//   reloads use it to stay on the page the app was showing.
//   boot   -> parent  alto:loaded { hash, primaryPath, identity }, then
//                     navigates once the parent answers
//   parent -> boot    alto:loaded:reply { goes? }   the parent took it (or LOADED_WAIT_MS passed). `goes`: it takes alto:go
//   boot   -> parent  alto:go { url }   in Chrome, in place of navigating: the parent opens `url`, the app's page, in a new
//                     window of the frame (navigate)
//   boot   -> parent  alto:empty { reason }   after alto:ready, where the browser came back to this page: a parent whose app
//                     was here boots it again
//   boot   -> parent  alto:error { message, code }  code "storage-blocked": the browser gives this frame no storage
//                     (packages/protocol/src/storage-blocked.ts), so nothing opens here until the person allows it
//   parent -> boot    alto:stage { bundle, apply, current?, trust? }  an update
//                     (the shell's stage, @alto-os/shell's stageApp): the same checks as
//                     alto:load, and the build must be newer than `current` (the release the parent runs,
//                     { version, build? }) when it sends one; this origin's own record (checkRan) is checked
//                     apart. With `apply` it is stored; without, only checked (the app is running). No
//                     navigation.
//   boot   -> parent  alto:staged { hash, primaryPath, version, build?, identity, applied }
//   parent -> boot    alto:remote { url, start, path? }  an app from a URL (packages/protocol/src/remote-app-url.ts):
//                     this origin's label must be labelIn(url, parent); then the
//                     service worker serves that server's paths
//   parent -> boot    alto:load-url { bundle, url, path? }  an unsigned
//                     .wbn (@alto-os/shell embeds): `url` must be on the parent's
//                     own origin, https (or http on localhost or 127.0.0.1), and this
//                     origin's label labelIn(url, parent). Whoever controls that
//                     URL controls the app. alto:open finds it again by hash.
//   parent -> boot    alto:load-range { url, did?, hash?, key?, trust?, recheck?, path?, parts? }
//                     a signed bundle at `url`, on any host that answers GET / Range
//                     requests (packages/app-bundle/src/swbn/range.ts): its head and manifest are read
//                     and checked like alto:load (signatures over its build hash,
//                     alto.did, label, no older release than ran here,
//                     the DID's keys), then the open GET stream is handed off to the service worker
//                     (alto:stream-range) which streams every file to EOF into Cache Storage while
//                     answering requests as bytes arrive. An unchanged head, or a host that can't be
//                     reached, opens the stored copy. `hash` pins the build (its build hash): another
//                     is refused, and the one stored from the same URL opens with no read at all. `parts`: bytes of
//                     the bundle the parent read already ({ start, bytes }), checked as if read from `url`,
//                     so that this page needn't
//   parent -> boot    alto:erase { id }          erases the parent's copy of `id` (its DID, or URL): the origin,
//                     whole (erase.ts), what the sandbox kept there too
//   boot   -> parent  alto:erased
//   parent -> boot    alto:carry { to, from, fromKey?, proof?, op? }  an app moved from the DID `from` to `to`, this
//                     origin's (AUI-1063): the parent's copy of `from` hands its data here (carry.ts says who checks
//                     what); boot -> parent alto:carried { records, items, files }, or alto:error with code
//                     "carry-refused" (don't ask again as is), "carry-busy" (a page of the old copy is open) or
//                     "carry-failed" (try later)
//   parent -> boot    alto:keep-salt { salt }, on the keep origin (KEEP_LABEL): the salt kept for the parent's origin
//                     (the first it gave), or `salt` kept now; boot -> parent alto:salt { salt? }
//
// `trust` (on alto:open, alto:load, alto:load-range, alto:stage; identity.ts Trust): what the parent keeps for its
// copy, the identity it trusts (the DID's keys, and when the DID was last read). When a parent sends it, it is all this page
// checks keys against: the app could put off the next read of its DID for ever. alto:loaded and
// alto:staged answer with `trust` to keep, and `bundleHash`, the build the service worker serves (sw.ts's quick
// open). A parent that sends none gets nothing from this origin's identity record: every bundle is checked as on a
// first install. Which builds may run is this origin's own record instead (checkRan): the parent can't roll a copy back.
// `trust.highest` is the build that runs there: @alto-os/shell's stageApp sends it back as alto:stage's `current`, so it
// still gates which update stages (copies.ts).
//
// On a sealed copy's address (sealed.ts) only alto:open, alto:load, alto:load-url and alto:erase are taken, and the first
// three run nothing until this page has seen the browser hold it to its address: else alto:error with code
// "network-not-limited" (the browser doesn't) or "network-not-checked" (it couldn't look: offline, or too slow). The service worker
// says the latter in this page's place when it couldn't look (sw.ts sealed). It can't read a publisher's DID document there, so alto:open and alto:load bring it along,
// `publisher: { url, status, body }`, as the parent read it. That check is then the parent's word: the site picks the app it
// embeds, and what runs there reaches nobody. Bundles come whole (alto:load), never by a URL.
//
// `bundle` is a signed bundle (.wbn). It is stored only after its
// signatures and identity check out for this origin (verify.ts), and
// checked again from storage on every open.

const status = document.getElementById("status")!;
/** This origin's label: the hash of the app it may run and its parent (labelIn), with the parent's salt (labelInSalted). */
const label = originLabel(location.hostname);
/** A sealed copy's address (sealed.ts). */
const SEALED = sealedHost(location.hostname);
/** What runs an app there. */
const RUNS = ["alto:open", "alto:load", "alto:load-url"];
/** What the browser was seen to do, once it was seen. */
let seen: Exclude<Hold, "unsure"> | undefined;
/** How often in a row it is looked at before "unsure" is the answer. */
const LOOKS = 3;
async function look(): Promise<Hold> {
  for (let i = 0; !seen && i < LOOKS; i++) {
    const saw = await hold().catch((): Hold => "unsure");
    if (saw !== "unsure") seen = saw;
    else if (i < LOOKS - 1) await new Promise((r) => setTimeout(r, 500));
  }
  return seen ?? "unsure";
}
/** The DID document the parent read, for the one check that asks for its URL. */
let publisher: { url: string; status: number; body: string } | undefined;
/** What reads a DID document here. */
const didFetch: typeof browserDidFetch = SEALED
  ? async (url) => (publisher?.url === url ? new Response(publisher.body, { status: publisher.status }) : new Response('{"why":"not sent"}', { status: 502 }))
  : browserDidFetch;

/** The app's key from the parent's salt (copyKey), sent via postMessage (`key`) on salted copies. */
let key: string | undefined;

/** How long the boot page waits for alto:loaded:reply before it navigates anyway. */
const LOADED_WAIT_MS = 1000;
const CHROME = navigator.userAgent.includes("Chrome/");

function say(text: string) {
  status.textContent = text;
}

function reply(origin: string, data: unknown) {
  window.parent.postMessage(data, origin);
}

/**
 * The service worker, registered once this page is asked to run an app. The hidden pages that only keep a salt, copy
 * an app's data or erase it never register one, nor does alto:prepare: those frames can be removed at any moment, and
 * in Linux WebKit a registration cut off by its frame's removal leaves the origin's next one never ready, so the app
 * opened there next never ran.
 */
let registration: Promise<ServiceWorkerRegistration> | undefined;
function workerReady() {
  if (!registration) {
    registration = registerAppWorker();
    // Registration runs alongside verification. navigate awaits the same promise if verification succeeds.
    void registration.catch(() => {});
  }
  return registration;
}

const pageLoaded =
  document.readyState === "complete"
    ? Promise.resolve()
    : new Promise((r) => addEventListener("load", r, { once: true }));

let busy = false;
// One hint per boot document. A slow install still gets a fresh publisher check.
let preparing = false;
let prepared: { did: string; at: number; fetcher: typeof browserDidFetch } | undefined;
/** alto:prepare's lookup of `did`'s publisher, if it was for that DID and is under 5 seconds old. */
const preparedFor = (did: unknown) => (prepared && prepared.did === did && performance.now() - prepared.at < 5000 ? prepared.fetcher : undefined);
/** Resolves the wait in navigate() when the parent answers alto:loaded, with whether it takes alto:go. */
let loadedTaken: ((goes: boolean) => void) | undefined;

/** What alto:loaded tells the parent. */
interface Loaded {
  hash: string;
  primaryPath: string;
  identity?: unknown;
  /** A range-loaded bundle's release: the parent's record follows its URL's newest. */
  version?: string;
  build?: number;
  /** The build this origin now serves (its build hash; an unsigned one's SHA-512; "remote:" and its URL). */
  bundleHash?: string;
  /** What the parent keeps (Trust), when it sent its own. */
  trust?: Trust;
}

/**
 * What the service worker gets from this page's reads: the parts it read (head, primary page, manifest), and on a cold
 * open (`fetch`) the word to GET the whole bundle itself and stream it to its end. Its own GET, never this page's: a
 * fetch is the document's, and the navigation to the app would end it mid-stream.
 */
interface StreamHandoff {
  parts: KeptPart[];
  fetch: boolean;
}

function storedBinding(meta: OriginBinding): OriginBinding {
  return { parent: meta.parent, bound: meta.bound, chain: meta.chain };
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

async function handoffStream(reg: ServiceWorkerRegistration, hash: string, handoff: StreamHandoff): Promise<void> {
  const sw = reg.active;
  if (!sw) return;
  const send = (msg: Record<string, unknown>, transfer: Transferable[]) =>
    new Promise<boolean>((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      try {
        sw.postMessage(msg, [port2, ...transfer]);
      } catch (error) {
        port1.close();
        port2.close();
        reject(error);
        return;
      }
      const timer = setTimeout(() => {
        port1.close();
        resolve(false);
      }, 1500);
      port1.onmessage = (e) => {
        clearTimeout(timer);
        port1.close();
        resolve(e.data === true);
      };
    });
  const { parts, fetch } = handoff;
  if (fetch || parts.length > 0) await send({ type: "alto:stream-range", hash, parts, ...(fetch ? { fetch: true } : {}) }, []).catch(() => false);
}

/**
 * Says alto:loaded, then goes to the app (`path`, else its primary document).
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
  handoff?: StreamHandoff,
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
  const taken = new Promise<boolean>((r) => {
    loadedTaken = r;
    setTimeout(r, LOADED_WAIT_MS, false);
  });
  reply(origin, { type: "alto:loaded", ...loaded });
  const [goes] = await Promise.all([taken, handoff ? handoffStream(reg, loaded.hash, handoff) : undefined]);
  // Only local requests: the service worker answers each from what it keeps.
  if (head) await primeScripts(head).catch(() => {});
  // A sealed page takes no redirect, which the quick open answers with (sw.ts).
  // The bundle names its primary path. With the origin in front of one that begins with "/", it stays on this origin.
  const to = path ?? (loaded.primaryPath.startsWith("/") ? loaded.primaryPath : "/");
  const url = location.origin + (SEALED ? to : checkedOpen(loaded, to));
  // Chrome keeps, for each step of the window's history, the page this frame was on. A step made while this page is here (Alto
  // goes to the app's tab after a second) leaves it in the step before, and Back would load it in place of the app's. So
  // there the parent opens the app's page, in a new window of the frame, which no step has a page for. That window has no
  // name: the app's page knows its parent there by the browser's word alone (inject.ts), which this page sees too.
  if (goes && CHROME && location.ancestorOrigins[0] === origin) return reply(origin, { type: "alto:go", url });
  markFrame(origin);
  location.replace(url);
}

/**
 * The app's page by the service worker's quick open (sw.ts quickOpen), for the build this page checked: the worker
 * opens it only if this origin still serves that build, and serves the page from the record it checked, so a page of
 * another build on this origin (a popup of the old one) can't write its own records back in between. A record that
 * changed answers alto:empty, and the parent boots again.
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
    window.name = `alto-frame:${token} ${parentOrigin}`;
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

/**
 * Whether `error` is the browser refusing this frame its storage: the database or the service worker was denied, and so is
 * localStorage, which a browser that keeps anything for this frame hands out.
 */
function storageBlocked(error: unknown): boolean {
  const denied = (error as { code?: unknown } | null)?.code === "service-worker-unavailable" || (error instanceof DOMException && ["SecurityError", "UnknownError", "NotSupportedError", "NotAllowedError"].includes(error.name));
  if (!denied) return false;
  try {
    localStorage.getItem("");
    return false;
  } catch {
    return true;
  }
}

function fail(origin: string, error: unknown) {
  busy = false;
  const blocked = storageBlocked(error);
  const code = blocked ? STORAGE_BLOCKED : (error as { code?: unknown })?.code;
  // An app opening on a device: the device's words, not the checker's (verify.ts names the DID document it missed).
  let message = blocked ? STORAGE_BLOCKED_MESSAGE : code === "publisher-unavailable" ? PUBLISHER_REQUIRED : error instanceof Error ? error.message : String(error);
  if (error instanceof PublisherUnavailableError && navigator.onLine) {
    // Online, the publisher is down or refuses browsers: the person can only wait, so the why goes to the console.
    console.warn(`${error.message} If the publisher is up, it must send ${DID_CORS_HEADER}.`);
    message = PUBLISHER_UNREACHED;
  }
  say(`Could not load app: ${message}`);
  // No code means the bundle's host couldn't be read, and only that: @alto-os/shell then sends the bundle whole.
  reply(origin, { type: "alto:error", message, code: outage(error) ? undefined : typeof code === "string" ? code : "sandbox" });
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
  const id = head.signed.did;
  const signers = head.signed.signatures.map((sig) => formatKey(sig.key));
  const fresh = (identity: VerifiedIdentity) =>
    canOpenCached(id, identity) && identity.signers.length === signers.length && signers.every((key, i) => key === identity.signers[i]);
  if (!force && stored.bundleHash === hex(head.list.hash) && fresh(previous) && fresh(stored.identity)) return previous;
  try {
    await labelFor(id);
    const next = await checkIdentity(id, signers, { fetcher: didFetch });
    await writeIdentity(db, stored, next);
    // A floor raised since this build was stored stops it here: the parent then moves the app to its newest build.
    await keepFloor((f) => raiseFloor(db, f), next, release);
    return next;
  } catch (error) {
    if (error instanceof IdentityError) await clearBundle(db, stored);
    throw error;
  }
}

/** Erases this origin whole (erase-copy.ts); the service worker goes with it, so the next app opened here registers it again. */
async function eraseAppData() {
  await eraseCopy();
  registration = undefined;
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
 * after it (signatures, alto.did, keys, release) then runs as anywhere and accepts nothing but `id`.
 */
async function labelFor(id: string): Promise<string | undefined> {
  if (!id) return label;
  const p = parentOrigin();
  const copy = await copyOf(label, id, p, key);
  if (copy) {
    if (copy.chain) {
      boundId = id;
      boundChain = copy.chain;
    }
    return labelIn(id);
  }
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
 * nor another bundle under a build that ran. Erasing the copy takes the floor with
 * it, as it takes the data the floor protects.
 */
function checkRan(ran: RanBuilds | undefined, release: Release, bundleHash: string) {
  const refused = ranRefuses(ran, release, bundleHash);
  if (refused) throw new VerifyError(refused.message, refused.code);
}

/**
 * A stored head, checked against `previous`'s keys (verifyStoredHead), may open only as a build this copy may run
 * (checkRan) and, when the parent pins one, as that build.
 */
function keptBuild(head: RangeHead, ran: RanBuilds | undefined, pin?: string) {
  if (pin && hex(head.list.hash) !== pin) throw new BundleRangeError("This origin holds another build than the one this app runs.", "mismatch");
  const release: Release = { version: head.list.version, ...(head.list.build !== undefined ? { build: head.list.build } : {}) };
  checkRan(ran, release, hex(head.list.hash));
  return release;
}

/** The Trust to answer with: the identity checked now, and (for pages that still keep it) the build that runs. */
// `sources: []` is for appos-host 0.0.42 and earlier, whose asTrust refuses an identity without it (0.0.43 reads none):
// it goes with `highest`, after Dec 19 2026.
const nextTrust = (identity: VerifiedIdentity, release: Release): Trust => ({ identity: Object.assign({ sources: [] as string[] }, identity), highest: release });

/** The app id this origin's label matched with the key, recorded for the service worker as the app opens. */
let boundId: string | undefined;
/** On a salted origin, the chain it matched on (labelInChain), recorded for the app's proof (config.ts PROOF_PATH). */
let boundChain: string | undefined;

/**
 * Verifies a whole signed bundle in memory by the range path (its head, then ByteCache).
 * Throws VerifyError for unsigned/non-bundle bytes.
 */
async function verifyWholeSigned(
  bytes: Uint8Array,
  options: { newerThan?: Release } = {},
) {
  if (!isSigned(bytes)) {
    throw new VerifyError(
      isWebBundle(bytes) ? "This app is not signed. Alto runs only signed bundles." : "This is not an app bundle.",
    );
  }
  const head = parseHead(bytes);
  await labelFor(head.signed.did);
  const source = new KeptSource(undefined, [{ start: 0, bytes }]);
  // The manifest is already in memory. The cache is opened only when installing.
  const bundle = new RangeBundle(source, head);
  const manifest = bootManifestInfo(await rangeManifest(bundle));
  const verified = await verifyRangeHead(head, manifest, { ...options, fetcher: didFetch });
  return { head, bundle, verified };
}
/**
 * Loads the signed bundle at `raw` (alto:load-range). Returns what alto:loaded says, plus any live GET stream and
 * already-read parts to hand off to the service worker.
 */
async function loadRange(
  raw: unknown,
  pinned: string | undefined,
  didHint: unknown,
  trust: Trust | undefined,
  forceRecheck: boolean,
  origin: string,
  given: KeptPart[],
): Promise<{ loaded: Loaded; known: OriginBinding; handoff?: StreamHandoff; head?: RangeHead }> {
  const url = checkedBundleUrl(raw);
  // `pinned`: the build the shell's record names (a host's bundle by hash, a feed's build). Another is refused.
  const pin = typeof pinned === "string" && BUNDLE_HASH.test(pinned) ? pinned : undefined;
  workerReady();
  const http = new HttpRangeSource(url);
  const source = new KeptSource(http, given);
  const previous = trust?.identity;
  // First-ever open on this origin (no parent trust): start the bundle stream and publisher DID lookup immediately so
  // they overlap with creating/opening IndexedDB below.
  let earlyHinted: typeof browserDidFetch | undefined;
  let earlyStart: Promise<void> | undefined;
  if (!previous) {
    earlyHinted = preparedFor(didHint) ?? prefetchDid(didHint);
    prepared = undefined;
    if (!given.length) {
      earlyStart = http.start();
      earlyStart.catch(() => {});
    }
  }
  const db = await openStore().catch((error) => {
    http.stop();
    throw error;
  });
  try {
    const meta = await readOriginMeta(db);
    const stored = meta.range;
    let ran = meta.ran;
    const known = storedBinding(meta);
    // What this origin holds from the same URL, if `previous` (the parent's, when it sent its own) signs it.
    const kept = stored?.url === url && previous ? stored : undefined;
    const reopen = async (why?: unknown) => {
      if (!kept || !previous) throw why;
      await labelFor(previous.id);
      const head = await verifyStoredHead(kept.block, previous);
      // The host of an update is out of reach: that is why it doesn't open, not the older build kept here.
      if (why && pin && hex(head.list.hash) !== pin) throw why;
      const release = keptBuild(head, ran, pin);
      const identity = await recheck(db, kept, head, previous, forceRecheck, release);
      const loaded = { hash: kept.hash, primaryPath: head.list.primary, identity: identitySummary(identity), ...release, bundleHash: hex(head.list.hash) };
      return { loaded: { ...loaded, ...(trust ? { trust: nextTrust(identity, release) } : {}) }, known, head };
    };
    // The build this origin checked already, at the same URL: opened from what it keeps, with no read. One the parent's
    // records don't open (a key its DID no longer lists, an older release) is read and checked whole below,
    // which says why.
    const reopened = () => reopen().catch((error) => {
      if (error instanceof IdentityError || error instanceof PublisherUnavailableError) throw error;
      return undefined;
    });
    if (pin && kept?.bundleHash === pin) {
      const done = await reopened();
      if (done) return done;
    }
    say("Checking signature…");
    // Stream the bundle on a cold open. Otherwise we likely only need the head.
    // Fetch the publisher's DID document from the parent's hint in parallel (verified against the signed head).
    const cold = !kept || (pin !== undefined && kept.bundleHash !== pin);
    const hint = cold ? didHint : undefined;
    const hinted = earlyHinted ?? preparedFor(hint) ?? prefetchDid(hint);
    prepared = undefined;
    // An update, from a host that answers BatchRead: its head by range, then the service worker fetches missing files
    // via compressed BatchRead without re-downloading cached files. Otherwise a cold open streams the bundle whole.
    const batch = stored && !earlyStart ? bundleBatch(url) : undefined;
    let head;
    try {
      if (earlyStart) await earlyStart;
      else if (cold && !batch && !given.length) await http.start();
      head = await readHead(source, batch && stored ? Math.min(HEAD_READ, stored.block.length * 2) : HEAD_READ);
    } catch (error) {
      // Offline, or the host is down: the copy this origin checked last still opens. A bad bundle doesn't.
      if (!outage(error)) throw error;
      return await reopen(error);
    }
    if (pin && hex(head.list.hash) !== pin) throw new BundleRangeError(`${new URL(url).host} served another build than the one this app runs.`, "mismatch");
    const hash = await rangeHash(head.block);
    if (kept?.hash === hash) {
      const done = await reopened();
      if (done) return done;
    }
    await labelFor(head.signed.did);
    // On a missing or wrong hint, resolve the actual publisher alongside the manifest read.
    const fetcher = head.signed.did === hint ? hinted : prefetchDid(head.signed.did);
    const bundle = new RangeBundle(source, head);
    // Read only the primary HTML and manifest here; navigate immediately while the service worker streams the rest.
    const manifest = bootManifestInfo(await rangeManifest(bundle));
    const verified = await verifyRangeHead(head, manifest, { fetcher });
    const release = verified.release;
    await keepFloor((f) => raiseFloor(db, f), verified.identity, release);
    ran = withFloor(ran, verified.identity.floor);
    checkRan(ran, release, verified.bundleHash);
    await storeVerified(db, ran, verified, hash, url, bindingDelta(origin, known));
    // A cold open: the service worker streams the whole bundle with a GET of its own.
    const fetch = http.streaming || (cold && !batch && given.length > 0);
    const loaded = { hash, primaryPath: head.list.primary, identity: identitySummary(verified.identity), ...release, bundleHash: verified.bundleHash };
    return {
      loaded: { ...loaded, ...(trust ? { trust: nextTrust(verified.identity, release) } : {}) },
      known: appliedBinding(origin, known),
      handoff: { parts: source.parts, fetch },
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
      // Tell the page why, so it can show it (@alto-os/shell does).
      reply(event.origin, { type: "alto:error", message: parent.refused, code: "refused-parent" });
      return;
    }
  }
  if ("refused" in parent || event.origin !== parent.origin) return;
  void handle(event.origin, event.data);
});

/** One message from the parent, `origin`, already checked: from the frame's parent, which may send it. */
async function handle(origin: string, message: unknown) {
  if ((message as { type?: unknown } | null)?.type === "alto:loaded:reply") {
    loadedTaken?.((message as { goes?: unknown }).goes === true);
    return;
  }
  const data = message as {
    type?: string;
    bundle?: unknown;
    hash?: unknown;
    key?: unknown;
    path?: unknown;
    apply?: unknown;
    current?: unknown;
    trust?: unknown;
    recheck?: unknown;
  };
  if (typeof data?.key === "string" && SALT_RE.test(data.key)) key = data.key;
  const path = appPath(data?.path);
  // What a bundle is checked against: the parent's Trust, and nothing this origin stores, which is the app's to write. A
  // parent that sends none, or one with no identity, opens nothing stored: the bundle is checked as on a first install.
  const trust = asTrust(data?.trust);
  const forceRecheck = data?.recheck === true;
  if (busy) return;

  if (SEALED && data?.type !== "alto:erase") {
    if (data?.type === "alto:prepare") return;
    if (!RUNS.includes(String(data?.type))) return fail(origin, Object.assign(new Error("A sealed copy only opens a bundle its page sends."), { code: "sealed" }));
    const sent = (data as { publisher?: { url?: unknown; status?: unknown; body?: unknown } }).publisher;
    if (typeof sent?.url === "string" && typeof sent.status === "number" && sent.status >= 200 && sent.status <= 599 && typeof sent.body === "string") publisher = { url: sent.url, status: sent.status, body: sent.body };
    busy = true;
    const saw = await look();
    busy = false;
    if (saw === "unsure") return fail(origin, Object.assign(new Error("Whether this browser keeps the app from other servers couldn't be checked, so the app isn't opened. Check the connection and try again."), { code: "network-not-checked" }));
    if (saw === "open") return fail(origin, Object.assign(new Error("This browser can't keep an app from reaching other servers, so the app isn't opened. Chrome 159 and later can."), { code: "network-not-limited" }));
  }

  if (data?.type === "alto:prepare") {
    const { did } = message as { did?: unknown };
    if (preparing || typeof did !== "string" || !did) return;
    preparing = true;
    if (!(await owns(did)) || busy) return;
    // Only the publisher lookup: the worker registers on alto:open/load, since the shell may still drop this frame.
    prepared = { did, at: performance.now(), fetcher: prefetchDid(did) };
    return;
  }

  if (data?.type === "alto:keep-salt") {
    // The keep origin holds each page's salt, by the page's origin, in case it loses its own (workers/dashboard/src/runtime/sandbox/origins.ts). No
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
        reply(origin, { type: "alto:salt", salt: kept });
      } finally {
        db.close();
      }
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type === "alto:erase") {
    // The parent erases its copy: the origin goes whole, the stored bundle with it (it sends it again if it opens it).
    busy = true;
    try {
      if (!(await owns((data as { id?: unknown }).id))) throw Object.assign(new Error(`This origin isn't ${origin}'s copy of that app.`), { code: "not-yours" });
      await eraseAppData();
      reply(origin, { type: "alto:erased" });
    } catch (error) {
      fail(origin, error);
    }
    busy = false;
    return;
  }

  if (data?.type === "alto:carry") {
    // A moved app's data, from the parent's copy of its old DID: before the parent switches to this copy.
    busy = true;
    try {
      const to = (data as { to?: unknown }).to;
      if (typeof to !== "string" || !(await owns(to))) throw Object.assign(new Error(`This origin isn't ${origin}'s copy of that app.`), { code: "not-yours" });
      say("Bringing over this app's data…");
      const carried = await carryIn(origin, to, key, data as { from?: unknown; fromKey?: unknown; proof?: unknown; op?: unknown; relabel?: unknown });
      // This origin is the parent's copy of `to` now, before the app first runs here: a relabel stages nothing, and a
      // DID move from here before the app opens (carry.ts refusal) reads who this copy is from these records.
      const db = await openStore();
      await writeBinding(db, bindingDelta(origin)).finally(() => db.close());
      say("");
      reply(origin, { type: "alto:carried", ...carried });
    } catch (error) {
      fail(origin, error);
    }
    busy = false;
    return;
  }

  if (data?.type === "alto:remote") {
    // An app from a URL: this origin's label must be the hash of its URL.
    busy = true;
    try {
      workerReady();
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

  if (data?.type === "alto:load-range") {
    busy = true;
    try {
      const { loaded, known, handoff, head } = await loadRange(
        (data as { url?: unknown }).url,
        (data as { hash?: unknown }).hash as string | undefined,
        (data as { did?: unknown }).did,
        trust,
        forceRecheck,
        origin,
        keptParts((data as { parts?: unknown }).parts),
      );
      await navigate(origin, loaded, path, known, handoff, head);
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type === "alto:open" && typeof data.hash === "string") {
    busy = true;
    try {
      workerReady();
      const db = await openStore();
      const meta = await readOriginMeta(db);
      const stored = meta.range;
      const ran = meta.ran;
      const known = storedBinding(meta);
      const previous = trust?.identity;
      // The build the parent runs: `hash` is only the label this origin stored it under, which the app's code can
      // write, so the stored head itself must be this build (keptBuild).
      const raw = (data as { bundleHash?: unknown }).bundleHash;
      const pin = typeof raw === "string" && BUNDLE_HASH.test(raw) ? raw : undefined;
      // Checked again from storage: signatures, label, identity, the pinned build, and its build against those that
      // ran (checkRan). One that doesn't open (a key its DID no longer lists, a lower build, another build) is asked for whole, and
      // checked as an install, which says why.
      const kept =
        stored?.hash === data.hash && previous
          ? await (async () => {
              await labelFor(previous.id);
              const head = await verifyStoredHead(stored.block, previous);
              return { head, release: keptBuild(head, ran, pin) };
            })().catch(() => undefined)
          : undefined;
      if (stored && kept && previous) {
        const { head, release } = kept;
        const identity = await recheck(db, stored, head, previous, forceRecheck, release).finally(() => db.close());
        const loaded = { hash: stored.hash, primaryPath: head.list.primary, identity: identitySummary(identity), bundleHash: hex(head.list.hash) };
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
        reply(origin, { type: "alto:need-bundle" });
      }
    } catch (error) {
      fail(origin, error);
    }
    return;
  }

  if (data?.type === "alto:stage") {
    if (!(data.bundle instanceof ArrayBuffer)) {
      reply(origin, { type: "alto:error", message: "bundle missing" });
      return;
    }
    busy = true;
    let db: IDBDatabase | undefined;
    try {
      say("Checking update…");
      const bytes = new Uint8Array(data.bundle);
      const [hash, opened] = await Promise.all([sha256Hex(bytes), openStore()]);
      db = opened;
      // The release it must be newer than: the parent's (whether it is an update is the parent's to ask; whether it may
      // run here is checkRan's).
      const current: Release | undefined = data.current === undefined ? undefined : asRelease(data.current);
      const [{ head, bundle, verified }, originMeta] = await Promise.all([
        verifyWholeSigned(bytes, { newerThan: current }),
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
        type: "alto:staged",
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

  // Each branch that runs an app registers its worker as the app loads. (alto:stage, the hidden update page, runs none
  // and closes as soon as it answers, so it never does; nor does a message no branch takes.)
  if (data?.type === "alto:load-url") {
    if (!(data.bundle instanceof ArrayBuffer)) {
      reply(origin, { type: "alto:error", message: "bundle missing" });
      return;
    }
    busy = true;
    try {
      workerReady();
      const url = await urlBundleAllowed((data as { url?: unknown }).url, origin);
      const bytes = new Uint8Array(data.bundle);
      if (isSigned(bytes)) throw new Error("This bundle is signed: send it with alto:load, so its signature is checked.");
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

  if (data?.type !== "alto:load") return;
  if (!(data.bundle instanceof ArrayBuffer)) {
    reply(origin, { type: "alto:error", message: "bundle missing" });
    return;
  }
  busy = true;
  let db: IDBDatabase | undefined;
  try {
    workerReady();
    say("Checking signature…");
    const bytes = new Uint8Array(data.bundle);
    const [hash, opened] = await Promise.all([sha256Hex(bytes), openStore()]);
    db = opened;
    const originMeta = await readOriginMeta(db);
    let ran = originMeta.ran;
    const known = storedBinding(originMeta);
    // Verified every time, even when the bytes match what is stored: the DID's keys may have changed.
    const res = await verifyWholeSigned(bytes);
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
    db?.close();
    fail(origin, error);
  }
}

if (window.parent === window) {
  say("This sandbox only runs apps opened from Alto or embedded in a site.");
} else if (!label) {
  say("This origin does not belong to an app.");
  window.parent.postMessage({ type: "alto:error", message: `${location.host} is not a per-app origin, so it cannot run apps.` }, "*");
} else {
  // Held until this page is gone: a carry from this origin waits for it (config.ts BOOT_LOCK).
  void navigator.locks?.request(BOOT_LOCK, { mode: "shared" }, () => new Promise(() => {})).catch(() => {});
  // Nothing in it but that this page is ready and what it can read, so it may go to whatever page frames it.
  window.parent.postMessage({ type: "alto:ready", boot: BOOT_VERSION }, "*");
  // The browser came back to this page (navigate): a parent whose app was here heeds no alto:ready, and boots it again on this.
  // One that waits for this page doesn't heed this.
  const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  if (load?.type === "back_forward") window.parent.postMessage({ type: "alto:empty", reason: "none" } satisfies EmptyMessage, "*");
}
