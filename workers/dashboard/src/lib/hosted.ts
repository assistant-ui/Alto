// Apps their host serves (AUI-745): the App Store, the Alto cloud and personal hosts keep signed bundles and answer
// GET and Range for them, so the shell opens an app there without keeping it whole. Its record keeps the bundle's URL,
// hash and signed manifest. The sandbox streams the bundle on cold open, checks each file against the signed head
// (src/lib/swbn/range.ts), and caches every verified file so the app opens offline once it has run.
//
// What needs the whole bundle (a host that runs the app's LiveWorkers and lacks this build) gets it once, fetched from
// the same URL and checked like an install (appBytes).
import { addApp, appToInstallOver, broughtMarks, fetchBundle, installBundle, manifestFields, notifyAppsChanged, type AppSource, type AppSummary, type InstalledApp } from "./apps";
import { bundleHash, bytesHash, verifyRangeHead } from "./swbn/verify";
import { committed, req, store } from "./db";
import { isStorePath } from "../../store";
import { DEV_ORIGINS } from "./remote-apps";
import { removalLock } from "./remove-app";
import { prefetchDid } from "./swbn/did-fetch";
import { labelForId, parseDid, type Trust } from "./swbn/identity";
import { checkUpdateUrl, type UpdateEntry } from "./swbn/updates";
import { innerBundle, isSigned, parseSignedBundle, verifySignatures } from "./swbn/integrity";
import { manifestInfo, readManifest, type ManifestInfo } from "./swbn/manifest";
import { parseMcpListing, type McpListing } from "./swbn/mcp-listing";
import { compareReleases, releaseLabel } from "./swbn/release";
import { HttpRangeSource, KeptSource, RangeBundle, rangeHash, rangeManifest, readHead, verifyHead } from "./swbn/range";
import { readWbn } from "./swbn/wbn";
import { hex } from "./swbn/digest";
import { readBundleAt, type BundleAt } from "./read-hosted";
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
export function appManifest(app: Pick<InstalledApp, "manifest" | "bundle"> & Partial<Pick<InstalledApp, "network">>): ManifestInfo {
  if (app.manifest) return app.manifest;
  try {
    return readManifest(innerBundle(new Uint8Array(app.bundle)));
  } catch {
    // A bundle this shell can't read (a .swbn, before it moves: updates.ts moveFromSwbn): what its record kept of it, so
    // its next build's hosts are compared with the ones it had, not with none.
    return app.network ? { network: app.network } : {};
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
      if (!signed || signed.did !== app.bundleId) throw new Error(`${app.bundleUrl} doesn't hold the expected app.`);
      await verifySignatures(signed);
      if (app.bundleHash && (await bytesHash(new Uint8Array(bytes))) !== app.bundleHash) throw new Error(`${app.bundleUrl} isn't the build this app runs.`);
      return bytes;
    })();
    pending.catch(() => fetched.delete(key));
    // A few at most: one per app whose backend needed it this session.
    if (fetched.size > 8) fetched.delete(fetched.keys().next().value!);
    fetched.set(key, pending);
  }
  return pending;
}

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
    const path = typeof at === "string" ? at : at(manifestInfo(await rangeManifest(new RangeBundle(source, head))));
    if (!path) return undefined;
    const entry = head.list.files.get(path);
    if (entry?.status !== 200) return undefined;
    return new TextDecoder().decode(await new RangeBundle(source, head).file(entry));
  } finally {
    http.stop();
  }
}

/** The build's own listing (alto.mcpListing), or null when it has none or it can't be read: then a file's server answers. */
export async function builtListing(app: InstalledApp): Promise<McpListing | null> {
  const path = appManifest(app).mcpListing;
  const text = path && (await appFileText(app, `/${path}`));
  const listing = path && text !== undefined ? parseMcpListing(text, path) : null;
  return listing && !("error" in listing) ? listing : null;
}

/**
 * Reads the head, manifest, name, and icon of the signed bundle at `url` (readBundleAt), then checks the head as its
 * sandbox checks it (verifyRangeHead): every signature, alto.did, and a signer among the keys its DID lists. The
 * sandbox checks it all again (the DID's keys, rollback) before anything runs.
 */
export async function readHosted(url: string, didHint?: string, { trust }: { trust?: Trust } = {}): Promise<BundleAt> {
  const fetcher = prefetchDid(didHint);
  // An update host may be unreachable even when the device appears online. Keep the current version usable.
  const signal = trust ? AbortSignal.timeout(15_000) : undefined;
  const read = await readBundleAt(url, {
    fetcher: signal ? (input, init) => fetch(input, { ...init, signal }) : undefined,
  });
  if (!parseDid(read.did)) throw new Error(`"${read.did}" is not a supported DID (did:key, did:web or did:plc).`);
  await verifyRangeHead(read.head, read.manifest, { fetcher });
  return read;
}

/**
 * The record of an app its host serves, made or moved to the build `read` names. Never to a release below the one here
 * (its sandbox refuses that too).
 */
export async function saveHosted(
  read: BundleAt,
  source: AppSource,
  { followsUrl: asked = false, updating, installing = false, fromLink = false }: { followsUrl?: boolean; updating?: InstalledApp; installing?: boolean; fromLink?: boolean } = {},
): Promise<InstalledApp> {
  // Not over one being removed (appToInstallOver). An update of it goes on: it only rewrites the record, which the
  // removal then deletes all the same.
  const existing = updating ?? (await appToInstallOver(read.did));
  const key = await labelForId(read.did);
  const hash = await rangeHash(read.head.block);
  const write = async (): Promise<InstalledApp> => {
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
      ...(prev && !installing ? {} : { install: crypto.randomUUID() }),
      // Brought by a link, or added by the person, who then has it as any app they added (first-open.ts).
      ...(fromLink ? (prev ? {} : await broughtMarks(read.did)) : installing ? { fromLink: undefined, brought: undefined } : {}),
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
      name: read.name ?? new URL(read.url).pathname.split("/").pop()!.replace(/\.s?wbn$/i, ""),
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
      return same ? saveHosted(read, source, { followsUrl: asked, installing, fromLink }) : app;
    }
    await committed(target!.put(app));
    notifyAppsChanged();
    return app;
  };
  return existing && !updating ? removalLock(existing.id, write) : write();
}

/** A build got from `url` is the app `did` names and the build `hash` names, when they are given: else the one error. */
function mustBe(url: string, want: { did?: string; hash?: string }, got: { did: string; hash: string | undefined }): void {
  if (want.did && got.did !== want.did) throw new Error(`${url} doesn't hold the expected app.`);
  if (want.hash && want.hash !== got.hash) throw new Error("The bundle does not match the published hash.");
}

/**
 * Adds the app whose signed bundle is at `url` as an app its host serves, without downloading it, or moves the one
 * here to that build: an app installed here from its bundle too, whose stored copy then goes (its data stays, on the
 * same origin). A build below the one here is refused.
 */
export async function installHosted(
  url: string,
  source: AppSource,
  did: string | undefined,
  { followsUrl = false, expectedHash, allowed, fromLink = false }: { followsUrl?: boolean; expectedHash?: string; allowed: (did: string) => Promise<void>; fromLink?: boolean },
): Promise<AppSummary> {
  const read = await readHosted(url, did);
  mustBe(url, { did, hash: expectedHash }, read);
  await allowed(read.did);
  const { bundle: _, ...summary } = await saveHosted(read, source, { followsUrl, installing: true, fromLink });
  return summary;
}

/**
 * The one way an app is got from a URL: read by range where its host serves apps (installHosted), so nothing is
 * downloaded; else downloaded whole (`download`, fetchBundle by default) and installed. Either way it must be the app
 * `did` names and the build `hash` names, when they are given (mustBe). `fallBack`: a range
 * read that fails is downloaded whole instead (else its error is the answer). `allowed`
 * throws for an app this person may not add, before anything is read where `did` says which it is, else before anything
 * is kept (offered.ts).
 * `fromLink`: a link brings it here, not the person (first-open.ts).
 */
export async function installFrom(
  url: string,
  options: { allowed: (did: string) => Promise<void>; did?: string; hash?: string; source?: AppSource; followsUrl?: boolean; fallBack?: boolean; download?: () => Promise<ArrayBuffer>; fromLink?: boolean },
): Promise<AppSummary> {
  const { did, hash, source = { kind: "url", value: url }, followsUrl, fallBack = false, download = () => fetchBundle(url), allowed, fromLink } = options;
  // The DID an app here moved from: that app, as it moved (did-moves.ts), not a second copy on the old DID.
  const moved = did ? (await (await import("./did-moves")).movedApp(did)).app : undefined;
  if (moved && moved.bundleId !== did) return moved;
  // Asked before anything is read: a no is the answer, not a reason to download it whole.
  if (did) await allowed(did);
  const known = did ? async () => {} : allowed;
  if (servedFrom(url)) {
    const hosted = installHosted(url, source, did, { followsUrl, expectedHash: hash, allowed: known, fromLink });
    const got = await (fallBack ? hosted.catch(() => null) : hosted);
    if (got) return got;
  }
  const bytes = await download();
  if (did || hash) {
    const signed = isSigned(new Uint8Array(bytes));
    mustBe(url, { did, hash }, { did: signed ? parseSignedBundle(new Uint8Array(bytes)).did : "", hash: signed && hash ? await bundleHash(bytes) : undefined });
  }
  if (isSigned(new Uint8Array(bytes))) await known(parseSignedBundle(new Uint8Array(bytes)).did);
  return installBundle(bytes, source, { fromLink });
}

/** What a feed says of one of its builds: where it is and, from most, which it is. */
type Named = Pick<UpdateEntry, "src" | "hash">;

/**
 * The build a feed names, read at its host before the person is asked about it or anything is kept. Throws when another
 * app is there, or another build than the feed's. Undefined for one Alto would have to download whole (servedFrom).
 */
export async function readBuild(build: Named, did: string): Promise<BundleAt | undefined> {
  if (!servedFrom(build.src)) return undefined;
  const read = await readHosted(build.src, did);
  mustBe(build.src, { did, hash: build.hash }, read);
  return read;
}

/** Adds the build a feed names (installFrom). Every feed's goes through here: its hash comes along, so none can leave it out. */
export const installBuild = (build: Named, options: Omit<Parameters<typeof installFrom>[1], "hash" | "did"> & { did: string }): Promise<AppSummary> => installFrom(build.src, { ...options, hash: build.hash });
