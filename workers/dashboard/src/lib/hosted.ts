// Apps their host serves (AUI-745): the App Store, the appOS cloud and personal hosts keep signed bundles and answer
// GET and Range for them, so the shell opens an app there without keeping it whole. Its record keeps the bundle's URL,
// hash and signed manifest. A queued update also keeps its startup ranges until activation. The sandbox reads the
// gaps by range, and checks each file against the bundle's signed file list (src/lib/swbn/range.ts), caching what it
// checked, so the app opens offline once it has run.
//
// What needs the whole bundle (a host that runs the app's LiveWorkers and lacks this build) gets it once, fetched from
// the same URL and checked like an install (appBytes). A bundle signed before file lists existed can't be read by
// range: it installs as before (installHosted answers null).
import { appWithBundleId, notifyAppsChanged, type AppSource, type AppSummary, type InstalledApp } from "./apps";
import { bundleHash, sha512Hex } from "./cloud";
import { req, store } from "./db";
import { isStorePath } from "../../store";
import { DEV_REMOTE_ORIGINS } from "./remote-apps";
import { prefetchDid } from "./swbn/did-fetch";
import { labelForId, parseDid, type Trust } from "./swbn/identity";
import { checkUpdateUrl } from "./swbn/updates";
import { innerBundle, isSigned, parseSignedBundle, verifySignatures } from "./swbn/integrity";
import { readManifest, type ManifestInfo } from "./swbn/manifest";
import { compareReleases, releaseLabel } from "./swbn/release";
import { BundleRangeError, hex, HttpRangeSource, KeptSource, RangeBundle, readHead, sha256, type KeptPart } from "./swbn/range";
import { supplyReact } from "./react-runtime";
import { readBundleAt, type BundleAt } from "./read-hosted";
import { verifyRangeHead } from "./swbn/verify";
import { bundleUrl } from "./bundle-url";

/**
 * Whether an app's sandbox can read a bundle at `url` itself: https on a public host (or a dev server's), and not in
 * one of the App Store's members-only folders, which answer only the signed-in shell (their feeds list each build at
 * its public address by hash instead).
 */
export function servedFrom(url: string): boolean {
  const u = checkUpdateUrl(url, DEV_REMOTE_ORIGINS);
  return typeof u !== "string" && !isStorePath(u.pathname);
}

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

/** What the shell reads of a bundle at a URL before it makes the app's record (src/lib/read-hosted.ts). */
export type HostedRead = BundleAt;

/**
 * Reads the signed bundle at `url` without keeping it whole (readBundleAt: one streamed GET when cold, by range for
 * the gaps), then checks the head as its sandbox checks
 * it (verifyRangeHead): every signature, appos.did, and a signer among the keys its DID lists. The sandbox checks it
 * all again (keys it pinned, rollback) before anything runs. Throws a BundleRangeError with code "no-list" for a
 * bundle signed without the list.
 */
export async function readHosted(
  url: string,
  didHint?: string,
  { trust, defer, stored }: { trust?: Trust; defer?: boolean; stored?: StoredRanges } = {},
): Promise<HostedRead> {
  const fetcher = prefetchDid(didHint);
  if (stored && !fitsSeed(stored)) throw new Error("Invalid update ranges.");
  const parts = stored && await Promise.all(stored.map(async ({ start, bytes }) => ({
    start, bytes: bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : bytes,
  })));
  // An update host may be unreachable even when the device appears online. Keep the current version usable.
  const signal = trust && !parts ? AbortSignal.timeout(15_000) : undefined;
  const read = await readBundleAt(url, {
    parts, verifyStartup: defer || !!stored,
    supply: parts ? undefined : supplyReact,
    fetcher: signal ? (input, init) => fetch(input, { ...init, signal }) : undefined,
  });
  if (!parseDid(read.did)) throw new Error(`"${read.did}" is not a supported DID (did:key, did:web or did:plc).`);
  const label = await labelForId(read.did);
  await verifyRangeHead(read.head, read.manifest, label, { fetcher, previous: trust?.identity });
  if (!defer) keepSeed(read.hash, read.parts);
  return read;
}

/** At most this much is kept for a sandbox to start from, and for this long. */
const SEED_BYTES = 8 * 1024 * 1024;
const SEED_MS = 120_000;
const seeds = new Map<string, { parts: KeptPart[]; at: number }>();

export type StoredRanges = { start: number; bytes: Blob | Uint8Array }[];

/** Only queue what can be handed to the sandbox in one message (boot.ts seedParts). */
function fitsSeed(parts: StoredRanges) {
  return parts.length > 0 && parts.length <= 256 &&
    parts.reduce((n, { bytes }) => n + (bytes instanceof Blob ? bytes.size : bytes.length), 0) <= SEED_BYTES;
}

export function storeRanges(parts: KeptPart[]): StoredRanges | undefined {
  if (!fitsSeed(parts)) return undefined;
  return parts.map(({ start, bytes }) => ({ start, bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]) }));
}

function keepSeed(hash: string, parts: KeptPart[]) {
  if (!fitsSeed(parts)) return;
  for (const [k, v] of seeds) if (Date.now() - v.at > SEED_MS) seeds.delete(k);
  seeds.delete(hash);
  if (seeds.size >= 2) seeds.delete(seeds.keys().next().value!);
  seeds.set(hash, { parts, at: Date.now() });
}

export function hasSeed(hash: string | undefined): boolean {
  const seed = hash ? seeds.get(hash) : undefined;
  return !!seed && Date.now() - seed.at <= SEED_MS;
}

/**
 * Streams a hosted bundle's head and small startup files in parallel with boot.html on a cold dashboard open.
 * Unverified here: the sandbox checks signatures, identity, and every file digest itself before storing or serving.
 */
export async function prefetchColdSeed(url: string, signal?: AbortSignal): Promise<{ start: number; bytes: ArrayBuffer }[] | undefined> {
  const http = new HttpRangeSource(url, signal ? (input, init) => fetch(input, { ...init, signal }) : undefined);
  const source = new KeptSource(http);
  try {
    await http.start();
    const head = await readHead(source);
    await supplyReact(head, source);
    await new RangeBundle(source, head).prefetch();
    if (signal?.aborted) return undefined;
    if (!fitsSeed(source.parts)) return undefined;
    return source.parts.map((p) => ({ start: p.start, bytes: p.bytes.slice().buffer as ArrayBuffer }));
  } catch {
    return undefined;
  } finally {
    http.stop();
  }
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

/**
 * The record of an app its host serves, made or moved to the build `read` names. Never to a release below the one here
 * (its sandbox refuses that too).
 */
export async function saveHosted(
  read: HostedRead,
  source: AppSource,
  { followsUrl = false, updating }: { followsUrl?: boolean; updating?: InstalledApp } = {},
): Promise<InstalledApp> {
  const existing = updating ?? (await appWithBundleId(read.did));
  const key = await labelForId(read.did);
  const hash = `range:${hex(await sha256(read.head.block))}`;
  // Re-read and commit in one transaction. A publisher check may have outlived a channel switch or uninstall.
  let target: IDBObjectStore | undefined;
  let prev: InstalledApp | undefined;
  if (existing) {
    target = await store("readwrite");
    prev = await req(target.get(existing.id));
    if (!prev) throw new Error("The app was removed during the install.");
  }
  if (updating && (
    !prev || prev.hash !== updating.hash || prev.bundleId !== read.did ||
    prev.updates?.pending?.hash !== updating.updates?.pending?.hash || prev.updates?.mode !== updating.updates?.mode ||
    prev.updates?.customFeed !== updating.updates?.customFeed || prev.updates?.channel !== updating.updates?.channel
  )) {
    throw new Error("The app or its update settings changed during the update.");
  }
  const m = read.manifest;
  const got = { version: m.version ?? "0", build: m.build };
  if (prev && compareReleases(got, { version: prev.version ?? "0", build: prev.build }) < 0) {
    throw new Error(`${read.url} is an older release (${releaseLabel(got)}) than the ${prev.name} here (${releaseLabel({ version: prev.version ?? "0", build: prev.build })}).`);
  }
  const app: InstalledApp = {
    ...(prev ?? { id: crypto.randomUUID(), addedAt: Date.now(), size: 0 }),
    // Nothing stored: an app installed here from its bundle gives its copy up (its sandbox drops its own as it
    // loads this build by range, and keeps the app's data).
    bundle: new ArrayBuffer(0),
    pendingBundle: undefined,
    updates: prev?.updates || updating ? {
      ...prev?.updates,
      pending: undefined,
      available: undefined,
      ...(updating && { updated: { from: updating.version, fromBuild: updating.build, ...got, at: Date.now() }, lastError: undefined }),
    } : undefined,
    key,
    bundleId: read.did,
    name: read.name ?? new URL(read.url).pathname.split("/").pop()!.replace(/\.swbn$/i, ""),
    icon: read.icon,
    source,
    bundleUrl: read.url,
    bundleHash: read.hash,
    // What the sandbox calls this build once it checked it (boot.ts loadRange): so a launch can go straight to it.
    hash,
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
  await req((target ?? await store("readwrite")).put(app));
  notifyAppsChanged();
  return app;
}

/**
 * Adds the app whose signed bundle is at `url` as an app its host serves, without downloading it, or moves the one
 * here to that build: an app installed here from its bundle too, whose stored copy then goes (its data stays, on the
 * same origin). Null for a bundle signed without a file list, which installs whole. A build below the one here is
 * refused.
 */
export async function installHosted(
  url: string,
  source: AppSource = { kind: "url", value: url },
  did?: string,
  { followsUrl = false, expectedHash }: { followsUrl?: boolean; expectedHash?: string } = {},
): Promise<AppSummary | null> {
  let read: HostedRead;
  try {
    read = await readHosted(url, did);
  } catch (e) {
    if (e instanceof BundleRangeError && e.code === "no-list") return null;
    throw e;
  }
  if (did && read.did !== did) throw new Error(`${url} isn't ${did}.`);
  if (expectedHash && expectedHash !== read.hash) throw new Error("The bundle does not match the published hash.");
  const { bundle: _, ...summary } = await saveHosted(read, source, { followsUrl });
  return summary;
}

/**
 * Moves an app its host serves to the cloud's build `hash` ("Update to join"), read by range from the cloud. Undefined
 * when that build has no signed file list: it installs whole, as before. Builds only go up.
 */
export async function moveToCloudBuild(app: InstalledApp, hash: string): Promise<{ version?: string; build?: number } | undefined> {
  const url = bundleUrl(app.bundleId, hash);
  let read: HostedRead;
  try {
    read = await readHosted(url, app.bundleId);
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
