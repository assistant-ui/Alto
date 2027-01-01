import { getApp } from "../records/store";
import { type InstalledApp } from "../records/model";
import { runningApps } from "../../runtime/sandbox/logs";
import { backendApp } from "../../runtime/backend/app";
import { runningBuild } from "../../runtime/live-workers/files";
import { bootTarget } from "../../runtime/sandbox/origins";
import { compareReleases } from "../../../../../packages/app-bundle/src/swbn/release";
import { heldFor, releaseOf, takesUpdates, updateMode } from "./feed";
import { running } from "./one-at-a-time";
import { checkForUpdate } from "./check";
import { askHeld } from "./held";
import { UPDATE_NOW_MIN_MS, applyPending } from "./now";
import { moveFromSwbn, onSwbn } from "./swbn";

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
 * though other frames run it: they move to it by themselves. Else (a widget on Home, a page another app
 * shows) only while none does. Offline, the installed copy.
 */
export async function appForLaunch(id: string, preloaded?: InstalledApp, { asked = false } = {}): Promise<InstalledApp | undefined> {
  const app = preloaded ?? (await getApp(id));
  if (!app?.updates?.pending || !navigator.onLine || (!asked && (await isOpen(id)))) return app;
  await applyQueued(id);
  return getApp(id);
}

/**
 * The backend of the open file `actor` may run a newer build than its page: the cloud and a person's own host move files
 * to a release soon after it is out. The page gets it too: the newest build in the app's feed, when that is the backend's or above, is
 * applied as if the person had opened the app again. Only for an app that updates by itself, with every check of an
 * update; a feed that doesn't list the backend's build yet changes nothing.
 */
export async function matchBackend(app: InstalledApp, actor: string): Promise<void> {
  if (!navigator.onLine || !takesUpdates(app) || updateMode(app) !== "auto") return;
  const runs = await runningBuild(backendApp(app), actor);
  if (!runs || compareReleases(runs, releaseOf(app)) <= 0) return;
  const reaches = async () => {
    const pending = (await getApp(app.id))?.updates?.pending;
    return !!pending && compareReleases(pending, runs) >= 0;
  };
  if (!(await reaches())) await checkForUpdate(app.id);
  if (await reaches()) await applyQueued(app.id);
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
