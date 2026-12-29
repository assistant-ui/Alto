import { APPS, committed, done, META, PUBLISHED_PREFIX, req, store, transaction } from "../../lib/db";
import { tabMemo } from "../../shell/tabs/tab-memo";
import { asDidSource, pinnableKey, pinnedSource, pinOf } from "../install/app-source";
import { type InstalledApp, type UpdateState, type AppSummary, summarize } from "./model";
import { sortApps, homeIn, standInsOf, putHidden } from "../../shell/home/layout";

/**
 * Adds a new app's record, unless one with its DID got here since the caller looked (another tab, a second open of
 * the same app): checked and written in one transaction, so a DID is one app here. Returns that app, else undefined.
 * Every install of an app that isn't here comes through it, so here the app is back on Home if removing it (removeApp)
 * took its icon off: one a link brought (first-open.ts) only once the person adds it. What it was published as before a
 * removal is on `app` again too.
 */
export async function addApp(app: InstalledApp): Promise<InstalledApp | undefined> {
  const tx = await transaction([APPS, META], "readwrite");
  const written = done(tx);
  const same = (await readApps(tx.objectStore(APPS))).find((a) => a.bundleId === app.bundleId);
  if (!same) {
    const published = PUBLISHED_PREFIX + app.bundleId;
    Object.assign(app, await req(tx.objectStore(META).get(published)));
    tx.objectStore(META).delete(published);
    tx.objectStore(APPS).put(app);
    if (!app.fromLink) await putHidden(tx.objectStore(META), standInsOf(app), "shown");
  }
  await written;
  if (same) return same;
  notifyAppsChanged();
  return undefined;
}

/**
 * A stored app as read: one installed before alto.network lost "none" may hold it, which lists no host; one installed
 * before AUI-964 holds the URL or file name it came from, which is its DID where it follows a feed (asDidSource).
 */
const stored = (app: InstalledApp): InstalledApp => {
  const network = (app.network as unknown) === "none" ? [] : app.network;
  const source = asDidSource(app);
  return network === app.network && source === app.source ? app : { ...app, network, source };
};

/** Every app, as stored() reads it: the one read path. In `apps` when given (a store of a transaction already open). */
export async function readApps(apps?: IDBObjectStore): Promise<InstalledApp[]> {
  return ((await req((apps ?? (await store("readonly"))).getAll())) as InstalledApp[]).map(stored);
}

/** The app here with this bundle id (its DID), from a fresh read: install decides replace or add by it, never by a memo. */
export async function appWithBundleId(bundleId: string): Promise<InstalledApp | undefined> {
  return (await readApps()).find((a) => a.bundleId === bundleId);
}

const appsMemo = tabMemo("apps", async (): Promise<AppSummary[]> => {
  const tx = await transaction([APPS, META], "readonly");
  const [all, home] = await Promise.all([readApps(tx.objectStore(APPS)), homeIn(tx.objectStore(META))]);
  return sortApps(all.map(summarize), home);
});

const invalidateAppsCache = appsMemo.invalidate;
/** A list read before an app came or went is read again (home-sync.ts). */
export const invalidateApps = appsMemo.invalidate;

/** After an app is installed or removed: every shell tab's list reads afresh and onAppsChanged runs. */
export const notifyAppsChanged = appsMemo.notify;

/** Calls `fn` whenever an app is installed or removed, in any shell tab. */
export const onAppsChanged = appsMemo.onChange;

/** Installed app summaries in home-screen order, memoized in memory until an app record changes in any tab. */
export const listApps = appsMemo.get;
/** The same as last read, at once: for a page to start with. */
export const lastApps = appsMemo.last;

export async function getApp(id: string): Promise<InstalledApp | undefined> {
  const app = (await req((await store("readonly")).get(id))) as InstalledApp | undefined;
  return app && stored(app);
}

/**
 * App info's "Pin to this key" and "Follow <domain>" (src/apps/install/app-source.ts): pinned, the app's source names the key
 * that signed the build its origin verified, and this shell moves it only to builds that key signed; unpinned, its
 * source is its DID again. Nothing else about the app changes, and its copy is never told.
 */
export async function setPinned(id: string, pinned: boolean): Promise<void> {
  const s = await store("readwrite");
  const raw = (await req(s.get(id))) as InstalledApp | undefined;
  const app = raw && stored(raw);
  if (!app) return;
  const pin = pinOf(app.source);
  const key = pinned && !pin ? pinnableKey(app) : undefined;
  const source = key ? pinnedSource(key, app.bundleId) : !pinned && pin ? { kind: "did" as const, value: pin.follows } : undefined;
  if (!source) return;
  // A build queued or offered before goes: the next check finds what this source takes.
  await committed(s.put({ ...app, source, pendingBundle: undefined, updates: app.updates && { ...app.updates, pending: undefined, available: undefined, lastError: undefined } }));
  notifyAppsChanged();
}

/** The most apps noted as shown inside one. */
const MAX_SHOWS = 20;
/** Notes that the app showed `did`'s page or file inside its own. */
export async function noteShown(id: string, did: string): Promise<void> {
  const s = await store("readwrite");
  const app = (await req(s.get(id))) as InstalledApp | undefined;
  if (!app || app.bundleId === did || app.shows?.includes(did)) return;
  await committed(s.put({ ...app, shows: [...(app.shows ?? []), did].slice(-MAX_SHOWS) }));
  invalidateAppsCache();
}

/** Merges fields into a stored app, leaving the bundle as it is. */
export async function updateApp(
  id: string,
  patch: Partial<
    Pick<
      InstalledApp,
      | "icon"
      | "hash"
      | "sandbox"
      | "problem"
      | "version"
      | "build"
      | "updateUrl"
      | "channels"
      | "pendingBundle"
      | "trust"
      | "runsOn"
      | "moving"
      | "movedFrom"
      | "fromLink"
      | "brought"
      | "publishedAs"
      | "publishing"
    >
  > & { updates?: Partial<UpdateState> },
  { notify = false, when }: { notify?: boolean; when?: (app: InstalledApp) => boolean } = {},
): Promise<void> {
  const s = await store("readwrite");
  const app = (await req(s.get(id))) as InstalledApp | undefined;
  if (!app || (when && !when(app))) return;
  const { updates, ...rest } = patch;
  const next: InstalledApp = { ...app, ...rest };
  // Update state merges one level deep, in the same transaction.
  if (updates) next.updates = { ...app.updates, ...updates };
  await committed(s.put(next));
  invalidateAppsCache();
  if (notify) notifyAppsChanged();
}
