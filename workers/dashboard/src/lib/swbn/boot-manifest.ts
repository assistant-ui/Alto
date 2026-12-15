// Minimal manifest parser for sandbox boot verification (did, version, build, minimumBuild).
// Kept separate from manifest.ts so boot.html doesn't bundle dashboard/server/permission schema parsers.
import { minimumBuildError, parseBuild } from "./release.ts";
import { pathOfUrl, readWbn, wbnText } from "./wbn.ts";

export interface BootManifestInfo {
  /** appos.did; non-strings are stringified so they never match a DID. */
  did?: string;
  /** "version", if present (validated by verify.ts, see release.ts). */
  version?: string;
  /** appos.build, if present and a positive integer. */
  build?: number;
  /** appos.minimumBuild, if present and valid (release.ts minimumBuildError): the lowest build that may replace this one. */
  minimumBuild?: number;
  /** Why appos.build or appos.minimumBuild was refused, when present but malformed. */
  buildError?: string;
}

/**
 * `html` without what a browser never reads as the page's own elements: comments, <script> and <style> text (a
 * markup example in a text/plain script), and <template> contents, templates nested in templates included. What the
 * page's <link rel="manifest"> and <title> are looked up in.
 */
export function liveHtml(html: string): string {
  let live = "";
  let depth = 0;
  let at = 0;
  for (const m of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<(script|style)(?=[\s/>])[\s\S]*?(?:<\/\1\s*>|$)|<(\/?)template(?=[\s/>])[^>]*>/gi)) {
    if (!depth) live += html.slice(at, m.index);
    at = m.index + m[0].length;
    if (m[2] !== undefined) depth = m[2] ? Math.max(0, depth - 1) : depth + 1;
  }
  return depth ? live : live + html.slice(at);
}

/**
 * Where an app's manifest is, as the web finds it: the first `<link rel="manifest" href>` of its primary document.
 * undefined when the page links none.
 */
export function manifestPath(html: string, primary: string): string | undefined {
  // An attribute is its own name, not the end of data-href.
  for (const tag of liveHtml(html).match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\srel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
    const href = /\shref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (href && rel.toLowerCase().split(/\s+/).includes("manifest")) return pathOfUrl(href.replace(/&amp;/g, "&"), primary);
  }
  return undefined;
}

/**
 * Where an app's manifest may be, in order: the page's link (manifestPath), then /manifest.webmanifest and
 * /manifest.json. Only for builds already installed that link none (Board 0.0.429 and before, and the did:key Board):
 * new builds are signed and minted only with the link (packages/appos-cli/dev/commands.mjs, workers/cloud/mint-core.ts). Remove the two
 * fallbacks on Jan 12, 2027 (AUI-843), with store-uploads.ts UNLISTED.
 */
export function manifestPaths(html: string, primary: string): string[] {
  const linked = manifestPath(html, primary);
  return [...(linked ? [linked] : []), "/manifest.webmanifest", "/manifest.json"];
}

/** A manifest as JSON: what findManifest answers, each caller reading the fields it needs. */
export type ManifestJson = Record<string, unknown> & { appos?: unknown; version?: unknown };

/**
 * The app's manifest, found as the web finds it: through its primary document's link, then at the usual paths
 * (manifestPaths). The first of those files that is a JSON object, and its path; undefined if none is.
 */
export function findManifestAt(read: (path: string) => string | undefined, primary: string): { path: string; manifest: ManifestJson } | undefined {
  const html = read(primary) ?? read("/index.html") ?? "";
  for (const path of manifestPaths(html, primary)) {
    const json = read(path);
    if (json === undefined) continue;
    try {
      const m: unknown = JSON.parse(json);
      if (m && typeof m === "object" && !Array.isArray(m)) return { path, manifest: m as ManifestJson };
    } catch {
      // Not JSON: the next path.
    }
  }
  return undefined;
}

/** findManifestAt's manifest. */
function findManifest(read: (path: string) => string | undefined, primary: string): ManifestJson | undefined {
  return findManifestAt(read, primary)?.manifest;
}

/** findManifest over reads that wait (a range-loaded bundle's files): each file it asks for is read once, then it looks again. */
export async function findManifestAsync(read: (path: string) => Promise<string | undefined>, primary: string): Promise<ManifestJson | undefined> {
  const got = new Map<string, string | undefined>();
  for (;;) {
    const wanted = new Set<string>();
    const found = findManifest((path) => (got.has(path) ? got.get(path) : void wanted.add(path)), primary);
    if (!wanted.size) return found;
    await Promise.all([...wanted].map(async (path) => got.set(path, await read(path))));
  }
}

/** The identity and release fields the sandbox checks on boot. */
export function bootManifestInfo(m: ManifestJson | undefined): BootManifestInfo {
  const out: BootManifestInfo = {};
  if (!m) return out;
  const appos = m.appos && typeof m.appos === "object" ? (m.appos as Record<string, unknown>) : undefined;
  if (appos && "did" in appos) out.did = typeof appos.did === "string" ? appos.did : JSON.stringify(appos.did);
  if (m.version !== undefined) out.version = typeof m.version === "string" ? m.version : JSON.stringify(m.version);
  if (appos && "build" in appos) {
    const build = parseBuild(appos.build);
    if (build === undefined) out.buildError = "appos.build must be a whole number from 1 to 2147483647.";
    else out.build = build;
  }
  if (appos && "minimumBuild" in appos && !out.buildError) {
    const problem = minimumBuildError(appos.minimumBuild, out.build);
    if (problem) out.buildError = problem;
    else out.minimumBuild = appos.minimumBuild as number;
  }
  return out;
}

/** findManifest over a .wbn's files (those answered 200), from its primary URL; `read`: the .wbn already read. */
export function findWbnManifest(wbn: Uint8Array, read = readWbn(wbn)): ManifestJson | undefined {
  return findManifest(wbnText(read), read.primary ?? "/");
}

/** Reads the boot-relevant manifest fields from a .wbn buffer. */
export function readBootManifest(wbn: Uint8Array): BootManifestInfo {
  return bootManifestInfo(findWbnManifest(wbn));
}
