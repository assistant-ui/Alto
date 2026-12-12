// What a shell reads of a signed bundle at a URL before it runs it (AUI-745): its head, manifest, name and icon, by
// range requests, each checked against the bundle's signed file list, and the small files its sandbox reads first. The
// appOS shell (src/lib/hosted.ts) and @assistant-ui/appos-host's embeds read a bundle this one way, then hand what they
// read to the app's sandbox (appos:load-range `seed`), which checks it all again and reads the rest itself.
//
// Shared by appOS's shell and @assistant-ui/appos-host, so it imports only from swbn/ and bundle-meta.
import { readBundleMetaFrom, type BundleMetaEntry } from "./bundle-meta";
import { isSigned } from "./swbn/integrity";
import { manifestPaths, readManifestFrom, type ManifestInfo } from "./swbn/manifest";
import { BundleRangeError, COLD_HEAD_READ, HEAD_READ, hex, HttpRangeSource, KeptSource, primaryHtml, RangeBundle, readHead, type KeptPart, type RangeHead } from "./swbn/range";

/** Icons bigger than this aren't read (bundle-meta.ts skips them too). */
const MAX_ICON_BYTES = 256 * 1024;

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

/**
 * Reads the signed bundle at `url` without downloading it. Throws a BundleRangeError with code "unsigned" for a
 * bundle that isn't signed, and "no-list" for one signed without the file list (both can only be read whole).
 * When `cached` matches the signed head's DID and build hash, skips prefetching small files (the sandbox already holds them).
 */
export async function readBundleAt(url: string, options?: { fetcher?: typeof fetch; cached?: CachedBundleMeta }): Promise<BundleAt> {
  const source = new KeptSource(new HttpRangeSource(url, options?.fetcher));
  const head = await readHead(source, options?.cached ? HEAD_READ : COLD_HEAD_READ).catch(async (e: Error) => {
    if (e instanceof BundleRangeError && e.code === "no-list") throw e;
    // The first read is kept, so this costs nothing.
    const first = await source.read(0, 16).catch(() => undefined);
    if (first && first.length > 10 && !isSigned(first)) throw new BundleRangeError(`${url} isn't a signed bundle.`, "unsigned");
    throw new Error(`Could not read ${url}: ${e.message}`);
  });
  const did = head.signed.webBundleId;
  const hash = hex(head.list.wbn);
  if (options?.cached && options.cached.did === did && options.cached.hash === hash) {
    return { url, head, did, hash, manifest: options.cached.manifest, name: options.cached.name, icon: options.cached.icon, parts: [] };
  }
  const bundle = new RangeBundle(source, head);
  // Start the sandbox's wider reads first. KeptSource shares in-flight ranges, so a manifest near the end of
  // one can use that request. Reading the manifest first would split the range into two requests.
  await Promise.all([
    bundle.prefetch(),
    bundle.prefetch({ want: (e) => e.length <= MAX_ICON_BYTES && /^(text\/html|application\/(manifest\+)?json|image\/)/.test(e.headers["content-type"] ?? ""), maxBytes: 1024 * 1024 }),
  ]);
  const { primary } = head.list;
  const html = await primaryHtml(bundle);
  const paths = [primary, "/index.html", ...manifestPaths(html, primary)];
  const texts = [html, ...(await Promise.all(paths.slice(2).filter((p) => head.list.files.has(p)).map(async (p) => new TextDecoder().decode(await bundle.file(head.list.files.get(p)!)))))];
  // The icon: small images the page or manifest names, or a favicon. readBundleMeta picks among them.
  const icons = [...head.list.files.values()]
    .filter((e) => /^image\//.test(e.headers["content-type"] ?? "") && e.length <= MAX_ICON_BYTES)
    .filter((e) => e.path.startsWith("/favicon.") || texts.some((t) => t.includes(e.path.slice(e.path.lastIndexOf("/") + 1))))
    .slice(0, 12)
    .map((e) => e.path);
  const byPath = new Map<string, BundleMetaEntry>();
  const want = new Set([...paths, ...icons]);
  await Promise.all(
    [...want].map(async (p) => {
      const e = head.list.files.get(p);
      if (!e) return;
      byPath.set(p, { status: e.status, headers: e.headers, body: await bundle.file(e) });
    }),
  );
  const textOf = (p: string) => {
    const r = byPath.get(p);
    return r?.status === 200 ? new TextDecoder().decode(r.body) : undefined;
  };
  const meta = readBundleMetaFrom((p) => byPath.get(p), primary);
  return { url, head, did, hash, manifest: readManifestFrom(textOf, primary), name: meta.name, icon: meta.icon, parts: source.parts };
}
