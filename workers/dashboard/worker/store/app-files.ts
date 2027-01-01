import { normalize, STORE_PAGE } from "../../store";
import { isLandingPage } from "../../members-only";
import { PAGE_NAMES } from "../../../../packages/protocol/src/shell-pages";
import { NEW_HOST, newDid, oldDocument, servedOnNew } from "../../app-moves";
import { appFileAt, mayListNone, uploadsFeed, type Upload } from "../../store-uploads";
import { WITHDRAWN } from "../../unlisted-apps";
import { bundleUrl } from "../../../../packages/protocol/src/bundle-url";
import { cachedResponse } from "../../../../packages/protocol/src/cached-asset";
import { HttpRangeSource, RangeBundle, readHead } from "../../../../packages/app-bundle/src/swbn/range";
import { parseResourcePath } from "../../../cloud/identity/oauth/oauth";
import type { Env } from "../env";
import { isPageLoad } from "../request";
import { NOT_FOUND } from "../answers";
import { loadShellHtml } from "../page/shell-html";
import { squeezedFile } from "../built";

/**
 * Immutable build-number → hash map for /apps/<app>/<app>-<build>.wbn (or .swbn, from before; capped at 256 entries). Feeds list builds by
 * hash now; only a copy installed from an old feed asks by build number. Remove the route on Jan 12, 2027.
 */
const buildHashes = new Map<string, string>();

/** Where a build is served (AUI-868): a permanent move for an address by hash, a temporary one for a name. */
export function toBundle(did: string, hash: string, permanent: boolean): Response {
  return new Response(null, {
    status: permanent ? 301 : 302,
    headers: { Location: bundleUrl(did, hash), "Cache-Control": permanent ? "public, max-age=31536000, immutable" : "no-cache", "Access-Control-Allow-Origin": "*" },
  });
}

/** The shell's pages. Not apps nor explore, which files are under too: those have their own checks (appFile), and Apps' page is /apps alone. */
const KNOWN_SPA_ROUTE = new RegExp(`^/(?:${PAGE_NAMES.filter((p) => p !== "apps" && p !== "explore").join("|")})(?:/|$)`, "i");
export const APP_TAB_SPA_ROUTE = /^\/apps\/(?:start-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;

/** A file's address under /apps/ and Mint's /mint/, which no page of the shell has. */
export const APP_FILE = /^\/(?:apps|mint)\/.+\.(?:json|s?wbn)$/;

/**
 * An app's files under /apps/ from the App Store's uploads: its feed, its stable bundle
 * (the newest build), each build's own file name, and its CLI from the newest build. Every other path is a static
 * file (DID documents, icons, the catalog).
 */
export async function appFile(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  const clean = new URL(normalize(pathname), "https://alto.local").pathname;
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (clean === "/" ||
      KNOWN_SPA_ROUTE.test(clean) ||
      isLandingPage(clean) ||
      STORE_PAGE.test(clean) ||
      /^\/apps\/?$/i.test(clean) ||
      APP_TAB_SPA_ROUTE.test(clean) ||
      (isPageLoad(request) && Boolean(parseResourcePath(clean, ""))))
  ) {
    const shell = await loadShellHtml(env, request.url);
    if (shell) return cachedResponse(shell, request);
  }
  const read = request.method === "GET" || request.method === "HEAD";
  const didDoc = read ? /^\/apps\/([a-z0-9][a-z0-9-]{0,62})\/did\.json$/.exec(normalize(pathname))?.[1] : undefined;
  if (didDoc) return appDidDocument(request, env, didDoc);
  const host = new URL(request.url).hostname;
  let file = read ? appFileAt(pathname, host) : undefined;
  if (file?.own) {
    const id = await ownDocumentId(env, file.own, request.url);
    if (id === undefined) return env.ASSETS.fetch(request);
    // An app made on alto-os.com (pnpm app:new): its files there are its own DID's, not the old host's.
    if (id === newDid(file.own)) {
      if (host !== NEW_HOST) return NOT_FOUND();
      file = { ...file, did: id };
    }
  }
  if (!file) return (await squeezedFile(request, env, pathname)) ?? env.ASSETS.fetch(request);
  if (WITHDRAWN.has(file.did)) return file.kind === "feed" ? Response.json(uploadsFeed([], file.did)) : NOT_FOUND();
  if (!env.CLOUD) return NOT_FOUND();
  let hash: string | undefined;
  if (file.kind === "build") hash = buildHashes.get(`${file.did}#${file.build}`);
  if (!hash) {
    let uploads: Upload[];
    try {
      uploads = await env.CLOUD.storeFeed(file.did);
    } catch (e) {
      console.error("store feed", file.did, e instanceof Error ? e.message : String(e));
      return Response.json({ error: "cloud-error", message: "The App Store didn't answer. Try again." }, { status: 503, headers: { "Retry-After": "2" } });
    }
    if (file.kind === "feed") return uploads.length || mayListNone(file.did) ? Response.json(uploadsFeed(uploads, file.did)) : NOT_FOUND();
    const upload = file.kind === "build" ? uploads.find((u) => u.build === file.build) : uploads[0];
    if (!upload) return NOT_FOUND();
    if (file.kind === "cli") return (await cliFile(file.did, upload.hash, file.file)) ?? NOT_FOUND();
    hash = upload.hash;
    if (file.kind === "build") {
      if (buildHashes.size >= 256) buildHashes.delete(buildHashes.keys().next().value!);
      buildHashes.set(`${file.did}#${file.build}`, hash);
    }
  }
  return toBundle(file.did, hash, false);
}

/**
 * A first-party app's DID document: on alto-os.com its new DID's, made from the old one's; on any other
 * host the old DID's, with AltoMovedTo once ALTO_APPS_MOVED is "1", and another app's as it is there. An app made on
 * alto-os.com (pnpm app:new) has its own document there, served as it is, and none on other hosts.
 */
async function appDidDocument(request: Request, env: Env, app: string): Promise<Response> {
  const asset = await env.ASSETS.fetch(new Request(new URL(`/apps/${app}/did.json`, request.url)));
  if (!asset.ok || (asset.headers.get("Content-Type") ?? "").startsWith("text/html")) return NOT_FOUND();
  const old: unknown = await asset.json().catch(() => undefined);
  const native = (old as { id?: unknown } | undefined)?.id === newDid(app);
  const onNew = new URL(request.url).hostname === NEW_HOST;
  const doc = onNew ? servedOnNew(app, old) : native ? undefined : oldDocument(old, env.ALTO_APPS_MOVED === "1");
  if (!doc) return NOT_FOUND();
  return new Response(request.method === "HEAD" ? null : `${JSON.stringify(doc, null, 2)}\n`, { headers: { "Content-Type": "application/did+json" } });
}

/** The id of public/apps/<app>/did.json; undefined when there is none (a missing file falls back to the SPA's index.html). */
async function ownDocumentId(env: Env, app: string, base: string): Promise<string | null | undefined> {
  const res = await env.ASSETS.fetch(new Request(new URL(`/apps/${app}/did.json`, base)));
  if (!res.ok || (res.headers.get("Content-Type") ?? "").startsWith("text/html")) return undefined;
  const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : null;
}

/**
 * An app's CLI: the file at `path` in its newest uploaded build, if it has one. Read by range from the build's signed
 * file list, so a big build is never loaded for it (CLIs came into builds after file lists).
 */
async function cliFile(did: string, hash: string, path: string): Promise<Response | undefined> {
  const source = new HttpRangeSource(bundleUrl(did, hash));
  try {
    const bundle = new RangeBundle(source, await readHead(source));
    const entry = bundle.head.list.files.get(path);
    return entry?.status === 200 ? new Response((await bundle.file(entry)) as BodyInit, { headers: { "Content-Type": "text/plain; charset=utf-8" } }) : undefined;
  } catch {
    return undefined;
  } finally {
    source.stop();
  }
}
