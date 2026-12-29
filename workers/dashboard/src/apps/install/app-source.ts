// An app's source says where it came from and how it behaves under updates (Simon, Dec 14, AUI-964). It is a DID URL:
//   did:web:x                      follows the domain: the feed its DID document names (AltoUpdates). A did:plc is
//                                  the same.
//   did:key:z                      a did:key app: the feed in its bundle (alto.update), if it names one.
//   did:key:z?updateFeed=did:web:x pinned to a key (App info, "Pin to this key"): still the app did:web:x, on the same
//                                  origin with the same data, but this shell moves it only to builds key z signed.
//                                  The pin only narrows: x's document still decides whether a build runs at all (a
//                                  key it stops listing, its minimumBuild floor), on the copy's own origin, which is
//                                  never told of the pin. A copy that should outlive its domain's say is a fork.
//   Uploaded file                  an uploaded build with nothing to follow (a did:key bundle without alto.update):
//                                  it changes only when installed again.
// An upload is an install like any other: a did:web build uploaded is did:web:x and follows its feed (an update still
// replaces it only with a higher build). It is stored as AppSource { kind: "did", value: "<DID URL>" }. A push,
// a dev app and a fork made here keep their own kinds, and an app from a URL (a server's, no DID) its URL. Where the
// installed build's bytes are (InstalledApp.bundleUrl) and which build it is (its hashes) stay on the record as what
// runs, not where the app is from.
//
// Installs before AUI-964 stored the URL or file name they were installed from: read as their DID
// (asDidSource), the DID from the bundle (bundleId) or, failing that, from the build's URL, which names it.
import type { AppSource } from "../records/model";
import type { SignedBundle } from "../../../../../packages/app-bundle/src/swbn/integrity.ts";
import { parseKey } from "../../../../../packages/app-bundle/src/swbn/keys.ts";
import { BUNDLE_BY_HASH, BUNDLES_ORIGIN } from "../../lib/bundle-url.ts";
import { browserDidFetch } from "../../../../../packages/app-bundle/src/swbn/did-fetch.ts";
import { didKeyFor, parseDid, updateFeedsFromDidDocument } from "../../../../../packages/app-bundle/src/swbn/identity.ts";
import { checkUpdateUrl, fetchPublished, parseUpdateManifest, pickUpdate, type UpdateEntry } from "../../../../../packages/app-bundle/src/swbn/updates.ts";

/** The DID a build's public address names (bundleUrl, or the old /api/cloud/bundles/<DID>/<hash>), else undefined. */
export function didOfBundleUrl(url: string): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  const m = u.origin === BUNDLES_ORIGIN ? /^\/([^/]+)\/(?:[0-9a-f]{64}){1,2}$/.exec(u.pathname) : BUNDLE_BY_HASH.exec(u.pathname);
  if (!m) return undefined;
  try {
    const did = decodeURIComponent(m[1]);
    return parseDid(did) ? did : undefined;
  } catch {
    return undefined;
  }
}

type Sourced = { bundleId: string; source?: AppSource; remote?: unknown; bundleUrl?: string; updateUrl?: string; signedHere?: string };

/** The DID an app is: its bundle's, else the one its stored URL names. None for an app from a URL (a server's). */
export function sourceDid(app: Sourced): string | undefined {
  if (app.remote) return undefined;
  if (parseDid(app.bundleId)) return app.bundleId;
  return didOfBundleUrl(app.source?.value ?? "") ?? (app.bundleUrl ? didOfBundleUrl(app.bundleUrl) : undefined);
}

/**
 * `source` as stored for an app `did` with its bundle's feed `bundleFeed`: a URL becomes the DID, and so does an
 * uploaded file that has a feed to follow (any but a did:key without alto.update). Anything else stays.
 */
export function didSource(source: AppSource, did: string, bundleFeed?: string): AppSource {
  const id = parseDid(did);
  if (!id) return source;
  const follows = source.kind === "url" || (source.kind === "file" && (id.method !== "key" || !!bundleFeed));
  return follows ? { kind: "did", value: did } : source;
}

/**
 * An app's source as read: an old install's URL, or its file with a feed to follow, is its DID. A file this
 * device signed (an unsigned .wbn) stays a file: dropping the same one again finds it (install-bundle.ts alreadyHere).
 */
export function asDidSource(app: Sourced): AppSource | undefined {
  if (app.source?.kind !== "url" && (app.source?.kind !== "file" || app.signedHere)) return app.source;
  const did = sourceDid(app);
  return did ? didSource(app.source, did, app.updateUrl) : app.source;
}

const PIN = /^(did:key:z[1-9A-HJ-NP-Za-km-z]+)\?updateFeed=(did:(?:web|plc):[^?#]+)$/;

/** A pinned source's two halves: the did:key its builds must be signed by, and the DID the app is and follows. */
export function pinOf(source: AppSource | undefined): { key: string; follows: string } | undefined {
  const m = source?.kind === "did" ? PIN.exec(source.value) : null;
  return m && parseDid(m[1])?.method === "key" && parseDid(m[2]) ? { key: m[1], follows: m[2] } : undefined;
}

/** The source of the app `did` pinned to `key` (a did:key). */
export const pinnedSource = (key: string, did: string): AppSource => ({ kind: "did", value: `${key}?updateFeed=${did}` });

type Pinnable = { bundleId: string; followsUrl?: unknown; source?: AppSource; sandbox?: { identity?: { id: string; signers: string[] } }; trust?: { identity?: { id: string; keys: string[] } } };

/**
 * The key App info offers to pin an app to, as a did:key: the one that signed the build its origin last verified, and
 * that its DID lists. None for a did:key app (it is its key already), one that follows its URL, or one not verified
 * since its build changed.
 */
export function pinnableKey(app: Pinnable): string | undefined {
  const did = parseDid(app.bundleId);
  if (!did || did.method === "key" || app.followsUrl || app.sandbox?.identity?.id !== did.id) return undefined;
  const listed = app.trust?.identity?.id === did.id ? app.trust.identity.keys : undefined;
  const key = parseKey(app.sandbox.identity.signers.find((s) => !listed || listed.includes(s)));
  return key && didKeyFor(key);
}

/**
 * Why a build with these signatures can't replace a pinned app's, else undefined: the key it is pinned to isn't among
 * them. Whether each signature is valid is every install's own check, the shell's and the copy's.
 */
export function pinRefuses(app: { name: string; bundleId: string; source?: AppSource }, signed: Pick<SignedBundle, "signatures">): string | undefined {
  const pin = pinOf(app.source);
  if (!pin || pin.follows !== app.bundleId || signed.signatures.some((s) => didKeyFor(s.key) === pin.key)) return undefined;
  const who = parseDid(pin.follows);
  return `${app.name} is pinned to the key ${pin.key}, and this build is signed by another. To take it, choose "Follow ${who?.method === "web" ? who.host : pin.follows}" in App info.`;
}

/**
 * The source a new build leaves on an app whose source was `prev`: a pin stays through an install that would write
 * the plain DID it follows (the build passed pinRefuses). Only "Follow <domain>" in App info ends a pin.
 */
export function keepPin(prev: AppSource | undefined, next: AppSource): AppSource {
  return next.kind === "did" && pinOf(prev)?.follows === next.value ? prev! : next;
}

/**
 * A build read from a URL going in over the app `prev` (install-hosted.ts saveHosted), asked to follow that URL or not:
 * throws when the app is pinned and its key didn't sign the build, however it was opened; else whether the app
 * follows the URL from now on. A pinned app never does: what a URL serves next reaches its copy before this shell
 * could refuse it, so it takes this one build and stays pinned to it.
 */
export function hostedOverPin(prev: { name: string; bundleId: string; source?: AppSource } | undefined, signed: Pick<SignedBundle, "signatures">, followsUrl: boolean): boolean {
  const refused = prev && pinRefuses(prev, signed);
  if (refused) throw new Error(refused);
  return followsUrl && !pinOf(prev?.source);
}

type Fetch = (url: string) => Promise<Response>;

/**
 * The update feeds a DID gives: a did:web or did:plc document's AltoUpdates entries, read from the publisher. Empty
 * for a did:key (no document), when there is none, or when the document can't be read.
 */
export async function didFeeds(did: string, fetcher: Fetch = browserDidFetch): Promise<string[]> {
  const id = parseDid(did);
  if (!id || id.method === "key") return [];
  const res = await fetcher(`/__alto/did?id=${encodeURIComponent(did)}`).catch(() => undefined);
  if (!res?.ok) return [];
  return updateFeedsFromDidDocument(await res.json().catch(() => null), did);
}

/**
 * The app a DID's feeds give (didFeeds): each feed's newest build, in turn, handed to `take`, until one gives an answer
 * (a build that can't be got there gives undefined, and the next feed is tried). What it names is still checked like
 * any install: signed by a key the DID lists, and the build `entry.hash` names.
 */
export async function fromDidFeeds<T>(
  did: string,
  take: (entry: UpdateEntry, feed: string) => Promise<T | undefined>,
  { fetcher, readFeed = (url) => fetchPublished(url, "manifest") }: { fetcher?: Fetch; readFeed?: (url: URL) => Promise<Uint8Array> } = {},
): Promise<T | undefined> {
  for (const feed of await didFeeds(did, fetcher)) {
    const url = checkUpdateUrl(feed);
    if (typeof url === "string") continue;
    const bytes = await readFeed(url).catch(() => undefined);
    if (!bytes) continue;
    let entry: UpdateEntry | undefined;
    try {
      entry = pickUpdate(parseUpdateManifest(JSON.parse(new TextDecoder().decode(bytes)), feed), undefined);
    } catch {
      continue;
    }
    const got = entry && (await take(entry, feed));
    if (got !== undefined) return got;
  }
  return undefined;
}
