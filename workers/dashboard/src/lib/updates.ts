// OS-level updates for installed apps. The formats and rules are in
// swbn/updates.ts; this file schedules checks and applies updates.
//
// An app takes part when its signed manifest names an update manifest
// (appos.update). Other apps (made here, dev apps, did:key apps without
// one) update only by being installed or pushed again.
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
// Check in the background at launch, every CHECK_INTERVAL_MS and by hand.
import { isStorePath } from "../../store";
import {
  getApp,
  listApps,
  replaceBundle,
  sha256Hex,
  updateApp,
  verifySigned,
  sandboxTrust,
  type AppSummary,
  type InstalledApp,
  type UpdateState,
  type VerifiedSummary,
} from "./apps";
import { runningApps } from "./logs";
import { bundleHash, signedInFetch } from "./cloud";
import { isHosted, readHosted, saveHosted, servedFrom, storeRanges, type StoredRanges } from "./hosted";
import { BundleRangeError } from "./swbn/range";
import { asTrust, PublisherUnavailableError } from "./swbn/identity";
import { identitySummary, sha512Hex, VerifyError, type VerifiedBundle } from "./swbn/verify";
import { confirmTrust, hiddenBootFrame } from "./sandbox-frame";
import { bootTarget } from "./origins";
import { isSigned, parseSignedBundle } from "./swbn/integrity";
import { DEFAULT_CHANNEL, readManifest } from "./swbn/manifest";
import { compareReleases, releaseLabel, type Release } from "./swbn/release";
import {
  UpdateError,
  channelFeed,
  checkUpdateUrl,
  devUpdateOrigins,
  fetchPublished,
  parseUpdateManifest,
  pickUpdate,
  type UpdateEntry,
  type UpdateMode,
} from "./swbn/updates";

/** Local feeds a dev dashboard also follows (production: none). */
const DEV_ORIGINS = import.meta.env.DEV
  ? devUpdateOrigins(import.meta.env.VITE_APPOS_DEV_UPDATE_ORIGINS as string | undefined)
  : [];

export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** How often the scheduler looks for apps that are due a check. */
const SCAN_MS = 15 * 60 * 1000;
/** The first scan waits this long after appOS loads. */
const FIRST_SCAN_MS = 5000;
const STAGE_TIMEOUT_MS = 90_000;

export type CheckResult =
  | { status: "skipped" }
  | { status: "none" }
  | { status: "available"; version: string; build?: number }
  | { status: "ready"; version: string; build?: number }
  | { status: "updated"; version: string; build?: number }
  | { status: "failed"; error: string };

export function updateMode(app: Pick<AppSummary, "updates">): UpdateMode {
  return app.updates?.mode ?? "auto";
}

type FeedFields = Pick<AppSummary, "updateUrl" | "channels" | "updates">;

/** The channel App info shows: "custom", a manifest channel, or "stable". */
export function currentChannel(app: FeedFields): string {
  if (app.updates?.customFeed) return "custom";
  const c = app.updates?.channel;
  return c && app.channels?.[c] ? c : DEFAULT_CHANNEL;
}

/** The feed this device follows for the app: a custom URL, its channel's, or appos.update. */
export function feedUrl(app: FeedFields): string | undefined {
  if (app.updates?.customFeed) return app.updates.customFeed;
  return channelFeed(app, currentChannel(app));
}

/**
 * The channels App info offers: "stable" (appos.update) if the app has one,
 * then the manifest's channels this dashboard may fetch.
 */
export function channelOptions(app: Pick<AppSummary, "updateUrl" | "channels">): { name: string; url: string }[] {
  const out: { name: string; url: string }[] = [];
  if (app.updateUrl) out.push({ name: DEFAULT_CHANNEL, url: app.updateUrl });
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

/** Fills version/build/updateUrl/channels for apps installed before they were recorded. */
async function withManifest(app: InstalledApp): Promise<InstalledApp> {
  if ("version" in app && "updateUrl" in app && "build" in app && "channels" in app) return app;
  let version: string | undefined;
  let build: number | undefined;
  let updateUrl: string | undefined;
  let channels: Record<string, string> | undefined;
  try {
    const m = readManifest(parseSignedBundle(new Uint8Array(app.bundle)).bundle);
    version = m.version;
    build = m.build;
    updateUrl = m.update;
    channels = m.channels;
  } catch {
    // Not readable; treat as an app without updates.
  }
  await updateApp(app.id, { version, build, updateUrl, channels });
  return { ...app, version, build, updateUrl, channels };
}

/**
 * appOS's two addresses (AUI-602, AUI-853): the page lived on app-os for a while and is back on appos, where
 * app-os redirects. An App Store app's folder answers only a member's sign-in (workers/dashboard/store.ts), which the page has on
 * its own address only. Riff, Indexical and Board builds name their feed on appos in their signed manifests, Riff 0.0.7+
 * and PR Summaries on app-os, so the shell reads those files (the feed, and the builds it lists there) from itself,
 * signed in (AUI-697). The feed URL the app names is still the one checked and the one its builds resolve against;
 * nothing else is moved: other paths are public (uploaded builds by hash too), and go through the sandbox.
 */
const APPOS_ORIGINS: readonly string[] = ["https://appos.assistant-ui.workers.dev", "https://app-os.assistant-ui.workers.dev"];

/** Where this shell reads an update URL: an App Store app's file on appOS's other address from its own (AUI-697). */
export function updateLocation(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.origin === location.origin || !APPOS_ORIGINS.includes(u.origin) || !APPOS_ORIGINS.includes(location.origin) || !isStorePath(u.pathname)) return url;
  // Swapped as text: resolving "//apps/…" against the origin would read it as another host.
  return `${location.origin}${u.pathname}${u.search}`;
}

async function publishedFetch(type: "manifest" | "bundle", raw: string): Promise<Response> {
  // A feed on this dashboard's own origin goes with the sign-in: App Store apps' feeds are for signed-in members only
  // (workers/dashboard/store.ts). Everything else is read straight from its host, which must send CORS (no proxy: AUI-856).
  const url = updateLocation(raw);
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
    const detail = await res
      .json()
      .then((j: { error?: unknown; message?: unknown }) =>
        typeof j?.message === "string" ? j.message : typeof j?.error === "string" ? j.error : undefined,
      )
      .catch(() => undefined);
    throw new UpdateError(detail ?? `The update server answered ${res.status}.`);
  }
  return res;
}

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
 * stores it. The shell checks first because the sandbox, which pinned the keys, takes an update while the DID
 * document can't be read, and the shell, which pins none, would then refuse to store a build the sandbox holds.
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
          : new UpdateError(code === "keys-changed" ? `${message} (Install the new version by hand to replace the app.)` : message),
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

/** Downloads `entry` and runs the checks that need no sandbox. */
async function download(app: InstalledApp, entry: UpdateEntry): Promise<ArrayBuffer> {
  const bundle = await (await publishedFetch("bundle", entry.src)).arrayBuffer();
  const bytes = new Uint8Array(bundle);
  if (!isSigned(bytes)) throw new UpdateError(`${entry.src} is not a signed bundle (.swbn).`);
  const signed = parseSignedBundle(bytes);
  if (signed.webBundleId !== app.bundleId) {
    throw new UpdateError(`The update is signed as ${signed.webBundleId}, not ${app.bundleId}.`);
  }
  if (entry.hash && entry.hash !== (await sha512Hex(signed.bundle))) throw new UpdateError("The update does not match the published hash.");
  // Its signatures and who made them are checked in stage(), before the sandbox sees it.
  const got = releaseOf(readManifest(signed.bundle));
  if (got.version !== entry.version || got.build !== entry.build) {
    throw new UpdateError(`The update manifest says ${releaseLabel(entry)}, but the bundle is ${releaseLabel(got)}.`);
  }
  checkNewer(got, app);
  return bundle;
}

/** Refuses a release that is not above the installed one. */
function checkNewer(got: Release, app: InstalledApp) {
  if (compareReleases(got, releaseOf(app)) <= 0) {
    throw new UpdateError(`${releaseLabel(got)} is not newer than ${releaseLabel(releaseOf(app))}.`);
  }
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
    // An app whose bundle is stored here keeps updating as before where this page can't read the build by range
    // (a host whose CORS admits only the sandbox): it is downloaded through the sandbox, below.
    const moved = await moveHosted(app, entry, defer).catch((error: unknown) => {
      if (isHosted(app)) throw error;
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
 * A new download without a signed file list still installs whole.
 */
async function moveHosted(app: InstalledApp, entry: UpdateEntry, defer: boolean, stored?: StoredRanges): Promise<CheckResult | undefined> {
  let read;
  try {
    read = await readHosted(entry.src, app.bundleId, { trust: sandboxTrust(app), defer, stored });
  } catch (error) {
    if (!stored && error instanceof BundleRangeError && error.code === "no-list") return undefined;
    throw error;
  }
  if (read.did !== app.bundleId) throw new UpdateError(`The update is signed as ${read.did}, not ${app.bundleId}.`);
  if (entry.hash && entry.hash !== read.hash) throw new UpdateError("The update does not match the published hash.");
  const got = releaseOf(read.manifest);
  if (got.version !== entry.version || got.build !== entry.build) {
    throw new UpdateError(`The update manifest says ${releaseLabel(entry)}, but the bundle is ${releaseLabel(got)}.`);
  }
  checkNewer(got, app);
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
  const trust = await confirmTrust(app.bundleId, (await getApp(app.id))?.trust ?? app.trust, asTrust(staged.trust), false);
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

/** The Store just read this feed to choose the build it installed. Only its immediate open may use that check. */
export interface StoreCheck {
  feed: string;
  entry: UpdateEntry;
  checked: number;
}
const STORE_CHECK_MS = 5000;
const storeChecks = new Map<string, StoreCheck>();

export function rememberStoreCheck(id: string, check: StoreCheck) {
  storeChecks.delete(id);
  const remaining = check.checked + STORE_CHECK_MS - Date.now();
  if (!check.entry.hash || remaining <= 0 || remaining > STORE_CHECK_MS) return;
  storeChecks.set(id, check);
  setTimeout(() => {
    if (storeChecks.get(id) === check) storeChecks.delete(id);
  }, remaining);
}

async function feedEntries(app: InstalledApp, url: string, opening: boolean) {
  const check = storeChecks.get(app.id);
  storeChecks.delete(app.id);
  if (opening && check && check.feed === url && currentChannel(app) === DEFAULT_CHANNEL) {
    const { entry } = check;
    const age = Date.now() - check.checked;
    if (
      age >= 0 && age < STORE_CHECK_MS &&
      entry.hash === app.bundleHash && entry.src === app.bundleUrl &&
      entry.build === app.build && entry.version === releaseOf(app).version
    ) {
      return [entry];
    }
  }
  const res = await publishedFetch("manifest", url);
  return parseUpdateManifest(await res.json(), url, DEV_ORIGINS);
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

async function recordFailure(id: string, error: unknown): Promise<CheckResult> {
  const text = message(error);
  await updateApp(id, { updates: { lastError: text, lastCheck: Date.now() } }, { notify: true }).catch(() => {});
  return { status: "failed", error: text };
}

/** A manual check also checks an app whose automatic checks are off. */
export function checkForUpdate(id: string, { manual = false, opening = false } = {}): Promise<CheckResult> {
  return once(id, async () => {
    const stored = await getApp(id);
    if (!stored) return { status: "skipped" };
    const app = await withManifest(stored);
    const mode = updateMode(app);
    const feed = feedUrl(app);
    if (!feed || (mode === "off" && !manual)) return { status: "skipped" };
    try {
      const url = checkUpdateUrl(feed, DEV_ORIGINS);
      if (typeof url === "string") throw new UpdateError(`The app's update URL is not allowed: ${url}.`);
      const entries = await feedEntries(app, url.href, opening);
      await updateApp(id, { updates: { lastCheck: Date.now(), lastError: undefined } });
      const best = pickUpdate(entries, releaseOf(app));
      if (!best) {
        await updateApp(id, { updates: { available: undefined } }, { notify: true });
        return { status: "none" };
      }
      const pending = app.updates?.pending;
      if (pending && compareReleases(pending, best) >= 0) {
        return { status: "ready", version: pending.version, build: pending.build };
      }
      const offered = app.updates?.available;
      if (offered?.oversized && offered.src === best.src && (!best.hash || offered.hash === best.hash) && compareReleases(offered, best) === 0) {
        return { status: "available", version: best.version, build: best.build };
      }
      if (mode !== "auto") {
        await updateApp(id, { updates: { available: best } }, { notify: true });
        return { status: "available", version: best.version, build: best.build };
      }
      return await apply(app, best, true);
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}

/**
 * Installs a newer bundle the app already has in hand (from the appOS cloud
 * by hash: "Update to join", or a share link's build). Same checks as a feed
 * update: signed as this app, a higher version, then the sandbox's install
 * checks. Applied now; an open tab reloads with it.
 */
export async function installVerifiedUpdate(id: string, bundle: ArrayBuffer): Promise<CheckResult> {
  // Joining a feed check that is running would answer with its result, not
  // this install's: wait for it, then install.
  for (let r = running.get(id); r; r = running.get(id)) await r.catch(() => undefined);
  return once(id, async () => {
    const app = await getApp(id);
    if (!app) return { status: "skipped" };
    try {
      const bytes = new Uint8Array(bundle);
      if (!isSigned(bytes)) throw new UpdateError("Not a signed bundle (.swbn).");
      const signed = parseSignedBundle(bytes);
      if (signed.webBundleId !== app.bundleId) {
        throw new UpdateError(`The update is signed as ${signed.webBundleId}, not ${app.bundleId}.`);
      }
      checkNewer(releaseOf(readManifest(signed.bundle)), app);
      const staged = await stage(app, bundle, true);
      await swapIn(app, bundle, staged);
      return { status: "updated", version: staged.version, build: staged.build };
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}

/** Installs the update App info offers ("ask" mode or a manual check). */
export function installUpdate(id: string): Promise<CheckResult> {
  return once(id, async () => {
    const app = await getApp(id);
    const entry = app?.updates?.available;
    if (!app || !entry) return { status: "none" };
    try {
      return await apply(await withManifest(app), entry);
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}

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
        if (!Array.isArray(bundle) || !servedFrom(entry.src)) throw new UpdateError("Invalid hosted update.");
        const moved = await moveHosted(fresh, entry, false, bundle);
        if (!moved) throw new UpdateError("Missing update.");
        return moved;
      }
      if (!(bundle instanceof ArrayBuffer)) throw new UpdateError("Missing update.");
      const staged = await stage(fresh, bundle, true);
      await swapIn(fresh, bundle, staged);
      return { status: "updated", version: staged.version, build: staged.build };
    } catch (error) {
      // A temporarily unreachable publisher can be retried. Never run the candidate on cached authority.
      const retry = error instanceof PublisherUnavailableError || (error instanceof VerifyError && error.code === "publisher-unavailable");
      const text = message(error);
      await updateApp(id, {
        ...(!retry && { pendingBundle: undefined }),
        updates: { ...(!retry && { pending: undefined }), lastError: text, lastCheck: Date.now() },
      }, { notify: true, when: (current) => current.updates?.pending?.hash === pending.hash });
      return { status: "failed", error: text };
    }
  });
}

/** An app's own asks for its newest build answer from memory this soon after a check. */
export const UPDATE_NOW_MIN_MS = 15_000;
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
  const last = askedAt.get(id) ?? -Infinity;
  if (Date.now() - last < UPDATE_NOW_MIN_MS) return { status: "none" };
  askedAt.set(id, Date.now());
  const result = await checkForUpdate(id, { manual: true });
  if (result.status === "available") return installUpdate(id);
  if (result.status === "ready") return applyPending(id);
  return result;
}

/** Checks every app that takes updates and is due, now and periodically. */
export function startUpdateChecks(): () => void {
  const interval = CHECK_INTERVAL_MS;
  let stopped = false;
  const scan = async () => {
    const apps = await listApps().catch(() => [] as AppSummary[]);
    for (const app of apps) {
      if (stopped) return;
      const due = Date.now() - (app.updates?.lastCheck ?? 0) >= interval;
      // Apps installed before updates existed have no updateUrl field yet.
      const unknown = !("updateUrl" in app);
      if (due && (takesUpdates(app) || unknown) && updateMode(app) !== "off") {
        await checkForUpdate(app.id);
      }
    }
  };
  const first = setTimeout(() => void scan(), Math.min(FIRST_SCAN_MS, interval));
  const timer = setInterval(() => void scan(), Math.min(SCAN_MS, interval));
  return () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** A recent feed read also covers a second pane or a quick reopen. */
export const OPEN_FRESH_MS = UPDATE_NOW_MIN_MS;

/** Launch the installed build without waiting for the feed. A concurrent check only queues a future update. */
export async function appForOpen(id: string, preloaded?: InstalledApp): Promise<InstalledApp | undefined> {
  const app = await appForLaunch(id, preloaded);
  if (!app) return app;
  const age = Date.now() - (app.updates?.lastCheck ?? 0);
  if (navigator.onLine && (age < 0 || age >= OPEN_FRESH_MS)) void checkForUpdate(id, { opening: true }).catch(() => {});
  return bootTarget(app).then((t) => t.app, () => app);
}

/** Text for App info's update status. */
export function updateStatus(app: AppSummary): string | undefined {
  const u = app.updates;
  if (!takesUpdates(app)) return undefined;
  if (u?.pending) return `Update ready: ${releaseLabel(u.pending)}. Reopen ${app.name} after closing its other tabs to update.`;
  if (u?.available) return `Update available: ${releaseLabel(u.available)}.`;
  if (u?.lastError) {
    return `Last check: failed${u.lastCheck ? ` ${new Date(u.lastCheck).toLocaleString()}` : ""} — ${u.lastError}`;
  }
  if (u?.lastCheck) return `Last check: ${new Date(u.lastCheck).toLocaleString()}, up to date.`;
  return "Not checked yet.";
}
