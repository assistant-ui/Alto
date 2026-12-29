// What a shell reads of a signed bundle at a URL before it runs it (AUI-745): its head, primary HTML, manifest, name
// and icon, each checked against the bundle's signed file list. The sandbox reads and streams the bundle itself.
//
// Shared by Alto's shell and @alto-os/shell, so it imports only from swbn/ and bundle-meta.
import { bundleMeta, iconDataUrl } from "./bundle-meta";
import { isSigned } from "../../../../packages/app-bundle/src/swbn/integrity";
import { manifestInfo, manifestPaths, type ManifestInfo } from "../../../../packages/app-bundle/src/swbn/manifest";
import { BundleRangeError, HttpRangeSource, KeptSource, outage, RangeBundle, readHead, type KeptPart, type RangeHead } from "../../../../packages/app-bundle/src/swbn/range";
import { hex } from "../../../../packages/app-bundle/src/swbn/digest";

export interface BundleAt {
  url: string;
  head: RangeHead;
  /** The DID it is signed as. Not yet checked against its keys: the caller does that, and the sandbox again. */
  did: string;
  /** SHA-256 of its .wbn integrity (build hash), hex. */
  hash: string;
  manifest: ManifestInfo;
  name?: string;
  icon?: string;
  /** The bytes read for all this: its sandbox needs the same ones. */
  parts: KeptPart[];
}

export interface CachedBundleMeta {
  did: string;
  hash: string;
  manifest: ManifestInfo;
  name?: string;
  icon?: string;
}

type ReadOptions = {
  fetcher?: typeof fetch;
  cached?: CachedBundleMeta;
  onHead?: (head: RangeHead) => void;
};

/** The first read: most apps' head, page, manifest and icon, which are packed first (pack.ts). A range comes uncompressed, so no more than that. */
const FIRST_READ = 24 * 1024;
/** How long an app that isn't here yet has to come, from the press to its host's answer. */
export const OPENING_MS = 30_000;
/** What is said when it didn't: an outage, as one that can't be reached is. */
export const hostSilent = (cause?: unknown) => new BundleRangeError("The app's host isn't answering. Try again in a moment.", "fetch", { cause });

/**
 * Reads the head, manifest, name, and icon of the signed bundle at `url` via HTTP Range requests. Throws a
 * BundleRangeError with code "unsigned" for a bundle that isn't signed (it doesn't install), and an `outage` for a host
 * that can't be read.
 * When `cached` matches the signed head's DID and build hash, returns cached metadata without reading files.
 */
export async function readBundleAt(url: string, options: ReadOptions = {}): Promise<BundleAt> {
  const http = new HttpRangeSource(url, options.fetcher);
  return readFrom(url, http, options).finally(() => http.stop());
}

async function readFrom(url: string, http: HttpRangeSource, options: ReadOptions): Promise<BundleAt> {
  const { cached, onHead } = options;
  const source = new KeptSource(http);
  const head = await readHead(source, FIRST_READ).catch(async (e: unknown) => {
    if (outage(e)) throw e;
    // The first read is kept, so this costs nothing.
    const first = await source.read(0, 4096).catch(() => undefined);
    if (first && first.length > 10 && !isSigned(first)) throw new BundleRangeError(`${url} isn't a signed bundle.`, "unsigned");
    throw e;
  });
  const did = head.signed.did;
  const hash = hex(head.list.hash);
  if (cached && cached.did === did && cached.hash === hash) {
    return { url, head, did, hash, manifest: cached.manifest, name: cached.name, icon: cached.icon, parts: source.parts };
  }
  onHead?.(head);
  const bundle = new RangeBundle(source, head);
  const { primary, files } = head.list;
  const texts = new Map<string, string>();
  const readText = async (path: string) => {
    const file = files.get(path);
    if (file?.status !== 200) return;
    const text = new TextDecoder().decode(await bundle.file(file));
    texts.set(path, text);
    return text;
  };
  const html = (await readText(primary)) ?? (await readText("/index.html")) ?? "";
  await Promise.all([...new Set(manifestPaths(html, primary))].map(readText));
  const meta = bundleMeta((path) => texts.get(path), files, primary);
  const icon = meta.icon && iconDataUrl(meta.icon.type, await bundle.file(meta.icon.file));
  return { url, head, did, hash, manifest: manifestInfo(meta.manifest), name: meta.name, icon, parts: source.parts };
}
