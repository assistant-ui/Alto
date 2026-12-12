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
//   auto (default)  download it and apply it;
//   ask             show "Update available" in App info and a badge;
//   off             never check (a manual check still offers it).
// Apply: the bundle goes to the app's sandbox origin in a hidden boot page
// (appos:stage), which runs the install checks (signature, the DID's keys,
// key pins and rotation, label, a build above the installed one). Only
// then does appOS store it, and swaps it in now, open or not: an open app's
// frame relaunches with it. Any failure
// keeps the installed version and is shown in App info. Data is never
// erased: an update signed by an unpinned key fails instead of offering a
// takeover.
//
// When: as an app's frame opens (it waits a moment for the check, so it
// opens on a newer build instead of relaunching with it: appForOpen), every
// CHECK_INTERVAL_MS while appOS is open, and "Check for updates" in App info.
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
  type VerifiedSummary,
} from "./apps";
import { signedInFetch } from "./cloud";
import { isHosted, readHosted, saveHosted, servedFrom } from "./hosted";
import { BundleRangeError } from "./swbn/range";
import { asTrust } from "./swbn/identity";
import type { VerifiedBundle } from "./swbn/verify";
import { SANDBOX_FLAGS } from "./sandbox";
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

const releaseOf = (x: { version?: string; build?: number }): Release => ({ version: x.version ?? "0", build: x.build });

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
      { updates: { customFeed: url.href, channel: undefined, available: undefined, lastError: undefined } },
      { notify: true },
    );
  } else {
    const channel = choice.channel === DEFAULT_CHANNEL || !app.channels?.[choice.channel] ? undefined : choice.channel;
    await updateApp(
      id,
      { updates: { channel, customFeed: undefined, available: undefined, lastError: undefined } },
      { notify: true },
    );
  }
  // A check that started on the old feed must not stand in for this one.
  await running.get(id)?.catch(() => undefined);
  return checkForUpdate(id, { manual: true });
}

export async function setUpdateMode(id: string, mode: UpdateMode): Promise<void> {
  await updateApp(id, { updates: { mode } }, { notify: true });
  // Switching to auto installs what was only offered.
  if (mode === "auto") {
    const app = await getApp(id);
    if (app?.updates?.available) void installUpdate(id);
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
  return new Promise((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.referrerPolicy = "no-referrer";
    iframe.setAttribute("sandbox", SANDBOX_FLAGS);
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.className = "appos-update-frame";
    iframe.style.display = "none";
    let settled = false;
    const finish = (error?: Error, value?: Staged) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      iframe.remove();
      if (error) reject(error);
      else resolve(value!);
    };
    const timer = setTimeout(() => finish(new UpdateError("The app's sandbox did not answer.")), STAGE_TIMEOUT_MS);
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.contentWindow) return;
      const data = event.data as { type?: string; message?: string; code?: string } & Partial<Staged>;
      if (data?.type === "appos:ready") {
        const copy = bundle.slice(0);
        iframe.contentWindow?.postMessage(
          { type: "appos:stage", bundle: copy, apply, current: releaseOf(app), trust: sandboxTrust(app) },
          origin,
          [copy],
        );
      } else if (data?.type === "appos:staged") {
        finish(undefined, { ...(data as Staged), verified, origin });
      } else if (data?.type === "appos:error") {
        const error = new UpdateError(data.message ?? "The sandbox refused the update.");
        if (data.code === "keys-changed") {
          error.message += " (Install the new version by hand to replace the app.)";
        }
        finish(error);
      }
    };
    window.addEventListener("message", onMessage);
    iframe.src = url;
    document.body.append(iframe);
  });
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

/**
 * Verifies and applies one update, at once: an open app's frame relaunches
 * with it (AppView reloads a bundle that changed while open), so no one keeps
 * running an old build until they close the app. A build its sandbox can read
 * from its URL is loaded from there by range, even for an app whose bundle is
 * stored here (its stored copy then goes, its data stays); only a build signed
 * without a file list, or at a URL the sandbox can't read, is downloaded.
 */
async function apply(app: InstalledApp, entry: UpdateEntry): Promise<CheckResult> {
  if (servedFrom(entry.src)) {
    // An app whose bundle is stored here keeps updating as before where this page can't read the build by range
    // (a host whose CORS admits only the sandbox): it is downloaded through the sandbox, below.
    const moved = await moveHosted(app, entry).catch((error: unknown) => {
      if (isHosted(app)) throw error;
      return undefined;
    });
    if (moved) return moved;
  }
  const bundle = await download(app, entry);
  const staged = await stage(app, bundle, true);
  await swapIn(app, bundle, staged);
  return { status: "updated", version: staged.version, build: staged.build };
}

/**
 * An app takes an update by moving to the new build's URL: its head and manifest are read by range
 * and checked here, and its sandbox checks it all again at launch. Nothing is downloaded. Undefined when the new build
 * has no signed file list: it installs whole, as before.
 */
async function moveHosted(app: InstalledApp, entry: UpdateEntry): Promise<CheckResult | undefined> {
  let read;
  try {
    read = await readHosted(entry.src, app.bundleId);
  } catch (error) {
    if (error instanceof BundleRangeError && error.code === "no-list") return undefined;
    throw new UpdateError(message(error));
  }
  if (read.did !== app.bundleId) throw new UpdateError(`The update is signed as ${read.did}, not ${app.bundleId}.`);
  const got = releaseOf(read.manifest);
  if (got.version !== entry.version || got.build !== entry.build) {
    throw new UpdateError(`The update manifest says ${releaseLabel(entry)}, but the bundle is ${releaseLabel(got)}.`);
  }
  checkNewer(got, app);
  await saveHosted(read, app.source ?? { kind: "url", value: entry.src });
  await updateApp(
    app.id,
    {
      updates: {
        updated: { from: app.version, fromBuild: app.build, version: got.version, build: got.build, at: Date.now() },
        lastError: undefined,
        available: undefined,
        pending: undefined,
      },
    },
    { notify: true },
  );
  return { status: "updated", version: got.version, build: got.build };
}

/** Replaces the stored bundle with a staged update the origin now holds. */
async function swapIn(app: InstalledApp, bundle: ArrayBuffer, staged: Staged) {
  await replaceBundle(app.id, bundle, app.source, staged.verified);
  await updateApp(
    app.id,
    {
      hash: staged.hash,
      ...(asTrust(staged.trust) ? { trust: asTrust(staged.trust) } : {}),
      sandbox: {
        origin: staged.origin,
        hash: staged.hash,
        primaryPath: staged.primaryPath,
        identity: staged.identity,
        ...(typeof staged.bundleHash === "string" ? { bundleHash: staged.bundleHash } : {}),
      },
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

/**
 * Checks one app for an update. `manual` checks even when updates are off,
 * and then only offers what it finds. `onFeed` hears, once the feed is read,
 * whether a newer build will now be installed.
 */
export function checkForUpdate(
  id: string,
  { manual = false, onFeed }: { manual?: boolean; onFeed?: (newer: boolean) => void } = {},
): Promise<CheckResult> {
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
      const entries = await feedEntries(app, url.href, !manual && !!onFeed);
      await updateApp(id, { updates: { lastCheck: Date.now(), lastError: undefined } });
      const best = pickUpdate(entries, releaseOf(app));
      onFeed?.(best !== undefined && mode === "auto");
      if (!best) {
        await updateApp(id, { updates: { available: undefined } }, { notify: true });
        return { status: "none" };
      }
      const pending = app.updates?.pending;
      if (pending && compareReleases(pending, best) >= 0) {
        return { status: "ready", version: pending.version, build: pending.build };
      }
      if (mode !== "auto") {
        await updateApp(id, { updates: { available: best } }, { notify: true });
        return { status: "available", version: best.version, build: best.build };
      }
      return await apply(app, best);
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

/**
 * The app to launch. A verified update that waited for the app to close is
 * applied first; if the sandbox refuses it now, the installed version runs
 * and App info says why.
 */
export async function appForLaunch(id: string): Promise<InstalledApp | undefined> {
  // A check may hold the app's lock; wait for it, then apply.
  for (let attempt = 0; attempt < 3; attempt++) {
    const app = await getApp(id);
    if (!app?.pendingBundle || !app.updates?.pending) return app;
    await applyPending(id);
  }
  return getApp(id);
}

/** Applies a verified update that waited for the app to close (queued by builds from before updates applied at once). */
function applyPending(id: string): Promise<CheckResult> {
  return once(id, async () => {
    const fresh = await getApp(id);
    if (!fresh?.pendingBundle) return { status: "none" };
    const bundle = fresh.pendingBundle;
    try {
      const staged = await stage(fresh, bundle, true);
      await swapIn(fresh, bundle, staged);
      return { status: "updated", version: staged.version, build: staged.build };
    } catch (error) {
      await updateApp(id, { pendingBundle: undefined, updates: { pending: undefined } });
      return recordFailure(id, error);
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
  const pending = (await getApp(id))?.pendingBundle;
  if (pending) return applyPending(id);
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

/** How long an opening frame waits for the app's feed to answer before it launches the installed build. */
export const OPEN_FEED_MS = 1500;
/** Once the feed lists a newer build, how long the frame waits for it to download and install. */
export const OPEN_UPDATE_MS = 8000;
const openChecks = new Map<string, Promise<void>>();

/**
 * The app to launch as its frame opens (a new tab, or a tab back after a reload): appForLaunch's, after the app's
 * feed is checked. The frame shows "Opening…" meanwhile. Without the wait, the installed build opened and the frame
 * relaunched with the newer one a few seconds in (a Board that ships every merge did it on most opens). The wait is
 * bounded: a feed that doesn't answer in OPEN_FEED_MS, or a newer build not installed in OPEN_UPDATE_MS, leaves the
 * installed build to open, and the update applies when it lands (the frame relaunches, as before). Tabs of the same
 * app share one wait. It comes back placed (src/lib/origins.ts bootTarget), so an app not opened since AUI-856's cut
 * launches once, on its new origin, rather than being placed by its launch and relaunched.
 */
export async function appForOpen(id: string): Promise<InstalledApp | undefined> {
  const app = await appForLaunch(id);
  if (!app) return app;
  let wait = openChecks.get(id);
  if (!wait) {
    wait = checkBeforeOpen(id).finally(() => openChecks.delete(id));
    openChecks.set(id, wait);
  }
  await wait;
  const ready = await getApp(id);
  return ready && (await bootTarget(ready).then((t) => t.app, () => ready));
}

async function checkBeforeOpen(id: string) {
  const timer = (ms: number) => new Promise<"late">((r) => setTimeout(() => r("late"), ms));
  let feedAnswered!: (newer: boolean) => void;
  const answered = new Promise<boolean>((r) => (feedAnswered = r));
  const check = checkForUpdate(id, { onFeed: feedAnswered });
  // A check already running (the background scan) is joined without onFeed: then only its end counts.
  const first = await Promise.race([answered, check.then(() => "done" as const), timer(OPEN_FEED_MS)]);
  if (first === true) await Promise.race([check, timer(OPEN_UPDATE_MS)]);
}

/** Text for App info's update status. */
export function updateStatus(app: AppSummary): string | undefined {
  const u = app.updates;
  if (!takesUpdates(app)) return undefined;
  if (u?.pending) return `Update ready: ${releaseLabel(u.pending)}. It applies the next time ${app.name} opens.`;
  if (u?.available) return `Update available: ${releaseLabel(u.available)}.`;
  if (u?.lastError) {
    return `Last check: failed${u.lastCheck ? ` ${new Date(u.lastCheck).toLocaleString()}` : ""} — ${u.lastError}`;
  }
  if (u?.lastCheck) return `Last check: ${new Date(u.lastCheck).toLocaleString()}, up to date.`;
  return "Not checked yet.";
}
