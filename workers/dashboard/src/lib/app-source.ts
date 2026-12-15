// An app's source says where it came from and how it behaves under updates (Simon, Dec 14, AUI-964). It is a DID URL:
//   did:web:x                      follows the domain: the feed its DID document names (AppOSUpdates). A did:plc is
//                                  the same.
//   did:key:z                      a did:key app: the feed in its bundle (appos.update), if it names one.
//   did:key:z?updateFeed=did:web:x pinned to a key: x's feed, but only builds key z signed (not built yet).
//   Uploaded file                  an uploaded build with nothing to follow (a did:key bundle without appos.update):
//                                  it changes only when installed again.
// An upload is an install like any other: a did:web build uploaded is did:web:x and follows its feed (an update still
// replaces it only with a higher build). It is stored as AppSource { kind: "did", value: "<DID URL>" }. A push,
// a dev app and a fork made here keep their own kinds, and an app from a URL (a server's, no DID) its URL. Where the
// installed build's bytes are (InstalledApp.bundleUrl) and which build it is (its hashes) stay on the record as what
// runs, not where the app is from.
//
// Installs before AUI-964 stored the URL or file name they were installed from: read as their DID
// (asDidSource), the DID from the bundle (bundleId) or, failing that, from the build's URL, which names it.
import type { AppSource } from "./apps";
import { BUNDLE_BY_HASH, BUNDLES_ORIGIN } from "./bundle-url.ts";
import { browserDidFetch } from "./swbn/did-fetch.ts";
import { parseDid, updateFeedsFromDidDocument } from "./swbn/identity.ts";
import { checkUpdateUrl, fetchPublished, parseUpdateManifest, pickUpdate, type UpdateEntry } from "./swbn/updates.ts";

/** The DID a build's public address names (bundleUrl, or the old /api/cloud/bundles/<DID>/<hash>), else undefined. */
export function didOfBundleUrl(url: string): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  const m = u.origin === BUNDLES_ORIGIN ? /^\/([^/]+)\/[0-9a-f]{128}$/.exec(u.pathname) : BUNDLE_BY_HASH.exec(u.pathname);
  if (!m) return undefined;
  try {
    const did = decodeURIComponent(m[1]);
    return parseDid(did) ? did : undefined;
  } catch {
    return undefined;
  }
}

/** What a source says: the app's DID and, for one pinned to a key, the DID whose feed it reads (?updateFeed=). */
export function parseSource(value: string): { did: string; updateFeed?: string } | undefined {
  const [did, query = ""] = value.split("?", 2);
  if (!parseDid(did)) return undefined;
  const updateFeed = new URLSearchParams(query).get("updateFeed");
  return updateFeed && parseDid(updateFeed) ? { did, updateFeed } : { did };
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
 * uploaded file that has a feed to follow (any but a did:key without appos.update). Anything else stays.
 */
export function didSource(source: AppSource, did: string, bundleFeed?: string): AppSource {
  const id = parseDid(did);
  if (!id) return source;
  const follows = source.kind === "url" || (source.kind === "file" && (id.method !== "key" || !!bundleFeed));
  return follows ? { kind: "did", value: did } : source;
}

/**
 * An app's source as read: an old install's URL, or its file with a feed to follow, is its DID. A file this
 * device signed (an unsigned .wbn) stays a file: dropping it again updates it (apps.ts installOrUpdate).
 */
export function asDidSource(app: Sourced): AppSource | undefined {
  if (app.source?.kind !== "url" && (app.source?.kind !== "file" || app.signedHere)) return app.source;
  const did = sourceDid(app);
  return did ? didSource(app.source, did, app.updateUrl) : app.source;
}

type Fetch = (url: string) => Promise<Response>;

/**
 * The update feeds a DID gives: a did:web or did:plc document's AppOSUpdates entries, read from the publisher. Empty
 * for a did:key (no document), when there is none, or when the document can't be read.
 */
export async function didFeeds(did: string, fetcher: Fetch = browserDidFetch): Promise<string[]> {
  const id = parseDid(did);
  if (!id || id.method === "key") return [];
  const res = await fetcher(`/__appos/did?id=${encodeURIComponent(did)}`).catch(() => undefined);
  if (!res?.ok) return [];
  return updateFeedsFromDidDocument(await res.json().catch(() => null), did);
}

/**
 * The newest build a DID's feeds list (didFeeds), the first feed that lists one, or undefined. What it names is still
 * checked like any install: signed by a key the DID lists, and the build `entry.hash` names.
 */
export async function newestByDid(
  did: string,
  { fetcher, readFeed = (url) => fetchPublished(url, "manifest") }: { fetcher?: Fetch; readFeed?: (url: URL) => Promise<Uint8Array> } = {},
): Promise<{ feed: string; entry: UpdateEntry } | undefined> {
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
    if (entry) return { feed, entry };
  }
  return undefined;
}
