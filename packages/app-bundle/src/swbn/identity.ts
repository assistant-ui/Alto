// App identity. Every app is its own DID, named in the signed bundle's
// manifest (alto.did). This file says which DIDs are valid, which origin label each
// one runs on, and which keys may sign for it.
//
// DIDs (canonical forms only; anything else is refused before hashing)
//   did:key:z82L…               a P-384 key (multicodec 0x1201, compressed,
//                               base58btc): every new did:key.
//   did:key:z6Mk…               an Ed25519 key (multicodec 0xed01): made
//                               before Dec 19, 2026, still read and verified.
//                               Needs no network: only that key may sign.
//                               Apps made on this device and anonymous apps.
//   did:web:<host>[:<path>…]    keys from https://<host>/.well-known/did.json
//                               (no path) or https://<host>/<path…>/did.json.
//                               Lowercase public host, no port, no special-use
//                               names; %XX in paths uppercase and only where
//                               needed; no query or fragment.
//   did:plc:<24 base32>         keys from https://plc.directory/<did>.
//   The keys allowed to sign a did:web are the P-384 or Ed25519 keys in the DID
//   document's assertionMethod: embedded, or a "<did>#fragment" into this
//   same document's verificationMethod, with controller === the DID. Nothing
//   is fetched to dereference a key. plc.directory writes no assertionMethod:
//   a did:plc's key is the P-384 or Ed25519 "<did>#alto" in verificationMethod (or
//   "<did>#appos", its name before the Alto rename), with controller === the
//   DID (only rotation keys can change it).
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
//   about 2^65 hashes. Copies on those labels open nowhere: apps start fresh.
//
// Keys over time
//   Every bundle must be signed by a key the DID lists now, and nothing
//   else is remembered about keys (AUI-942; Simon, Dec 14 2026: "if you want
//   key pinning, do did:key, otherwise do did:web"). A did:key is its one
//   key. A did:web is its domain, as a website is, and a did:plc is its PLC
//   log: a key their document lists now signs for them, so a publisher who
//   changes the key changes it on every device, with the app's data kept.
//   Identities stored before carry pinnedKeys and keysChanged; asTrust drops
//   them. A person's pin (workers/dashboard/src/apps/install/app-source.ts) is the shell's choice of
//   which builds it installs: it only narrows, and no origin hears of it.
import {
  base32,
  compressP384,
  fromBase64,
  formatKey,
  parseJwk,
  parseKey,
  parseMultikey,
  toBase64Url,
  toMultikey,
  verifySignature,
  type PublicKey,
} from "./keys.ts";
import { browserDidFetch } from "./did-fetch.ts";
import { sha256 } from "./digest.ts";
import { isUpdatesEntry } from "./platform-key.ts";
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

/** The did:key for a public key (P-384 compressed 49B, uncompressed 97B, or PublicKey). */
export function didKeyFor(input: Uint8Array | PublicKey): string {
  const key: PublicKey =
    input instanceof Uint8Array
      ? input.length === 97
        ? { type: "p384", raw: compressP384(input) }
        : input.length === 49
          ? { type: "p384", raw: input }
          : { type: "ed25519", raw: input }
      : input;
  return `did:key:${toMultikey(key)}`;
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

/** Parses a DID this sandbox can run, or returns undefined. A did:key is a P-384 or an Ed25519 key. */
export function parseDid(id: unknown): AppIdentity | undefined {
  if (typeof id !== "string" || id.length > 2048) return undefined;
  if (id.startsWith("did:key:")) {
    // New did:keys are P-384 (signing.ts, the CLI's keygen). Ed25519 ones (z6Mk…) are still read and verified: a
    // did:key is its key and can't rotate, so refusing them would strand the apps already made with one (Riff,
    // Indexical, PR Summaries, the Board before its did:web, every app made on a device before Dec 19, 2026) and
    // their data. Parsing goes through parseMultikey, which yields only these two types.
    const key = parseMultikey(id.slice("did:key:".length));
    if (!key || didKeyFor(key) !== id) return undefined;
    return { method: "key", id, key };
  }
  if (id.startsWith("did:web:")) return parseDidWeb(id);
  if (PLC.test(id)) return { method: "plc", id, url: `https://plc.directory/${id}` };
  return undefined;
}

/** Characters of base32 in every label (own, a copy's): all 256 bits of SHA-256, under DNS's 63 per label. */
export const LABEL_CHARS = 52;

/** The origin label a DID runs on. */
export async function labelForId(id: string): Promise<string> {
  if (!parseDid(id)) throw new Error(`Not a supported DID: ${id}`);
  return base32(await sha256(new TextEncoder().encode(id))).slice(0, LABEL_CHARS);
}

/**
 * The own label of an app served from a URL (workers/dashboard/src/lib/remote.ts), as labelForId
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
 * no origin's since AUI-856, the name the sandbox checks a bundle's signatures and Alto keys an app by.
 */
export async function labelIn(id: string, parent?: string): Promise<string> {
  const own = await (id.startsWith("did:") ? labelForId(id) : labelForUrl(id));
  if (parent === undefined) return own;
  return base32(await sha256(new TextEncoder().encode(JSON.stringify([id, parent])))).slice(0, LABEL_CHARS);
}

/**
 * Whether a copy of `id` takes its page's salt (labelInSalted): only a signed app's, named by its DID. An app from a URL
 * or an unsigned bundle runs on labelIn(its URL, the page) even where the page brings a salt. The one rule for the
 * sandbox (boot.ts), Alto (origins.ts) and @alto-os/shell (copies.ts).
 */
export const takesSalt = (id: string): boolean => id.startsWith("did:");

/**
 * The origin label of an app whose page brings a secret salt (Alto's per-install salt, workers/dashboard/src/lib/origins.ts; any site's
 * `salt`, @alto-os/shell): labelInChain on the chain from the page's origin and the app's key from that salt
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
  return keyWith(salt, id, LABELS.copyKey);
}

async function keyWith(salt: string, id: string, tag: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${tag}\n${id}`)));
  return toBase64Url(mac);
}

// --- Salted labels: an origin an app can prove is its own (AUI-917)
//
// A salted copy's label used to hash the app's id, the page's origin and the app's key in one step, so only someone
// who knew the page could check it, and proving to an outside service which app runs on an origin would name the host.
// It is now split in two (salted labels from before open nowhere):
//   chain = chainOf(parent, key)        base64url SHA-256 of ["apps:chain", parent origin, the app's key]
//   label = labelInChain(id, chain)     base32 SHA-256 of ["apps:chained", chain, id], all 52 characters
// The app learns (chain, id). Anyone can recompute labelInChain(id, chain) and compare it with the app's origin as the
// browser reports it (provesOrigin), which proves the code there is id's: the sandbox serves only code signed as id on
// it. The chain names neither the page nor how deep the app is nested without the key. An app nested in another app
// has that app's origin as its parent, so the chain composes.
//
// The key is copyKey(salt, id), one per app: the salt never reaches an app's origin, and no app can work out another
// app's chain. The JSON starts with "[\"apps:chained\"", so a salted label never equals a label of another kind.
//
// The tags were "appos:copy-key", "appos:chain" and "appos:chained" until the Alto rename moved every salted copy
// (AUI-1105): "apps:" names no product, so they never change again. A copy on its legacy label still opens and proves
// itself (legacyLabelInChain) while Alto carries it to its new origin (origins.ts relabel, carry.ts); pages on
// @alto-os/host 0.0.4 or older still make legacy labels. Remove the legacy tags after Mar 15, 2027.
const LABELS = { copyKey: "apps:copy-key", chain: "apps:chain", chained: "apps:chained" } as const;
const LEGACY_LABELS = { copyKey: "appos:copy-key", chain: "appos:chain", chained: "appos:chained" } as const;

/** A salt (32 random bytes), copy key (copyKey), or chain (chainOf): 43 base64url characters. */
export const SALT_RE = /^[A-Za-z0-9_-]{43}$/;

/** A chain (chainOf): 43 base64url characters. */
export const isChain = (v: unknown): v is string => typeof v === "string" && SALT_RE.test(v);

/** The chain of an app's copy in the page `parent` (its origin), from the app's key there (copyKey). */
export async function chainOf(parent: string, key: string): Promise<string> {
  return chainWith(parent, key, LABELS.chain);
}

/** The origin label of the signed app `id` on the chain `chain` (chainOf). */
export async function labelInChain(id: string, chain: string): Promise<string> {
  return labelWith(id, chain, LABELS.chained);
}

async function chainWith(parent: string, key: string, tag: string): Promise<string> {
  return toBase64Url(await sha256(new TextEncoder().encode(JSON.stringify([tag, parent, key]))));
}

async function labelWith(id: string, chain: string, tag: string): Promise<string> {
  if (!parseDid(id)) throw new Error(`Not a supported DID: ${id}`);
  if (!isChain(chain)) throw new Error("Not a chain.");
  return base32(await sha256(new TextEncoder().encode(JSON.stringify([tag, chain, id])))).slice(0, LABEL_CHARS);
}

/** copyKey, chainOf and labelInChain under the tags from before AUI-1105: a copy that hasn't moved yet. */
export const legacyCopyKey = (salt: string, id: string) => keyWith(salt, id, LEGACY_LABELS.copyKey);
export const legacyChainOf = (parent: string, key: string) => chainWith(parent, key, LEGACY_LABELS.chain);
export const legacyLabelInChain = (id: string, chain: string) => labelWith(id, chain, LEGACY_LABELS.chained);
/** labelInSalted under the legacy tags. */
export async function legacyLabelInSalted(id: string, parent: string, salt: string): Promise<string> {
  return legacyLabelInChain(id, await legacyChainOf(parent, await legacyCopyKey(salt, id)));
}
/** Whether `label` is `id`'s on `chain`, by either set of tags. */
export async function labelOnChain(label: string, id: string, chain: string): Promise<boolean> {
  return (await labelInChain(id, chain).catch(() => "")) === label || (await legacyLabelInChain(id, chain).catch(() => "")) === label;
}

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
  const labels = [await labelInChain(p.did, p.chain).catch(() => undefined), await legacyLabelInChain(p.did, p.chain).catch(() => undefined)].filter((l): l is string => !!l);
  if (!labels.length) return false;
  return sandboxes.some((t) => {
    try {
      return t.includes("{key}") && labels.some((label) => new URL(t.replace("{key}", label)).origin === origin);
    } catch {
      return false;
    }
  });
}

/**
 * The identity of an unsigned .wbn served at `raw` (@alto-os/shell embeds): its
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
 * Alto's own hosts: app origins, the dashboard at each of its addresses, its account's workers.dev names, the names
 * people publish under, and where people sign in. Nothing fetches these on an app's behalf.
 */
export function isPlatformHost(host: string): boolean {
  return /(^|\.)(auiusercontent\.com|assistant-ui\.workers\.dev|alto-os\.com|alto\.town|accounts\.assistant-ui\.com)$/.test(host);
}

// --- DID documents

/**
 * The keys a DID document lets sign bundles. A did:web's: P-384 or Ed25519 keys in
 * assertionMethod, each embedded or a "<did>#fragment" reference into this
 * document's verificationMethod, with controller === the DID. Keys
 * elsewhere (authentication, other documents) don't count. Other key types (P-256,
 * secp256k1) are skipped. A did:plc's (plc.directory writes no assertionMethod):
 * the P-384 or Ed25519 verificationMethod "<did>#alto", and "<did>#appos" (its name before
 * the Alto rename), each when it is the only one with its id and its controller
 * is the DID; every other key, the secp256k1 atproto key among them, is skipped.
 */
/** A did:plc's signing key's id fragments: "alto", and "appos" from before the Alto rename (a publisher's PLC log may still set only that). */
const PLC_KEY_FRAGMENTS = ["alto", "appos"];

export function keysFromDidDocument(doc: unknown, did: string): string[] {
  type Method = { id?: unknown; controller?: unknown; publicKeyMultibase?: unknown; publicKeyJwk?: unknown };
  const d = doc as { id?: unknown; verificationMethod?: unknown; assertionMethod?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did) return [];
  const methods = Array.isArray(d.verificationMethod) ? (d.verificationMethod as Method[]).filter((m) => m && typeof m === "object") : [];
  const keyOf = (m: Method) => parseMultikey(m.publicKeyMultibase) ?? parseJwk(m.publicKeyJwk);
  if (PLC.test(did)) {
    const keys: string[] = [];
    for (const fragment of PLC_KEY_FRAGMENTS) {
      const named = methods.filter((m) => m.id === `${did}#${fragment}`);
      const key = named.length === 1 && named[0].controller === did ? keyOf(named[0]) : undefined;
      if (key) keys.push(formatKey(key));
    }
    return [...new Set(keys)];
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
 * entry `{ "type": "AltoUpdates", "serviceEndpoint": "https://…" }` (or "AppOSUpdates", a document from before the rename: platform-key.ts isUpdatesEntry). Only
 * string https endpoints count; at most four.
 */
export function updateFeedsFromDidDocument(doc: unknown, did: string): string[] {
  const d = doc as { id?: unknown; service?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did || !Array.isArray(d.service)) return [];
  const out: string[] = [];
  for (const s of d.service as unknown[]) {
    const e = s as { type?: unknown; serviceEndpoint?: unknown } | null;
    if (!isUpdatesEntry(e?.type)) continue;
    if (typeof e?.serviceEndpoint === "string" && e.serviceEndpoint.startsWith("https://")) out.push(e.serviceEndpoint);
  }
  return [...new Set(out)].slice(0, 4);
}

/**
 * The build floor a DID document sets on every copy of its app: the highest `minimumBuild` on its updates entries
 * (`{ "type": "AltoUpdates", "serviceEndpoint": "…/updates.json", "minimumBuild": 50 }`), or undefined. A copy runs no
 * build below it (workers/sandbox/src/boot.ts): the publisher's way to stop a bad build everywhere, the ones already
 * running too. Only `did`'s own document counts.
 */
export function buildFloorFromDidDocument(doc: unknown, did: string): number | undefined {
  const d = doc as { id?: unknown; service?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did || !Array.isArray(d.service)) return undefined;
  let floor: number | undefined;
  for (const s of d.service as unknown[]) {
    const e = s as { type?: unknown; minimumBuild?: unknown } | null;
    const min = isUpdatesEntry(e?.type) ? parseBuild(e?.minimumBuild) : undefined;
    if (min !== undefined && min > (floor ?? 0)) floor = min;
  }
  return floor;
}

type PublisherKeys =
  | {
      reached: true;
      keys: string[];
      /** The document's build floor (buildFloorFromDidDocument), from the same read. */
      floor?: number;
      /** The document's update feeds (updateFeedsFromDidDocument), from the same read. */
      feeds?: string[];
    }
  /** The publisher could not be asked (offline, down). `why`: for a log, an HTTP status or an error's name, never the DID or its address. */
  | { reached: false; keys: []; why: string; floor?: undefined; feeds?: undefined };

/**
 * Which keys may sign for this DID right now. A did:key needs no network: the DID is the key. A did:web or did:plc
 * document is read for a `/__alto/did?id=<did>` request: by default straight from the publisher, in the browser
 * (did-fetch.ts browserDidFetch), so no server of Alto's learns which app runs; the cloud passes its own.
 */
export async function allowedKeys(identity: AppIdentity, fetcher: (url: string) => Promise<Response> = browserDidFetch): Promise<PublisherKeys> {
  if (identity.method === "key") return { keys: [formatKey(identity.key)], reached: true };
  try {
    const res = await fetcher(`/__alto/did?id=${encodeURIComponent(identity.id)}`);
    // 5xx: the publisher could not be asked. 4xx (no document) is an answer.
    if (res.status >= 500) return { keys: [], reached: false, why: ((await res.json().catch(() => null)) as { why?: string } | null)?.why ?? `status ${res.status}` };
    if (!res.ok) return { keys: [], reached: true };
    const doc = await res.json();
    const floor = buildFloorFromDidDocument(doc, identity.id);
    const feeds = updateFeedsFromDidDocument(doc, identity.id);
    return { keys: keysFromDidDocument(doc, identity.id), reached: true, ...(floor !== undefined ? { floor } : {}), ...(feeds.length ? { feeds } : {}) };
  } catch (e) {
    return { keys: [], reached: false, why: e instanceof Error ? e.name : "failed" };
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
 * every identity check), else the bundle's own alto.update (a did:key app, which has no document, or a document that
 * names none). `identity` must be the app's own, from a read of the publisher (the shell's, never a page's word).
 */
export function followedFeed(did: string, identity: Pick<VerifiedIdentity, "id" | "feeds"> | undefined, bundleFeed: string | undefined): string | undefined {
  return (identity?.id === did ? identity.feeds?.[0] : undefined) ?? bundleFeed;
}

/** How long a read of an app's DID holds before it is read again: an open's (sandbox-frame.ts), the sandbox's service worker's. */
export const KEYS_RECHECK_MS = 10 * 60 * 1000;

/** Only an already verified copy may run while its publisher is unreachable. A did:key is self-contained. */
const OFFLINE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
export function canOpenCached(id: string, identity: Pick<VerifiedIdentity, "id" | "method" | "verifiedAt"> | undefined): boolean {
  if (!identity || identity.id !== id) return false;
  if (identity.method === "key") return id.startsWith("did:key:");
  const age = Date.now() - identity.verifiedAt;
  return identity.verifiedAt > 0 && age >= 0 && age < OFFLINE_LIMIT_MS;
}

/** What a device says when an app can't open without a live publisher (code "publisher-unavailable"). */
export const PUBLISHER_REQUIRED = "Connect to the internet to verify this app with its publisher. Your app data is still here.";
/** The same, online: the publisher is down or refuses browsers, and the person can only wait. */
export const PUBLISHER_UNREACHED = "Couldn't reach this app's publisher to verify it. Try again later. Your app data is still here.";

/**
 * Why a bundle signed as `id` couldn't be checked (code "publisher-unavailable"), said to whoever checks it: the cloud,
 * a developer, an install. A device opening an app shows PUBLISHER_REQUIRED or PUBLISHER_UNREACHED for the code instead.
 */
function publisherUnreachable(id: string): string {
  const url = (parseDid(id) as { url?: string } | undefined)?.url;
  return `Couldn't read ${url ? `${url}, the DID document of ${id},` : `the DID document of ${id}`} to check that its key signed this bundle.`;
}

/**
 * What a parent keeps for its copy of an app, and hands the boot page with every open, load and update
 * (workers/sandbox/src/boot.ts): the identity it last verified there (the DID's keys, and when it was last read). The boot page answers with the next one, to keep. Which builds may run in the copy, the copy's own origin
 * keeps (boot.ts checkRan): the page around it can't roll it back.
 */
export interface Trust {
  identity?: VerifiedIdentity;
  /**
   * The build that last ran in the copy. Opens no longer gate on it, but stageApp does: @alto-os/shell's copies.ts sends
   * it back as alto:stage's `current`, and the boot page stages only a newer build (boot.ts). It can go only once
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
    i && did && did.method === i.method && strings(i.signers) && strings(i.keys) && typeof i.verifiedAt === "number"
      ? {
          id: did.id,
          method: did.method,
          signers: i.signers,
          keys: i.keys,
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
  /** `why`: allowedKeys', for a log. */
  constructor(id: string, why?: string) {
    super(publisherUnreachable(id), { cause: why });
  }
}

/**
 * Decides whether `signers` may run as the DID `id`: a signer must be among the keys the DID lists now. The caller has
 * checked that `id` runs on its origin. A publisher that can't be reached throws PublisherUnavailableError: only an
 * already verified copy reopens without it (canOpenCached).
 */
export async function checkIdentity(
  id: string,
  signers: string[],
  { fetcher, now = Date.now() }: { fetcher?: (url: string) => Promise<Response>; now?: number } = {},
): Promise<VerifiedIdentity> {
  const did = parseDid(id);
  if (!did) throw new IdentityError(`"${id}" is not a supported DID (did:key, did:web or did:plc).`);
  const found = await allowedKeys(did, fetcher);
  // An outage, not a removed key: nothing is decided without the publisher.
  if (!found.reached) throw new PublisherUnavailableError(id, found.why);
  const { keys, floor, feeds } = found;
  if (!signers.some((s) => keys.includes(s))) {
    throw new IdentityError(
      did.method === "key"
        ? `This bundle is not signed by the key its DID (${id}) names.`
        : keys.length === 0
          ? did.method === "plc"
            ? `No signing key for ${id} at ${did.url}: the document is missing, names another id, or has no P-384 or Ed25519 key at #alto. ` +
              "Its publisher adds one with a PLC operation that sets verificationMethods.alto to the signing key's did:key."
            : `No signing key for ${id} at ${did.url}: the document is missing, names another id, or lists no P-384 or Ed25519 key under assertionMethod.`
          : `${id} does not list the key that signed this bundle (${signers.join(", ")}).`,
    );
  }
  return {
    id,
    method: did.method,
    signers,
    keys,
    verifiedAt: now,
    ...(floor !== undefined ? { floor } : {}),
    ...(feeds ? { feeds } : {}),
  };
}


// --- Moving an app to another DID (AUI-1063)
//
// An app's did:web document may say it moved: a service entry
//   { "id": "<old>#moved-to", "type": "AltoMovedTo", "serviceEndpoint": "<new DID>", "proof": "<base64url>" }
// and the new DID's document must name it back:
//   { "id": "<new>#moved-from", "type": "AltoMovedFrom", "serviceEndpoint": "<old DID>" }
// or list it in `alsoKnownAs`. A did:key has no document, so its move is a signed op instead (MoveOp, below), which the
// host takes when it is posted to it (workers/cloud/identity/did/did-moves.ts propose); the new document names it back the same way.
// Alto's host (workers/cloud/identity/did/did-moves.ts) commits a move once both have said so for 72 hours, and the shell follows a
// committed one (workers/dashboard/src/lib/did-moves.ts), carrying each copy's data to the new DID's origin
// (workers/sandbox/src/carry.ts). `proof`, a P-384 or Ed25519 signature by one of the old DID's assertion keys over
// moveStatement(old, new), is required (checkMove): it is the old publisher's own word for the new one, which the app's
// data and what people allowed it follow, and it lets an old copy check the move after its document is gone, against
// the keys it last verified (the sandbox trusts no page, so it never takes the host's word for it). So every install
// can finish a committed move once the old host is retired. It is no defence against whoever holds the old domain:
// they list the keys it is checked against. The 72 hours are.

/**
 * Whether an app on `did` can move: a did:web says so in its document, a did:key with an op its key signs (MoveOp). A
 * did:plc's PLC log is its own.
 */
export const canMoveFrom = (did: string): boolean => {
  const m = parseDid(did)?.method;
  return m === "web" || m === "key";
};

/**
 * Whether an app can move to `did` with the host's word: one whose document can name the old DID back. A did:key has
 * none: only a move that never leaves a device goes to one, its op countersigned by the new key (MoveOp.ack).
 */
export const canMoveTo = (did: string): boolean => {
  const m = parseDid(did)?.method;
  return m === "web" || m === "plc";
};

type ServiceEntry = { type?: unknown; serviceEndpoint?: unknown; proof?: unknown };

function servicesOf(doc: unknown, did: string, type: string): ServiceEntry[] {
  const d = doc as { id?: unknown; service?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did || !Array.isArray(d.service)) return [];
  return (d.service as unknown[]).filter((s): s is ServiceEntry => {
    const e = s as ServiceEntry | null;
    if (!e || typeof e !== "object") return false;
    return (Array.isArray(e.type) ? e.type : [e.type]).includes(type);
  });
}

const PROOF_RE = /^(?:[A-Za-z0-9_-]{86}|[A-Za-z0-9_-]{128})$/;

/** Where `did`'s document says the app moved, with its proof when it carries one; undefined for none, or for two or more. */
export function movedToFromDidDocument(doc: unknown, did: string): { to: string; proof?: string } | undefined {
  if (!canMoveFrom(did)) return undefined;
  const entries = servicesOf(doc, did, "AltoMovedTo");
  if (entries.length !== 1) return undefined;
  const { serviceEndpoint: to, proof } = entries[0];
  if (typeof to !== "string" || to === did || !canMoveTo(to)) return undefined;
  return { to, ...(typeof proof === "string" && PROOF_RE.test(proof) ? { proof } : {}) };
}

/** The DIDs `did`'s document says the app moved from: its AltoMovedFrom entries and its alsoKnownAs. */
export function movedFromDidDocument(doc: unknown, did: string): string[] {
  const named = servicesOf(doc, did, "AltoMovedFrom").map((e) => e.serviceEndpoint);
  const d = doc as { id?: unknown; alsoKnownAs?: unknown } | null;
  if (d && typeof d === "object" && d.id === did && Array.isArray(d.alsoKnownAs)) named.push(...d.alsoKnownAs);
  const out = named.flatMap((n) => (typeof n === "string" && n !== did && canMoveFrom(n) ? [n] : []));
  return [...new Set(out)].slice(0, 16);
}

/** What the old DID's key signs to move it (`proof`). */
export const moveStatement = (from: string, to: string): Uint8Array => new TextEncoder().encode(`alto-did-move\n${from}\n${to}`);

/** Whether `proof` is a signature over moveStatement(from, to) by one of `keys` (formatKey's form, as keysFromDidDocument gives). */
export async function verifyMoveProof(from: string, to: string, proof: unknown, keys: readonly string[]): Promise<boolean> {
  if (typeof proof !== "string" || !PROOF_RE.test(proof)) return false;
  const signature = fromBase64(proof);
  const data = moveStatement(from, to);
  for (const text of keys) {
    const key = parseKey(text);
    if (!key) continue;
    if (await verifySignature(key, signature, data)) return true;
  }
  return false;
}

/**
 * A did:key's move as one signed object (the gist's op, AUI-1139): `did` moves to `to` (null: a cancel of its move),
 * signed by `key`, which is `did` itself, over the JCS form (RFC 8785) of the op without `sig`; the key's own algorithm
 * (P-384 or Ed25519) decides the signature. The op proves itself, now or years from now, with no document. `at`, when
 * it was signed (ms since 1970), orders one DID's ops: the host takes a move only from an op newer than the one it holds
 * (workers/cloud/identity/did/did-moves.ts propose), so a captured older op can't redirect a move. It goes verbatim where it is
 * kept: the host's DidMoves, and the committed list.
 *
 * A move to another did:key also carries `ack`: that key's signature over the whole op (ackBytes), its word that it
 * takes the old DID's app, as a document's alsoKnownAs is a did:web's. Only an app made on a device moves so, on that
 * device alone (workers/dashboard/src/lib/device-moves.ts); the host takes no such op (did-moves.ts propose).
 */
export interface MoveOp {
  did: string;
  to: string | null;
  key: string;
  at: number;
  sig: string;
  ack?: string;
}

/** RFC 8785 for what a MoveOp holds (strings, null, integers, plain objects): keys sorted by UTF-16 code units, no whitespace. */
function jcs(v: unknown): string {
  if (v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(jcs).join(",")}]`;
  if (v && typeof v === "object") {
    const keys = Object.keys(v).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${jcs((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  throw new Error("Not JSON.");
}

/** What a MoveOp's `key` signs. */
export const moveOpBytes = (op: Omit<MoveOp, "sig">): Uint8Array => new TextEncoder().encode(jcs({ did: op.did, to: op.to, key: op.key, at: op.at }));

/** What a new did:key signs to take the move (MoveOp.ack): the op with its signature. */
const ackBytes = (op: MoveOp): Uint8Array => new TextEncoder().encode(jcs({ did: op.did, to: op.to, key: op.key, at: op.at, sig: op.sig }));

type Sign = (data: Uint8Array) => Promise<Uint8Array>;

/**
 * Signs, as of now, the op moving the did:key `did` to `to` (null cancels) with its key: a sign over bytes (P-1363 for
 * P-384). `ack`: a sign by the key of `to`, when that is a did:key.
 */
export async function signMoveOp(did: string, to: string | null, sign: Sign, ack?: Sign): Promise<MoveOp> {
  const unsigned = { did, to, key: did, at: Date.now() };
  const op: MoveOp = { ...unsigned, sig: toBase64Url(await sign(moveOpBytes(unsigned))) };
  return ack ? { ...op, ack: toBase64Url(await ack(ackBytes(op))) } : op;
}

/**
 * `raw` as a did:key's MoveOp signed by that did:key, and to a did:key, countersigned by that one (ack); or undefined.
 * Nothing but did, to, key, at, sig and, to a did:key, ack.
 */
export async function verifyMoveOp(raw: unknown): Promise<MoveOp | undefined> {
  const op = raw as Partial<MoveOp> | null;
  if (!op || typeof op !== "object" || Array.isArray(op) || Object.keys(op).some((k) => !["did", "to", "key", "at", "sig", "ack"].includes(k))) return undefined;
  const { did, to, key, at, sig, ack } = op;
  if (typeof did !== "string" || key !== did || typeof sig !== "string" || !PROOF_RE.test(sig) || !Number.isSafeInteger(at) || at! < 0) return undefined;
  if (to !== null && (typeof to !== "string" || to === did)) return undefined;
  const target = to === null ? undefined : parseDid(to);
  const taker = target?.method === "key" ? target.key : undefined;
  if (to !== null && !taker && !canMoveTo(to)) return undefined;
  if (taker ? typeof ack !== "string" || !PROOF_RE.test(ack) : ack !== undefined) return undefined;
  const signer = parseDid(did);
  if (signer?.method !== "key") return undefined;
  const ok = await verifySignature(signer.key, fromBase64(sig), moveOpBytes({ did, to, key, at: at! }));
  if (!ok) return undefined;
  const checked: MoveOp = { did, to: to ?? null, key, at: at!, sig };
  if (!taker) return checked;
  return (await verifySignature(taker, fromBase64(ack!), ackBytes(checked))) ? { ...checked, ack: ack! } : undefined;
}

/**
 * Whether the old publisher signed `from`'s move to `to`: `proof` over moveStatement by one of `keys` (a did:web's
 * AltoMovedTo), or `op`, a did:key's MoveOp naming this move. What a device or host checks before it follows a move.
 */
export async function verifyMove(from: string, to: string, signed: { proof?: unknown; op?: unknown }, keys: readonly string[]): Promise<boolean> {
  if (signed.proof !== undefined && (await verifyMoveProof(from, to, signed.proof, keys))) return true;
  const op = signed.op === undefined ? undefined : await verifyMoveOp(signed.op);
  return !!op && op.did === from && op.to === to;
}

/** A DID's document, read as allowedKeys reads it: `reached` false when the publisher couldn't be asked. */
export async function readDidDocument(id: string, fetcher: (url: string) => Promise<Response> = browserDidFetch): Promise<{ reached: boolean; doc?: unknown }> {
  try {
    const res = await fetcher(`/__alto/did?id=${encodeURIComponent(id)}`);
    if (res.status >= 500) return { reached: false };
    return res.ok ? { reached: true, doc: await res.json() } : { reached: true };
  } catch {
    return { reached: false };
  }
}

/**
 * Whether `from` and `to` point at each other now, read from both publishers: `from`'s document says it moved to `to`,
 * and `to`'s names `from` back, and `from`'s entry carries a proof that verifies against `from`'s keys as listed now.
 * Says why not, for the publisher; `unreached` when a publisher couldn't be asked (a 5xx, a timeout), which says
 * nothing about the move.
 */
export async function checkMove(
  from: string,
  to: string,
  fetcher?: (url: string) => Promise<Response>,
): Promise<{ ok: true; proof: string } | { ok: false; why: string; unreached?: true }> {
  const [old, next] = await Promise.all([readDidDocument(from, fetcher), readDidDocument(to, fetcher)]);
  if (!old.reached) return { ok: false, why: `couldn't read ${from}'s document`, unreached: true };
  if (!next.reached) return { ok: false, why: `couldn't read ${to}'s document`, unreached: true };
  if (!old.doc) return { ok: false, why: `${from} has no document` };
  if (!next.doc) return { ok: false, why: `${to} has no document` };
  const moved = movedToFromDidDocument(old.doc, from);
  if (moved?.to !== to) return { ok: false, why: `${from}'s document no longer says it moved to ${to}` };
  if (!movedFromDidDocument(next.doc, to).includes(from)) return { ok: false, why: `${to}'s document doesn't name ${from} as moved from` };
  if (!moved.proof) return { ok: false, why: `${from}'s AltoMovedTo entry carries no proof, the move signed by one of its keys` };
  if (!(await verifyMoveProof(from, to, moved.proof, keysFromDidDocument(old.doc, from)))) {
    return { ok: false, why: `the proof in ${from}'s document isn't signed by a key it lists` };
  }
  return { ok: true, proof: moved.proof };
}
