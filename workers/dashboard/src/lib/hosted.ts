// Apps their host serves (AUI-745): the App Store, the appOS cloud and personal hosts keep signed bundles and answer
// GET and Range for them, so the shell opens an app there without keeping it whole. Its record keeps the bundle's URL,
// hash and signed manifest. A queued update also keeps its startup ranges until activation. The sandbox reads the
// gaps by range, and checks each file against the bundle's signed file list (src/lib/swbn/range.ts), caching what it
// checked, so the app opens offline once it has run.
//
// What needs the whole bundle (a host that runs the app's LiveWorkers and lacks this build) gets it once, fetched from
// the same URL and checked like an install (appBytes). A bundle signed without a file list is refused: it is signed
// again (appos resign).
import { addApp, appWithBundleId, fetchBundle, installBundle, listApps, manifestFields, sandboxTrust, notifyAppsChanged, updateApp, type AppSource, type AppSummary, type InstalledApp } from "./apps";
import { bundleHash, verifyRangeHead } from "./swbn/verify";
import { sha512Hex } from "./swbn/digest";
import { req, store } from "./db";
import { isStorePath } from "../../store";
import { DEV_ORIGINS } from "./remote-apps";
import { prefetchDid } from "./swbn/did-fetch";
import { labelForId, parseDid, type Trust } from "./swbn/identity";
import { checkUpdateUrl } from "./swbn/updates";
import { innerBundle, isSigned, parseSignedBundle, verifySignatures } from "./swbn/integrity";
import { readManifest, type ManifestInfo } from "./swbn/manifest";
import { compareReleases, releaseLabel } from "./swbn/release";
import { HttpRangeSource, KeptSource, RangeBundle, rangeHash, readHead, type KeptPart } from "./swbn/range";
import { supplyReact } from "./react-runtime";
import { readBundleAt, readIcon, type BundleAt } from "./read-hosted";
import { didSource, hostedOverPin, keepPin } from "./app-source";

/**
 * Whether an app's sandbox can read a bundle at `url` itself: https on a public host (or a dev server's), and not in
 * one of the App Store's members-only folders, which answer only the signed-in shell (their feeds list each build at
 * its public address by hash instead).
 */
export function servedFrom(url: string): boolean {
  const u = checkUpdateUrl(url, DEV_ORIGINS);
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
      if (!signed || signed.webBundleId !== app.bundleId) throw new Error(`${app.bundleUrl} doesn't hold the expected app.`);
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
type HostedRead = BundleAt & { startup?: Promise<BundleAt> };

/**
 * Reads the signed bundle at `url` without keeping it whole (readBundleAt: one streamed GET when cold, by range for
 * the gaps), then checks the head as its sandbox checks
 * it (verifyRangeHead): every signature, appos.did, and a signer among the keys its DID lists. The sandbox checks it
 * all again (the DID's keys, rollback) before anything runs. A bundle signed without the file list is refused
 * (readHead's "no-list").
 */
export async function readHosted(
  url: string,
  didHint?: string,
  { trust, defer, stored, picker, iconOnly }: {
    trust?: Trust; defer?: boolean; stored?: StoredRanges; picker?: AbortSignal; iconOnly?: boolean;
  } = {},
): Promise<HostedRead> {
  const fetcher = prefetchDid(didHint);
  if (stored && !fitsSeed(stored)) throw new Error("The downloaded update couldn't be used. Check for updates again.");
  const parts = stored && await Promise.all(stored.map(async ({ start, bytes }) => ({
    start, bytes: bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : bytes,
  })));
  // An update host may be unreachable even when the device appears online. Keep the current version usable.
  const signal = picker ?? (trust && !parts ? AbortSignal.timeout(15_000) : undefined);
  // A file app can reach the same verification below while its startup bytes and icon are still arriving.
  const read = await new Promise<HostedRead>((resolve, reject) => {
    const startup = readBundleAt(url, {
      parts, startup: defer || stored ? "required" : iconOnly ? "skip" : "prefetch",
      supply: parts ? undefined : supplyReact,
      fetcher: signal ? (input, init) => fetch(input, { ...init, signal }) : undefined,
      onPicker: picker && ((meta) => resolve({ ...meta, startup })),
    });
    startup.then(resolve, reject);
  });
  if (!parseDid(read.did)) throw new Error(`"${read.did}" is not a supported DID (did:key, did:web or did:plc).`);
  await verifyRangeHead(read.head, read.manifest, { fetcher });
  if (!defer && !read.startup && !iconOnly) keepSeed(read.hash, read.parts);
  return read;
}

/** At most this much is kept for a sandbox to start from, and for this long. */
const SEED_BYTES = 8 * 1024 * 1024;
const SEED_MS = 120_000;
interface Seed {
  parts: KeptPart[];
  at: number;
  loading?: { done: Promise<void>; abort: AbortController };
}
const seeds = new Map<string, Seed>();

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

function keepSeed(hash: string, parts: KeptPart[]): Seed | undefined {
  if (!fitsSeed(parts)) return;
  for (const [k, v] of seeds) if (Date.now() - v.at > SEED_MS) seeds.delete(k);
  seeds.delete(hash);
  if (seeds.size >= 2) seeds.delete(seeds.keys().next().value!);
  const seed = { parts, at: Date.now() };
  seeds.set(hash, seed);
  return seed;
}

/** A late icon must still belong to the installed build. */
function saveIcon(id: string, read: HostedRead, icon: string) {
  return updateApp(id, { icon }, {
    notify: true, when: (current) => !current.icon && current.bundleHash === read.hash && current.bundleId === read.did,
  });
}

/** The picker has the verified head. Complete its seed in place, even if the first file is opening already. */
function finishPicker(app: AppSummary, read: HostedRead, abort: AbortController) {
  if (!read.startup) return;
  const seed = keepSeed(read.hash, read.parts);
  const timer = setTimeout(() => abort.abort(), 10_000);
  const done = read.startup.then(({ parts, icon }) => {
    if (seed && fitsSeed(parts)) seed.parts = parts;
    if (icon) void saveIcon(app.id, read, icon).catch(() => {});
  }, () => {
    // Keep the head. WebKit also cancels the stream during navigation, before pagehide, when it refuses
    // new fetches. Retry the icon only if this page paints again. Otherwise fillMissingIcons handles it.
    const file = read.iconFile;
    if (file) requestAnimationFrame(() => {
      void readIcon(read.url, read.head, file).then((icon) => icon ? saveIcon(app.id, read, icon) : undefined).catch(() => {});
    });
  }).finally(() => {
    clearTimeout(timer);
    if (seed) seed.loading = undefined;
  });
  if (seed) seed.loading = { done, abort };
}

/** The Store can keep optional offline downloads out of an ongoing first open. */
export function loadingSeed(hash: string | undefined): Promise<void> | undefined {
  return hash ? seeds.get(hash)?.loading?.done : undefined;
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
export async function takeSeed(hash: string | undefined): Promise<{ start: number; bytes: ArrayBuffer }[] | undefined> {
  if (!hash) return;
  const seed = seeds.get(hash);
  if (!seed) return;
  // An immediate New file shares the Store install's stream. If it stalls, hand over the head and let
  // the sandbox fetch the gaps. Ordinary cold opens never wait for a speculative download.
  if (seed.loading) {
    const { done, abort } = seed.loading;
    const timer = setTimeout(() => abort.abort(), 2000);
    await done;
    clearTimeout(timer);
  }
  if (seeds.get(hash) === seed) seeds.delete(hash);
  if (Date.now() - seed.at > SEED_MS) return;
  return seed.parts.map((p) => ({ start: p.start, bytes: p.bytes.slice().buffer as ArrayBuffer }));
}

/**
 * The record of an app its host serves, made or moved to the build `read` names. Never to a release below the one here
 * (its sandbox refuses that too).
 */
export async function saveHosted(
  read: HostedRead,
  source: AppSource,
  { followsUrl: asked = false, updating }: { followsUrl?: boolean; updating?: InstalledApp } = {},
): Promise<InstalledApp> {
  const existing = updating ?? (await appWithBundleId(read.did));
  const key = await labelForId(read.did);
  const hash = await rangeHash(read.head.block);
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
  // A pinned app takes only its key's builds, an Open by URL too, and never follows a URL (src/lib/app-source.ts).
  const followsUrl = hostedOverPin(prev, read.head.signed, asked);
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
    // its DID, not this URL: the DID gives its builds (src/lib/app-source.ts). bundleUrl is where this build is.
    source: keepPin(prev?.source, didSource(source, read.did, read.manifest.update)),
    bundleUrl: read.url,
    bundleHash: read.hash,
    // What the sandbox calls this build once it checked it (boot.ts loadRange): so a launch can go straight to it.
    hash,
    followsUrl: followsUrl || undefined,
    manifest: m,
    ...manifestFields(m),
    // An Open by URL follows the URL, not a feed.
    ...(followsUrl && { updateUrl: undefined, channels: undefined }),
    ...(prev?.bundleHash !== read.hash && { sandbox: undefined, problem: undefined }),
  };
  if (!prev) {
    Object.assign(app, await (await import("./origins")).newPlacement(app));
    // Another install of this DID got here first (a second open, another tab): this build moves that app instead.
    const same = await addApp(app);
    return same ? saveHosted(read, source, { followsUrl: asked }) : app;
  }
  await req(target!.put(app));
  notifyAppsChanged();
  return app;
}

/** A build got from `url` is the app `did` names and the build `hash` names, when they are given: else the one error. */
function mustBe(url: string, want: { did?: string; hash?: string }, got: { did: string; hash: string | undefined }): void {
  if (want.did && got.did !== want.did) throw new Error(`${url} doesn't hold the expected app.`);
  if (want.hash && want.hash !== got.hash) throw new Error("The bundle does not match the published hash.");
}

/**
 * Adds the app whose signed bundle is at `url` as an app its host serves, without downloading it, or moves the one
 * here to that build: an app installed here from its bundle too, whose stored copy then goes (its data stays, on the
 * same origin). A build below the one here is refused, and so is a bundle signed without a file list.
 */
export async function installHosted(
  url: string,
  source: AppSource = { kind: "url", value: url },
  did?: string,
  { followsUrl = false, expectedHash }: { followsUrl?: boolean; expectedHash?: string } = {},
): Promise<AppSummary> {
  const picker = did && expectedHash && !followsUrl ? new AbortController() : undefined;
  try {
    const read = await readHosted(url, did, { picker: picker?.signal });
    mustBe(url, { did, hash: expectedHash }, read);
    const { bundle: _, ...summary } = await saveHosted(read, source, { followsUrl });
    if (picker) finishPicker(summary, read, picker);
    return summary;
  } catch (e) {
    picker?.abort();
    throw e;
  }
}

/**
 * The one way an app is got from a URL: read by range where its host serves apps (installHosted), so nothing is
 * downloaded; else downloaded whole (`download`, fetchBundle by default) and installed. Either way it must be the app
 * `did` names and the build `hash` names, when they are given (mustBe). `fallBack`: a range
 * read that fails is downloaded whole instead (else its error is the answer).
 */
export async function installFrom(
  url: string,
  options: { did?: string; hash?: string; source?: AppSource; followsUrl?: boolean; fallBack?: boolean; download?: () => Promise<ArrayBuffer> } = {},
): Promise<AppSummary> {
  const { did, hash, source = { kind: "url", value: url }, followsUrl, fallBack = false, download = () => fetchBundle(url) } = options;
  if (servedFrom(url)) {
    const hosted = installHosted(url, source, did, { followsUrl, expectedHash: hash });
    const got = await (fallBack ? hosted.catch(() => null) : hosted);
    if (got) return got;
  }
  const bytes = await download();
  if (did || hash) {
    const signed = isSigned(new Uint8Array(bytes));
    mustBe(url, { did, hash }, { did: signed ? parseSignedBundle(new Uint8Array(bytes)).webBundleId : "", hash: signed && hash ? await bundleHash(bytes) : undefined });
  }
  return installBundle(bytes, source);
}

/** Hosted builds confirmed to have no icon. A failed download is retried on the next start. */
const ICON_CHECKED = "appos:icon-checked";

/** If the picker closed during installation, recover the icon from the same verified build, one app at a time. */
export async function fillMissingIcons(): Promise<void> {
  let checked: string[] = [];
  try {
    const saved = JSON.parse(localStorage.getItem(ICON_CHECKED) ?? "[]");
    if (Array.isArray(saved)) checked = saved;
  } catch {
    // Unreadable: read again.
  }
  for (const app of await listApps()) {
    if (app.icon || !app.bundleUrl || !app.bundleHash || checked.includes(app.bundleHash) || !navigator.onLine) continue;
    try {
      // Only the head, HTML, manifest and icon. Don't download the app's code or displace an opening app's seed.
      const read = await readHosted(app.bundleUrl, app.bundleId, { trust: sandboxTrust(app), iconOnly: true });
      if (read.hash !== app.bundleHash || read.did !== app.bundleId) continue;
      if (read.icon) await saveIcon(app.id, read, read.icon);
      else {
        checked = [...checked, read.hash].slice(-50);
        try {
          localStorage.setItem(ICON_CHECKED, JSON.stringify(checked));
        } catch {
          // Not kept: read again next start.
        }
      }
    } catch {
      // The host is away: the next start tries again.
    }
  }
}
