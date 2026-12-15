// OS-level updates for installed apps. The formats and rules are in
// swbn/updates.ts; this file schedules checks and applies updates.
//
// An app takes part when its signed manifest names an update manifest
// (appos.update). Other apps (made here, dev apps, did:key apps without
// one) update only by being installed or pushed again, or, opened on a
// host's file, to the newer build that host names (appForHostFile).
//
// Channels: the manifest may name more feeds (appos.channels, like beta).
// App info picks one per device, or a custom feed URL; the URL rules and
// every install check stay the same whichever feed it is.
//
// Check: fetch the channel's updates.json straight from its host, which
// must send CORS (fetchPublished; no proxy since AUI-856), pick the highest
// build above the installed one (swbn/release.ts). Then, by the app's setting:
//   auto (default)  verify it and queue it for the next launch;
//   ask             show "Update available" in App info and a badge;
//   off             never check (a manual check still offers it).
// Automatic checks never replace a running frontend or backend. Hosted
// updates keep the verified startup ranges, other updates keep the whole bundle.
// Recheck at activation, once no other pane or tab is running the app.
// Explicit installs and "Update to join" still switch builds immediately.
//
// A build whose appos.network lists a host the installed one doesn't is never installed on its own, whichever way it
// came (a feed, a host's file, the cloud's build): it is held (UpdateState.held) and appOS asks as the app next opens,
// naming the new hosts (askHeld). Allow installs it; Not now keeps the installed build until the app opens again.
//
// Check in the background at launch, every CHECK_INTERVAL_MS and by hand.
import { authorLine } from "./publisher";
import {
  getApp,
  listApps,
  replaceBundle,
  updateApp,
  verifySigned,
  sandboxTrust,
  type AppSummary,
  type InstalledApp,
  type UpdateState,
  type VerifiedSummary,
} from "./apps";
import { runningApps } from "./logs";
import { CloudError, latestCloudBundleOrThrow, signedInFetch } from "./cloud";
import { bundleUrl } from "./bundle-url";
import { appHash, appManifest, isHosted, readHosted, saveHosted, servedFrom, storeRanges, type StoredRanges } from "./hosted";
import { addedHosts, hostsText } from "./swbn/network";
import { askNetworkUpdate } from "./network-question";
import { shownName } from "./shown-name";
import { asTrust, followedFeed, PublisherUnavailableError } from "./swbn/identity";
import { bundleHash, identitySummary, type VerifiedBundle } from "./swbn/verify";
import { sha256Hex, sha512Hex } from "./swbn/digest";
import { confirmTrust, hiddenBootFrame } from "./sandbox-frame";
import { bootTarget } from "./origins";
import { DEV_ORIGINS } from "./remote-apps";
import { isSigned, parseSignedBundle, type SignedBundle } from "./swbn/integrity";
import { pinRefuses } from "./app-source";
import { readCapped } from "./swbn/did-fetch";
import { DEFAULT_CHANNEL, readManifest, type ManifestInfo } from "./swbn/manifest";
import { compareReleases, releaseLabel, type Release } from "./swbn/release";
import { LiveWorkerHostClient } from "./live-workers/host-client";
import { loadHosts } from "./live-workers/saved-hosts";
import { CLOUD, parseLiveWorkerId } from "./live-workers/model";
import {
  UpdateError,
  channelFeed,
  checkUpdateUrl,
  fetchPublished,
  parseUpdateManifest,
  pickUpdate,
  type UpdateEntry,
  type UpdateMode,
} from "./swbn/updates";


const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** How often the scheduler looks for apps that are due a check. */
const SCAN_MS = 15 * 60 * 1000;
/** The first scan waits this long after appOS loads. */
const FIRST_SCAN_MS = 5000;
const STAGE_TIMEOUT_MS = 90_000;

type CheckResult =
  | { status: "skipped" }
  | { status: "none" }
  | { status: "available"; version: string; build?: number }
  | { status: "ready"; version: string; build?: number }
  | { status: "updated"; version: string; build?: number }
  | { status: "held"; version: string; build?: number; hosts: string[] }
  | { status: "failed"; error: string };

type Held = NonNullable<UpdateState["held"]>;

/** A newer build that may reach hosts the installed one may not: held for the person's OK (askHeld). */
class NetworkHeld extends UpdateError {
  constructor(readonly held: Held) {
    super(`${releaseLabel(held)} wants to reach ${hostsText(held.hosts)}: it waits for your OK.`);
  }
}

export function updateMode(app: Pick<AppSummary, "updates">): UpdateMode {
  return app.updates?.mode ?? "auto";
}

type FeedFields = Pick<AppSummary, "updateUrl" | "channels" | "updates" | "bundleId" | "trust" | "followsUrl">;

/**
 * The app's stable feed: its DID document's AppOSUpdates entry, as this shell last read it (its identity check, every
 * KEYS_RECHECK_MS while the app runs), else the bundle's appos.update (identity.ts followedFeed). An app opened by URL
 * follows the URL, not a feed.
 */
const withStable = (app: FeedFields) => ({ ...app, updateUrl: app.followsUrl ? undefined : followedFeed(app.bundleId, app.trust?.identity, app.updateUrl) });

/** The channel App info shows: "custom", a manifest channel, or "stable". */
export function currentChannel(app: FeedFields): string {
  if (app.updates?.customFeed) return "custom";
  const c = app.updates?.channel;
  return c && app.channels?.[c] ? c : DEFAULT_CHANNEL;
}

/** The feed this device follows for the app: a custom URL, its channel's, or the stable one (withStable). */
export function feedUrl(app: FeedFields): string | undefined {
  if (app.updates?.customFeed) return app.updates.customFeed;
  return channelFeed(withStable(app), currentChannel(app));
}

/**
 * The channels App info offers: "stable" (withStable: the DID's feed, else appos.update) if the app has one,
 * then the manifest's channels this dashboard may fetch.
 */
export function channelOptions(app: FeedFields): { name: string; url: string }[] {
  const out: { name: string; url: string }[] = [];
  const stable = withStable(app).updateUrl;
  if (stable) out.push({ name: DEFAULT_CHANNEL, url: stable });
  for (const [name, url] of Object.entries(app.channels ?? {})) {
    if (typeof checkUpdateUrl(url, DEV_ORIGINS) !== "string") out.push({ name, url });
  }
  return out;
}

/** True if the app follows an update feed, so appOS updates it. */
export function takesUpdates(app: FeedFields): boolean {
  return typeof feedUrl(app) === "string" || channelOptions(app).length > 0;
}

const releaseOf = (x: { version?: string; build?: number }) => ({ version: x.version ?? "0", build: x.build });

/**
 * Follows another channel ("stable", a manifest channel) or a custom feed
 * URL, then checks it. A build already above the new feed's newest stays
 * installed: builds only go up, so switching back waits for a newer build.
 */
export async function setChannel(id: string, choice: { channel: string } | { customFeed: string }): Promise<CheckResult> {
  const app = await getApp(id);
  if (!app) return { status: "skipped" };
  if ("customFeed" in choice) {
    const url = checkUpdateUrl(choice.customFeed.trim(), DEV_ORIGINS);
    if (typeof url === "string") {
      const error = `That feed URL is not allowed: ${url}.`;
      await updateApp(id, { updates: { lastError: error } }, { notify: true });
      return { status: "failed", error };
    }
    await updateApp(
      id,
      { pendingBundle: undefined, updates: { pending: undefined, customFeed: url.href, channel: undefined, available: undefined, lastError: undefined } },
      { notify: true },
    );
  } else {
    const channel = choice.channel === DEFAULT_CHANNEL || !app.channels?.[choice.channel] ? undefined : choice.channel;
    await updateApp(
      id,
      { pendingBundle: undefined, updates: { pending: undefined, channel, customFeed: undefined, available: undefined, lastError: undefined } },
      { notify: true },
    );
  }
  // A check that started on the old feed must not stand in for this one.
  await running.get(id)?.catch(() => undefined);
  return checkForUpdate(id, { manual: true });
}

export async function setUpdateMode(id: string, mode: UpdateMode): Promise<void> {
  await updateApp(id, mode === "auto" ? { updates: { mode } } : {
    pendingBundle: undefined, updates: { mode, pending: undefined },
  }, { notify: true });
  // Switching to auto stages what was only offered.
  if (mode === "auto") {
    const app = await getApp(id);
    if (app?.updates?.available) void checkForUpdate(id);
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function publishedFetch(type: "manifest" | "bundle", url: string): Promise<Uint8Array> {
  // A feed on this dashboard's own origin goes with the sign-in: App Store apps' feeds are for signed-in members only
  // (workers/dashboard/store.ts). Everything else is read straight from its host, which must send CORS (no proxy: AUI-856).
  const own = new URL(url).origin === location.origin;
  if (!own) {
    const checked = checkUpdateUrl(url, DEV_ORIGINS);
    if (typeof checked === "string") throw new UpdateError(`The update URL is not allowed: ${checked}.`);
    return fetchPublished(checked, type).catch((error: unknown) => {
      throw new UpdateError(message(error));
    });
  }
  let res: Response;
  try {
    res = await signedInFetch(url, { cache: "no-store" });
  } catch (error) {
    throw new UpdateError(`Could not reach the update server: ${message(error)}`);
  }
  if (!res.ok) {
    // Its body, too, gets MANIFEST_BODY_MS: an error that stalls mid-body says only its status.
    const detail = await readCapped(res, ERROR_BODY_MAX, MANIFEST_BODY_MS)
      .then((bytes) => {
        const j = JSON.parse(new TextDecoder().decode(bytes)) as { error?: unknown; message?: unknown };
        return typeof j?.message === "string" ? j.message : typeof j?.error === "string" ? j.error : undefined;
      })
      .catch(() => undefined);
    throw new UpdateError(detail ?? `Something went wrong (${res.status}). Try again.`);
  }
  if (type === "bundle") return new Uint8Array(await res.arrayBuffer());
  // A manifest is small: one whose body stalls after its headers gives up after MANIFEST_BODY_MS and lets go of the
  // request, as a cross-origin read does (fetchPublished), so it never holds up the other apps' checks behind it.
  const bytes = await readCapped(res, Number.POSITIVE_INFINITY, MANIFEST_BODY_MS).catch(() => {
    throw new UpdateError("The update server stopped sending the manifest.");
  });
  return bytes!;
}

/** How long a manifest's body may take on this origin, once its headers came. */
const MANIFEST_BODY_MS = 10_000;
/** The most of an error's body read for its message. */
const ERROR_BODY_MAX = 64 * 1024;

interface Staged {
  hash: string;
  primaryPath: string;
  version: string;
  build?: number;
  identity: VerifiedSummary;
  applied: boolean;
  /** The build the origin now serves (a quick open asks for it), and what the shell keeps for it next. */
  bundleHash?: string;
  trust?: unknown;
  /** The shell's own install checks of the bundle (verifySigned), which the store takes as they are. */
  verified: VerifiedBundle;
  /** The origin that staged it: the app's, placed (src/lib/origins.ts bootTarget). */
  origin: string;
}

/**
 * Runs the sandbox's install checks in the shell (verifySigned: who signed it, against the keys its DID lists now),
 * then hands the bundle to the app's sandbox origin, in a hidden boot page, for its own. With `apply` the origin
 * stores it. The shell checks first because the sandbox may take an update while the DID document can't be read,
 * and the shell would then refuse to store a build the sandbox holds.
 */
async function stage(app: InstalledApp, bundle: ArrayBuffer, apply: boolean): Promise<Staged> {
  const verified = await verifySigned(new Uint8Array(bundle));
  // The origin the app runs on now (placed first), with the salt it needs there (src/lib/origins.ts).
  const { origin, url } = await bootTarget(app);
  const copy = bundle.slice(0);
  const answer = await hiddenBootFrame(
    url,
    (post) => post({ type: "appos:stage", bundle: copy, apply, current: releaseOf(app), trust: sandboxTrust(app) }, [copy]),
    ["appos:staged"],
    {
      timeoutMs: STAGE_TIMEOUT_MS,
      makeError: (code, message) =>
        code === "no-sandbox"
          ? new UpdateError("The app's sandbox did not answer.")
          : new UpdateError(message),
    },
  ).done;
  return { ...(answer as unknown as Omit<Staged, "verified" | "origin">), verified, origin };
}

/**
 * Whether the app's copy may run `bundle`, a signed build of it, asked of the copy's own origin in a hidden boot page
 * (appos:stage, not stored, newer than nothing): the copy keeps which builds it may run (its floor, from each build's
 * appos.minimumBuild, and the build that ran under each number), not the shell. Rejects with the copy's reason.
 */
export async function copyTakes(app: InstalledApp, bundle: ArrayBuffer): Promise<void> {
  const { url } = await bootTarget(app);
  const copy = bundle.slice(0);
  await hiddenBootFrame(url, (post) => post({ type: "appos:stage", bundle: copy, apply: false, trust: sandboxTrust(app) }, [copy]), ["appos:staged"], {
    timeoutMs: STAGE_TIMEOUT_MS,
    makeError: (code, message) => new UpdateError(code === "no-sandbox" ? "The app's sandbox did not answer." : message),
  }).done;
}

/**
 * The checks every update makes of a build it found, before its signatures (stage, readHosted): signed as this app,
 * the hash and release its feed entry named (when it came from one), and newer than the installed build. Last, one
 * whose appos.network adds hosts throws NetworkHeld (`via`: where it is installed from once allowed), unless the
 * person allowed this very build.
 */
function checkUpdate(
  found: { did: string; hash: string; release: Release & { version: string }; network: ManifestInfo["network"]; signed: Pick<SignedBundle, "signatures"> },
  app: InstalledApp,
  via: Pick<Held, "from" | "src">,
  entry?: UpdateEntry,
) {
  if (found.did !== app.bundleId) throw new UpdateError("This update is signed by a different publisher, so appOS didn't install it.");
  // A pinned app takes only its key's builds (src/lib/app-source.ts).
  const refused = pinRefuses(app, found.signed);
  if (refused) throw new UpdateError(refused);
  if (entry?.hash && entry.hash !== found.hash) throw new UpdateError("The update does not match the published hash.");
  if (entry && (found.release.version !== entry.version || found.release.build !== entry.build)) {
    throw new UpdateError(`The update manifest says ${releaseLabel(entry)}, but the bundle is ${releaseLabel(found.release)}.`);
  }
  if (compareReleases(found.release, releaseOf(app)) <= 0) {
    throw new UpdateError(`${releaseLabel(found.release)} is not newer than ${releaseLabel(releaseOf(app))}.`);
  }
  const hosts = addedHosts(appManifest(app).network, found.network);
  const held = app.updates?.held;
  if (hosts.length && !(held?.allowed && held.hash === found.hash)) throw new NetworkHeld({ ...found.release, hash: found.hash, hosts, ...via });
}

/** A whole bundle's checks that need no sandbox (checkUpdate). */
async function checkBundle(bytes: Uint8Array, app: InstalledApp, via: Pick<Held, "from" | "src">, entry?: UpdateEntry) {
  if (!isSigned(bytes)) throw new UpdateError(entry ? `${entry.src} is not a signed bundle (.swbn).` : "Not a signed bundle (.swbn).");
  const signed = parseSignedBundle(bytes);
  const manifest = readManifest(signed.bundle);
  // Its signatures and who made them are checked in stage(), before the sandbox sees it.
  checkUpdate({ did: signed.webBundleId, hash: await sha512Hex(signed.bundle), release: releaseOf(manifest), network: manifest.network, signed }, app, via, entry);
}

/** Downloads `entry` and runs the checks that need no sandbox. */
async function download(app: InstalledApp, entry: UpdateEntry): Promise<ArrayBuffer> {
  const bytes = await publishedFetch("bundle", entry.src);
  await checkBundle(bytes, app, { from: "feed", src: entry.src }, entry);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** A late feed answer must never undo a channel change, manual install, or newer queued build. */
async function queueUpdate(app: InstalledApp, pending: NonNullable<UpdateState["pending"]>, pendingBundle: InstalledApp["pendingBundle"]): Promise<CheckResult> {
  // A build too large to stage can still be installed explicitly.
  const available = pending.src && !pendingBundle ? { ...pending, src: pending.src, oversized: true } : undefined;
  await updateApp(app.id, { pendingBundle, updates: { pending: available ? undefined : pending, available, lastError: undefined } }, {
    notify: true,
    when: (fresh) => fresh.hash === app.hash && fresh.bundleId === app.bundleId && feedUrl(fresh) === feedUrl(app) &&
      updateMode(fresh) === "auto" && (!fresh.updates?.pending || compareReleases(fresh.updates.pending, pending) < 0 ||
        (!fresh.pendingBundle && fresh.updates.pending.hash === pending.hash)),
  });
  return { status: available ? "available" : "ready", version: pending.version, build: pending.build };
}

/** Verify now. Only an explicit install or a launch without a running copy may swap the active build. */
async function apply(app: InstalledApp, entry: UpdateEntry, defer = false): Promise<CheckResult> {
  if (servedFrom(entry.src)) {
    // An app whose bundle is stored here keeps updating where a range read of the build failed: it is downloaded
    // whole, below.
    const moved = await moveHosted(app, entry, defer).catch((error: unknown) => {
      if (isHosted(app) || error instanceof NetworkHeld) throw error;
      return undefined;
    });
    if (moved) return moved;
  }
  const bundle = await download(app, entry);
  const staged = await stage(app, bundle, !defer);
  if (defer) return queueUpdate(app, { ...releaseOf(staged), hash: staged.hash }, bundle);
  await swapIn(app, bundle, staged);
  return { status: "updated", version: staged.version, build: staged.build };
}

/**
 * Check the startup ranges now, again from storage at activation and independently in the sandbox.
 */
async function moveHosted(app: InstalledApp, entry: UpdateEntry, defer: boolean, stored?: StoredRanges): Promise<CheckResult | undefined> {
  const read = await readHosted(entry.src, app.bundleId, { trust: sandboxTrust(app), defer, stored });
  const got = releaseOf(read.manifest);
  checkUpdate({ did: read.did, hash: read.hash, release: got, network: read.manifest.network, signed: read.head.signed }, app, { from: "feed", src: entry.src }, entry);
  if (defer) {
    const pending = { ...got, src: entry.src, hash: read.hash };
    const ranges = storeRanges(read.parts);
    try {
      return await queueUpdate(app, pending, ranges);
    } catch (error) {
      // Some private WebKit stores reject Blobs. Retry the same bounded ranges as bytes, with the same write guard.
      if (!ranges || !(error instanceof DOMException) || (error.name !== "UnknownError" && error.name !== "DataCloneError")) throw error;
      return queueUpdate(app, pending, read.parts.map(({ start, bytes }) => ({ start, bytes: bytes.slice() })));
    }
  }
  await saveHosted(read, app.source ?? { kind: "url", value: entry.src }, { updating: app });
  return { status: "updated", version: got.version, build: got.build };
}

/**
 * Replaces the stored bundle with a staged update the origin now holds. The staging page's origin is the app's, whose
 * code can answer in its place (AUI-888): the shell keeps its own hashes of `bundle`, the identity its own read of the
 * DID confirms (confirmTrust), and quick opens of this build only when the answer names it.
 */
async function swapIn(app: InstalledApp, bundle: ArrayBuffer, staged: Staged) {
  // The copy checked it against its floor and stored it (stage): not asked again.
  await replaceBundle(app.id, bundle, app.source, staged.verified);
  const hash = await sha256Hex(bundle);
  const build = await bundleHash(bundle);
  const trust = await confirmTrust(app.bundleId, (await getApp(app.id))?.trust ?? app.trust, asTrust(staged.trust));
  const named = staged.hash === hash && staged.bundleHash === build && trust?.identity;
  await updateApp(
    app.id,
    {
      hash,
      ...(trust ? { trust } : {}),
      sandbox: named
        ? { origin: staged.origin, hash, primaryPath: staged.primaryPath, identity: identitySummary(trust.identity!) as VerifiedSummary, bundleHash: build }
        : undefined,
      updates: {
        updated: {
          from: app.version,
          fromBuild: app.build,
          version: staged.version,
          build: staged.build,
          at: Date.now(),
        },
        lastError: undefined,
        available: undefined,
        pending: undefined,
      },
    },
    { notify: true },
  );
}

/**
 * The Store just read the app's feed to choose `entry`, the build it installed: that read counts as the app's last
 * check, so the open that follows doesn't read the feed again (appForOpen, OPEN_FRESH_MS).
 */
export async function storeChecked(id: string, entry: UpdateEntry, checked: number): Promise<void> {
  if (!checked) return;
  await updateApp(id, { updates: { lastCheck: checked } }, {
    when: (app) => app.bundleUrl === entry.src && app.bundleHash === entry.hash && app.build === entry.build && currentChannel(app) === DEFAULT_CHANNEL,
  }).catch(() => {});
}

async function feedEntries(url: string) {
  const bytes = await publishedFetch("manifest", url);
  return parseUpdateManifest(JSON.parse(new TextDecoder().decode(bytes)), url, DEV_ORIGINS);
}

const running = new Map<string, Promise<CheckResult>>();

/** One update operation per app at a time; a second call joins the first. */
function once(id: string, fn: () => Promise<CheckResult>): Promise<CheckResult> {
  const current = running.get(id);
  if (current) return current;
  const next = fn().finally(() => running.delete(id));
  running.set(id, next);
  return next;
}

/**
 * One update operation that must run itself: joining a feed check that is running would answer with that check's
 * result (App info's Update button would do nothing), so it waits for it, then runs.
 */
async function after(id: string, fn: () => Promise<CheckResult>): Promise<CheckResult> {
  await idle(id);
  return once(id, fn);
}

/** Resolves once no update operation runs for the app. */
async function idle(id: string) {
  for (let r = running.get(id); r; r = running.get(id)) await r.catch(() => undefined);
}

/** `check`: a feed check's start and its test that its answer is still the latest (checkForUpdate). */
async function recordFailure(id: string, error: unknown, check?: { started: number; current: (app: InstalledApp) => boolean }): Promise<CheckResult> {
  if (error instanceof NetworkHeld) {
    const { held } = error;
    await updateApp(id, { updates: { held, lastError: undefined, lastCheck: check?.started ?? Date.now() } }, { notify: true, when: check?.current }).catch(() => {});
    return { status: "held", version: held.version, build: held.build, hosts: held.hosts };
  }
  const text = message(error);
  // A feed check stamps its start, as its success does, so a check that started after it still counts.
  await updateApp(id, { updates: { lastError: text, lastCheck: check?.started ?? Date.now() } }, { notify: true, when: check?.current }).catch(() => {});
  return { status: "failed", error: text };
}

/** A manual check also checks an app whose automatic checks are off. `install` applies what it finds now, in any mode. */
export function checkForUpdate(id: string, { manual = false, install = false } = {}): Promise<CheckResult> {
  return once(id, async () => {
    const app = await getApp(id);
    if (!app) return { status: "skipped" };
    const mode = updateMode(app);
    const feed = feedUrl(app);
    if (!feed || (mode === "off" && !manual)) return { status: "skipped" };
    // Another window shares the app's record and checks on its own: this check's answer is kept only while the app
    // still follows the feed it read, and no check has started since. Each check marks its start in the record, as an
    // id rather than a time: two windows can start in one millisecond, and a clock set back would leave a stored time
    // ahead of every later start.
    const started = Date.now();
    const check = crypto.randomUUID();
    await updateApp(id, { updates: { check } });
    const current = (a: InstalledApp) => feedUrl(a) === feed && a.updates?.check === check;
    try {
      const url = checkUpdateUrl(feed, DEV_ORIGINS);
      if (typeof url === "string") throw new UpdateError(`The app's update URL is not allowed: ${url}.`);
      const entries = await feedEntries(url.href);
      const fresh = await getApp(id);
      if (!fresh || !current(fresh)) return { status: "skipped" };
      await updateApp(id, { updates: { lastCheck: started, lastError: undefined } }, { when: current });
      const best = pickUpdate(entries, releaseOf(app));
      if (!best) {
        await updateApp(id, { updates: { available: undefined } }, { notify: true, when: current });
        return { status: "none" };
      }
      const pending = app.updates?.pending;
      if (pending && compareReleases(pending, best) >= 0) {
        return { status: "ready", version: pending.version, build: pending.build };
      }
      // Held for its new hosts: not downloaded again, the person is asked as the app opens (askHeld).
      const held = heldFor(app);
      if (held && !held.allowed && held.from === "feed" && compareReleases(held, best) === 0 && (best.hash ? best.hash === held.hash : best.src === held.src)) {
        return { status: "held", version: held.version, build: held.build, hosts: held.hosts };
      }
      const offered = app.updates?.available;
      if (offered?.oversized && offered.src === best.src && (!best.hash || offered.hash === best.hash) && compareReleases(offered, best) === 0) {
        return { status: "available", version: best.version, build: best.build };
      }
      if (install) return await apply(app, best);
      if (mode !== "auto") {
        await updateApp(id, { updates: { available: best } }, { notify: true, when: current });
        return { status: "available", version: best.version, build: best.build };
      }
      return await apply(app, best, true);
    } catch (error) {
      return recordFailure(id, error, { started, current });
    }
  });
}


/**
 * Installs the cloud's build `hash` of this app, as any update: read by range from the cloud's copy (nothing is
 * downloaded, and a bundle stored here goes; its data stays). Same checks, the app's trust, and App info's "Updated to" line.
 */
export function installCloudBuild(id: string, hash: string): Promise<CheckResult> {
  return after(id, async () => {
    const app = await getApp(id);
    if (!app) return { status: "skipped" };
    try {
      const url = bundleUrl(app.bundleId, hash);
      const read = await readHosted(url, app.bundleId, { trust: sandboxTrust(app) });
      const got = releaseOf(read.manifest);
      if (read.hash !== hash) throw new UpdateError(`The cloud's build isn't ${app.name} ${hash.slice(0, 8)}.`);
      checkUpdate({ did: read.did, hash: read.hash, release: got, network: read.manifest.network, signed: read.head.signed }, app, { from: "cloud", src: url });
      await saveHosted(read, app.source ?? { kind: "url", value: url }, { updating: app });
      return { status: "updated", version: got.version, build: got.build };
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}

/**
 * A build that lets an app below its DID document's floor open again (AppView's TooOld), from every source the shell
 * updates it from: its feed, the host of the file it opens (appForHostFile), the cloud's copy (installCloudBuild).
 * "found" with the one to install; "updated" when a feed check installed one already; "none" only when every source
 * answered and none has a build at or above `floor` (any newer build when the floor is unknown); "unknown" when one
 * couldn't be asked (offline, a feed or host down, another window's check took over) and none was found.
 */
export type FloorUpdate = { status: "found"; install: () => Promise<CheckResult> } | { status: "updated" | "none" | "unknown" };

export async function updateToFloor(app: InstalledApp, floor: number | undefined, actor?: string): Promise<FloorUpdate> {
  const have = releaseOf(app).build ?? 0;
  const reaches = (build?: number) => (build ?? 0) > have && (floor === undefined || (build ?? 0) >= floor);
  const none: FloorUpdate = { status: "none" };
  const unknown: FloorUpdate = { status: "unknown" };
  const fromFeed = async (): Promise<FloorUpdate> => {
    if (!feedUrl(app)) return none;
    const r = await checkForUpdate(app.id, { manual: true }).catch((): CheckResult => ({ status: "failed", error: "" }));
    if (r.status === "updated") return { status: "updated" };
    if (r.status === "failed" || r.status === "skipped") return unknown;
    if ((r.status === "available" || r.status === "ready" || r.status === "held") && reaches(r.build)) return { status: "found", install: () => updateNow(app.id) };
    return none;
  };
  const fromCloud = async (): Promise<FloorUpdate> => {
    try {
      const latest = await latestCloudBundleOrThrow(app.bundleId);
      if (!latest || latest.hash === app.bundleHash || !reaches(latest.build)) return none;
      return { status: "found", install: () => installCloudBuild(app.id, latest.hash) };
    } catch (error) {
      // No cloud on this shell: it was never a source.
      return error instanceof CloudError && error.code === "unavailable" ? none : unknown;
    }
  };
  const fromHost = async (): Promise<FloorUpdate> => {
    const ref = actor ? parseLiveWorkerId(actor) : undefined;
    if (!ref || ref.host === CLOUD) return none;
    try {
      const saved = (await loadHosts()).hosts.find((h) => h.id === ref.host);
      if (!saved) return none;
      const named = (await new LiveWorkerHostClient(saved).files()).find((f) => f.id === actor)?.app;
      const bundle = named?.did === app.bundleId ? named.bundle : undefined;
      // The build here, as appForHostFile knows it: a whole install keeps its bytes, not bundleHash.
      const own = await appHash(app).catch(() => undefined);
      // The host names its build by URL, not number: installHostBuild reads it, and installs only a newer one. One it
      // found no newer is none.
      if (!bundle || (own && bundle.endsWith(`/${own}`)) || hostNotNewer.has(`${app.id} ${bundle}`)) return none;
      return { status: "found", install: () => installHostBuild(app.id, bundle, () => true) };
    } catch {
      return unknown;
    }
  };
  const all = await Promise.all([fromFeed(), fromCloud(), fromHost()]);
  return (
    all.find((r) => r.status === "updated") ?? all.find((r) => r.status === "found") ?? all.find((r) => r.status === "unknown") ?? none
  );
}

/** Host builds (`<app id> <url>`) installHostBuild read and found no newer than the app's: updateToFloor's none. */
const hostNotNewer = new Set<string>();

/** How long an open waits for a host to name its build before it launches the one here. */
const HOST_BUILD_MS = 5000;
/** How long an open then waits for that build to arrive and install; past it, the one here launches. */
const HOST_INSTALL_MS = 15_000;
/** A background download of a host's build gives up after this long. */
const HOST_DOWNLOAD_MS = 120_000;

/**
 * An app with no update feed, opened on a host's file: the build that host names for its files now (GET /files
 * `app.bundle`, the newest it keeps), installed first when it is newer than this one, as any update (signed as this
 * app by a key its DID lists now, a higher build, read by range). A publisher's own copy on its own host (`appos host
 * push`) updates only this way: without it, a device keeps the build it first opened, and so does the host's file,
 * which moves only to the build a device opens it with. Only before a launch with no copy running; any failure
 * launches the build here.
 */
export async function appForHostFile(app: InstalledApp, actor: string): Promise<InstalledApp> {
  const ref = parseLiveWorkerId(actor);
  if (!ref || ref.host === CLOUD || takesUpdates(app) || runningApps().includes(app.id) || !navigator.onLine) return app;
  // A build an earlier open queued (past HOST_INSTALL_MS): this launch applies it (appForOpen), checked again, and
  // the host is asked again on the open after, not downloaded once more now.
  if (app.updates?.pending) return app;
  const saved = (await loadHosts()).hosts.find((h) => h.id === ref.host);
  if (!saved) return app;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), HOST_BUILD_MS)));
  const named = await Promise.race([new LiveWorkerHostClient(saved).files().then((files) => files.find((f) => f.id === actor)?.app, () => undefined), late]);
  clearTimeout(timer);
  const bundle = named?.did === app.bundleId ? named.bundle : undefined;
  // The build it runs already (a host names a bundle by its hash): nothing to read.
  const have = app.bundleHash || app.bundle?.byteLength ? await appHash(app).catch(() => undefined) : undefined;
  if (!bundle || (have && bundle.endsWith(`/${have}`))) return app;
  // Held for its new hosts: appForOpen asks next, not downloaded again.
  const held = heldFor(app);
  if (held?.from === "host" && held.src === bundle && !held.allowed) return app;
  // Past HOST_INSTALL_MS the build here launches, and an install that has not begun to swap queues its build for
  // the next open instead (Update ready), so a host that stalls its bundle never holds the file closed.
  let pastDeadline = false;
  let swapping = false;
  const install = installHostBuild(app.id, bundle, () => (swapping = !pastDeadline));
  const ended = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), HOST_INSTALL_MS)));
  const result = await Promise.race([install, ended]);
  clearTimeout(timer);
  pastDeadline = !result;
  // Begun to swap: the stored build is changing, so this open waits for it (stage and swapIn are bounded).
  const done = result ?? (swapping ? await install : undefined);
  return done?.status === "updated" ? ((await getApp(app.id)) ?? app) : app;
}

/**
 * Installs the build of this app at a host's `url` when it is newer than the one here (appForHostFile): read by range
 * where it is served (hosted.ts), else downloaded whole. `now` says, once the build is read and checked, whether it
 * swaps in now; if not, a whole build is queued for the next launch (as a feed's), and a range read is left for the
 * next open of the host's file.
 */
function installHostBuild(id: string, url: string, now: () => boolean): Promise<CheckResult> {
  return after(id, async () => {
    const app = await getApp(id);
    // Queued while this waited (an earlier open's install, past its deadline): the next launch applies that one.
    if (!app || app.updates?.pending) return { status: "skipped" };
    try {
      if (servedFrom(url)) {
        const read = await readHosted(url, app.bundleId, { trust: sandboxTrust(app) });
        const got = releaseOf(read.manifest);
        if (read.did === app.bundleId && compareReleases(got, releaseOf(app)) <= 0) {
          hostNotNewer.add(`${id} ${url}`);
          return { status: "none" };
        }
        checkUpdate({ did: read.did, hash: read.hash, release: got, network: read.manifest.network, signed: read.head.signed }, app, { from: "host", src: url });
        if (!now()) return { status: "skipped" };
        await saveHosted(read, app.source ?? { kind: "url", value: url }, { updating: app });
        return { status: "updated", version: got.version, build: got.build };
      }
      const res = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(HOST_DOWNLOAD_MS) });
      if (!res.ok) throw new UpdateError(`The host answered ${res.status} for its build.`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (isSigned(bytes) && compareReleases(releaseOf(readManifest(parseSignedBundle(bytes).bundle)), releaseOf(app)) <= 0) {
        hostNotNewer.add(`${id} ${url}`);
        return { status: "none" };
      }
      await checkBundle(bytes, app, { from: "host", src: url });
      const bundle = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const swapNow = now();
      const staged = await stage(app, bundle, swapNow);
      if (!swapNow) return queueUpdate(app, { ...releaseOf(staged), hash: staged.hash }, bundle);
      await swapIn(app, bundle, staged);
      return { status: "updated", version: staged.version, build: staged.build };
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}

/** Installs the update App info offers ("ask" mode or a manual check). */
export async function installUpdate(id: string): Promise<CheckResult> {
  await idle(id);
  // The check waited for may have queued the build itself (auto mode): applied now, as asked.
  const queued = (await getApp(id))?.updates;
  if (!queued?.available && queued?.pending) return applyPending(id);
  return once(id, async () => {
    const app = await getApp(id);
    const entry = app?.updates?.available;
    if (!app || !entry) return { status: "none" };
    try {
      return await apply(app, entry);
    } catch (error) {
      return recordFailure(id, error);
    }
  }).then(askIfHeld(id));
}

/** A result that held a build for its new hosts asks the person now: they asked for the update. */
const askIfHeld = (id: string) => async (result: CheckResult): Promise<CheckResult> =>
  result.status === "held" ? ((await askHeld(id)) ?? result) : result;

const sessionLock = (id: string) => "appos:running:" + id;

/** Other tabs share the sandbox and its backend. Keep their base build stable too. */
export function holdBuild(id: string, signal: AbortSignal) {
  if (!navigator.locks) return;
  void navigator.locks.request(sessionLock(id), { mode: "shared", signal }, () => {
    if (!signal.aborted) return new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
  }).catch(() => {});
}

/** Offline, or while an older dashboard's URL-only update is prepared, use the installed copy. */
export async function appForLaunch(id: string, preloaded?: InstalledApp): Promise<InstalledApp | undefined> {
  const app = preloaded ?? (await getApp(id));
  if (!app?.updates?.pending || !navigator.onLine || runningApps().includes(id)) return app;
  // Dashboards of Dec 12 queued a hosted update with no stored ranges; this prepares one (remove after Dec 19, 2026,
  // with the "prepare" action and queueUpdate's last `when` clause).
  if (app.updates.pending.src && !app.pendingBundle) {
    void applyPending(id, "prepare").catch(() => {});
    return app;
  }
  const activate = async () => {
    // A feed check can be slow. Leave this update queued if a check is already using it.
    if (running.has(id)) return app;
    await applyPending(id, "launch");
    return getApp(id);
  };
  if (!navigator.locks) return activate();
  const name = sessionLock(id);
  return navigator.locks.request(name, { ifAvailable: true }, (lock) =>
    lock ? activate() : navigator.locks.request(name, { mode: "shared" }, () => getApp(id)),
  );
}

/** The URL is only a hint. Check the signed release and pinned hash again before moving to it. */
function applyPending(id: string, action: "prepare" | "launch" | "explicit" = "explicit"): Promise<CheckResult> {
  return once(id, async () => {
    const fresh = await getApp(id);
    const pending = fresh?.updates?.pending;
    if (!fresh || !pending) return { status: "none" };
    try {
      const bundle = fresh.pendingBundle;
      if (action === "prepare" && (bundle || !pending.src)) return { status: "skipped" };
      if (pending.src) {
        const entry = { ...pending, src: pending.src };
        if (!bundle && action !== "launch") return await apply(fresh, entry, action === "prepare");
        if (!Array.isArray(bundle) || !servedFrom(entry.src)) throw new UpdateError("The downloaded update couldn't be used. Check for updates again.");
        const moved = await moveHosted(fresh, entry, false, bundle);
        if (!moved) throw new UpdateError("The downloaded update couldn't be used. Check for updates again.");
        return moved;
      }
      if (!(bundle instanceof ArrayBuffer)) throw new UpdateError("The downloaded update couldn't be used. Check for updates again.");
      // Queued whole before builds that add hosts were held: dropped, and the next check holds it.
      const queued = parseSignedBundle(new Uint8Array(bundle));
      // Pinned since it was queued: refused before the copy stores it.
      const refused = pinRefuses(fresh, queued);
      if (refused) throw new UpdateError(refused);
      const next = readManifest(queued.bundle);
      if (addedHosts(appManifest(fresh).network, next.network).length && !fresh.updates?.held?.allowed) {
        throw new UpdateError(`${releaseLabel(releaseOf(next))} wants to reach ${hostsText(addedHosts(appManifest(fresh).network, next.network))}: it waits for your OK.`);
      }
      const staged = await stage(fresh, bundle, true);
      await swapIn(fresh, bundle, staged);
      return { status: "updated", version: staged.version, build: staged.build };
    } catch (error) {
      // Queued before builds that add hosts were held: held now, and asked about as the app next opens.
      if (error instanceof NetworkHeld) {
        await updateApp(id, { pendingBundle: undefined, updates: { pending: undefined } }, { when: (current) => current.updates?.pending?.hash === pending.hash });
        return recordFailure(id, error);
      }
      // A temporarily unreachable publisher can be retried. Never run the candidate on cached authority.
      const retry = error instanceof PublisherUnavailableError;
      const text = retry ? "Couldn't reach this app's publisher to check the update. appOS tries again later." : message(error);
      await updateApp(id, {
        ...(!retry && { pendingBundle: undefined }),
        updates: { ...(!retry && { pending: undefined }), lastError: text, lastCheck: Date.now() },
      }, { notify: true, when: (current) => current.updates?.pending?.hash === pending.hash });
      return { status: "failed", error: text };
    }
  });
}

/** An app's own asks for its newest build answer from memory this soon after a check. */
const UPDATE_NOW_MIN_MS = 15_000;
const askedAt = new Map<string, number>();

/**
 * The app asks for its newest build now (appos.checkForUpdate: its server
 * said it is too old, or it came back into view). Its feed is checked and
 * what the feed lists is applied at once, whatever the update setting: the
 * frame relaunches with it. Only the app's own feed counts (the same checks
 * as any update: signed as this app, a higher build). At most one feed fetch
 * per UPDATE_NOW_MIN_MS per app.
 */
export async function updateNow(id: string): Promise<CheckResult> {
  const pending = (await getApp(id))?.updates?.pending;
  if (pending) {
    await running.get(id);
    if ((await getApp(id))?.updates?.pending) return applyPending(id);
  }
  const held = heldFor(await getApp(id));
  if (held && !held.allowed) return (await askHeld(id)) ?? { status: "held", version: held.version, build: held.build, hosts: held.hosts };
  const last = askedAt.get(id) ?? -Infinity;
  if (Date.now() - last < UPDATE_NOW_MIN_MS) return { status: "none" };
  askedAt.set(id, Date.now());
  // Applied as found, not queued and then applied: a build downloaded whole is staged once.
  const result = await checkForUpdate(id, { manual: true, install: true });
  if (result.status === "available") return installUpdate(id);
  if (result.status === "ready") return applyPending(id);
  return askIfHeld(id)(result);
}

/** Checks every app that takes updates and is due, now and periodically. */
export function startUpdateChecks(): () => void {
  let stopped = false;
  const scan = async () => {
    const apps = await listApps().catch(() => [] as AppSummary[]);
    for (const app of apps) {
      if (stopped) return;
      const due = Date.now() - (app.updates?.lastCheck ?? 0) >= CHECK_INTERVAL_MS;
      if (due && takesUpdates(app) && updateMode(app) !== "off") {
        await checkForUpdate(app.id);
      }
    }
  };
  const first = setTimeout(() => void scan(), FIRST_SCAN_MS);
  const timer = setInterval(() => void scan(), SCAN_MS);
  return () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** A recent feed read also covers a second pane or a quick reopen. */
const OPEN_FRESH_MS = UPDATE_NOW_MIN_MS;
/** Let the opening app finish its initial boot and first paint before fetching feeds or staging a background build. */
const OPEN_CHECK_DELAY_MS = 1500;

/** Launch the installed build without waiting for the feed. A concurrent check only queues a future update. */
export async function appForOpen(id: string, preloaded?: InstalledApp): Promise<InstalledApp | undefined> {
  // A build held for its new hosts: asked before the app launches, once per open. Allow launches that build.
  const held = heldFor(preloaded ?? (await getApp(id)));
  const asked = held && !held.allowed ? await askHeld(id, { opening: true }) : undefined;
  const app = await appForLaunch(id, asked?.status === "updated" ? undefined : preloaded);
  if (!app) return app;
  const age = Date.now() - (app.updates?.lastCheck ?? 0);
  if (navigator.onLine && (age < 0 || age >= OPEN_FRESH_MS)) {
    setTimeout(() => void checkForUpdate(id).catch(() => {}), OPEN_CHECK_DELAY_MS);
  }
  return bootTarget(app).then((t) => t.app, () => app);
}

/** Updates that need attention in App info. Routine checks live on the refresh button. */
export function updateStatus(app: AppSummary): string | undefined {
  const u = app.updates;
  const held = heldFor(app);
  if (held && !held.allowed) return `Update waiting for your OK: ${releaseLabel(held)} wants to reach ${hostsText(held.hosts)}. appOS asks when you open ${app.name}.`;
  if (!takesUpdates(app)) return undefined;
  if (u?.pending) return `Update ready: ${releaseLabel(u.pending)}. Reopen ${app.name} after closing its other tabs to update.`;
  if (u?.available) return `Update available: ${releaseLabel(u.available)}.`;
  return u?.lastError;
}

/** The app's held build, while it is newer than the installed one. */
function heldFor(app: Pick<AppSummary, "updates" | "version" | "build"> | undefined): Held | undefined {
  const held = app?.updates?.held;
  return app && held && compareReleases(held, releaseOf(app)) > 0 ? held : undefined;
}

/** The held build the person said Not now to, by app, since that app last opened: not asked again till it opens. */
const notNow = new Map<string, string>();
const asking = new Map<string, Promise<CheckResult | undefined>>();

/**
 * "Mail's update wants to reach: api.example.com": asks about the app's held build (UpdateState.held), unless the
 * person said Not now to it since the app last opened (`opening`: it is opening now). Allow installs it now, from where
 * it was found; Not now keeps the installed build. Undefined when nothing was asked.
 */
export function askHeld(id: string, { opening = false } = {}): Promise<CheckResult | undefined> {
  if (opening) notNow.delete(id);
  const current = asking.get(id);
  if (current) return current;
  const next = (async (): Promise<CheckResult | undefined> => {
    const app = await getApp(id);
    const held = heldFor(app);
    if (!app || !held || held.allowed || notNow.get(id) === held.hash) return undefined;
    const allow = await askNetworkUpdate({
      appName: shownName(app.name),
      icon: app.icon,
      appKey: app.key,
      publisher: authorLine(app),
      from: releaseLabel(releaseOf(app)),
      to: releaseLabel(held),
      hosts: hostsText(held.hosts),
    });
    if (!allow) {
      notNow.set(id, held.hash);
      return { status: "held", version: held.version, build: held.build, hosts: held.hosts };
    }
    await updateApp(id, { updates: { held: { ...held, allowed: true } } }, { notify: true, when: (a) => a.updates?.held?.hash === held.hash });
    return installHeld(id, held);
  })().finally(() => asking.delete(id));
  asking.set(id, next);
  return next;
}

/** Installs a held build the person allowed, the way it was found: its checks run again, and pass for this build. */
function installHeld(id: string, held: Held): Promise<CheckResult> {
  if (held.from === "cloud") return installCloudBuild(id, held.hash);
  if (held.from === "host") return installHostBuild(id, held.src, () => true);
  return after(id, async () => {
    const app = await getApp(id);
    if (!app) return { status: "skipped" };
    try {
      return await apply(app, { version: held.version, build: held.build, hash: held.hash, src: held.src });
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}
