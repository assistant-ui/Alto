// What a shell reads of a signed bundle at a URL before it runs it (AUI-745): its head, manifest, name and icon,
// each checked against the bundle's signed file list, and the small files its sandbox reads first. The
// appOS shell (src/lib/hosted.ts) and @assistant-ui/appos-host's embeds read a bundle this one way, then hand what they
// read to the app's sandbox (appos:load-range `seed`), which checks it all again and reads the rest itself.
//
// Shared by appOS's shell and @assistant-ui/appos-host, so it imports only from swbn/ and bundle-meta.
import { bundleMeta, iconDataUrl, MAX_ICON_BYTES } from "./bundle-meta";
import { isSigned } from "./swbn/integrity";
import { manifestInfo, manifestPaths, type ManifestInfo } from "./swbn/manifest";
import { BundleRangeError, HttpRangeSource, KeptSource, RangeBundle, readHead, type KeptPart, type RangeHead } from "./swbn/range";
import { hex } from "./swbn/digest";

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
  /**
   * The picker's read only, before `icon` is: where the icon is in the bundle, so a caller whose startup stream is cut
   * off can read it alone (readIcon).
   */
  iconFile?: IconFile;
  /** Every byte read: what the sandbox starts from. */
  parts: KeptPart[];
}

type IconFile = { type: string; file: Parameters<RangeBundle["file"]>[0] };

/**
 * The icon at `iconFile` in the bundle at `url` whose head is `head`, read alone (one range) and checked against the
 * signed file list, as a data URL; undefined when it can't be read.
 */
export async function readIcon(url: string, head: RangeHead, { type, file }: IconFile): Promise<string | undefined> {
  const http = new HttpRangeSource(url);
  try {
    return iconDataUrl(type, await new RangeBundle(new KeptSource(http), head).file(file));
  } catch {
    return undefined;
  } finally {
    http.stop();
  }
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
  /** For the Store's file picker. The caller must verify the publisher and build before using this metadata. */
  onPicker?: (read: BundleAt) => void;
  /** The dashboard may already have a copy of a startup file. */
  supply?: (head: RangeHead, source: KeptSource) => Promise<void>;
  parts?: KeptPart[];
  /** Prefetch for an open, require the whole startup set for a queued update, or read just the metadata and icon. */
  startup?: "prefetch" | "required" | "skip";
};

/**
 * Streams the start of the signed bundle at `url`. Throws a BundleRangeError with code "unsigned" for a
 * bundle that isn't signed, and "no-list" for one signed without the file list (neither installs).
 * When `cached` matches the signed head's DID and build hash, skips prefetching small files (the sandbox already holds them).
 */
export async function readBundleAt(url: string, options: ReadOptions = {}): Promise<BundleAt> {
  // Replaying a queued update must never wait for a missing range on the network.
  const http = options.parts ? undefined : new HttpRangeSource(url, options.fetcher);
  if (!options.cached && options.startup !== "skip") await http?.start();
  return readFrom(url, http, options).finally(() => http?.stop());
}

async function readFrom(url: string, http: HttpRangeSource | undefined, options: ReadOptions): Promise<BundleAt> {
  const { parts, cached, onHead, onPicker, supply, startup = "prefetch" } = options;
  const source = new KeptSource(http, parts);
  const head = await readHead(source).catch(async (e: Error) => {
    if (e instanceof BundleRangeError && e.code === "no-list") throw e;
    // The first read is kept, so this costs nothing.
    const first = await source.read(0, 4096).catch(() => undefined);
    if (first && first.length > 10 && !isSigned(first)) throw new BundleRangeError(`${url} isn't a signed bundle.`, "unsigned");
    throw new Error(`Could not read ${url}: ${e.message}`);
  });
  const did = head.signed.webBundleId;
  const hash = hex(head.list.hash);
  if (cached && cached.did === did && cached.hash === hash) {
    return { url, head, did, hash, manifest: cached.manifest, name: cached.name, icon: cached.icon, parts: [] };
  }
  onHead?.(head);
  // A host that ignored the head range is already sending the startup files. Keep reading that response
  // through the icon instead of asking the same host for a range and downloading the whole bundle again.
  const metadataOnly = startup === "skip" && !http?.streaming;
  if (supply && !metadataOnly) await supply(head, source);
  const bundle = new RangeBundle(source, head);
  // Start the sandbox's wider reads first. KeptSource shares in-flight ranges, so a manifest near the end of
  // one can use that request. Reading the manifest first would split the range into two requests.
  const prefetch = metadataOnly ? Promise.resolve() : Promise.all([
    bundle.prefetch({ required: startup === "required" }),
    head.list.startupEnd === undefined && bundle.prefetch({ want: (e) => e.length <= MAX_ICON_BYTES && /^(text\/html|application\/(manifest\+)?json|image\/)/.test(e.headers["content-type"] ?? ""), maxBytes: 1024 * 1024 }),
  ]);
  // In startup order the HTML and manifest can already be in the head read. Keep the same GET running.
  const picker = head.list.startupEnd !== undefined && startup === "prefetch" && onPicker;
  if (picker) void prefetch.catch(() => {}); // Observed below, even if it fails before the manifest arrives.
  else await prefetch;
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
  const info = { url, head, did, hash, manifest: manifestInfo(meta.manifest), name: meta.name };
  if (picker) {
    if (info.manifest.extension) picker({ ...info, ...(meta.icon && { iconFile: meta.icon }), parts: source.parts });
    await prefetch;
  }
  const icon = meta.icon && iconDataUrl(meta.icon.type, await bundle.file(meta.icon.file));
  return { ...info, icon, parts: source.parts };
}
