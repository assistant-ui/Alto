// App identity. Every app is its own DID, carried as the signed bundle's
// webBundleId. This file says which DIDs are valid, which origin label each
// one runs on, and which keys may sign for it.
//
// DIDs (canonical forms only; anything else is refused before hashing)
//   did:key:z6Mk…               an Ed25519 key (multicodec 0xed01, base58btc).
//                               Needs no network: only that key may sign.
//                               Apps made on this device and anonymous apps.
//   did:web:<host>[:<path>…]    keys from https://<host>/.well-known/did.json
//                               (no path) or https://<host>/<path…>/did.json.
//                               Lowercase public host, no port, no special-use
//                               names; %XX in paths uppercase and only where
//                               needed; no query or fragment.
//   did:plc:<24 base32>         keys from https://plc.directory/<did>.
//   The keys allowed to sign a did:web are the Ed25519 keys in the DID
//   document's assertionMethod: embedded, or a "<did>#fragment" into this
//   same document's verificationMethod, with controller === the DID. Nothing
//   is fetched to dereference a key. plc.directory writes no assertionMethod:
//   a did:plc's one key is the Ed25519 "<did>#appos" in verificationMethod,
//   with controller === the DID (only rotation keys can change it).
//
// Origin labels (the first DNS label of the sandbox origin, AUI-856)
//   An app runs on labelIn(id, parent): lowercase base32 (RFC 4648, no
//   padding) of SHA-256 of [id, parent origin] as JSON, all 52 characters, or
//   labelInSalted, a label the app can prove is its own, when the page around it brings a salt; origin =
//   https://<label>.apps.auiusercontent.com. The boot page checks the bundle's
//   DID against that label (workers/sandbox/src/frame-policy.md). An app's own
//   label (labelForId: SHA-256 of the DID alone) is no origin's; it keys the
//   app. Each kind hashes input that starts differently, so no two kinds share
//   a label. Labels that are not app identities contain a hyphen (for example
//   <label>-companion), so they never equal a hash label. Every label is the
//   whole hash: until AUI-941 a copy's was its first 26 characters (130 bits),
//   and a verifier accepts any chain, so two labels could be made to collide in
//   about 2^65 hashes (workers/sandbox/src/move.ts moves those copies' data).
//
// Keys over time
//   Every bundle must be signed by a key the DID document lists now. A
//   did:web is its domain, as a website is: any key its document lists now
//   signs for it, and nothing is pinned, so a publisher who changes the key
//   changes it everywhere (Simon, Dec 14 2026: "if you want key pinning, do
//   did:key, otherwise do did:web"). A did:key is its one key. A did:plc
//   pins the first keys that sign it on its origin: an update's key must be
//   pinned already or the update must also carry a signature from a pinned
//   key (a rotation: the old key co-signs the first bundle under the new
//   one). Otherwise it is refused as "keys changed" unless the user chooses
//   a takeover, which erases the origin's data and pins the new keys.
import {
  base32,
  formatKey,
  parseJwk,
  parseMultikey,
  toBase64Url,
  toMultikey,
  type PublicKey,
} from "./keys.ts";
import { browserDidFetch } from "./did-fetch.ts";
import { sha256 } from "./digest.ts";
import { asRelease, parseBuild, type Release } from "./release.ts";

type DidMethod = "key" | "web" | "plc";

type AppIdentity =
  | { method: "key"; id: string; key: PublicKey }
  | { method: "web"; id: string; host: string; path: string[]; url: string }
  | { method: "plc"; id: string; url: string };

const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PATH_SEGMENT = /^(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/;
/** Hosts that name private or special-use networks (RFC 6761 and friends). */
const SPECIAL_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|onion|invalid|test|alt)$/;
const PLC = /^did:plc:[a-z2-7]{24}$/;

/** True for a public hostname: 2+ lowercase DNS labels, not an IP. */
function isPublicHostname(host: string): boolean {
  if (host.length > 253) return false;
  const labels = host.split(".");
  return (
    labels.length >= 2 &&
    labels.every((l) => DNS_LABEL.test(l)) &&
    !/^[0-9]+$/.test(labels[labels.length - 1])
  );
}

/** True for a public hostname that names no private or special-use network. */
export function isPublicHost(host: string): boolean {
  return isPublicHostname(host) && !SPECIAL_HOST.test(host);
}

/** The did:key for an Ed25519 public key. */
export function didKeyFor(raw: Uint8Array): string {
  return `did:key:${toMultikey({ type: "ed25519", raw })}`;
}

function parseDidWeb(id: string): AppIdentity | undefined {
  const parts = id.slice("did:web:".length).split(":");
  // No ports (%3A), no uppercase, no special-use or private names.
  const host = parts[0];
  if (!isPublicHostname(host) || SPECIAL_HOST.test(host)) return undefined;
  const path = parts.slice(1);
  if (path.some((s) => !PATH_SEGMENT.test(s) || s === "." || s === "..")) return undefined;
  // Percent-encode only what must be: an encoded unreserved character has a
  // shorter spelling, so it would be a second DID for the same document.
  for (const m of path.join("").matchAll(/%([0-9A-F]{2})/g)) {
    if (/[A-Za-z0-9._~-]/.test(String.fromCharCode(parseInt(m[1], 16)))) return undefined;
  }
  const url = `https://${host}/${path.length ? `${path.join("/")}/did.json` : ".well-known/did.json"}`;
  return { method: "web", id, host, path, url };
}

/** Parses a DID this sandbox can run, or returns undefined. */
export function parseDid(id: unknown): AppIdentity | undefined {
  if (typeof id !== "string" || id.length > 2048) return undefined;
  if (id.startsWith("did:key:")) {
    const key = parseMultikey(id.slice("did:key:".length));
    if (key?.type !== "ed25519" || didKeyFor(key.raw) !== id) return undefined;
    return { method: "key", id, key };
  }
  if (id.startsWith("did:web:")) return parseDidWeb(id);
  if (PLC.test(id)) return { method: "plc", id, url: `https://plc.directory/${id}` };
  return undefined;
}

/** Characters of base32 in every label (own, a copy's, a relay's): all 256 bits of SHA-256, under DNS's 63 per label. */
export const LABEL_CHARS = 52;

/** The origin label a DID runs on. */
export async function labelForId(id: string): Promise<string> {
  if (!parseDid(id)) throw new Error(`Not a supported DID: ${id}`);
  return base32(await sha256(new TextEncoder().encode(id))).slice(0, LABEL_CHARS);
}

/**
 * The own label of an app served from a URL (src/lib/remote.ts), as labelForId
 * is a DID's: the same hash, of its normalized URL. No origin's since AUI-856. A
 * URL starts with "https:" or "http:", a DID with "did:", so the two never collide.
 */
export async function labelForUrl(base: string): Promise<string> {
  if (!/^https?:\/\//.test(base)) throw new Error(`Not an app URL: ${base}`);
  return base32(await sha256(new TextEncoder().encode(base))).slice(0, LABEL_CHARS);
}

/**
 * The origin label of an app in the page right around its frame (workers/sandbox/src/frame-policy.ts): `id` is its DID or,
 * unsigned, its URL; `parent` is that page's origin. The hash of [id, parent] as JSON, which starts with "[" where a
 * DID starts with "did:" and a URL with "http", so it never equals another app's own label. A parent that is itself an
 * app has such a label in its origin, so the whole chain is folded in, one step at a time, without being spelled out
 * anywhere: 52 characters at any depth. Without a parent, its own label (labelForId, or labelForUrl):
 * no origin's since AUI-856, the name the sandbox checks a bundle's signatures and appOS keys an app by.
 */
export async function labelIn(id: string, parent?: string): Promise<string> {
  const own = await (id.startsWith("did:") ? labelForId(id) : labelForUrl(id));
  if (parent === undefined) return own;
  return base32(await sha256(new TextEncoder().encode(JSON.stringify([id, parent])))).slice(0, LABEL_CHARS);
}

/**
 * Whether a copy of `id` takes its page's salt (labelInSalted): only a signed app's, named by its DID. An app from a URL
 * or an unsigned bundle runs on labelIn(its URL, the page) even where the page brings a salt. The one rule for the
 * sandbox (boot.ts), appOS (origins.ts) and appos-host (copies.ts).
 */
export const takesSalt = (id: string): boolean => id.startsWith("did:");

/**
 * The origin label of an app whose page brings a secret salt (appOS's per-install salt, src/lib/origins.ts; any site's
 * `salt`, @assistant-ui/appos-host): labelInChain on the chain from the page's origin and the app's key from that salt
 * (chainOf, copyKey). Still bound to the page around it, which the sandbox checks against the origin the browser
 * reports; the salt only keeps the origin from naming the app, or the page, to anyone without it.
 */
export async function labelInSalted(id: string, parent: string, salt: string): Promise<string> {
  return labelInChain(id, await chainOf(parent, await copyKey(salt, id)));
}

/**
 * The key of one app's salted copies (AUI-874): HMAC-SHA-256 of the app's id, keyed by the page's salt, base64url (43
 * characters, like a salt). The page sends the sandbox this, never the salt: the boot page checks the origin's label
 * with it (chainOf, labelInChain), and the app may read it there. It tells the app only how to compute its own label, which it
 * knows; neither the salt nor another app's key follows from it.
 */
export async function copyKey(salt: string, id: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`appos:copy-key\n${id}`)));
  return toBase64Url(mac);
}

// --- Salted labels: an origin an app can prove is its own (AUI-917)
//
// A salted copy's label used to hash the app's id, the page's origin and the app's key in one step, so only someone
// who knew the page could check it, and proving to an outside service which app runs on an origin would name the host.
// It is now split in two (salted labels from before open nowhere):
//   chain = chainOf(parent, key)        base64url SHA-256 of ["appos:chain", parent origin, the app's key]
//   label = labelInChain(id, chain)     base32 SHA-256 of ["appos:chained", chain, id], all 52 characters
// The app learns (chain, id). Anyone can recompute labelInChain(id, chain) and compare it with the app's origin as the
// browser reports it (provesOrigin), which proves the code there is id's: the sandbox serves only code signed as id on
// it. The chain names neither the page nor how deep the app is nested without the key. An app nested in another app
// has that app's origin as its parent, so the chain composes.
//
// The key is copyKey(salt, id), one per app: the salt never reaches an app's origin, and no app can work out another
// app's chain. The JSON starts with "[\"appos:chained\"", so a salted label never equals a label of another kind.

const CHAIN_RE = /^[A-Za-z0-9_-]{43}$/;

/** A chain (chainOf): 43 base64url characters. */
export const isChain = (v: unknown): v is string => typeof v === "string" && CHAIN_RE.test(v);

/** The chain of an app's copy in the page `parent` (its origin), from the app's key there (copyKey). */
export async function chainOf(parent: string, key: string): Promise<string> {
  return toBase64Url(await sha256(new TextEncoder().encode(JSON.stringify(["appos:chain", parent, key]))));
}

/** The origin label of the signed app `id` on the chain `chain` (chainOf). */
export async function labelInChain(id: string, chain: string): Promise<string> {
  if (!parseDid(id)) throw new Error(`Not a supported DID: ${id}`);
  if (!isChain(chain)) throw new Error("Not a chain.");
  return base32(await sha256(new TextEncoder().encode(JSON.stringify(["appos:chained", chain, id])))).slice(0, LABEL_CHARS);
}

/**
 * The label of an app's own DBCR relay (workers/relay): `https://<label>.relay.auiusercontent.com`. Lowercase base32 of
 * SHA-256 of "appos:relay\n" and the DID, all 52 characters, as every label is.
 */
export async function relayLabel(id: string): Promise<string> {
  if (!parseDid(id)) throw new Error(`Not a supported DID: ${id}`);
  return base32(await sha256(new TextEncoder().encode(`appos:relay\n${id}`))).slice(0, LABEL_CHARS);
}

/** An app's relays are `<relayLabel(did)>.<RELAY_SUFFIX>`. */
export const RELAY_SUFFIX = "relay.auiusercontent.com";

/** The type of the DID document's service entry that lists an app's sign-in providers (relayServiceOf). */
export const SIGN_IN_SERVICE_TYPE = "AppOSSignIn";

/**
 * The sign-in providers an app's DID document lists in its service entry `{ "type": "AppOSSignIn", "serviceEndpoint":
 * ["https://<provider origin>", …] }` (SIGN_IN_SERVICE_TYPE): the origins its relay takes `authorize` on (workers/relay).
 * Bare https origins only.
 */
export function relayProviders(serviceEndpoint: unknown): string[] {
  const ends = Array.isArray(serviceEndpoint) ? serviceEndpoint : [serviceEndpoint];
  return ends.flatMap((u: unknown) => {
    const p = typeof u === "string" ? URL.parse(u) : null;
    return p?.protocol === "https:" && (u === p.origin || u === `${p.origin}/`) ? [p.origin] : [];
  });
}

/** The SIGN_IN_SERVICE_TYPE service entry of `did`'s own DID document, or undefined. */
export function relayServiceOf(doc: unknown, did?: string): { serviceEndpoint?: unknown } | undefined {
  const d = doc as { id?: unknown; service?: unknown } | null;
  if (!d || typeof d !== "object" || (did !== undefined && d.id !== did) || !Array.isArray(d.service)) return undefined;
  for (const e of d.service as { type?: unknown; serviceEndpoint?: unknown }[]) {
    const types = Array.isArray(e?.type) ? e.type : [e?.type];
    if (types.includes(SIGN_IN_SERVICE_TYPE)) return e;
  }
  return undefined;
}

/** The sign-in providers `did`'s own document lists in its SIGN_IN_SERVICE_TYPE entry; [] for none, or another DID's document. */
export function signInProviders(doc: unknown, did: string): string[] {
  return relayProviders(relayServiceOf(doc, did)?.serviceEndpoint);
}

/**
 * Whether an app's relay may send the person to `authorize`, the app's document listing `providers` (signInProviders).
 * Fails closed: an app whose document lists none (no entry, a misnamed one, a did:key) signs in with no provider.
 */
export const signInAllowed = (providers: readonly string[], authorize: URL): boolean => providers.includes(authorize.origin);

/** What an app on a salted origin shows to prove which app it is. */
export interface OriginProof {
  did: string;
  chain: string;
}

/**
 * Whether `origin` (as the browser reported it: a message's event.origin) is the app `proof.did`'s, by its chain: the
 * origin must be exactly one of the sandbox templates (`{key}` for the label) with labelInChain(did, chain) as the
 * label. False for anything else, never a throw.
 */
export async function provesOrigin(origin: string, proof: unknown, sandboxes: string[]): Promise<boolean> {
  const p = proof as Partial<OriginProof> | null;
  if (!p || typeof p !== "object" || typeof p.did !== "string" || !isChain(p.chain)) return false;
  const label = await labelInChain(p.did, p.chain).catch(() => undefined);
  if (!label) return false;
  return sandboxes.some((t) => {
    try {
      return t.includes("{key}") && new URL(t.replace("{key}", label)).origin === origin;
    } catch {
      return false;
    }
  });
}

/**
 * The identity of an unsigned .wbn served at `raw` (@assistant-ui/appos-host embeds): its
 * URL without query or fragment. Only https, or http on localhost, *.localhost or 127.0.0.1 for dev (the sandbox's
 * LOCAL_HTTP_HOSTS, and an app's own origin in a local sandbox); its origin label is labelForUrl of it. Undefined if
 * not allowed.
 */
export function bundleUrlId(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 2048) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  // A *.localhost name is loopback too (RFC 6761; every engine resolves it there): an app's own origin in a local
  // sandbox, where an app that hosts apps serves their bundles.
  const local = u.hostname === "localhost" || u.hostname.endsWith(".localhost") || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return undefined;
  if (u.username || u.password) return undefined;
  return `${u.origin}${u.pathname}`;
}

/**
 * appOS's own hosts: app origins, the dashboard and its account's
 * workers.dev names. Nothing fetches these on an app's behalf.
 */
export function isPlatformHost(host: string): boolean {
  return /(^|\.)(auiusercontent\.com|assistant-ui\.workers\.dev)$/.test(host);
}

// --- DID documents

/**
 * The keys a DID document lets sign bundles. A did:web's: Ed25519 keys in
 * assertionMethod, each embedded or a "<did>#fragment" reference into this
 * document's verificationMethod, with controller === the DID. Keys
 * elsewhere (authentication, other documents) don't count. Other key types (P-256,
 * secp256k1) are skipped. A did:plc's (plc.directory writes no assertionMethod):
 * the one Ed25519 verificationMethod "<did>#appos" with controller === the DID;
 * every other key, the secp256k1 atproto key among them, is skipped.
 */
export function keysFromDidDocument(doc: unknown, did: string): string[] {
  type Method = { id?: unknown; controller?: unknown; publicKeyMultibase?: unknown; publicKeyJwk?: unknown };
  const d = doc as { id?: unknown; verificationMethod?: unknown; assertionMethod?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did) return [];
  const methods = Array.isArray(d.verificationMethod) ? (d.verificationMethod as Method[]).filter((m) => m && typeof m === "object") : [];
  const keyOf = (m: Method) => parseMultikey(m.publicKeyMultibase) ?? parseJwk(m.publicKeyJwk);
  if (PLC.test(did)) {
    const appos = methods.filter((m) => m.id === `${did}#appos`);
    const key = appos.length === 1 && appos[0].controller === did ? keyOf(appos[0]) : undefined;
    return key?.type === "ed25519" ? [formatKey(key)] : [];
  }
  if (!Array.isArray(d.assertionMethod)) return [];
  const local = new Map<string, Method>();
  for (const m of methods) if (typeof m.id === "string") local.set(m.id, m);
  const keys: string[] = [];
  for (const entry of d.assertionMethod as unknown[]) {
    const m =
      typeof entry === "string"
        ? entry.startsWith(`${did}#`)
          ? local.get(entry)
          : undefined
        : (entry as Method | null);
    if (!m || typeof m !== "object" || m.controller !== did) continue;
    if (typeof m.id !== "string" || !m.id.startsWith(`${did}#`)) continue;
    const key = keyOf(m);
    if (key) keys.push(formatKey(key));
  }
  return [...new Set(keys)].slice(0, 16);
}

/**
 * The update feeds (updates.json URLs) a DID document names in a service
 * entry `{ "type": "AppOSUpdates", "serviceEndpoint": "https://…" }`. Only
 * string https endpoints count; at most four.
 */
export function updateFeedsFromDidDocument(doc: unknown, did: string): string[] {
  const d = doc as { id?: unknown; service?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did || !Array.isArray(d.service)) return [];
  const out: string[] = [];
  for (const s of d.service as unknown[]) {
    const e = s as { type?: unknown; serviceEndpoint?: unknown } | null;
    const types = Array.isArray(e?.type) ? e.type : [e?.type];
    if (!types.includes("AppOSUpdates")) continue;
    if (typeof e?.serviceEndpoint === "string" && e.serviceEndpoint.startsWith("https://")) out.push(e.serviceEndpoint);
  }
  return [...new Set(out)].slice(0, 4);
}

/**
 * The build floor a DID document sets on every copy of its app: the highest `minimumBuild` on its AppOSUpdates entries
 * (`{ "type": "AppOSUpdates", "serviceEndpoint": "…/updates.json", "minimumBuild": 50 }`), or undefined. A copy runs no
 * build below it (workers/sandbox/src/boot.ts): the publisher's way to stop a bad build everywhere, the ones already
 * running too. Only `did`'s own document counts.
 */
export function buildFloorFromDidDocument(doc: unknown, did: string): number | undefined {
  const d = doc as { id?: unknown; service?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did || !Array.isArray(d.service)) return undefined;
  let floor: number | undefined;
  for (const s of d.service as unknown[]) {
    const e = s as { type?: unknown; minimumBuild?: unknown } | null;
    const types = Array.isArray(e?.type) ? e.type : [e?.type];
    const min = types.includes("AppOSUpdates") ? parseBuild(e?.minimumBuild) : undefined;
    if (min !== undefined && min > (floor ?? 0)) floor = min;
  }
  return floor;
}

interface PublisherKeys {
  keys: string[];
  /** False when the publisher could not be asked (offline, down). */
  reached: boolean;
  /** The document's build floor (buildFloorFromDidDocument), from the same read. */
  floor?: number;
  /** The document's update feeds (updateFeedsFromDidDocument), from the same read. */
  feeds?: string[];
}

/**
 * Which keys may sign for this DID right now. A did:key needs no network: the DID is the key. A did:web or did:plc
 * document is read for a `/__appos/did?id=<did>` request: by default straight from the publisher, in the browser
 * (did-fetch.ts browserDidFetch), so no server of appOS's learns which app runs; the cloud passes its own.
 */
export async function allowedKeys(identity: AppIdentity, fetcher: (url: string) => Promise<Response> = browserDidFetch): Promise<PublisherKeys> {
  if (identity.method === "key") return { keys: [formatKey(identity.key)], reached: true };
  try {
    const res = await fetcher(`/__appos/did?id=${encodeURIComponent(identity.id)}`);
    // 5xx: the publisher could not be asked. 4xx (no document) is an answer.
    if (res.status >= 500) return { keys: [], reached: false };
    if (!res.ok) return { keys: [], reached: true };
    const doc = await res.json();
    const floor = buildFloorFromDidDocument(doc, identity.id);
    const feeds = updateFeedsFromDidDocument(doc, identity.id);
    return { keys: keysFromDidDocument(doc, identity.id), reached: true, ...(floor !== undefined ? { floor } : {}), ...(feeds.length ? { feeds } : {}) };
  } catch {
    return { keys: [], reached: false };
  }
}

// --- The decision the sandbox makes

/** What an origin remembers about the app it holds. */
export interface VerifiedIdentity {
  id: string;
  method: DidMethod;
  /** Keys that signed the stored bundle. */
  signers: string[];
  /** Keys the DID allows now. */
  keys: string[];
  /**
   * The keys this copy trusts: a did:plc's pinned at first install (and rotations since); a did:web's or did:key's,
   * the signers its document lists now, as nothing is pinned for them.
   */
  pinnedKeys: string[];
  /** A did:plc's current key list differs from the pinned one. Never for a did:web or did:key. */
  keysChanged: boolean;
  verifiedAt: number;
  /**
   * The DID document's build floor as read at verifiedAt (buildFloorFromDidDocument), when it sets one. Only a read of
   * the publisher's sets it: asTrust drops it, so a parent's Trust never carries one in.
   */
  floor?: number;
  /**
   * The update feeds the DID document lists (updateFeedsFromDidDocument) as read at verifiedAt: the first is the feed
   * every copy follows (followedFeed). Only a read of the publisher's sets them; asTrust drops them.
   */
  feeds?: string[];
}

/**
 * The feed a copy of an app follows as its stable channel: its DID document's (the publisher's say now, re-read with
 * every identity check), else the bundle's own appos.update (a did:key app, which has no document, or a document that
 * names none). `identity` must be the app's own, from a read of the publisher (the shell's, never a page's word).
 */
export function followedFeed(did: string, identity: Pick<VerifiedIdentity, "id" | "feeds"> | undefined, bundleFeed: string | undefined): string | undefined {
  return (identity?.id === did ? identity.feeds?.[0] : undefined) ?? bundleFeed;
}

/** How long a read of an app's DID holds before it is read again: an open's (sandbox-frame.ts), the sandbox's service worker's. */
export const KEYS_RECHECK_MS = 10 * 60 * 1000;

/** Only an already verified copy may run while its publisher is unreachable. A did:key is self-contained. */
const OFFLINE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
export function canOpenCached(id: string, identity: VerifiedIdentity | undefined): boolean {
  if (!identity || identity.id !== id) return false;
  if (identity.method === "key") return id.startsWith("did:key:");
  const age = Date.now() - identity.verifiedAt;
  return identity.verifiedAt > 0 && age >= 0 && age < OFFLINE_LIMIT_MS;
}

/** What a device says when an app can't open without a live publisher (code "publisher-unavailable"). */
export const PUBLISHER_REQUIRED = "Connect to the internet to verify this app with its publisher. Your app data is still here.";

/**
 * Why a bundle signed as `id` couldn't be checked (code "publisher-unavailable"), said to whoever checks it: the cloud,
 * a developer, an install. A device opening an app shows PUBLISHER_REQUIRED for the code instead.
 */
function publisherUnreachable(id: string): string {
  const url = (parseDid(id) as { url?: string } | undefined)?.url;
  return `Couldn't read ${url ? `${url}, the DID document of ${id},` : `the DID document of ${id}`} to check that its key signed this bundle.`;
}

/**
 * What a parent keeps for its copy of an app, and hands the boot page with every open, load and update
 * (workers/sandbox/src/boot.ts): the identity it last verified there (the keys it trusts, a did:plc's pinned, and when the DID was last
 * read). The boot page answers with the next one, to keep. Which builds may run in the copy, the copy's own origin
 * keeps (boot.ts checkRan): the page around it can't roll it back.
 */
export interface Trust {
  identity?: VerifiedIdentity;
  /**
   * The build that last ran in the copy. Opens no longer gate on it, but stageApp does: appos-host's copies.ts sends
   * it back as appos:stage's `current`, and the boot page stages only a newer build (boot.ts). It can go only once
   * stageApp learns the running build another way.
   */
  highest?: Release;
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

/** A Trust from a message, or undefined when the parent sent none. A check time not yet come counts as never. */
export function asTrust(raw: unknown): Trust | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { identity: i, highest } = raw as { identity?: Partial<VerifiedIdentity> | null; highest?: unknown };
  const did = typeof i?.id === "string" ? parseDid(i.id) : undefined;
  const identity: VerifiedIdentity | undefined =
    i && did && did.method === i.method && strings(i.signers) && strings(i.keys) && strings(i.pinnedKeys) && typeof i.verifiedAt === "number"
      ? {
          id: did.id,
          method: did.method,
          signers: i.signers,
          keys: i.keys,
          pinnedKeys: i.pinnedKeys,
          // A did:web stored from before AUI-942, when its keys were pinned too, has no changed keys to note.
          keysChanged: i.keysChanged === true && did.method === "plc",
          verifiedAt: i.verifiedAt >= 0 && i.verifiedAt <= Date.now() ? i.verifiedAt : 0,
        }
      : undefined;
  return {
    ...(identity ? { identity } : {}),
    ...(highest && typeof highest === "object" ? { highest: asRelease(highest as Release) } : {}),
  };
}

export class IdentityError extends Error {
  code = "identity";
}

/** Missing publisher keys are different from a publisher confirming that the signer is no longer listed. */
export class PublisherUnavailableError extends Error {
  readonly code = "publisher-unavailable";
  constructor(id: string) {
    super(publisherUnreachable(id));
  }
}

/** A did:plc's signer is listed by its document but not trusted from before: needs a takeover. */
export class KeysChangedError extends IdentityError {
  override code = "keys-changed";
}

function sameSet(a: string[], b: string[]) {
  return a.length === b.length && a.every((k) => b.includes(k));
}

/**
 * Decides whether `signers` may run as the DID `id`. The caller has checked that `id` runs on its origin.
 * `previous` is what the origin stored last time, for a did:plc's pins (a did:web or did:key has none). A publisher
 * that can't be reached throws PublisherUnavailableError: only an already verified copy reopens without it
 * (canOpenCached).
 */
export async function checkIdentity(
  id: string,
  signers: string[],
  {
    previous,
    fetcher,
    takeover = false,
    now = Date.now(),
  }: {
    previous?: VerifiedIdentity;
    /** The user chose to replace the app (its data is erased): accept new keys. */
    takeover?: boolean;
    fetcher?: (url: string) => Promise<Response>;
    now?: number;
  } = {},
): Promise<VerifiedIdentity> {
  const did = parseDid(id);
  if (!did) throw new IdentityError(`"${id}" is not a supported DID (did:key, did:web or did:plc).`);
  // Only a did:plc keeps pins. A did:web trusts what its document lists now; a did:key's one key never changes.
  const prev = previous?.id === id && did.method === "plc" ? previous : undefined;

  const found = await allowedKeys(did, fetcher);
  // An outage, not a removed key: nothing is decided without the publisher.
  if (!found.reached) throw new PublisherUnavailableError(id);
  const { keys, floor, feeds } = found;
  if (!signers.some((s) => keys.includes(s))) {
    throw new IdentityError(
      did.method === "key"
        ? `This bundle is not signed by the key its DID (${id}) names.`
        : keys.length === 0
          ? did.method === "plc"
            ? `${id}'s document (${did.url}) has no Ed25519 key at #appos, so nothing may sign it. ` +
              "Its publisher adds one with a PLC operation that sets verificationMethods.appos to the signing key's did:key."
            : `${id} lists no Ed25519 keys in ${did.url}, so nothing may sign it.`
          : `${id} does not list the key that signed this bundle (${signers.join(", ")}).`,
    );
  }
  const inDoc = signers.filter((s) => keys.includes(s));
  let pinnedKeys = inDoc;
  let keysChanged = false;
  if (prev) {
    const pinnedSigner = inDoc.some((s) => prev.pinnedKeys.includes(s));
    const endorsed = signers.some((s) => prev.pinnedKeys.includes(s));
    if (!pinnedSigner && !endorsed && !takeover) {
      throw new KeysChangedError(
        `${id} is now signed by a key this device hasn't seen (${inDoc.join(", ")}), and no key it trusted endorsed it. ` +
          "If you trust the publisher, replace the app: its data on this device will be erased.",
      );
    }
    // Keep pinned keys the document still lists; add the new signer.
    pinnedKeys = [...new Set([...prev.pinnedKeys.filter((k) => keys.includes(k)), ...inDoc])];
    // A takeover starts over with only the new keys.
    if (!pinnedSigner && !endorsed) pinnedKeys = inDoc;
    // Signed by a key that wasn't pinned (endorsed rotation or takeover).
    keysChanged = !pinnedSigner || (prev.keysChanged && sameSet(prev.pinnedKeys, pinnedKeys));
  }
  return {
    id,
    method: did.method,
    signers,
    keys,
    pinnedKeys,
    keysChanged,
    verifiedAt: now,
    ...(floor !== undefined ? { floor } : {}),
    ...(feeds ? { feeds } : {}),
  };
}

