// What a shell reads of a signed bundle at a URL before it runs it (AUI-745): its head, manifest, name and icon,
// each checked against the bundle's signed file list, and the small files its sandbox reads first. The
// appOS shell (src/lib/hosted.ts) and @assistant-ui/appos-host's embeds read a bundle this one way, then hand what they
// read to the app's sandbox (appos:load-range `seed`), which checks it all again and reads the rest itself.
//
// Shared by appOS's shell and @assistant-ui/appos-host, so it imports only from swbn/ and bundle-meta.
import { bundleMeta, iconDataUrl, MAX_ICON_BYTES } from "./bundle-meta";
import { isSigned } from "./swbn/integrity";
import { manifestInfo, manifestPaths, type ManifestInfo } from "./swbn/manifest";
import { BundleRangeError, hex, HttpRangeSource, KeptSource, RangeBundle, readHead, type KeptPart, type RangeHead } from "./swbn/range";

export interface BundleAt {
  url: string;
  head: RangeHead;
  /** The DID it is signed as. Not yet checked against its keys: the caller does that, and the sandbox again. */
  did: string;
  /** SHA-512 of its .wbn, hex: the build. */
  hash: string;
  manifest: ManifestInfo;
  name?: string;
  icon?: string;
  /** Every byte read: what the sandbox starts from. */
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
  /** The dashboard may already have a copy of a startup file. */
  supply?: (head: RangeHead, source: KeptSource) => Promise<void>;
  parts?: KeptPart[];
  verifyStartup?: boolean;
};

/**
 * Streams the start of the signed bundle at `url`. Throws a BundleRangeError with code "unsigned" for a
 * bundle that isn't signed, and "no-list" for one signed without the file list (both can only be read whole).
 * When `cached` matches the signed head's DID and build hash, skips prefetching small files (the sandbox already holds them).
 */
export async function readBundleAt(url: string, options: ReadOptions = {}): Promise<BundleAt> {
  // Replaying a queued update must never wait for a missing range on the network.
  if (options.parts) return readFrom(url, new KeptSource(undefined, options.parts), options);
  const http = new HttpRangeSource(url, options.fetcher);
  if (!options.cached) await http.start();
  return readFrom(url, new KeptSource(http), options).finally(() => http.stop());
}

async function readFrom(url: string, source: KeptSource, { cached, onHead, supply, verifyStartup }: ReadOptions): Promise<BundleAt> {
  const head = await readHead(source).catch(async (e: Error) => {
    if (e instanceof BundleRangeError && e.code === "no-list") throw e;
    // The first read is kept, so this costs nothing.
    const first = await source.read(0, 16).catch(() => undefined);
    if (first && first.length > 10 && !isSigned(first)) throw new BundleRangeError(`${url} isn't a signed bundle.`, "unsigned");
    throw new Error(`Could not read ${url}: ${e.message}`);
  });
  const did = head.signed.webBundleId;
  const hash = hex(head.list.wbn);
  if (cached && cached.did === did && cached.hash === hash) {
    return { url, head, did, hash, manifest: cached.manifest, name: cached.name, icon: cached.icon, parts: [] };
  }
  onHead?.(head);
  if (supply) await supply(head, source);
  const bundle = new RangeBundle(source, head);
  // Start the sandbox's wider reads first. KeptSource shares in-flight ranges, so a manifest near the end of
  // one can use that request. Reading the manifest first would split the range into two requests.
  await Promise.all([
    bundle.prefetch({ required: verifyStartup }),
    head.list.startupEnd === undefined && bundle.prefetch({ want: (e) => e.length <= MAX_ICON_BYTES && /^(text\/html|application\/(manifest\+)?json|image\/)/.test(e.headers["content-type"] ?? ""), maxBytes: 1024 * 1024 }),
  ]);
  const { primary, files } = head.list;
  const texts = new Map<string, string>();
  const readText = async (path: string) => {
    const file = files.get(path);
    if (file?.status !== 200) return;
    const text = new TextDecoder().decode(await bundle.file(file));
    texts.set(path, text);
    return text;
  };
  const html = await readText(primary) ?? await readText("/index.html") ?? "";
  await Promise.all([...new Set(manifestPaths(html, primary))].map(readText));
  const meta = bundleMeta((path) => texts.get(path), files, primary);
  const icon = meta.icon && iconDataUrl(meta.icon.type, await bundle.file(meta.icon.file));
  return { url, head, did, hash, manifest: manifestInfo(meta.manifest), name: meta.name, icon, parts: source.parts };
}
