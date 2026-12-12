// OS-level app updates: the formats and the rules, with no DOM or network,
// so the dashboard, the sandbox worker and the tests share them.
//
// A signed app names its update manifest in its own web app manifest:
//   "appos": { "did": "did:web:…", "update": "https://…/updates.json" }
// The update manifest (as in Chrome's Isolated Web Apps, plus builds):
//   { "versions": [ { "version": "2.3.1", "build": 42, "src": "https://…/app-2.3.1-42.swbn" } ] }
// `src` may be relative to the updates.json URL. appOS picks the highest
// build above the installed one (release.ts; entries without a build, from
// apps published before builds, order by version). Where a file was fetched
// from says nothing about trust: the bundle still has to pass the sandbox's
// install checks (signature, the DID's keys, key pins, label, a higher build).
//
// Channels are just more feeds: appos.channels { "beta": "…/updates-beta.json" }.
// Promoting a build means listing the same signed entry in another feed.
import { isPublicHost } from "./identity.ts";
import { readCapped } from "./did-fetch.ts";
import { DEFAULT_CHANNEL } from "./manifest.ts";
import { compareReleases, parseBuild, releaseError, type Release } from "./release.ts";

export interface UpdateEntry {
  /** Display version; orders entries only when there is no build. */
  version: string;
  /** appos.build of the bundle; what orders entries. */
  build?: number;
  /** Absolute https URL of the .swbn. */
  src: string;
  /**
   * Optional: SHA-512 of the inner .wbn, hex (what `appos publish` writes).
   * The cloud uses a copy it already holds when this matches.
   */
  hash?: string;
}

export class UpdateError extends Error {}

/**
 * Local update feeds for development, such as Riff's feed served on the
 * Mac mini (pnpm feed:serve). Only a dev dashboard (import.meta.env.DEV)
 * reads them, in the browser, from VITE_APPOS_DEV_UPDATE_ORIGINS
 * (comma-separated origins); production builds never do. The sandbox reads
 * no feeds (AUI-856).
 */
export const DEFAULT_DEV_UPDATE_ORIGINS = ["https://mac-mini.taile68139.ts.net:10061", "http://127.0.0.1:10061"];

export function devUpdateOrigins(value: string | undefined): string[] {
  if (value === undefined) return DEFAULT_DEV_UPDATE_ORIGINS;
  const out: string[] = [];
  for (const part of value.split(",")) {
    try {
      const url = new URL(part.trim());
      if (url.protocol === "https:" || url.protocol === "http:") out.push(url.origin);
    } catch {
      // Not an origin; ignored.
    }
  }
  return out;
}

/** Most entries an update manifest may list. */
export const MAX_ENTRIES = 1000;
/** Size caps the fetch proxy enforces. */
export const MANIFEST_MAX_BYTES = 256 * 1024;
export const BUNDLE_MAX_BYTES = 32 * 1024 * 1024;

/** The header an update feed's or bundle's host must send for a browser to read it (AUI-856: no proxy). */
export const UPDATE_CORS_HEADER = "Access-Control-Allow-Origin: *";

const PUBLISHED = {
  manifest: { max: MANIFEST_MAX_BYTES, timeout: 10_000, label: "256 KB" },
  bundle: { max: BUNDLE_MAX_BYTES, timeout: 60_000, label: "32 MB" },
} as const;

/**
 * An update manifest or bundle read straight from its publisher, in the browser: no credentials, no referrer, no
 * cache, no redirects, a size cap and a timeout. The host must send UPDATE_CORS_HEADER. There is no proxy (AUI-856):
 * a proxy any page may use is one anyone may use. Rejects with a message that says what is wrong.
 */
export async function fetchPublished(url: URL, type: "manifest" | "bundle"): Promise<Response> {
  const limit = PUBLISHED[type];
  let res: Response;
  try {
    res = await fetch(url.href, {
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      mode: "cors",
      signal: AbortSignal.timeout(limit.timeout),
      headers: { accept: type === "manifest" ? "application/json" : "application/webbundle, */*" },
    });
  } catch {
    throw new Error(`Could not read ${url.href}. It must answer without a redirect and send ${UPDATE_CORS_HEADER}, since the browser reads it directly; or you're offline.`);
  }
  try {
    if (res.status === 404 || res.status === 410) throw new Error(`Nothing at ${url.href}.`);
    if (!res.ok) throw new Error(`${url.host} answered ${res.status}.`);
    const bytes = await readCapped(res, limit.max).catch(() => {
      throw new Error(`${url.href} timed out or broke off.`);
    });
    if (!bytes) throw new Error(`${type === "manifest" ? "The update manifest" : "The bundle"} is over ${limit.label}.`);
    return new Response(bytes as BodyInit, { headers: { "Content-Type": type === "manifest" ? "application/json" : "application/octet-stream" } });
  } finally {
    await res.body?.cancel().catch(() => {});
  }
}

/**
 * Checks a URL appOS may fetch for an update: https on the default port,
 * no credentials, a public host (no IP addresses, localhost, .local or other
 * special-use names). Returns the URL, or an error message.
 *
 * `devOrigins` are local origins a dev build also accepts, any scheme and
 * port: a dev dashboard's feeds (devUpdateOrigins), or the local sandbox's
 * bundles at a URL (VITE_APPOS_DEV_REMOTE_ORIGINS). Deployed builds pass
 * none.
 */
export function checkUpdateUrl(raw: unknown, devOrigins: readonly string[] = []): URL | string {
  if (typeof raw !== "string" || raw.length === 0) return "no URL";
  if (raw.length > 2048) return "URL is too long";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `not a URL: ${raw}`;
  }
  if (url.username || url.password) return "no credentials in URLs";
  if (devOrigins.includes(url.origin) && (url.protocol === "https:" || url.protocol === "http:")) {
    url.hash = "";
    return url;
  }
  if (url.protocol !== "https:") return "only https URLs";
  if (url.port !== "") return "https on port 443 only";
  if (!isPublicHost(url.hostname)) return `${url.hostname} is not a public host`;
  url.hash = "";
  return url;
}

/**
 * Parses an update manifest fetched from `base`. Skipped: entries whose
 * release is unreadable (a build that is not a positive integer, or, with
 * no build, a version that is not like 1.2.3) and entries whose src is not
 * a public https URL. Anything that is not `{ versions: [...] }` throws.
 */
export function parseUpdateManifest(json: unknown, base: string, devOrigins: readonly string[] = []): UpdateEntry[] {
  const versions = (json as { versions?: unknown } | null)?.versions;
  if (!json || typeof json !== "object" || Array.isArray(json) || !Array.isArray(versions)) {
    throw new UpdateError('The update manifest is not { "versions": [...] }.');
  }
  if (versions.length > MAX_ENTRIES) throw new UpdateError(`The update manifest lists over ${MAX_ENTRIES} versions.`);
  const out: UpdateEntry[] = [];
  for (const entry of versions as unknown[]) {
    const e = entry as { version?: unknown; build?: unknown; src?: unknown; hash?: unknown } | null;
    if (!e || typeof e !== "object" || typeof e.version !== "string") continue;
    const build = parseBuild(e.build);
    if (e.build !== undefined && build === undefined) continue;
    if (releaseError({ version: e.version, build })) continue;
    if (typeof e.src !== "string") continue;
    let resolved: string;
    try {
      resolved = new URL(e.src, base).href;
    } catch {
      continue;
    }
    const url = checkUpdateUrl(resolved, devOrigins);
    if (typeof url === "string") continue;
    out.push({
      version: e.version,
      ...(build !== undefined ? { build } : {}),
      src: url.href,
      ...(typeof e.hash === "string" && /^[0-9a-f]{128}$/.test(e.hash) ? { hash: e.hash } : {}),
    });
  }
  return out;
}

/**
 * The highest entry above `current`, if any, by build (release.ts has the
 * ordering, apps without builds included). Ties keep the first listed.
 */
export function pickUpdate(entries: UpdateEntry[], current: Release | undefined): UpdateEntry | undefined {
  let best: UpdateEntry | undefined;
  for (const e of entries) {
    if (compareReleases(e, current ?? {}) <= 0) continue;
    if (!best || compareReleases(e, best) > 0) best = e;
  }
  return best;
}

/** The feed a channel reads: "stable" (or none) is appos.update. */
export function channelFeed(
  app: { updateUrl?: string; channels?: Record<string, string> },
  channel: string | undefined,
): string | undefined {
  if (!channel || channel === DEFAULT_CHANNEL) return app.updateUrl;
  return app.channels?.[channel];
}

/** Per-app update setting. */
export type UpdateMode = "auto" | "ask" | "off";
