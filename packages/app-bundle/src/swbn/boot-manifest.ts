// Minimal manifest parser for sandbox boot verification (did, version, build, minimumBuild).
// Kept separate from the full manifest parser so boot.html doesn't bundle dashboard/server/permission schema parsers.
import { minimumBuildError, parseBuild } from "./release.ts";
import { pathOfUrl, readWbn, wbnText } from "./wbn.ts";
import { platformFields } from "./platform-key.ts";

export interface BootManifestInfo {
  /** alto.did; non-strings are stringified so they never match a DID. */
  did?: string;
  /** "version", if present (validated when a bundle is verified). */
  version?: string;
  /** alto.build, if present and a positive integer. */
  build?: number;
  /** alto.minimumBuild, if present and valid (minimumBuildError): the lowest build that may replace this one. */
  minimumBuild?: number;
  /** Why alto.build or alto.minimumBuild was refused, when present but malformed. */
  buildError?: string;
}

/** One opening tag: where it ends in the page, and its text. */
interface Tag {
  end: number;
  text: string;
}

/**
 * The page's opening tags of these names (lowercase), in order, each up to its first `>`. What reads a page an app or a website
 * made looks for its tags with this, never with a pattern such as `<link[^>]*>`: the page may be made to be slow to search,
 * and with no `>` ahead that pattern reads to the page's end at every `<link` (468 KB of them held a host up for 15 s).
 * This reads the page once: the first tag with no `>` ahead is its last.
 */
export function* openingTags(html: string, ...names: string[]): Generator<Tag> {
  const start = new RegExp(`<(?:${names.join("|")})(?=[\\s/>])`, "gi");
  for (let m = start.exec(html); m; m = start.exec(html)) {
    const end = html.indexOf(">", m.index) + 1;
    if (!end) return;
    yield { end, text: html.slice(m.index, end) };
    start.lastIndex = end;
  }
}

/**
 * The parts of `html` but what a browser never reads as the page's own elements: comments, <script> and <style> text (a
 * markup example in a text/plain script), and <template> contents, templates nested in templates included. What the
 * page's <link rel="manifest">, <title> and <head> are looked up in. Read once, as openingTags reads.
 */
function liveParts(html: string): { at: number; text: string }[] {
  const start = /<!--|<(script|style)(?=[\s/>])|<(\/?)template(?=[\s/>])/gi;
  const parts: { at: number; text: string }[] = [];
  let depth = 0;
  let at = 0;
  for (let m = start.exec(html); m; m = start.exec(html)) {
    const [opener, raw, slash] = m;
    if (!depth) parts.push({ at, text: html.slice(at, m.index) });
    /** Where what it opens ends: a comment or a script that isn't closed takes the rest of the page. */
    let end: number;
    if (raw) {
      const close = new RegExp(`</${raw}\\s*>`, "gi");
      close.lastIndex = m.index + opener.length;
      end = close.exec(html) ? close.lastIndex : html.length;
    } else {
      const [close, from] = slash === undefined ? ["-->", m.index + opener.length] : [">", m.index];
      const found = html.indexOf(close, from);
      end = found < 0 ? html.length : found + close.length;
      if (slash !== undefined && found >= 0) depth = slash ? Math.max(0, depth - 1) : depth + 1;
    }
    at = start.lastIndex = end;
  }
  if (!depth) parts.push({ at, text: html.slice(at) });
  return parts;
}
const liveHtml = (html: string) => liveParts(html).map((p) => p.text).join("");

/** A page's doctype, with what may stand before it: anything else there, a tag above all, puts the page in quirks mode. */
const DOCTYPE = /^(?:\s|<\?[^>]*>)*<!doctype\s*html(?=[\s>])[^>]*>/i;

// Only at the start of the document. A quoted attribute can itself contain "<head>" or ">".
const PAGE_TAG = /^(?:\s|<\?[^>]*>)*<(html|head)(?=[\s/>])(?:[^"'>]|"[^"]*"|'[^']*')*>/i;

function tagEnd(live: string, name: "html" | "head", from = 0): number | undefined {
  const tag = PAGE_TAG.exec(live.slice(from));
  return tag?.[1].toLowerCase() === name ? from + tag[0].length : undefined;
}

/**
 * Add right after the head opens, or after the doctype if there is no head. Leave fragments alone unless
 * `atStart` forces the addition ahead of everything but the doctype, as for a manifest on a known entry page.
 */
export function inHead(html: string, added: string, atStart = false): string {
  const parts = liveParts(html);
  const live = parts.map((p) => p.text).join("");
  const doctype = DOCTYPE.exec(live)?.[0].length;
  const root = tagEnd(live, "html", doctype);
  const head = atStart ? undefined : tagEnd(live, "head", root ?? doctype);
  // Where that ends in the live text, then in the page.
  let left = head ?? doctype;
  if (left === undefined) return atStart || root ? added + html : html;
  const part = parts.find((p) => left! <= p.text.length || void (left! -= p.text.length))!;
  return html.slice(0, part.at + left) + added + html.slice(part.at + left);
}

/** The words of the page's own `<title>`: the first with nothing but words in it. */
export function pageTitle(page: string): string | undefined {
  const html = liveHtml(page);
  for (const { end } of openingTags(html, "title")) {
    const next = html.indexOf("<", end);
    if (next < 0) return undefined;
    if (html.slice(next, next + 8).toLowerCase() === "</title>") return html.slice(end, next);
  }
  return undefined;
}

/**
 * Where an app's manifest is, as the web finds it: the first `<link rel="manifest" href>` of its primary document.
 * undefined when the page links none.
 */
export function manifestPath(html: string, primary: string): string | undefined {
  // An attribute is its own name, not the end of data-href.
  for (const { text: tag } of openingTags(liveHtml(html), "link")) {
    const rel = /\srel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
    const href = /\shref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (href && rel.toLowerCase().split(/\s+/).includes("manifest")) return pathOfUrl(href.replace(/&amp;/g, "&"), primary);
  }
  return undefined;
}

/** `html` with a link to the manifest at `path` where manifestPath finds it: in its head, or at its start when the page has another link ahead of that. */
export function linkManifest(html: string, path: string): string {
  const link = `<link rel="manifest" href="${path}">`;
  const linked = inHead(html, link);
  return manifestPath(linked, "/") === path ? linked : inHead(html, link, true);
}

/**
 * Where an app's manifest may be, in order: the page's link (manifestPath), then /manifest.webmanifest and
 * /manifest.json. Only for builds already installed that link none (Board 0.0.429 and before, and the did:key Board):
 * new builds are signed and minted only with the link. Remove the two
 * fallbacks on Jan 12, 2027 (AUI-843), with the did:key Board among the unlisted apps.
 */
export function manifestPaths(html: string, primary: string): string[] {
  const linked = manifestPath(html, primary);
  return [...(linked ? [linked] : []), "/manifest.webmanifest", "/manifest.json"];
}

/** A manifest as JSON: what findManifest answers, each caller reading the fields it needs. */
export type ManifestJson = Record<string, unknown> & { alto?: unknown; appos?: unknown; version?: unknown };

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
  const fields = platformFields(m);
  if (fields && "did" in fields) out.did = typeof fields.did === "string" ? fields.did : JSON.stringify(fields.did);
  if (m.version !== undefined) out.version = typeof m.version === "string" ? m.version : JSON.stringify(m.version);
  if (fields && "build" in fields) {
    const build = parseBuild(fields.build);
    if (build === undefined) out.buildError = "alto.build must be a whole number from 1 to 2147483647.";
    else out.build = build;
  }
  if (fields && "minimumBuild" in fields && !out.buildError) {
    const problem = minimumBuildError(fields.minimumBuild, out.build);
    if (problem) out.buildError = problem;
    else out.minimumBuild = fields.minimumBuild as number;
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
