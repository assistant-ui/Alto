// OS-level updates for installed apps. The formats and rules are in
// swbn/updates.ts; this file schedules checks and applies updates.
//
// An app takes part when its signed manifest names an update manifest
// (alto.update). Other apps (made here, dev apps, did:key apps without
// one) update only by being installed or pushed again, or, opened on a
// host's file, to the newer build that host names (appForHostFile).
//
// Channels: the manifest may name more feeds (alto.channels, like beta).
// App info picks one per device, or a custom feed URL; the URL rules and
// every install check stay the same whichever feed it is.
//
// Check: fetch the channel's updates.json straight from its host, which
// must send CORS (fetchPublished; no proxy since AUI-856), pick the highest
// build above the installed one (swbn/release.ts). Then, by the app's setting:
//   auto (default)  verify it and queue it for the next launch;
//   ask             show "Update available" in App info and a badge;
//   off             never check (a manual check still offers it).
// Automatic checks never replace a running frontend. Hosted updates record only
// the verified pending release metadata; other updates keep the whole bundle.
// Recheck at activation: when the person opens the app (appForOpen), or its open
// file's backend runs a newer build than the page (matchBackend). Every other pane
// and tab running the app then moves to it by itself, each at a quiet moment
// (build-moves.ts), as they do for explicit installs and "Update to join".
//
// A build whose alto.network lists a host the installed one doesn't is never installed on its own, whichever way it
// came (a feed, a host's file, the cloud's build): it is held (UpdateState.held) and Alto asks as the app next opens,
// naming the new hosts (askHeld). Allow installs it; Not now keeps the installed build until the app opens again.
//
// Check in the background at launch, every CHECK_INTERVAL_MS and by hand.
import { authorLine } from "../../lib/publisher";
import { getApp, listApps, updateApp } from "../records/store";
import { sameInstall, sandboxTrust, type AppSummary, type InstalledApp, type UpdateState, type VerifiedSummary } from "../records/model";
import { runningApps } from "../../lib/logs";
import { backendApp } from "../../runtime/backend/app";
import { runningBuild } from "../../runtime/live-workers/files";
import { bundleUrl } from "../../lib/bundle-url";
import { saveHosted } from "../install/install-hosted";
import { addedHosts, hostsText } from "../../../../../packages/app-bundle/src/swbn/network";
import { askNetworkUpdate } from "../../lib/network-question";
import { shownName } from "../../lib/shown-name";
import { asTrust, followedFeed, PublisherUnavailableError } from "../../../../../packages/app-bundle/src/swbn/identity";
import { bundleHash, bytesHash, identitySummary, type VerifiedBundle } from "../../../../../packages/app-bundle/src/swbn/verify";
import { sha512Hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { confirmTrust, hiddenBootFrame } from "../../runtime/sandbox/sandbox-frame";
import { bootTarget } from "../../lib/origins";
import { DEV_ORIGINS } from "./dev-origins";
import { readBundleMeta } from "../../lib/bundle-meta";
import { isSigned, namedBundle, parseSignedBundle, type SignedBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { didFeeds, pinRefuses } from "../install/app-source";
import { readCapped } from "../../../../../packages/app-bundle/src/swbn/did-fetch";
import { readCbor } from "../../../../../packages/app-bundle/src/swbn/cbor";
import { DEFAULT_CHANNEL, readManifest, type ManifestInfo } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { compareReleases, releaseLabel, type Release } from "../../../../../packages/app-bundle/src/swbn/release";
import { hostClient, loadHosts } from "../../runtime/live-workers/saved-hosts";
import { CLOUD, parseLiveWorkerId } from "../../lib/live-workers/model";
import {
  UpdateError,
  channelFeed,
  checkUpdateUrl,
  fetchPublished,
  parseUpdateManifest,
  pickUpdate,
  type UpdateEntry,
  type UpdateMode,
} from "../../../../../packages/app-bundle/src/swbn/updates";
import { background } from "../../lib/stale-chunks";
import { appManifest } from "../bundles/manifest";
import { replaceBundle, verifySigned } from "../install/install-bundle";
import { signedInFetch, CloudError } from "../../platform/cloud/request";
import { latestCloudBundleOrThrow } from "../install/cloud-bundles";
import { appHash, isHosted, fetchBundle } from "../bundles/bytes";
import { readHosted, servedFrom } from "../bundles/hosted";

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** How often the scheduler looks for apps that are due a check. */
const SCAN_MS = 15 * 60 * 1000;
/** The first scan waits this long after Alto loads. */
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
 * The app's stable feed: its DID document's AltoUpdates entry, as this shell last read it (its identity check, every
 * KEYS_RECHECK_MS while the app runs), else the bundle's alto.update (identity.ts followedFeed). An app opened by URL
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

/** Whether the build here is above every one its feed lists, as last read: after a switch from beta to stable, say. It stays until the feed has a newer one. */
export function aheadOfFeed(app: FeedFields & Pick<AppSummary, "build">): boolean {
  const newest = app.updates?.newest;
  return !!newest && newest.feed === feedUrl(app) && compareReleases(app, newest) > 0;
}

/**
 * The channels App info offers: "stable" (withStable: the DID's feed, else alto.update) if the app has one,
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

/** True if the app follows an update feed, so Alto updates it. */
export function takesUpdates(app: FeedFields): boolean {
  return typeof feedUrl(app) === "string" || channelOptions(app).length > 0;
}

/**
 * The address an app opened by URL (Open by URL, a .wbn) follows instead of a feed: it is the build that is there.
 * Undefined for any other app, a pinned one too (app-source.ts hostedOverPin).
 */
export const followedAddress = (app: FeedFields & Pick<AppSummary, "bundleUrl">): string | undefined => (app.followsUrl && !takesUpdates(app) ? app.bundleUrl : undefined);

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

/** A feed or build as the update checks read it: from this origin with the sign-in, else straight from its host. */
export async function publishedFetch(type: "manifest" | "bundle", url: string): Promise<Uint8Array> {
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
  const { origin, url, key } = await bootTarget(app);
  const copy = bundle.slice(0);
  const answer = await hiddenBootFrame(
    url,
    (post) => post({ type: "alto:stage", bundle: copy, apply, current: releaseOf(app), trust: sandboxTrust(app), ...(key ? { key } : {}) }, [copy]),
    ["alto:staged"],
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
 * (alto:stage, not stored, newer than nothing): the copy keeps which builds it may run (its floor, from each build's
 * alto.minimumBuild, and the build that ran under each number), not the shell. Rejects with the copy's reason.
 */
export async function copyTakes(app: InstalledApp, bundle: ArrayBuffer): Promise<void> {
  const { url, key } = await bootTarget(app);
  const copy = bundle.slice(0);
  await hiddenBootFrame(url, (post) => post({ type: "alto:stage", bundle: copy, apply: false, trust: sandboxTrust(app), ...(key ? { key } : {}) }, [copy]), ["alto:staged"], {
    timeoutMs: STAGE_TIMEOUT_MS,
    makeError: (code, message) => new UpdateError(code === "no-sandbox" ? "The app's sandbox did not answer." : message),
  }).done;
}

/**
 * The checks every update makes of a build it found, before its signatures (stage, readHosted): signed as this app,
 * the hash and release its feed entry named (when it came from one), and newer than the installed build. Last, one
 * whose alto.network adds hosts throws NetworkHeld (`via`: where it is installed from once allowed), unless the
 * person allowed this very build.
 */
function checkUpdate(
  found: { did: string; hash: string; release: Release & { version: string }; network: ManifestInfo["network"]; signed: Pick<SignedBundle, "signatures"> },
  app: InstalledApp,
  via: Pick<Held, "from" | "src">,
  entry?: UpdateEntry,
) {
  if (found.did !== app.bundleId) throw new UpdateError("This update is signed by a different publisher, so Alto didn't install it.");
  // A pinned app takes only its key's builds (src/apps/install/app-source.ts).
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
  if (!isSigned(bytes)) throw new UpdateError(entry ? `${entry.src} is not a signed bundle.` : "Not a signed bundle.");
  const signed = parseSignedBundle(bytes);
  const manifest = readManifest(signed.bundle);
  // Its signatures and who made them are checked in stage(), before the sandbox sees it.
  checkUpdate({ did: signed.did, hash: await bytesHash(bytes), release: releaseOf(manifest), network: manifest.network, signed }, app, via, entry);
}

/** Downloads `entry` and runs the checks that need no sandbox. */
async function download(app: InstalledApp, entry: UpdateEntry): Promise<ArrayBuffer> {
  const bytes = await publishedFetch("bundle", entry.src);
  await checkBundle(bytes, app, { from: "feed", src: entry.src }, entry);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/**
 * A late feed answer must never undo a channel change, manual install, or newer queued build. `meta`: the queued
 * build's name and icon, which the app's lists show until it applies (apps/records/model.ts asQueued).
 */
async function queueUpdate(app: InstalledApp, build: NonNullable<UpdateState["pending"]>, meta: { name?: string; icon?: string }, pendingBundle?: InstalledApp["pendingBundle"]): Promise<CheckResult> {
  const pending = { ...build, name: meta.name ?? app.name, icon: meta.icon };
  await updateApp(app.id, { pendingBundle, updates: { pending, available: undefined, lastError: undefined } }, {
    notify: true,
    when: (fresh) => fresh.hash === app.hash && fresh.bundleId === app.bundleId && feedUrl(fresh) === feedUrl(app) &&
      updateMode(fresh) === "auto" && (!fresh.updates?.pending || compareReleases(fresh.updates.pending, pending) < 0),
  });
  return { status: "ready", version: pending.version, build: pending.build };
}

/** Verify now. Only an explicit install, an open or matchBackend may swap the active build. */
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
  return applyBundle(app, bundle, !defer);
}

async function applyBundle(app: InstalledApp, bundle: ArrayBuffer, applyNow: boolean): Promise<CheckResult> {
  const staged = await stage(app, bundle, applyNow);
  if (!applyNow) return queueUpdate(app, { ...releaseOf(staged), hash: staged.hash }, readBundleMeta(staged.verified.inner), bundle);
  await swapIn(app, bundle, staged);
  return { status: "updated", version: staged.version, build: staged.build };
}

/**
 * Verify the signed head now; when deferred, store only the pending release metadata and apply on next launch.
 */
async function moveHosted(app: InstalledApp, entry: UpdateEntry, defer: boolean): Promise<CheckResult | undefined> {
  const read = await readHosted(entry.src, app.bundleId, { trust: sandboxTrust(app) });
  const got = releaseOf(read.manifest);
  checkUpdate({ did: read.did, hash: read.hash, release: got, network: read.manifest.network, signed: read.head.signed }, app, { from: "feed", src: entry.src }, entry);
  if (defer) {
    return queueUpdate(app, { ...got, src: entry.src, hash: read.hash }, read);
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
  const installed = await replaceBundle(app.id, bundle, app.source, { staged: staged.verified, over: app.hash });
  const { hash } = installed;
  const build = await bundleHash(bundle);
  const trust = await confirmTrust(app.bundleId, (await getApp(app.id))?.trust ?? app.trust, asTrust(staged.trust));
  const named = hash && staged.hash === hash && staged.bundleHash === build && trust?.identity;
  await updateApp(
    app.id,
    {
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
      },
    },
    { notify: true, when: (current) => sameInstall(current, installed) && current.hash === hash && current.bundleId === installed.bundleId },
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
      const top = pickUpdate(entries, undefined);
      await updateApp(id, { updates: { lastCheck: started, lastError: undefined, newest: top && { feed, build: top.build } } }, { when: current });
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
      const named = (await hostClient(saved).files()).find((f) => f.id === actor)?.app;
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
 * app by a key its DID lists now, a higher build, read by range). A publisher's own copy on its own host (`alto host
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
  const named = await hostClient(saved).files(AbortSignal.timeout(HOST_BUILD_MS)).then(
    (files) => files.find((f) => f.id === actor)?.app,
    () => undefined,
  );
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
  let timer: ReturnType<typeof setTimeout> | undefined;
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
 * where it is served (apps/bundles/hosted.ts), else downloaded whole. `now` says, once the build is read and checked, whether it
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
      return await applyBundle(app, bundle, now());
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

/** Held, shared, by every frame that runs the app, in any tab. */
const openLock = (id: string) => "alto:open:" + id;
/**
 * Held whole by the one tab that applies the app's queued update. A tab of an Alto from before Dec 22, 2026 holds it,
 * shared, for as long as it runs the app: it would drop what its page holds as the build changes, so the update waits
 * for it to close or reload.
 */
const applyLock = (id: string) => "alto:running:" + id;

/** Says to every tab that a frame here runs the app, until `signal`. */
export function noteOpen(id: string, signal: AbortSignal) {
  if (!navigator.locks) return;
  void navigator.locks.request(openLock(id), { mode: "shared", signal }, () => {
    if (!signal.aborted) return new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
  }).catch(() => {});
}

/** Whether a frame in any tab runs the app. */
async function isOpen(id: string): Promise<boolean> {
  if (runningApps().includes(id)) return true;
  return !!(await navigator.locks?.query())?.held?.some((l) => l.name === openLock(id));
}

/** Applies the app's queued update, unless a tab that can't move by itself runs it or another tab is applying it (applyLock). */
async function applyQueued(id: string): Promise<void> {
  const go = async () => {
    // A feed check can be slow. Leave this update queued if a check is already using it.
    if (!running.has(id)) await applyPending(id, "launch");
  };
  if (!navigator.locks) return go();
  await navigator.locks.request(applyLock(id), { ifAvailable: true }, (lock) => (lock ? go() : undefined));
}

/**
 * The app as it launches now, its queued update applied first. `asked`: the person opens the app, so the update applies
 * though other frames run it: they move to it by themselves (build-moves.ts). Else (a widget on Home, a page another app
 * shows) only while none does. Offline, the installed copy.
 */
export async function appForLaunch(id: string, preloaded?: InstalledApp, { asked = false } = {}): Promise<InstalledApp | undefined> {
  const app = preloaded ?? (await getApp(id));
  if (!app?.updates?.pending || !navigator.onLine || (!asked && (await isOpen(id)))) return app;
  await applyQueued(id);
  return getApp(id);
}

/**
 * The backend of the open file `actor` may run a newer build than its page: the cloud moves files to a release soon
 * after it is out. The page gets it too: the newest build in the app's feed, when that is the backend's or above, is
 * applied as if the person had opened the app again. Only for an app that updates by itself, with every check of an
 * update; a feed that doesn't list the backend's build yet changes nothing.
 */
export async function matchBackend(app: InstalledApp, actor: string): Promise<void> {
  if (parseLiveWorkerId(actor)?.host !== CLOUD || !navigator.onLine || !takesUpdates(app) || updateMode(app) !== "auto") return;
  const runs = await runningBuild(backendApp(app), actor);
  if (!runs || compareReleases(runs, releaseOf(app)) <= 0) return;
  const reaches = async () => {
    const pending = (await getApp(app.id))?.updates?.pending;
    return !!pending && compareReleases(pending, runs) >= 0;
  };
  if (!(await reaches())) await checkForUpdate(app.id);
  if (await reaches()) await applyQueued(app.id);
}

/** The URL is only a hint. Check the signed release and pinned hash again before moving to it. */
function applyPending(id: string, action: "launch" | "explicit" = "explicit"): Promise<CheckResult> {
  return once(id, async () => {
    const fresh = await getApp(id);
    const pending = fresh?.updates?.pending;
    if (!fresh || !pending) return { status: "none" };
    try {
      const bundle = fresh.pendingBundle;
      if (pending.src) {
        const entry = { ...pending, src: pending.src };
        if (!servedFrom(entry.src)) {
          if (action !== "launch") return await apply(fresh, entry);
          throw new UpdateError("The downloaded update couldn't be used. Check for updates again.");
        }
        const moved = await moveHosted(fresh, entry, false);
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
      return await applyBundle(fresh, bundle, true);
    } catch (error) {
      // Queued before builds that add hosts were held: held now, and asked about as the app next opens.
      if (error instanceof NetworkHeld) {
        await updateApp(id, { pendingBundle: undefined, updates: { pending: undefined } }, { when: (current) => current.updates?.pending?.hash === pending.hash });
        return recordFailure(id, error);
      }
      // A temporarily unreachable publisher can be retried. Never run the candidate on cached authority.
      const retry = error instanceof PublisherUnavailableError;
      const text = retry ? "Couldn't reach this app's publisher to check the update. Alto tries again later." : message(error);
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
 * The app asks for its newest build now (alto.checkForUpdate: its server
 * said it is too old, or it came back into view). Its feed is checked and
 * what the feed lists is applied at once, whatever the update setting: the
 * frame relaunches with it. Only the app's own feed counts (the same checks
 * as any update: signed as this app, a higher build). At most one feed fetch
 * per UPDATE_NOW_MIN_MS per app, but for the person's own press (`asked`: an Update button).
 */
export async function updateNow(id: string, { asked = false }: { asked?: boolean } = {}): Promise<CheckResult> {
  const pending = (await getApp(id))?.updates?.pending;
  if (pending) {
    await running.get(id);
    if ((await getApp(id))?.updates?.pending) return applyPending(id);
  }
  const held = heldFor(await getApp(id));
  if (held && !held.allowed) return (await askHeld(id)) ?? { status: "held", version: held.version, build: held.build, hosts: held.hosts };
  const last = askedAt.get(id) ?? -Infinity;
  if (!asked && Date.now() - last < UPDATE_NOW_MIN_MS) return { status: "none" };
  askedAt.set(id, Date.now());
  // Applied as found, not queued and then applied: a build downloaded whole is staged once.
  const result = await checkForUpdate(id, { manual: true, install: true });
  if (result.status === "available") return installUpdate(id);
  if (result.status === "ready") return applyPending(id);
  return askIfHeld(id)(result);
}

/**
 * Update, pressed on an app whose build its host no longer keeps (AppView's Gone). A staged build goes in first, with
 * no question: it needs no new hosts; so does a held build the person already allowed. Else a build held for new hosts is asked about, once, even after an earlier Not
 * now; with none held, the feed is checked now and a newly held build asked about the same way. After a Not now, the
 * newest build in the feed that needs no new hosts goes in, when there is one newer than this; else the answer is held.
 */
export async function updateGone(id: string): Promise<CheckResult> {
  if ((await getApp(id))?.updates?.pending) {
    const staged = await applyPending(id);
    if (staged.status === "updated") return staged;
  }
  // A held build the person already allowed is as good as staged: it goes in, with no question. When it can't be had
  // (its host lost it, or offline), the feed is checked and its newest installable build goes in instead; only when
  // that finds nothing does the press say why the allowed one failed, and the next press tries it again.
  const held = heldFor(await getApp(id));
  if (held?.allowed) {
    const allowed = await installHeld(id, held).catch((error: unknown): CheckResult => ({ status: "failed", error: message(error) }));
    if (allowed.status === "updated") return allowed;
    const checked = await updateNow(id, { asked: true }).catch((): CheckResult => ({ status: "none" }));
    if (checked.status === "updated") return checked;
    const other = await withoutNewHosts(id).catch((): CheckResult => ({ status: "none" }));
    return other.status === "updated" ? other : allowed;
  }
  const result = held ? ((await askHeld(id, { opening: true })) ?? { status: "none" }) : await updateNow(id, { asked: true });
  if (result.status !== "held") return result;
  const fallback = await withoutNewHosts(id).catch((): CheckResult => ({ status: "none" }));
  return fallback.status === "updated" ? fallback : result;
}

/** The newest build in the app's feed, newer than its own, that needs no new hosts, installed; "none" without one. */
function withoutNewHosts(id: string): Promise<CheckResult> {
  return after(id, async () => {
    const app = await getApp(id);
    const feed = app && feedUrl(app);
    const url = feed && checkUpdateUrl(feed, DEV_ORIGINS);
    if (!app || !url || typeof url === "string") return { status: "none" };
    const held = heldFor(app);
    const newer = (await feedEntries(url.href)).filter((e) => compareReleases(e, releaseOf(app)) > 0 && (!held || e.hash !== held.hash)).sort((a, b) => compareReleases(b, a));
    for (const entry of newer) {
      try {
        return await apply(app, entry);
      } catch (error) {
        // This one wants new hosts too: an older one may not.
        if (error instanceof NetworkHeld) continue;
        return recordFailure(id, error);
      }
    }
    return { status: "none" };
  });
}

/** Checks every app that takes updates and is due, now and periodically. */
export function startUpdateChecks(): () => void {
  let stopped = false;
  let movesAt = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  // Apps that moved to another DID (src/lib/did-moves.ts). One waiting for its app to be out of use is asked about again soon.
  const follow = async () => {
    movesAt = Date.now();
    clearTimeout(again);
    const { followMoves, MOVES_AGAIN_MS } = await import("../../lib/did-moves");
    if ((await followMoves()) && !stopped) again = setTimeout(() => void background(follow()), MOVES_AGAIN_MS);
  };
  const scan = async () => {
    // Whatever becomes of it, the scan goes on.
    await import("./feeds-back").then((m) => m.giveFeedsBack()).catch(() => {});
    // Followed before their feeds are read.
    if (Date.now() - movesAt >= (await import("../../lib/did-moves")).MOVES_EVERY_MS) await follow();
    // Apps made here on an old key (src/lib/device-moves.ts): each scan, as one in use waits until it isn't.
    await (await import("../../lib/device-moves")).moveDeviceApps();
    const apps = await listApps().catch(() => [] as AppSummary[]);
    for (const app of apps) {
      if (stopped) return;
      const due = Date.now() - (app.updates?.lastCheck ?? 0) >= CHECK_INTERVAL_MS;
      if (due && takesUpdates(app) && updateMode(app) !== "off") {
        await checkForUpdate(app.id);
      }
    }
  };
  const first = setTimeout(() => void background(scan()), FIRST_SCAN_MS);
  const timer = setInterval(() => void background(scan()), SCAN_MS);
  return () => {
    stopped = true;
    clearTimeout(first);
    clearTimeout(again);
    clearInterval(timer);
  };
}

/** A recent feed read also covers a second pane or a quick reopen. */
const OPEN_FRESH_MS = UPDATE_NOW_MIN_MS;
/** Let the opening app finish its initial boot and first paint before fetching feeds or staging a background build. */
const OPEN_CHECK_DELAY_MS = 1500;

/** Launch the installed build without waiting for the feed. A concurrent check only queues a future update. */
export async function appForOpen(id: string, preloaded?: InstalledApp): Promise<InstalledApp | undefined> {
  const stored = preloaded ?? (await getApp(id));
  if (stored && onSwbn(stored)) preloaded = await moveFromSwbn(stored);
  // A build held for its new hosts: asked before the app launches, once per open. Allow launches that build.
  const held = heldFor(preloaded ?? (await getApp(id)));
  const asked = held && !held.allowed ? await askHeld(id, { opening: true }) : undefined;
  const app = await appForLaunch(id, asked?.status === "updated" ? undefined : preloaded, { asked: true });
  if (!app) return app;
  const age = Date.now() - (app.updates?.lastCheck ?? 0);
  if (navigator.onLine && (age < 0 || age >= OPEN_FRESH_MS)) {
    setTimeout(() => void checkForUpdate(id).catch(() => {}), OPEN_CHECK_DELAY_MS);
  }
  return bootTarget(app).then((t) => t.app, () => app);
}

/** Chrome's integrity block magic, at a .swbn's start after its CBOR array head and byte string head. */
const SWBN_MAGIC = [0x84, 0x48, 0xf0, 0x9f, 0x96, 0x8b, 0xf0, 0x9f, 0x93, 0xa6];

/**
 * Whether the app this device keeps is a build signed before Alto dropped .swbn (AUI-846), which no sandbox opens now:
 * its stored bytes are one, or its host serves one (named by its 128-digit SHA-512, where a build hash has 64).
 */
export function onSwbn(app: Pick<InstalledApp, "bundle" | "bundleHash">): boolean {
  if (app.bundleHash) return /^[0-9a-f]{128}$/.test(app.bundleHash);
  const head = new Uint8Array(app.bundle, 0, Math.min(SWBN_MAGIC.length, app.bundle.byteLength));
  return head.length === SWBN_MAGIC.length && SWBN_MAGIC.every((b, i) => head[i] === b);
}

/**
 * An app kept here as a .swbn (onSwbn), moved to a build its sandbox opens before it launches, its data kept as any
 * update keeps it: its feed's newest build, installed now whatever its update setting (every App Store app has a .wbn
 * build); else, for an app this device signed (made here, or installed unsigned), its own files signed again with its
 * key as its next build. Else it can't open until its publisher sends a new build: it says so (App info's problem, and
 * the error the open shows), and nothing else changes. Remove after Jan 12, 2027, with the App Store's .swbn address.
 */
async function moveFromSwbn(stored: InstalledApp): Promise<InstalledApp> {
  let app = stored;
  // An update queued in the old format goes: the feed's build replaces it.
  if (app.updates?.pending && (/^[0-9a-f]{128}$/.test(app.updates.pending.hash ?? "") || (app.pendingBundle instanceof ArrayBuffer && onSwbn({ bundle: app.pendingBundle })))) {
    await updateApp(app.id, { pendingBundle: undefined, updates: { pending: undefined } });
  }
  let why: string | undefined;
  // A build installed without a feed (an old one whose manifest named none): the feed its DID document lists now, else
  // the App Store's for its DID. Kept as the app's update URL; the build it installs names its own.
  if (!feedUrl(app)) {
    const found = (await didFeeds(app.bundleId).catch(() => []))[0] ?? (await (await import("../catalog/catalog")).loadCatalog().catch(() => [])).find((c) => c.id === app.bundleId)?.feed;
    if (found) {
      await updateApp(app.id, { updateUrl: found });
      app = (await getApp(app.id)) ?? app;
    }
  }
  if (feedUrl(app)) {
    let result = await checkForUpdate(app.id, { manual: true, install: true });
    if (result.status === "held") result = (await askHeld(app.id, { opening: true })) ?? result;
    const fresh = await getApp(app.id);
    if (fresh && !onSwbn(fresh)) return fresh;
    why = result.status === "failed" ? result.error : result.status === "held" ? "its new build waits for your OK to reach more hosts" : "its feed lists no newer build";
  }
  // An app this device signed (made here, or installed unsigned): its own files, signed again, whatever its feed said.
  if (app.signedHere) {
    // The .wbn after the integrity block: the files this device signed, signed again in the format it opens. An app its
    // host serves (a fork moved to the cloud) is read from there first, as the build its record names.
    try {
      const bytes = app.bundle.byteLength ? new Uint8Array(app.bundle) : await keptSwbn(app);
      // Named as the app it is here (a dev build's manifest can name the did:web it is published as).
      const unsigned = namedBundle(bytes.subarray(readCbor(bytes).end), app.signedHere);
      await replaceBundle(app.id, unsigned.slice().buffer, app.source);
      const fresh = await getApp(app.id);
      if (fresh && !onSwbn(fresh)) return fresh;
    } catch (error) {
      // Its build can't be had or signed again: it says so below, as any app that can't move.
      console.warn("[alto] re-signing a .swbn install failed", error);
      why ??= "it couldn't be signed again on this device";
    }
  }
  const problem = `${app.name} was installed in a format Alto no longer opens (.swbn)${why ? `, and ${why.replace(/^\p{Lu}(?!\p{Lu})/u, (c) => c.toLowerCase()).replace(/\.+$/, "")}` : ""}. It opens again once it gets a new build from its publisher.`;
  // Moved meanwhile (another pane opened it): that build opens.
  const now = await getApp(app.id);
  if (now && !onSwbn(now)) return now;
  await updateApp(app.id, { problem }, { notify: true, when: (current) => onSwbn(current) });
  throw Object.assign(new Error(problem), { code: "needs-update" });
}

/** The .swbn bytes of an app its host serves, checked against the SHA-512 its record names. */
async function keptSwbn(app: InstalledApp): Promise<Uint8Array> {
  if (!app.bundleUrl || !app.bundleHash) throw new UpdateError(`${app.name}'s build isn't on this device or a host.`);
  const bytes = new Uint8Array(await fetchBundle(app.bundleUrl));
  if ((await sha512Hex(bytes)) !== app.bundleHash) throw new UpdateError(`${app.bundleUrl} isn't the build ${app.name} runs.`);
  return bytes;
}

/** Updates that need attention in App info. Routine checks live on the refresh button. */
export function updateStatus(app: AppSummary): string | undefined {
  const u = app.updates;
  const held = heldFor(app);
  if (held && !held.allowed) return `Update waiting for your OK: ${releaseLabel(held)} wants to reach ${hostsText(held.hosts)}. Alto asks when you open ${app.name}.`;
  if (!takesUpdates(app)) return undefined;
  if (u?.pending) return `Update ready: ${releaseLabel(u.pending)}. Reopen ${app.name} to update; its other tabs follow.`;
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
      appName: shownName(app.name, app.bundleId),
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
