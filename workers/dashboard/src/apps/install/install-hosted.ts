import { addApp, notifyAppsChanged } from "../records/store";
import { broughtMarks, type Opened } from "./opened";
import { fetchBundle } from "../bundles/bytes";
import { getHomeLayout } from "../../shell/home/layout";
import { manifestFields, type AppSource, type AppSummary, type InstalledApp } from "../records/model";
import { showOnHome } from "../../shell/home/actions";
import { bundleHash } from "../../../../../packages/app-bundle/src/swbn/verify";
import { committed, req, store } from "../../lib/db";
import { removalLock } from "../../lib/remove-app";
import { labelForId } from "../../../../../packages/app-bundle/src/swbn/identity";
import { isSigned, parseSignedBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { compareReleases, releaseLabel } from "../../../../../packages/app-bundle/src/swbn/release";
import { rangeHash } from "../../../../../packages/app-bundle/src/swbn/range";
import type { BundleAt } from "../../lib/read-hosted";
import { didSource, hostedOverPin, keepPin } from "./app-source";
import type { movedApp } from "../../lib/did-moves";
import { offered } from "./offered";
import { appToInstallOver, installBundle } from "./install-bundle";
import { servedFrom, readHosted, checkExpectedBuild, type FeedBuild, keepRead } from "../bundles/hosted";

/**
 * The record of an app its host serves, made or moved to the build `read` names. Never to a release below the one here
 * (its sandbox refuses that too).
 */
export async function saveHosted(
  read: BundleAt,
  source: AppSource,
  { followsUrl: asked = false, updating, installing = false, opened }: { followsUrl?: boolean; updating?: InstalledApp; installing?: boolean; opened?: Opened } = {},
): Promise<InstalledApp> {
  // Not over one being removed (appToInstallOver). An update of it goes on: it only rewrites the record, which the
  // removal then deletes all the same.
  const existing = updating ?? (await appToInstallOver(read.did));
  const key = await labelForId(read.did);
  const hash = await rangeHash(read.head.block);
  // Read before the transaction, which no other wait may come into.
  const home = opened && (await getHomeLayout());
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
    // A pinned app takes only its key's builds, an Open by URL too, and never follows a URL (src/apps/install/app-source.ts).
    const followsUrl = hostedOverPin(prev, read.head.signed, asked);
    const m = read.manifest;
    const got = { version: m.version ?? "0", build: m.build };
    if (prev && compareReleases(got, { version: prev.version ?? "0", build: prev.build }) < 0) {
      throw new Error(`${read.url} is an older release (${releaseLabel(got)}) than the ${prev.name} here (${releaseLabel({ version: prev.version ?? "0", build: prev.build })}).`);
    }
    const app: InstalledApp = {
      ...(prev ?? { id: crypto.randomUUID(), addedAt: Date.now(), size: 0 }),
      ...(prev && !installing ? {} : { install: crypto.randomUUID() }),
      // Brought by a link or a try, or added by the person, who then has it as any app they added (first-open.ts).
      ...(home ? broughtMarks(home, read.did, opened!, prev) : installing ? { fromLink: undefined, brought: undefined } : {}),
      // Nothing stored: an app installed here from its bundle gives its copy up (its sandbox drops its own as it
      // loads this build by range, and keeps the app's data).
      bundle: new ArrayBuffer(0),
      pendingBundle: undefined,
      updates: prev?.updates || updating ? {
        ...prev?.updates,
        pending: undefined,
        available: undefined,
        newest: undefined,
        ...(updating && { updated: { from: updating.version, fromBuild: updating.build, ...got, at: Date.now() }, lastError: undefined }),
      } : undefined,
      key,
      bundleId: read.did,
      name: read.name ?? new URL(read.url).pathname.split("/").pop()!.replace(/\.s?wbn$/i, ""),
      icon: read.icon,
      // its DID, not this URL: the DID gives its builds (src/apps/install/app-source.ts). bundleUrl is where this build is.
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
      Object.assign(app, await (await import("../../lib/origins")).newPlacement(app));
      // Another install of this DID got here first (a second open, another tab): this build moves that app instead.
      const same = await addApp(app);
      return same ? saveHosted(read, source, { followsUrl: asked, installing, opened }) : app;
    }
    await committed(target!.put(app));
    notifyAppsChanged();
    if (prev.brought && !app.brought && !opened) await showOnHome([app.id]);
    return app;
  };
  return existing && !updating ? removalLock(existing.id, write) : write();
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
  { followsUrl = false, expectedHash, allowed, opened, until }: { followsUrl?: boolean; expectedHash?: string; allowed: (did: string) => Promise<void>; opened?: Opened; until?: AbortSignal },
): Promise<AppSummary> {
  const read = await readHosted(url, did, { until });
  checkExpectedBuild(url, { did, hash: expectedHash }, read);
  await allowed(read.did);
  const { bundle: _, ...summary } = await saveHosted(read, source, { followsUrl, installing: true, opened });
  if (!followsUrl) keepRead(read);
  return summary;
}

/**
 * The one way an app is got from a URL: read by range where its host serves apps (installHosted), so nothing is
 * downloaded; else downloaded whole (`download`, fetchBundle by default) and installed. Either way it must be the app
 * `did` names and the build `hash` names, when they are given (checkExpectedBuild). `fallBack`: a range
 * read that fails is downloaded whole instead (else its error is the answer). `allowed`
 * throws for an app this person may not add, before anything is read where `did` says which it is, else before anything
 * is kept (offered.ts).
 * `opened`: why it comes here without the person adding it. `until`: as readHosted's.
 * `moved`: what movedApp says of `did`, where it was asked already.
 */
export async function installFrom(
  url: string,
  options: { allowed: (did: string) => Promise<void>; did?: string; hash?: string; source?: AppSource; followsUrl?: boolean; fallBack?: boolean; download?: () => Promise<ArrayBuffer>; opened?: Opened; until?: AbortSignal; moved?: ReturnType<typeof movedApp> },
): Promise<AppSummary> {
  const { did, hash, source = { kind: "url", value: url }, followsUrl, fallBack = false, download = () => fetchBundle(url), allowed, opened, until } = options;
  // The DID an app here moved from: that app, as it moved (did-moves.ts), not a second copy on the old DID.
  const moved = did ? (await (options.moved ?? (await import("../../lib/did-moves")).movedApp(did))).app : undefined;
  if (moved && moved.bundleId !== did) return moved;
  // Asked before anything is read: a no is the answer, not a reason to download it whole.
  if (did) await allowed(did);
  const known = did ? async () => {} : allowed;
  if (servedFrom(url)) {
    const hosted = installHosted(url, source, did, { followsUrl, expectedHash: hash, allowed: known, opened, until });
    const got = await (fallBack ? hosted.catch(() => null) : hosted);
    if (got) return got;
  }
  const bytes = await download();
  const input = new Uint8Array(bytes);
  const signed = isSigned(input) ? parseSignedBundle(input) : undefined;
  if (did || hash) {
    checkExpectedBuild(url, { did, hash }, { did: signed?.did ?? "", hash: signed && hash ? await bundleHash(bytes) : undefined });
  }
  if (signed) await known(signed.did);
  return installBundle(bytes, source, { opened });
}

/** Adds the build a feed names (installFrom). Every feed's goes through here: its hash comes along, so none can leave it out. */
export const installBuild = (build: FeedBuild, options: Omit<Parameters<typeof installFrom>[1], "hash" | "did"> & { did: string }): Promise<AppSummary> => installFrom(build.src, { ...options, hash: build.hash });

/**
 * Adds the app whose bundle is at a URL (the App Store, install links, an agent's install). Its host serves it: read by
 * range, nothing downloaded (src/apps/bundles/hosted.ts). Downloaded and installed whole only from a URL its sandbox can't read
 * (servedFrom).
 */
export async function installFromUrl(url: string): Promise<AppSummary> {
  return installFrom(new URL(url, location.href).href, { allowed: offered });
}
