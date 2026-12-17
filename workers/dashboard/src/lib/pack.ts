import { BundleBuilder } from "wbn";
import { CHUNK_CUTOFF, CHUNKS_PREFIX, STARTUP_MARKER, chunkTable } from "./swbn/chunks.ts";
import { findManifestAt, manifestPaths, readBootManifest } from "./swbn/boot-manifest.ts";
import { equal } from "./swbn/digest.ts";
import { pathOfUrl, readWbn, wbnText } from "./swbn/wbn.ts";
import { writeAppBundle, type Exchange } from "./swbn/sections.ts";

// Packs a set of files into a Web Bundle. Shared by the browser (dev apps,
// promote) and the dev relay.

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
  ".rsc": "text/x-component",
};

function mimeFor(path: string): string {
  const dot = path.lastIndexOf(".");
  const ext = dot > path.lastIndexOf("/") ? path.slice(dot).toLowerCase() : "";
  return MIME[ext] ?? "application/octet-stream";
}

interface PackFile {
  /** URL path inside the bundle, e.g. "/index.html". */
  path: string;
  body: Uint8Array | string;
}

/**
 * Normalizes a file path to "/a/b.js", as a URL path: a space or a non-ASCII name is percent-encoded once, as a
 * reader of the bundle (swbn/wbn.ts pathOfUrl) gives it back, so a bundle packs again to the same bytes (withBuild).
 * A "?" or "#" is part of the name. Rejects empty paths, `..`, and paths reserved by the sandbox.
 */
export function normalizePath(input: string): string {
  const parts = input.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
  if (parts.length === 0) throw new Error(`Invalid path: "${input}"`);
  if (parts.some((p) => p === "..")) throw new Error(`Path may not contain "..": ${input}`);
  const path = pathOfUrl("/" + parts.map((p) => p.replace(/[?#]/g, encodeURIComponent)).join("/"));
  if (path.startsWith("/__appos/") || path === "/__appos") {
    throw new Error("Paths under /__appos/ are reserved");
  }
  return path;
}

/**
 * TypeScript declarations and their maps, which a library build (aui-build)
 * writes beside its JavaScript. An app has no use for them, so a pack skips them.
 * TypeScript's own standard library (lib.dom.d.ts, lib.es2022.d.ts, …) is the
 * exception: an editor in the app reads it as data (the Code app's tsserver).
 */
const DECLARATION = /\.d\.[cm]?ts(\.map)?$/;
const TS_LIB = /\/lib(\.[\w.-]+)?\.d\.ts$/;

const textOf = (file: PackFile) => typeof file.body === "string" ? file.body : new TextDecoder().decode(file.body);
const STARTUP_INPUT = "/.vite/appos-startup.json";

/** Only local files can be hints. A stale hint can affect ordering, never what is signed or served. */
function startupOrder(index: PackFile, hint?: PackFile) {
  const order = new Map<string, number>([["/index.html", 0]]);
  const html = textOf(index);
  for (const path of manifestPaths(html, "/")) order.set(path, 1);
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/gi) ?? []) {
    if (/^<link/i.test(tag) && !/\brel\s*=\s*["']?(?:stylesheet|icon|modulepreload|preload)\b/i.test(tag)) continue;
    const url = /\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!url) continue;
    try {
      const resolved = new URL(url, "https://bundle.invalid/");
      if (resolved.origin !== "https://bundle.invalid") continue;
      // Put the dashboard's reusable React file last in the startup group.
      // A hit can stop the GET here. A miss keeps reading the same stream.
      order.set(resolved.pathname, /^\/assets\/appos-react-[0-9a-f]{64}\.js$/.test(resolved.pathname) ? 4 : 2);
    } catch { /* An invalid URL has no effect on packing. */ }
  }
  if (hint) {
    const files: unknown = JSON.parse(textOf(hint));
    if (!Array.isArray(files) || !files.every((f) => typeof f === "string")) throw new Error("Invalid Vite startup asset list");
    for (const path of files) if (!order.has("/" + path)) order.set("/" + path, 3);
  }
  return order;
}

/**
 * Builds an appOS bundle (swbn/sections.ts): a .wbn whose integrity section hashes each file, unsigned. `/index.html`
 * is also served at `/`, the primary URL, and `/a/index.html` at `/a`. Declaration files (.d.ts, .d.ts.map) stay out,
 * but for TypeScript's standard library. The entry page and manifest come first, so the first read of the bundle holds
 * them with its head. A Vite build also tells the packer which chunks it needs to start (STARTUP_MARKER after them).
 * A build with a big file is packed as before (packLegacy), and signed as a .swbn (swbn/integrity.ts signBundle).
 */
export function packFiles(files: PackFile[]): Uint8Array {
  // A file of CHUNK_CUTOFF or more streams from a static host by its chunk table, which only a .swbn's list signs
  // until appOS bundles have a ranges section: such a build is packed as before, chunk tables and all.
  const size = (body: Uint8Array | string) => (typeof body === "string" ? new TextEncoder().encode(body).length : body.length);
  if (files.some((f) => size(f.body) >= CHUNK_CUTOFF)) return packLegacy(files);
  const exchanges: Exchange[] = [];
  const encode = (body: Uint8Array | string) => (typeof body === "string" ? new TextEncoder().encode(body) : body);
  layout(files, (url, headers, body) => exchanges.push({ url, status: 200, headers, body: encode(body) }), false);
  return writeAppBundle(exchanges, "/");
}

/**
 * The .wbn packFiles wrote before appOS bundles (AUI-846), chunk tables and all (a file of CHUNK_CUTOFF bytes or more
 * gets its table beside it, under /__appos/chunks/, so it streams from a static host): still what a build with such a
 * file is packed as, and what manifestRewriter recognizes. Goes once appOS bundles have a ranges section.
 */
function packLegacy(files: PackFile[]): Uint8Array {
  const builder = new BundleBuilder("b2");
  layout(files, (url, headers, body) => builder.addExchange(url, 200, headers, body), true);
  builder.setPrimaryURL("/");
  return builder.createBundle();
}

/** Adds the files in packing order, with the startup marker, directory aliases, and (`tables`) big files' chunk tables. */
function layout(files: PackFile[], add: (url: string, headers: Record<string, string>, body: Uint8Array | string) => void, tables: boolean) {
  const sorted = files
    .map((f) => ({ ...f, path: normalizePath(f.path) }))
    .filter((f) => !DECLARATION.test(f.path) || TS_LIB.test(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const index = sorted.find((f) => f.path === "/index.html");
  if (!index) throw new Error("An app needs an index.html at its root");
  const hint = sorted.find((f) => f.path === STARTUP_INPUT);
  const order = startupOrder(index, hint);
  // Stable within a group, with the path order above as tie breaker.
  sorted.sort((a, b) => (order.get(a.path) ?? 5) - (order.get(b.path) ?? 5));
  let marked = false;
  for (const file of sorted) {
    if (file === hint) continue;
    // Without a build graph, keep the broad prefetch used by previous readers.
    if (hint && !marked && !order.has(file.path)) {
      add(STARTUP_MARKER, { "content-type": "application/octet-stream" }, new Uint8Array());
      marked = true;
    }
    const headers = { "content-type": mimeFor(file.path) };
    add(file.path, headers, file.body);
    const body = typeof file.body === "string" ? new TextEncoder().encode(file.body) : file.body;
    if (tables && body.length >= CHUNK_CUTOFF) {
      add(CHUNKS_PREFIX + file.path, { "content-type": "application/octet-stream" }, chunkTable(body));
    }
    if (file.path.endsWith("/index.html")) {
      const dir = file.path.slice(0, -"index.html".length);
      const alias = dir === "/" ? "/" : dir.slice(0, -1);
      if (!sorted.some((f) => f.path === alias)) add(alias, headers, file.body);
    }
  }
}

/**
 * The .wbn `wbn` with its manifest's appos.build set to `build`, for a signer that gives each bundle it signs a build
 * (packages/appos-cli/dev/commands.mjs, the Dev page, an unsigned bundle signed here; swbn/release.ts). Only a bundle packFiles wrote
 * (every file, its chunk table, its directory alias) is rewritten, so nothing else in it changes. undefined for any
 * other, or one without a manifest.
 */
export function withBuild(wbn: Uint8Array, build: number): Uint8Array | undefined {
  return buildRewriter(wbn)?.(build);
}

/** withBuild's check done once: a function that packs `wbn` again under any build, or undefined when it can't. */
export function buildRewriter(wbn: Uint8Array): ((build: number) => Uint8Array) | undefined {
  const rewrite = manifestRewriter(wbn);
  return rewrite && ((build) => rewrite((manifest) => ({ ...manifest, appos: { ...apposOf(manifest), build } })));
}

const apposOf = (manifest: Record<string, unknown>): Record<string, unknown> =>
  manifest.appos && typeof manifest.appos === "object" ? (manifest.appos as Record<string, unknown>) : {};

/**
 * A function that packs `wbn` again with its manifest as `edit` makes it (withBuild's build, a fork's identity:
 * src/lib/fork.ts), every other file as it was. Only for a bundle packFiles wrote, checked by packing it again to the
 * same bytes (or as packFiles did before appOS bundles), packed again as an appOS bundle; undefined for any other, or
 * one without a manifest.
 */
export function manifestRewriter(wbn: Uint8Array): ((edit: (manifest: Record<string, unknown>) => Record<string, unknown>) => Uint8Array) | undefined {
  const wbnRead = readWbn(wbn);
  const { primary, byPath } = wbnRead;
  const found = findManifestAt(wbnText(wbnRead), primary ?? "/");
  if (!found) return undefined;
  const files = packedFiles(wbnRead);
  // The Vite hint is a build input only. Recover its file set from the original packing boundary.
  const marker = byPath.get(STARTUP_MARKER);
  if (marker) {
    const startup = files.filter((f) => byPath.get(f.path)!.offset < marker.offset).map((f) => f.path.slice(1));
    files.push({ path: STARTUP_INPUT, body: JSON.stringify(startup) });
  }
  if (!equal(packFiles(files), wbn) && !equal(packLegacy(files), wbn)) return undefined;
  return (edit) => {
    const body = `${JSON.stringify(edit(found.manifest as Record<string, unknown>), null, 2)}\n`;
    return packFiles(files.map((f) => (f.path === found.path ? { path: f.path, body } : f)));
  };
}

/** The files packFiles was given for a .wbn it wrote: its responses but the startup marker, chunk tables and directory aliases. */
export function packedFiles({ responses, byPath }: Pick<ReturnType<typeof readWbn>, "responses" | "byPath">): PackFile[] {
  const alias = (path: string) => path === "/" || byPath.has(`${path}/index.html`);
  return responses
    .filter((r) => r.status === 200 && r.path !== STARTUP_MARKER && !r.path.startsWith(`${CHUNKS_PREFIX}/`) && !alias(r.path))
    .map((r) => ({ path: r.path, body: r.body }));
}

/** The manifest's appos.build in a .wbn, when it has a manifest with one. */
export function ownBuild(wbn: Uint8Array): number | undefined {
  return readBootManifest(wbn).build;
}
