import { BundleBuilder } from "wbn";
import { CHUNK_CUTOFF, CHUNKS_PREFIX, chunkTable } from "./swbn/chunks.ts";

// Packs a set of files into a Web Bundle. Shared by the browser (dev apps,
// promote), scripts/bundle.ts and the dev relay.

export const MIME: Record<string, string> = {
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

export function mimeFor(path: string): string {
  const dot = path.lastIndexOf(".");
  const ext = dot > path.lastIndexOf("/") ? path.slice(dot).toLowerCase() : "";
  return MIME[ext] ?? "application/octet-stream";
}

export interface PackFile {
  /** URL path inside the bundle, e.g. "/index.html". */
  path: string;
  body: Uint8Array | string;
}

/**
 * Normalizes a file path to "/a/b.js". Rejects empty paths, `..`, and
 * paths reserved by the sandbox.
 */
export function normalizePath(input: string): string {
  const parts = input.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
  if (parts.length === 0) throw new Error(`Invalid path: "${input}"`);
  if (parts.some((p) => p === "..")) throw new Error(`Path may not contain "..": ${input}`);
  const path = "/" + parts.join("/");
  if (path.startsWith("/__appos/") || path === "/__appos") {
    throw new Error("Paths under /__appos/ are reserved");
  }
  return path;
}

/**
 * TypeScript declarations and their maps, which a library build (aui-build)
 * writes beside its JavaScript. An app has no use for them, so a pack skips them.
 * TypeScript's own standard library (lib.dom.d.ts, lib.es2022.d.ts, …) is the
 * exception: an editor in the app reads it as data (the VS Code app's tsserver).
 */
const DECLARATION = /\.d\.[cm]?ts(\.map)?$/;
const TS_LIB = /\/lib(\.[\w.-]+)?\.d\.ts$/;

/**
 * Builds a .wbn. `/index.html` is also served at `/`, the primary URL, and
 * `/a/index.html` at `/a`. Declaration files (.d.ts, .d.ts.map) stay out,
 * but for TypeScript's standard library.
 * A file of CHUNK_CUTOFF bytes or more gets its chunk table beside it, under
 * /__appos/chunks/ (swbn/range.ts), so it can stream from a static host.
 * Files are stored as they are, uncompressed, so any of them can be read
 * from the middle.
 */
export function packFiles(files: PackFile[]): Uint8Array {
  const sorted = files
    .map((f) => ({ ...f, path: normalizePath(f.path) }))
    .filter((f) => !DECLARATION.test(f.path) || TS_LIB.test(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const index = sorted.find((f) => f.path === "/index.html");
  if (!index) throw new Error("An app needs an index.html at its root");
  const builder = new BundleBuilder("b2");
  for (const file of sorted) {
    const headers = { "content-type": mimeFor(file.path) };
    builder.addExchange(file.path, 200, headers, file.body);
    const body = typeof file.body === "string" ? new TextEncoder().encode(file.body) : file.body;
    if (body.length >= CHUNK_CUTOFF) {
      builder.addExchange(CHUNKS_PREFIX + file.path, 200, { "content-type": "application/octet-stream" }, chunkTable(body));
    }
    if (file.path.endsWith("/index.html")) {
      const dir = file.path.slice(0, -"index.html".length);
      const alias = dir === "/" ? "/" : dir.slice(0, -1);
      if (!sorted.some((f) => f.path === alias)) builder.addExchange(alias, 200, headers, file.body);
    }
  }
  builder.setPrimaryURL("/");
  return builder.createBundle();
}
