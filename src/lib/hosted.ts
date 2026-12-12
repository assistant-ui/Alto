// Apps their host serves (AUI-745): the App Store, the appOS cloud and personal hosts keep signed bundles and answer
// range requests for them, so the shell opens an app there without downloading it. Its record keeps the bundle's URL,
// hash and signed manifest, and no bytes; the app's sandbox reads each file by range and checks it against the
// bundle's signed file list (src/lib/swbn/range.ts), caching what it checked, so the app opens offline once it has run.
//
// What needs the whole bundle (a host that runs the app's LiveWorkers and lacks this build) gets it once, fetched from
// the same URL and checked like an install (appBytes). A bundle signed before file lists existed can't be read by
// range: it installs as before (installHosted answers null).
import { didFetcher, listApps, notifyAppsChanged, type AppSource, type AppSummary, type InstalledApp } from "./apps";
import { readBundleMeta } from "./bundle-meta";
import { bundleHash, sha512Hex } from "./cloud";
import { req, store } from "./db";
import { isStorePath } from "../../dashboard/store";
import { DEV_REMOTE_ORIGINS } from "./remote-apps";
import { labelForId, parseDid } from "./swbn/identity";
import { checkUpdateUrl } from "./swbn/updates";
import { innerBundle, isSigned, parseSignedBundle, verifySignatures } from "./swbn/integrity";
import { manifestPaths, readManifest, type ManifestInfo } from "./swbn/manifest";
import { compareReleases, releaseLabel } from "./swbn/release";
import { BundleRangeError, hex, HttpRangeSource, KeptSource, sha256, type KeptPart, partialBundle, primaryHtml, RangeBundle, readHead, type RangeHead } from "./swbn/range";
import { verifyRangeHead } from "./swbn/verify";

/**
 * Whether an app's sandbox can read a bundle at `url` itself: https on a public host (or a dev server's), and not in
 * one of the App Store's members-only folders, which answer only the signed-in shell (their feeds list each build at
 * its public address by hash instead).
 */
export function servedFrom(url: string): boolean {
  const u = checkUpdateUrl(url, DEV_REMOTE_ORIGINS);
  return typeof u !== "string" && !isStorePath(u.pathname);
}

/** Icons bigger than this aren't read (bundle-meta.ts skips them too). */
const MAX_ICON_BYTES = 256 * 1024;

/** The app's signed manifest: kept on the record for an app its host serves, else read from its bundle. */
export function appManifest(app: Pick<InstalledApp, "manifest" | "bundle">): ManifestInfo {
  if (app.manifest) return app.manifest;
  try {
    return readManifest(innerBundle(new Uint8Array(app.bundle)));
  } catch {
    return {};
  }
}

/** SHA-512 of the app's inner .wbn: what the cloud, hosts and share links call a build. */
export function appHash(app: Pick<InstalledApp, "bundleHash" | "bundle">): Promise<string> {
  return app.bundleHash ? Promise.resolve(app.bundleHash) : bundleHash(app.bundle);
}

/** True for an app its host serves: no bytes here, but a signed bundle at `bundleUrl`. */
export function isHosted(app: Pick<InstalledApp, "bundleUrl" | "bundle">): app is InstalledApp & { bundleUrl: string } {
  return !!app.bundleUrl && app.bundle.byteLength === 0;
}

const fetched = new Map<string, Promise<ArrayBuffer>>();

/**
 * The app's whole signed bundle: the stored one, or for an app its host serves, fetched once from its host for a host
 * that must be sent it (the cloud or a personal host running its LiveWorkers without this build), and checked: signed
 * as this app, and the build its record names.
 */
export function appBytes(app: Pick<InstalledApp, "bundleId" | "bundleUrl" | "bundleHash" | "bundle">): Promise<ArrayBuffer> {
  if (!app.bundleUrl || app.bundle.byteLength) return Promise.resolve(app.bundle);
  const key = `${app.bundleId} ${app.bundleHash ?? app.bundleUrl}`;
  let pending = fetched.get(key);
  if (!pending) {
    pending = (async () => {
      const res = await fetch(app.bundleUrl!, { credentials: "omit" });
      if (!res.ok) throw new Error(`Couldn't get the app from ${new URL(app.bundleUrl!).host} (${res.status}).`);
      const bytes = await res.arrayBuffer();
      const signed = isSigned(new Uint8Array(bytes)) ? parseSignedBundle(new Uint8Array(bytes)) : undefined;
      if (!signed || signed.webBundleId !== app.bundleId) throw new Error(`${app.bundleUrl} isn't ${app.bundleId}.`);
      await verifySignatures(signed);
      if (app.bundleHash && (await sha512Hex(signed.bundle)) !== app.bundleHash) throw new Error(`${app.bundleUrl} isn't the build this app runs.`);
      return bytes;
    })();
    pending.catch(() => fetched.delete(key));
    // A few at most: one per app whose backend needed it this session.
    if (fetched.size > 8) fetched.delete(fetched.keys().next().value!);
    fetched.set(key, pending);
  }
  return pending;
}

/** What the shell reads of a bundle at a URL before it makes the app's record: its head, manifest, name and icon. */
export interface HostedRead {
  url: string;
  head: RangeHead;
  did: string;
  hash: string;
  manifest: ManifestInfo;
  name?: string;
  icon?: string;
}

/**
 * Reads the signed bundle at `url` without downloading it: its head, primary document, manifest and icon, by range
 * requests, each checked against its signed file list, then the head as its sandbox checks it (verifyRangeHead): every
 * signature, appos.did, and a signer among the keys its DID lists. The sandbox checks it all again (keys it pinned,
 * rollback) before anything runs. Throws a BundleRangeError with code "no-list" for a bundle signed without the list.
 */
export async function readHosted(url: string): Promise<HostedRead> {
  const source = new KeptSource(new HttpRangeSource(url));
  const head = await readHead(source).catch((e: Error) => {
    if (e instanceof BundleRangeError && e.code === "no-list") throw e;
    throw new Error(`Could not read ${url}: ${e.message}`);
  });
  const did = head.signed.webBundleId;
  if (!parseDid(did)) throw new Error(`"${did}" is not a supported DID (did:key, did:web or did:plc).`);
  const bundle = new RangeBundle(source, head);
  // At once: the page, its manifest and small images (what the name and icon come from), and the small files the
  // sandbox reads first when the app opens (its own prefetch, the same reads), which are handed to it (takeSeed).
  await Promise.all([
    bundle.prefetch({ want: (e) => e.length <= MAX_ICON_BYTES && /^(text\/html|application\/(manifest\+)?json|image\/)/.test(e.headers["content-type"] ?? ""), maxBytes: 1024 * 1024 }),
    bundle.prefetch(),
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
  const partial = await partialBundle(bundle, [...paths, ...icons]);
  const manifest = readManifest(partial);
  const label = await labelForId(did);
  await verifyRangeHead(head, manifest, label, { fetcher: didFetcher(label) });
  const meta = readBundleMeta(partial);
  const hash = hex(head.list.wbn);
  keepSeed(hash, source);
  return { url, head, did, hash, manifest, name: meta.name, icon: meta.icon };
}

/** At most this much is kept for a sandbox to start from, and for this long. */
const SEED_BYTES = 8 * 1024 * 1024;
const SEED_MS = 120_000;
const seeds = new Map<string, { parts: KeptPart[]; at: number }>();

function keepSeed(hash: string, source: KeptSource) {
  if (source.size > SEED_BYTES) return;
  for (const [k, v] of seeds) if (Date.now() - v.at > SEED_MS) seeds.delete(k);
  seeds.delete(hash);
  if (seeds.size >= 2) seeds.delete(seeds.keys().next().value!);
  seeds.set(hash, { parts: source.parts, at: Date.now() });
}

/**
 * The bytes the shell read of this build as it added the app, for its sandbox's first launch (appos:load-range
 * `seed`): the head and small files it would read again. Once; undefined when none are kept.
 */
export function takeSeed(hash: string | undefined): { start: number; bytes: ArrayBuffer }[] | undefined {
  const seed = hash ? seeds.get(hash) : undefined;
  if (!seed) return undefined;
  seeds.delete(hash!);
  if (Date.now() - seed.at > SEED_MS) return undefined;
  return seed.parts.map((p) => ({ start: p.start, bytes: p.bytes.slice().buffer as ArrayBuffer }));
}

/** The record of an app its host serves, made or moved to the build `read` names. */
export async function saveHosted(read: HostedRead, source: AppSource, { followsUrl = false }: { followsUrl?: boolean } = {}): Promise<InstalledApp> {
  const existing = (await listApps()).find((a) => a.bundleId === read.did);
  const prev = existing ? ((await req((await store("readonly")).get(existing.id))) as InstalledApp | undefined) : undefined;
  const m = read.manifest;
  const app: InstalledApp = {
    ...(prev ?? { id: crypto.randomUUID(), addedAt: Date.now(), size: 0 }),
    bundle: new ArrayBuffer(0),
    key: await labelForId(read.did),
    bundleId: read.did,
    name: read.name ?? new URL(read.url).pathname.split("/").pop()!.replace(/\.swbn$/i, ""),
    icon: read.icon,
    source,
    bundleUrl: read.url,
    bundleHash: read.hash,
    // What the sandbox calls this build once it checked it (boot.ts loadRange): so a launch can go straight to it.
    hash: `range:${hex(await sha256(read.head.block))}`,
    followsUrl: followsUrl || undefined,
    manifest: m,
    version: m.version,
    build: m.build,
    // An Open by URL follows the URL, not a feed (and these keys mark the record as read: updates.ts withManifest).
    updateUrl: followsUrl ? undefined : m.update,
    channels: followsUrl ? undefined : m.channels,
    home: m.home,
    multiple: m.multiple,
    extension: m.extension,
    placement: m.placement,
    permissions: m.permissions,
    network: m.network,
    embeddable: m.embeddable,
    connections: m.connections,
    github: undefined,
    ...(prev?.bundleHash !== read.hash && { sandbox: undefined, problem: undefined }),
  };
  if (!prev) Object.assign(app, await (await import("./origins")).newPlacement(app));
  await req((await store("readwrite")).put(app));
  notifyAppsChanged();
  return app;
}

/**
 * Adds the app whose signed bundle is at `url` as an app its host serves, without downloading it, or moves the one
 * here to that build. Null when it can't be: a bundle signed without a file list, or an app here already installed
 * from its bundle (that copy stays, and updates as before). A build below the one here is refused.
 */
export async function installHosted(
  url: string,
  source: AppSource = { kind: "url", value: url },
  did?: string,
  { followsUrl = false }: { followsUrl?: boolean } = {},
): Promise<AppSummary | null> {
  if (did) {
    const here = (await listApps()).find((a) => a.bundleId === did);
    if (here && !here.bundleUrl) return null;
  }
  let read: HostedRead;
  try {
    read = await readHosted(url);
  } catch (e) {
    if (e instanceof BundleRangeError && e.code === "no-list") return null;
    throw e;
  }
  if (did && read.did !== did) throw new Error(`${url} isn't ${did}.`);
  const here = (await listApps()).find((a) => a.bundleId === read.did);
  if (here && !here.bundleUrl) return null;
  if (here?.build !== undefined && read.manifest.build !== undefined && read.manifest.build < here.build) {
    throw new Error(`${url} is an older build (${read.manifest.build}) than the one here (${here.build}).`);
  }
  const { bundle: _, ...summary } = await saveHosted(read, source, { followsUrl });
  return summary;
}

/** The cloud's public copy of a build, by hash (cloud/worker.ts): it answers range requests. */
export function cloudBundleUrl(did: string, hash: string): string {
  return new URL(`/api/cloud/bundles/${encodeURIComponent(did)}/${hash}`, location.href).href;
}

/**
 * Moves an app its host serves to the cloud's build `hash` ("Update to join"), read by range from the cloud. Undefined
 * when that build has no signed file list: it installs whole, as before. Builds only go up.
 */
export async function moveToCloudBuild(app: InstalledApp, hash: string): Promise<{ version?: string; build?: number } | undefined> {
  const url = cloudBundleUrl(app.bundleId, hash);
  let read: HostedRead;
  try {
    read = await readHosted(url);
  } catch (e) {
    if (e instanceof BundleRangeError && e.code === "no-list") return undefined;
    throw e;
  }
  if (read.did !== app.bundleId || read.hash !== hash) throw new Error(`The cloud's build isn't ${app.name} ${hash.slice(0, 8)}.`);
  const got = { version: read.manifest.version ?? "0", build: read.manifest.build };
  if (compareReleases(got, { version: app.version ?? "0", build: app.build }) <= 0) throw new Error(`${releaseLabel(got)} is not newer than the ${app.name} here.`);
  await saveHosted(read, app.source ?? { kind: "url", value: url });
  return { version: got.version, ...(got.build !== undefined ? { build: got.build } : {}) };
}
