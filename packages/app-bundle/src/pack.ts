import { findManifestAt, manifestPaths, openingTags, readBootManifest } from "./swbn/boot-manifest.ts";
import { equal } from "./swbn/digest.ts";
import { pathOfUrl, readWbn, wbnText } from "./swbn/wbn.ts";
import { writeAppBundle, type Exchange } from "./swbn/sections.ts";
import { platformFields, withPlatformFields } from "./swbn/platform-key.ts";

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
  if (path.startsWith("/__alto/") || path === "/__alto") {
    throw new Error("Paths under /__alto/ are reserved");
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
  for (const { text: tag } of openingTags(html, "script", "link")) {
    const icon = /^<link/i.test(tag) && /\brel\s*=\s*["']?icon\b/i.test(tag);
    if (/^<link/i.test(tag) && !/\brel\s*=\s*["']?(?:stylesheet|icon|modulepreload|preload)\b/i.test(tag)) continue;
    const url = /\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!url) continue;
    try {
      const resolved = new URL(url, "https://bundle.invalid/");
      if (resolved.origin !== "https://bundle.invalid") continue;
      order.set(resolved.pathname, icon ? 1 : 2);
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
 * Builds an Alto bundle (swbn/sections.ts): a .wbn whose integrity section hashes each file, unsigned. `/index.html`
 * is also served at `/`, the primary URL, and `/a/index.html` at `/a`. Declaration files (.d.ts, .d.ts.map) stay out,
 * but for TypeScript's standard library. The entry page, manifest and icon are placed first, which a shell
 * reads to add the app (read-hosted.ts), then the startup chunks, so a streaming reader gets first-paint files at the
 * start of the bundle.
 */
export function packFiles(files: PackFile[]): Uint8Array {
  const exchanges: Exchange[] = [];
  const encode = (body: Uint8Array | string) => (typeof body === "string" ? new TextEncoder().encode(body) : body);
  layout(files, (url, headers, body) => exchanges.push({ url, status: 200, headers, body: encode(body) }));
  return writeAppBundle(exchanges, "/");
}

/** Adds the files in packing order, with directory aliases. */
function layout(files: PackFile[], add: (url: string, headers: Record<string, string>, body: Uint8Array | string) => void) {
  const sorted = files
    .map((f) => ({ ...f, path: normalizePath(f.path) }))
    .filter((f) => !DECLARATION.test(f.path) || TS_LIB.test(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const index = sorted.find((f) => f.path === "/index.html");
  if (!index) throw new Error("An app needs an index.html at its root");
  const hint = sorted.find((f) => f.path === STARTUP_INPUT);
  const order = startupOrder(index, hint);
  // Stable within a group, with the path order above as tie breaker.
  sorted.sort((a, b) => (order.get(a.path) ?? 4) - (order.get(b.path) ?? 4));
  for (const file of sorted) {
    if (file === hint) continue;
    const headers = { "content-type": mimeFor(file.path) };
    add(file.path, headers, file.body);
    if (file.path.endsWith("/index.html")) {
      const dir = file.path.slice(0, -"index.html".length);
      const alias = dir === "/" ? "/" : dir.slice(0, -1);
      if (!sorted.some((f) => f.path === alias)) add(alias, headers, file.body);
    }
  }
}

/**
 * The .wbn `wbn` with its manifest's alto.build set to `build`, for a signer that gives each bundle it signs a build
 * (packages/cli/dev/commands.mjs, the Dev page, an unsigned bundle signed here; swbn/release.ts). Only a bundle packFiles wrote
 * (every file, its directory alias) is rewritten, so nothing else in it changes. undefined for any
 * other, or one without a manifest.
 */
export function withBuild(wbn: Uint8Array, build: number): Uint8Array | undefined {
  return buildRewriter(wbn)?.(build);
}

/** withBuild's check done once: a function that packs `wbn` again under any build, or undefined when it can't. */
export function buildRewriter(wbn: Uint8Array): ((build: number) => Uint8Array) | undefined {
  const rewrite = manifestRewriter(wbn);
  return rewrite && ((build) => rewrite((manifest) => withPlatformFields(manifest, { ...platformFields(manifest), build })));
}

/**
 * A function that packs `wbn` again with its manifest as `edit` makes it (withBuild's build, a fork's identity:
 * workers/dashboard/src/apps/fork/fork-bundle.ts), every other file and response order preserved. Checked by repacking to the same bytes; undefined
 * for any other bundle or one without a manifest.
 */
export function manifestRewriter(wbn: Uint8Array): ((edit: (manifest: Record<string, unknown>) => Record<string, unknown>) => Uint8Array) | undefined {
  const wbnRead = readWbn(wbn);
  const { primary } = wbnRead;
  const found = findManifestAt(wbnText(wbnRead), primary ?? "/");
  if (!found) return undefined;
  const exchanges = [...wbnRead.responses].sort((a, b) => a.offset - b.offset);
  const toExchange = (body?: Uint8Array): Exchange[] =>
    exchanges.map((r) => ({
      url: r.url,
      status: r.status,
      headers: r.headers,
      body: body && r.path === found.path ? body : r.body,
    }));
  if (!equal(writeAppBundle(toExchange(), primary ?? "/"), wbn)) return undefined;
  return (edit) => {
    const body = new TextEncoder().encode(`${JSON.stringify(edit(found.manifest as Record<string, unknown>), null, 2)}\n`);
    return writeAppBundle(toExchange(body), primary ?? "/");
  };
}

/** The files packFiles was given for a .wbn it wrote: its responses minus reserved sandbox paths and directory aliases. */
export function packedFiles({ responses, byPath }: Pick<ReturnType<typeof readWbn>, "responses" | "byPath">): PackFile[] {
  const alias = (path: string) => path === "/" || byPath.has(`${path}/index.html`);
  return responses
    .filter((r) => r.status === 200 && !r.path.startsWith("/__alto/") && !alias(r.path))
    .map((r) => ({ path: r.path, body: r.body }));
}

/** The manifest's alto.build in a .wbn, when it has a manifest with one. */
export function ownBuild(wbn: Uint8Array): number | undefined {
  return readBootManifest(wbn).build;
}
