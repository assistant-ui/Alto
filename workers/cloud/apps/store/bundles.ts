import type { CloudExports } from "../../platform/rpc";
import { DurableObject } from "cloudflare:workers";
import { readCapped } from "../../../../packages/app-bundle/src/swbn/did-fetch";
import { isStorePath } from "../../../dashboard/store";
import { MANIFEST_MAX_BYTES, checkUpdateUrl, parseUpdateManifest, type UpdateEntry } from "../../../../packages/app-bundle/src/swbn/updates";
import { BUNDLES_ORIGIN, BUNDLE_BY_HASH, bundleObject } from "../../../../packages/protocol/src/bundle-url";
import { ownTownFile } from "../../town";
import { log } from "../../platform/log";
import { type Env, shellOrigins } from "../../platform/config";
import { parseDid, updateFeedsFromDidDocument } from "../../../../packages/app-bundle/src/swbn/identity";
import { publicDid } from "../../identity/did/did-alias";
import { didFetcher } from "../../identity/did/documents";
import type { Deployed } from "../deployment/deploy";

/**
 * Where a bundle sent in parts is kept in the bucket. LiveWorkers' blobs sit under 64-hex prefixes (r2Objects), so
 * nothing of theirs is under "bundles/" or "restores/" (restore.ts).
 */
export const bundleKey = (did: string, hash: string) => `bundles/${did}/${hash}`;

/**
 * How a bundle is kept in BUNDLES (bundleObject), so its custom domain serves it as the cloud always has. The zone adds
 * what R2 can't keep: Content-Security-Policy and X-Content-Type-Options.
 */
export const BUNDLE_HTTP = { contentType: "application/octet-stream", contentDisposition: "attachment", cacheControl: "public, max-age=31536000, immutable" };

/** A public file over the cap it was read with. */
export class TooBig extends Error {}

/** A host's answer that isn't the file. */
class Refused extends Error {
  constructor(
    host: string,
    readonly status: number,
  ) {
    super(`${host} answered ${status}`);
  }
}

/** GETs a public https URL: no redirects, capped, timed out (TooBig past `max`). */
export async function getPublic(env: Env, raw: string, max: number, timeoutMs: number): Promise<Uint8Array> {
  return (await getPublicWith(env, raw, max, timeoutMs)).bytes;
}

/**
 * getPublic, with the answer's Cache-Control (an OAuth client's metadata document is kept as long as it says).
 * `internal`: the dashboard's store-only folders are read through its entrypoint; without it (a client's document),
 * every URL is fetched as anyone on the internet would.
 */
export async function getPublicWith(env: Env, raw: string, max: number, timeoutMs: number, internal = true): Promise<{ bytes: Uint8Array; cacheControl: string | null }> {
  const url = checkUpdateUrl(raw);
  if (typeof url === "string") throw new Error(url);
  const init: RequestInit = { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) };
  // A build the cloud keeps, at its address or the old one: from the bucket.
  const kept = internal ? keptBundle(env, url) : undefined;
  if (kept) return readKept(env, kept, url, max);
  // The dashboard's store-only folders: through its internal entrypoint, never a public request.
  const store = internal && shellOrigins(env).includes(url.origin) && isStorePath(url.pathname);
  const res = store ? await env.STORE_FILES.fetch(new Request(url.href, init)) : await fetch(url.href, init);
  if (res.status >= 300 && res.status < 400) {
    // A store app's bundle (/apps/<app>/<app>.wbn) is its newest build's address.
    const to = store ? keptBundle(env, new URL(res.headers.get("location") ?? "", url)) : undefined;
    await res.body?.cancel();
    if (to) return readKept(env, to, url, max);
    throw new Error(`${url.href} redirects; redirects are not followed`);
  }
  if (!res.ok) throw new Refused(url.host, res.status);
  const bytes = await readCapped(res, max);
  if (!bytes) throw new TooBig(`${url.href} is too big`);
  return { bytes, cacheControl: res.headers.get("cache-control") };
}

/**
 * The BUNDLES object a URL names: a build's address (bundleUrl), or its old one on a shell origin
 * (/api/cloud/bundles/<DID>/<hash>, which redirects there).
 */
function keptBundle(env: Env, url: URL): string | undefined {
  const m =
    url.origin === BUNDLES_ORIGIN
      ? /^\/([^/]+)\/((?:[0-9a-f]{64}){1,2})$/.exec(url.pathname)
      : shellOrigins(env).includes(url.origin)
        ? BUNDLE_BY_HASH.exec(url.pathname)
        : null;
  if (!m) return undefined;
  try {
    return bundleObject(decodeURIComponent(m[1]!), m[2]!);
  } catch {
    return undefined;
  }
}

async function readKept(env: Env, key: string, url: URL, max: number): Promise<{ bytes: Uint8Array; cacheControl: string | null }> {
  const o = await env.BUNDLES.get(key);
  if (!o) throw new Error(`${url.host} answered 404`);
  const bytes = await readCapped(new Response(o.body, { headers: { "content-length": String(o.size) } }), max);
  if (!bytes) throw new TooBig(`${url.href} is too big`);
  return { bytes, cacheControl: BUNDLE_HTTP.cacheControl };
}

/**
 * The feeds a build follows: its DID document's AltoUpdates entries, the publisher's say now
 * (followedFeed), else its own alto.update (a did:key app, or a document that names none). `strict`: a DID document
 * that can't be read throws (the caller tries again later) instead of counting as no feed. Once its app moved to another
 * DID (publicDid), the new DID's feeds too: the old one's lists only the old DID's builds. A did:key has no document
 * to name its feed, so its alto.update stays beside them.
 */
export async function trustedFeeds(env: Env, exports: CloudExports, record: Deployed, strict = false): Promise<string[]> {
  const named: string[] = [];
  let own = false;
  for (const id of new Set([record.did, await publicDid(exports, record.did)])) {
    const did = parseDid(id);
    if (!did || did.method === "key") {
      own = true;
      continue;
    }
    const res = await didFetcher(env, exports)(`/__alto/did?id=${encodeURIComponent(did.id)}`);
    if (res.ok) named.push(...updateFeedsFromDidDocument(await res.json(), did.id));
    else if (strict) throw new Error(`the DID document of ${did.id} answered ${res.status}`);
  }
  return record.update && (own || !named.length) ? [record.update, ...named] : named;
}

async function readFeed(env: Env, exports: CloudExports, feed: string): Promise<UpdateEntry[]> {
  // One on alto.town is the cloud's own (town.ts), read here like its DID document.
  const town = await ownTownFile(exports, feed);
  if (town && !town.ok) throw new Refused(new URL(feed).host, town.status);
  let json: unknown;
  if (town) json = await town.json();
  else {
    const text = new TextDecoder().decode(await getPublic(env, feed, MANIFEST_MAX_BYTES, 10_000));
    try {
      json = JSON.parse(text);
    } catch {
      // The parser's own message quotes what the host sent.
      throw new Error(`${new URL(feed).host} answered with something that isn't JSON`);
    }
  }
  return parseUpdateManifest(json, feed);
}

/** What one feed said: its entries, or why it couldn't be read. */
interface FeedRead {
  feed: string;
  entries?: UpdateEntry[];
  failed?: unknown;
}

/** What each of `feeds` says, failed ones too. It decides nothing: whether a failure matters depends on what the caller asks. */
export const readFeeds = (env: Env, exports: CloudExports, feeds: string[]): Promise<FeedRead[]> =>
  Promise.all(feeds.map((feed) => readFeed(env, exports, feed).then((entries) => ({ feed, entries }), (failed: unknown) => ({ feed, failed }))));

/**
 * Why what `said` lists together isn't all there is, or undefined. A feed that isn't there (404, 410) lists nothing while
 * another answers: an app that moved leaves its old one behind.
 */
export function feedFailure(said: FeedRead[]): unknown {
  const answered = said.some((s) => s.entries);
  const gone = (e: unknown) => e instanceof Refused && (e.status === 404 || e.status === 410);
  return said.find((s) => !s.entries && !(answered && gone(s.failed)))?.failed;
}

/**
 * Logs why an app's feeds couldn't be read, once for as long as it stays the same: they are read every minute, and a feed
 * may be missing or broken for good. `failed` undefined: they were read, and the next failure is logged again.
 */
export function logFeedFailure(kv: DurableObject["ctx"]["storage"]["kv"], app: string, failed: unknown) {
  const was = kv.get<string>("feed-failed");
  if (!failed) {
    if (was !== undefined) kv.delete("feed-failed");
    return;
  }
  const message = failed instanceof Error ? failed.message : String(failed);
  if (message === was) return;
  kv.put("feed-failed", message);
  log("feed-error", { app, message });
}

/** One feed entry: its build, version and bundle. */
export const listedKey = (e: UpdateEntry) => `${e.build ?? ""}:${e.version}:${e.hash ?? e.src}`;
