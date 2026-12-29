// Removing an installed app as the person asked: one path for every Remove. The shell's perf reports get, in fixed words
// and times only, the erase behind it, as work nobody waits for: whole ("erase removed app") and step by step ("erase
// removed app: load"). Home times its own Remove, from the tap until the app is off it (pages/dashboard.tsx). A failed
// one is filed as remove-failed.
//
// Remove answers at the tap and erases after (removeApps), so that work outlives the page that asked: which
// apps are being removed, and a failure not shown yet, live here, below any page, and Home reads them as it mounts
// (useRemovals). The requests are kept for this browser (localStorage), where every tab follows them: each hides the
// app, its installs over it wait (removalOf), and a removal cut short, by a reload or by its tab closing, goes on in the
// next tab there is. It goes on only on the install it was asked for, unused since: for any other it stops, and says so.
import { useSyncExternalStore } from "react";
import { appWithBundleId, getApp, updateApp } from "../apps/records/store";
import { replaced, sameInstall } from "../apps/records/model";
import { firstPartyDids } from "../../app-moves";
import { fileRemoveFailed, fileShellTiming } from "./error-filing";
import { liveFilesOf } from "../files/livefile/records";
import { removeAppWithFiles } from "../files/livefile/remove";
import { eraseAppData, type EraseMark } from "../runtime/sandbox/erase";
import { assistantRole } from "../agents/assistant/assistant";
import { storeRole } from "./store-role";
import { say } from "./say";

/** How many apps a Remove erases at once: each waits mostly on its own sandbox page, so ten take about as long as three. */
const REMOVE_AT_ONCE = 4;
/** The storage key prefix of a removal under way, by the app's id: its Kept request. */
const KEPT = "alto:removing:";

/** An app to remove: its files on this device its confirm counted, and which install of it that was (InstalledApp.install). */
export interface Removal {
  id: string;
  local: string[] | undefined;
  install: string | undefined;
  /** Nobody pressed Remove: it goes by itself (brought.ts). */
  swept?: true;
}
/**
 * `at`: when it was asked. `begun`: its erase was, so some of the app's data may be gone. One kept before Dec 22, 2026
 * says neither, nor of which install.
 */
type Kept = Partial<Removal> & { at?: number; begun?: true };

/** Apps being removed. */
const pending = new Set<string>();
/** Removed in this page: still hidden, so a Home that hasn't reread its apps yet doesn't show them again (ids are never reused). */
const gone = new Set<string>();
/** Each app being removed, by its id: what resolves once its removal has ended, either way (untilRemoved). */
const ends = new Map<string, { done: Promise<void>; end: () => void }>();
/** The first failure since Home last showed one. */
let failure: unknown;
let snapshot = { removing: new Set() as ReadonlySet<string>, failure };
const listeners = new Set<() => void>();

function kept(id: string): Kept | undefined {
  try {
    const raw = localStorage.getItem(KEPT + id);
    if (raw === null) return undefined;
    const request = JSON.parse(raw) as unknown;
    return request && typeof request === "object" && !Array.isArray(request) ? request : {};
  } catch {
    return undefined;
  }
}

function keep({ id, ...request }: Removal & Kept) {
  try {
    localStorage.setItem(KEPT + id, JSON.stringify(request));
  } catch {
    // Storage blocked or full: a reload mid-erase shows the app again, as it is.
  }
}

function forget(id: string) {
  try {
    localStorage.removeItem(KEPT + id);
  } catch {
    // Storage blocked: nothing was kept.
  }
}

/**
 * The app `id`'s own lock across this browser's tabs. A removal holds it from when it is asked for (its turn to erase may
 * be a while off) until it ends, so another tab goes on with it only once the tab that asked is gone. An install over
 * the app holds it as it writes the record (install-hosted.ts, install-bundle.ts), so none lands between a removal's check and its erase.
 */
export const removalLock = <T>(id: string, fn: () => Promise<T>): Promise<T> => (navigator.locks ? navigator.locks.request(`${KEPT}${id}`, fn) : fn());

let erasing = 0;
const turns: (() => void)[] = [];
/** Runs `fn` once fewer than REMOVE_AT_ONCE others run in this page. */
async function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  if (erasing < REMOVE_AT_ONCE) erasing++;
  else await new Promise<void>((resolve) => turns.push(resolve));
  try {
    return await fn();
  } finally {
    const next = turns.shift();
    if (next) next();
    else erasing--;
  }
}

function changed() {
  snapshot = { removing: new Set([...pending.keys(), ...gone]), failure };
  for (const l of listeners) l();
}

/** The apps being removed or removed (hidden from Home), and the failure to show; Home clears it with takeRemoveFailure. */
export function useRemovals(): { removing: ReadonlySet<string>; failure: unknown } {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => snapshot,
  );
}

export function takeRemoveFailure(): void {
  failure = undefined;
  changed();
}

/**
 * Removes the apps the person confirmed: hidden at once (useRemovals), then each erased and its records
 * deleted (removeAppTimed), a few at once. Each still goes by its own counted files (`local`); one whose removal fails
 * comes back, with the first failure kept until Home shows it. Resolves once all have tried.
 */
export async function removeApps(apps: Removal[]): Promise<void> {
  const fresh = apps.filter((a) => !pending.has(a.id)).map((a) => ({ ...a, at: Date.now() }));
  const done = each(fresh.map((a) => a.id), (id) => removeAppTimed(fresh.find((a) => a.id === id)!));
  // Kept once their locks are asked for: another tab hears of them now, and waits behind this one.
  fresh.forEach(keep);
  await done;
}

/** Removes them from somewhere Home may not be, and says which are still here after all, unless Home, open beside it, has said why by then. */
export async function removeSaid(apps: Removal[]): Promise<void> {
  await removeApps(apps);
  const still = (await Promise.all(apps.map((a) => getApp(a.id)))).flatMap((a) => (a ? [a.name] : []));
  if (still.length && failure !== undefined) say(`Couldn't remove ${new Intl.ListFormat("en").format(still)}. Home says why.`, true);
}

/** Goes on with removals another page asked for, each once no tab is at it, unless one saw it to its end. */
async function follow(ids: string[]): Promise<void> {
  await each(ids.filter((id) => !pending.has(id)), async (id) => {
    const request = kept(id);
    const app = await getApp(id);
    if (!app) return;
    if (!request) return false;
    const begun = request.begun || request.at === undefined;
    if (request.at !== undefined && !sameInstall(app, { install: request.install })) throw replaced(app.name);
    // In doubt, nothing is erased: the person says again. An Alto page from before installs had an identity may have
    // installed it over this one, which its files opened or made since tell.
    const used = (await liveFilesOf(id)).some((f) => Math.max(f.createdAt, f.openedAt ?? 0) > (request.at ?? 0));
    if (used || request.at === undefined) {
      throw Object.assign(new Error(`Removing ${app.name} was cut short, and it may have been used again since, so it was kept. ${begun ? "Some of its data may be gone. Remove it again to finish." : "Nothing was removed."}`), { unfinished: begun });
    }
    await removeAppTimed({ id, local: request.local, install: request.install, at: request.at, ...(request.swept && { swept: true }), ...(begun ? { begun } : {}) });
  });
}

/** `remove` for each app, alone in this browser and a few at once, with it hidden meanwhile. False: it is still here, and not by a failure. */
async function each(ids: string[], remove: (id: string) => Promise<void | false>): Promise<void> {
  for (const id of ids) {
    pending.add(id);
    let end = () => {};
    ends.set(id, { done: new Promise<void>((resolve) => (end = resolve)), end });
  }
  changed();
  const one = async (id: string) => {
    try {
      await removalLock(id, () =>
        inTurn(async () => {
          try {
            if ((await remove(id)) !== false) gone.add(id);
          } finally {
            forget(id);
          }
        }),
      );
    } catch (e) {
      failure ??= e;
      // It is back on Home, maybe not whole: App info goes on saying so after Home's word is gone, until it opens again.
      if ((e as { unfinished?: unknown } | null)?.unfinished) await updateApp(id, { problem: (e as Error).message }, { notify: true }).catch(() => {});
    }
    pending.delete(id);
    ends.get(id)?.end();
    ends.delete(id);
    changed();
  };
  await Promise.all(ids.map(one));
}

/**
 * The removal of the app with this id, while it is being removed, by any tab: it resolves once that has ended, either
 * way. An install by bundle id reuses the app's record, which the removal erases and then deletes, so every such install
 * waits for it (install-bundle.ts appToInstallOver), and then adds the app afresh, or takes back the one whose removal failed.
 */
export function removalOf(appId: string): Promise<void> | undefined {
  if (!ends.has(appId) && kept(appId)) void follow([appId]);
  return ends.get(appId)?.done;
}

/** Resolves once no copy here of the app with this DID is being removed, on any DID it has had (app-moves.ts): at once when none is. */
export async function untilRemoved(did: string): Promise<void> {
  for (const one of firstPartyDids(did)) {
    const app = await appWithBundleId(one);
    if (app) await removalOf(app.id);
  }
}

/** At start: every removal kept in this browser goes on, and each asked for in another tab from now on is followed. */
export function resumeRemovals(): void {
  window.addEventListener("storage", (e) => {
    if (e.storageArea === localStorage && e.key?.startsWith(KEPT) && e.newValue !== null) void follow([e.key.slice(KEPT.length)]);
  });
  try {
    void follow(Object.keys(localStorage).flatMap((k) => (k.startsWith(KEPT) ? [k.slice(KEPT.length)] : [])));
  } catch {
    // Storage blocked: none are kept.
  }
}

/** removeAppWithFiles with the sandbox's erase, timed. */
async function removeAppTimed(request: Removal & Kept): Promise<void> {
  const { id, local, install, swept, begun } = request;
  const started = performance.now();
  // Each step from its start to the next one's: "check" reads what goes, "records" deletes the app's and its files' rows.
  const marks: [EraseMark | "check" | "records", number][] = [["check", started]];
  const mark = (step: (typeof marks)[number][0]) => marks.push([step, performance.now()]);
  let failed = false;
  const was = await getApp(id);
  try {
    await removeAppWithFiles(id, async (app) => {
      // Kept before anything goes: whoever goes on with it, or says it failed, knows.
      keep({ ...request, begun: true });
      await eraseAppData(app, mark);
      mark("records");
    }, { install, swept }, local, begun);
    // The account out of reach: it keeps the role, which reads as none where the app isn't.
    if (was) for (const role of [assistantRole, storeRole]) void role.removed(was).catch(() => {});
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === "replaced") throw e;
    failed = true;
    fileRemoveFailed(e, Math.round((performance.now() - started) / 1000));
    throw e;
  } finally {
    const ended = performance.now();
    marks.forEach(([step, at], i) => fileShellTiming(`erase removed app: ${step}`, (marks[i + 1]?.[1] ?? ended) - at, "idle"));
    fileShellTiming(failed ? "erase removed app (failed)" : "erase removed app", ended - started, "idle");
  }
}
