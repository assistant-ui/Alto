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
//   The keys allowed to sign are the Ed25519 and P-256 keys in the DID
//   document's assertionMethod: embedded, or a "<did>#fragment" into this
//   same document's verificationMethod, with controller === the DID. Nothing
//   is fetched to dereference a key.
//
// Origin labels (the first DNS label of the sandbox origin)
//   label = lowercase base32 (RFC 4648, no padding) of SHA-256(UTF-8 of the
//           full DID): all 52 characters (256 bits). One rule for every
//           method; origin = https://<label>.apps.auiusercontent.com.
//   The sandbox checks labelForId(bundle DID) === its own label, nothing
//   else. Labels that are not app identities must contain a hyphen (for
//   example dev-<random>), so they can never equal a hash label.
//
// Keys over time
//   The first keys that sign an app are pinned on its origin. An update must
//   be signed by a key the DID document lists now, and that key must be
//   pinned already or the update must also carry a signature from a pinned
//   key (a rotation: the old key co-signs the first bundle under the new
//   one). Otherwise it is refused as "keys changed" unless the user chooses
//   a takeover, which erases the origin's data and pins the new keys.
import {
  base32,
  formatKey,
  parseJwk,
  parseMultikey,
  sha256,
  toMultikey,
  type PublicKey,
} from "./keys.ts";
import { browserDidFetch } from "./did-fetch.ts";
import { asRelease, type Release } from "./release.ts";

export type DidMethod = "key" | "web" | "plc";

export type AppIdentity =
  | { method: "key"; id: string; key: PublicKey }
  | { method: "web"; id: string; host: string; path: string[]; url: string }
  | { method: "plc"; id: string; url: string };

const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PATH_SEGMENT = /^(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/;
/** Hosts that name private or special-use networks (RFC 6761 and friends). */
const SPECIAL_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|onion|invalid|test|alt)$/;
const PLC = /^did:plc:[a-z2-7]{24}$/;

/** True for a public hostname: 2+ lowercase DNS labels, not an IP. */
export function isPublicHostname(host: string): boolean {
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

/** Characters of base32 in an app's own label (labelForId, labelForUrl): all 256 bits of SHA-256. */
export const LABEL_CHARS = 52;
/**
 * Characters of base32 in the label of a page's copy of an app (labelIn with a parent, labelInSalted): the first 128
 * bits of SHA-256 (AUI-856). Shorter than an own label, so the two kinds never meet.
 */
export const COPY_LABEL_CHARS = 26;

/** The origin label a DID runs on. */
export async function labelForId(id: string): Promise<string> {
  if (!parseDid(id)) throw new Error(`Not a supported DID: ${id}`);
  return base32(await sha256(new TextEncoder().encode(id))).slice(0, LABEL_CHARS);
}

/**
 * The origin label of an app served from a URL (decision 17): the same
 * hash as a DID's, of its normalized URL (src/lib/remote.ts). A URL starts
 * with "https:" or "http:", a DID with "did:", so the two never collide.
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
 * anywhere: 26 characters (COPY_LABEL_CHARS) at any depth. Without a parent, its own label (labelForId, or labelForUrl):
 * no origin's since AUI-856, the name the sandbox checks a bundle's signatures and appOS keys an app by.
 */
export async function labelIn(id: string, parent?: string): Promise<string> {
  const own = await (id.startsWith("did:") ? labelForId(id) : labelForUrl(id));
  if (parent === undefined) return own;
  return base32(await sha256(new TextEncoder().encode(JSON.stringify([id, parent])))).slice(0, COPY_LABEL_CHARS);
}

/**
 * The origin label of an app whose page brings a secret salt (appOS's per-install salt, src/lib/origins.ts; any site's
 * `salt`, @assistant-ui/appos-host): labelInKeyed with the app's key from that salt (copyKey). Still bound to the page
 * around it, which the sandbox checks against the origin the browser reports; the salt only keeps the origin from naming
 * the app, or the page, to anyone without it.
 */
export async function labelInSalted(id: string, parent: string, salt: string): Promise<string> {
  return labelInKeyed(id, parent, await copyKey(salt, id));
}

/**
 * The key of one app's salted copies (AUI-874): HMAC-SHA-256 of the app's id, keyed by the page's salt, base64url (43
 * characters, like a salt). The page sends the sandbox this, never the salt: the boot page checks the origin's label
 * with it (labelInKeyed), and the app may read it there. It tells the app only how to compute its own label, which it
 * knows; neither the salt nor another app's key follows from it.
 */
export async function copyKey(salt: string, id: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`appos:copy-key\n${id}`)));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The origin label of an app's salted copy, from its key (copyKey): a hash of its id, the page's origin and the key. The
 * JSON starts with "[\"appos:keyed\"" and has four entries, so it never equals a label of another kind.
 */
export async function labelInKeyed(id: string, parent: string, key: string): Promise<string> {
  if (!id.startsWith("did:") && !/^https?:\/\//.test(id)) throw new Error(`Not an app id: ${id}`);
  return base32(await sha256(new TextEncoder().encode(JSON.stringify(["appos:keyed", id, parent, key])))).slice(0, COPY_LABEL_CHARS);
}

/**
 * The identity of an unsigned .wbn served at `raw` (@assistant-ui/appos-host embeds): its
 * URL without query or fragment. Only https, or http on localhost, 127.0.0.1 or [::1] for dev;
 * its origin label is labelForUrl of it. Undefined if not allowed.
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
  const local = u.hostname === "localhost" || u.hostname.endsWith(".localhost") || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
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
 * The keys a DID document lets sign bundles: Ed25519 and P-256 keys in
 * assertionMethod, each embedded or a "<did>#fragment" reference into this
 * document's verificationMethod, with controller === the DID. Keys
 * elsewhere (authentication, other documents) don't count. Other key types,
 * such as the secp256k1 atproto key of most did:plc accounts, are skipped.
 */
export function keysFromDidDocument(doc: unknown, did: string): string[] {
  type Method = { id?: unknown; controller?: unknown; publicKeyMultibase?: unknown; publicKeyJwk?: unknown };
  const d = doc as { id?: unknown; verificationMethod?: unknown; assertionMethod?: unknown } | null;
  if (!d || typeof d !== "object" || d.id !== did || !Array.isArray(d.assertionMethod)) return [];
  const local = new Map<string, Method>();
  for (const m of Array.isArray(d.verificationMethod) ? (d.verificationMethod as Method[]) : []) {
    if (m && typeof m === "object" && typeof m.id === "string") local.set(m.id, m);
  }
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
    const key = parseMultikey(m.publicKeyMultibase) ?? parseJwk(m.publicKeyJwk);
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

export interface PublisherKeys {
  keys: string[];
  /** Where the keys came from, e.g. the did.json URL. */
  sources: string[];
  /** False when the publisher could not be asked (offline, down). */
  reached: boolean;
}

/** Answers "which keys may sign for this DID right now?" for one method. */
export interface KeyResolver {
  resolveAllowedKeys(
    identity: AppIdentity,
    fetcher?: (url: string) => Promise<Response>,
  ): Promise<PublisherKeys>;
}

/**
 * Resolves did:web and did:plc documents for a `/__appos/did?id=<did>` request: by default straight from the publisher,
 * in the browser (did-fetch.ts browserDidFetch), so no server of appOS's learns which app runs; the cloud passes its
 * own.
 */
export const didDocumentResolver: KeyResolver = {
  async resolveAllowedKeys(identity, fetcher = browserDidFetch) {
    const source = identity.method === "key" ? identity.id : identity.url;
    try {
      const res = await fetcher(`/__appos/did?id=${encodeURIComponent(identity.id)}`);
      // 5xx: the publisher could not be asked. 4xx (no document) is an answer.
      if (res.status >= 500) return { keys: [], sources: [], reached: false };
      if (!res.ok) return { keys: [], sources: [], reached: true };
      const keys = keysFromDidDocument(await res.json(), identity.id);
      return { keys, sources: keys.length ? [source] : [], reached: true };
    } catch {
      return { keys: [], sources: [], reached: false };
    }
  },
};

/** did:key needs no network: the DID is the key. */
export const didKeyResolver: KeyResolver = {
  async resolveAllowedKeys(identity) {
    if (identity.method !== "key") return { keys: [], sources: [], reached: true };
    return { keys: [formatKey(identity.key)], sources: [], reached: true };
  },
};

export const RESOLVERS: Record<DidMethod, KeyResolver> = {
  key: didKeyResolver,
  web: didDocumentResolver,
  plc: didDocumentResolver,
};

// --- The decision the sandbox makes

/** What an origin remembers about the app it holds. */
export interface VerifiedIdentity {
  id: string;
  method: DidMethod;
  /** Keys that signed the stored bundle. */
  signers: string[];
  /** Keys the DID allows now. */
  keys: string[];
  /** The key list seen at first install. */
  pinnedKeys: string[];
  /** The current key list differs from the pinned one. */
  keysChanged: boolean;
  sources: string[];
  verifiedAt: number;
  /** Verified from the cached key list because the publisher was unreachable. */
  offline?: boolean;
  /** did:plc: the handle the document claims, unverified. */
  handle?: string;
}

/** Only an already verified copy may run while its publisher is unreachable. A did:key is self-contained. */
export const OFFLINE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
export function canOpenCached(id: string, identity: VerifiedIdentity | undefined, now = Date.now()): boolean {
  if (!identity || identity.id !== id) return false;
  if (identity.method === "key") return id.startsWith("did:key:");
  const age = now - identity.verifiedAt;
  return identity.verifiedAt > 0 && age >= 0 && age < OFFLINE_LIMIT_MS;
}

/**
 * How long a read of an app's DID holds before a kept copy is run on it again: a parent's open (sandbox-frame.ts
 * checkKeys; the service worker's RECHECK_MS too) and the cloud's stored builds (workers/cloud/worker.ts keysHold).
 */
export const KEYS_RECHECK_MS = 10 * 60 * 1000;

/** What a device says when an app can't open without a live publisher (code "publisher-unavailable"). */
export const PUBLISHER_REQUIRED = "Connect to the internet to verify this app with its publisher. Your app data is still here.";

/**
 * Why a bundle signed as `id` couldn't be checked (code "publisher-unavailable"), said to whoever checks it: the cloud,
 * a developer, an install. A device opening an app shows PUBLISHER_REQUIRED for the code instead.
 */
export function publisherUnreachable(id: string): string {
  const url = (parseDid(id) as { url?: string } | undefined)?.url;
  return `Couldn't read ${url ? `${url}, the DID document of ${id},` : `the DID document of ${id}`} to check that its key signed this bundle.`;
}

/**
 * What a parent keeps for its copy of an app, and hands the boot page with every open, load and update
 * (workers/sandbox/src/boot.ts): the identity it last verified there (the keys it pinned, and when the DID was last
 * read). The boot page answers with the next one, to keep. Which builds may run in the copy, the copy's own origin
 * keeps (boot.ts checkRan): the page around it can't roll it back.
 */
export interface Trust {
  identity?: VerifiedIdentity;
  /** The build that last ran in the copy. It gates nothing now; boot pages still answer with it for pages that keep it, and it goes in a later release. */
  highest?: Release;
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

/** A Trust from a message, or undefined when the parent sent none. A check time not yet come counts as never. */
export function asTrust(raw: unknown, now = Date.now()): Trust | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { identity: i, highest } = raw as { identity?: Partial<VerifiedIdentity> | null; highest?: unknown };
  const did = typeof i?.id === "string" ? parseDid(i.id) : undefined;
  const identity: VerifiedIdentity | undefined =
    i && did && did.method === i.method && strings(i.signers) && strings(i.keys) && strings(i.pinnedKeys) && strings(i.sources) && typeof i.verifiedAt === "number"
      ? {
          id: did.id,
          method: did.method,
          signers: i.signers,
          keys: i.keys,
          pinnedKeys: i.pinnedKeys,
          keysChanged: i.keysChanged === true,
          sources: i.sources,
          verifiedAt: i.verifiedAt >= 0 && i.verifiedAt <= now ? i.verifiedAt : 0,
          ...(i.offline === true ? { offline: true } : {}),
          ...(typeof i.handle === "string" ? { handle: i.handle } : {}),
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

/** The signer is listed by the DID but not trusted from before: needs a takeover. */
export class KeysChangedError extends IdentityError {
  override code = "keys-changed";
}

function sameSet(a: string[], b: string[]) {
  return a.length === b.length && a.every((k) => b.includes(k));
}

/**
 * Decides whether `signers` may run as the DID `id` on the origin `label`.
 * `previous` is what the origin stored last time, for pinning and offline use.
 */
export async function checkIdentity(
  id: string,
  signers: string[],
  label: string | undefined,
  {
    previous,
    fetcher,
    resolvers = RESOLVERS,
    takeover = false,
    now = Date.now(),
  }: {
    previous?: VerifiedIdentity;
    /** The user chose to replace the app (its data is erased): accept new keys. */
    takeover?: boolean;
    fetcher?: (url: string) => Promise<Response>;
    resolvers?: Partial<Record<DidMethod, KeyResolver>>;
    now?: number;
  } = {},
): Promise<VerifiedIdentity> {
  const did = parseDid(id);
  if (!did) throw new IdentityError(`"${id}" is not a supported DID (did:key, did:web or did:plc).`);
  if (!label) throw new IdentityError("This origin does not belong to any app.");
  const expected = await labelForId(id);
  if (expected !== label) {
    throw new IdentityError(`This bundle is signed as ${id}, which does not run on this origin (${label}).`);
  }
  const resolver = { ...RESOLVERS, ...resolvers }[did.method];
  if (!resolver) throw new IdentityError(`${did.method} DIDs are not supported yet.`);
  const prev = previous?.id === id ? previous : undefined;

  const found = await resolver.resolveAllowedKeys(did, fetcher);
  let { keys, sources } = found;
  let offline = false;
  if (!found.reached) {
    if (!prev) throw new PublisherUnavailableError(id);
    ({ keys, sources } = prev);
    offline = true;
  }
  if (!signers.some((s) => keys.includes(s))) {
    throw new IdentityError(
      did.method === "key"
        ? `This bundle is not signed by the key its DID (${id}) names.`
        : keys.length === 0
          ? `${id} lists no Ed25519 or P-256 keys${did.method === "web" ? ` in ${did.url}` : ""}, so nothing may sign it.`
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
    sources,
    verifiedAt: offline && prev ? prev.verifiedAt : now,
    ...(offline ? { offline } : {}),
  };
}

