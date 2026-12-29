import type { InstalledApp } from "../records/model";
import { innerBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { manifestInfo, readManifest, type ManifestInfo } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { parseMcpListing, type McpListing } from "../../../../../packages/app-bundle/src/swbn/mcp-listing";
import { HttpRangeSource, KeptSource, RangeBundle, rangeManifest, readHead, verifyHead } from "../../../../../packages/app-bundle/src/swbn/range";
import { readWbn } from "../../../../../packages/app-bundle/src/swbn/wbn";
import { hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { packedFiles } from "../../../../../packages/app-bundle/src/pack";
import { appManifest } from "./manifest";
import { appBytes } from "./bytes";

/**
 * One file of the app's build as text ("/mcp.json"): from its stored bundle, else read alone by range from its host,
 * checked against the build's signed file list (the build this app runs). Undefined when the build has no such file.
 * `path` may be found from the build's own manifest (the listing alto.mcpListing names): undefined from it, no file.
 */
export async function appFileText(app: Pick<InstalledApp, "bundle" | "bundleUrl" | "bundleHash">, at: string | ((manifest: ManifestInfo) => string | undefined)): Promise<string | undefined> {
  if (app.bundle.byteLength) {
    const wbn = innerBundle(new Uint8Array(app.bundle));
    const path = typeof at === "string" ? at : at(readManifest(wbn));
    const res = path ? readWbn(wbn).byPath.get(path) : undefined;
    return res?.status === 200 ? new TextDecoder().decode(res.body) : undefined;
  }
  if (!app.bundleUrl) return undefined;
  const http = new HttpRangeSource(app.bundleUrl);
  try {
    const source = new KeptSource(http);
    const head = await readHead(source);
    if (app.bundleHash && hex(head.list.hash) !== app.bundleHash) throw new Error(`${app.bundleUrl} isn't the build this app runs.`);
    await verifyHead(head);
    const bundle = new RangeBundle(source, head);
    const path = typeof at === "string" ? at : at(manifestInfo(await rangeManifest(bundle)));
    if (!path) return undefined;
    const entry = head.list.files.get(path);
    if (entry?.status !== 200) return undefined;
    return new TextDecoder().decode(await bundle.file(entry));
  } finally {
    http.stop();
  }
}

/** A file of a build: its `text`, or a small picture or font as a data: address (`image`, `font`). None of them for any other (a sound). */
export interface BuiltFile {
  path: string;
  size: number;
  text?: string;
  image?: string;
  font?: string;
}
const PICTURES: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon" };
const FONTS: Readonly<Record<string, string>> = { woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf" };
/** A larger picture or font isn't sent along to look at. */
const SHOWN_BYTES = 1 << 20;

/** Every file of the build the app runs, or of the newest of one that isn't here, as its publisher built them. */
export async function builtFiles(app: Parameters<typeof appBytes>[0]): Promise<BuiltFile[]> {
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  return packedFiles(readWbn(innerBundle(new Uint8Array(await appBytes(app))))).map(({ path: at, body }) => {
    const path = at.slice(1);
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
    const ext = path.split(".").at(-1)!.toLowerCase();
    const type = PICTURES[ext] ?? FONTS[ext];
    if (type) return { path, size: bytes.length, ...(bytes.length <= SHOWN_BYTES ? { [PICTURES[ext] ? "image" : "font"]: `data:${type};base64,${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))}` } : {}) };
    try {
      return { path, size: bytes.length, text: utf8.decode(bytes) };
    } catch {
      return { path, size: bytes.length };
    }
  });
}

function listingOf(path: string | undefined, text: string | undefined): McpListing | null {
  const listing = path && text !== undefined ? parseMcpListing(text, path) : null;
  return listing && !("error" in listing) ? listing : null;
}

/** The build's own listing (alto.mcpListing), or null when it has none or it can't be read: then a file's server answers. */
export async function builtListing(app: InstalledApp): Promise<McpListing | null> {
  const path = appManifest(app).mcpListing;
  return listingOf(path, path && (await appFileText(app, `/${path}`)));
}

/** The same for a build that isn't here (other-apps.ts), with its manifest: where its listing is, it says itself. */
export async function hostedListing(app: Parameters<typeof appFileText>[0]): Promise<{ manifest?: ManifestInfo; listing: McpListing | null }> {
  let manifest: ManifestInfo | undefined;
  const text = await appFileText(app, (m) => {
    manifest = m;
    return m.mcpListing && `/${m.mcpListing}`;
  });
  return { manifest, listing: listingOf(manifest?.mcpListing, text) };
}
