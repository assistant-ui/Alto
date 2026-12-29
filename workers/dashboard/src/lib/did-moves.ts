// Following an app that moved to another DID (AUI-1063). The host (Alto Cloud, workers/cloud/identity/did/did-moves.ts) commits a
// move once the old DID's document said AltoMovedTo and the new one's AltoMovedFrom (swbn/identity.ts) for 72 hours, or,
// for a did:key, once its key's signed op and the new document's alsoKnownAs have stood as long (AUI-1139);
// this shell trusts what it commits, as it trusts the host that serves it. Pending moves change nothing here: App info
// only shows them (moveStatus).
//
// Each committed move whose `from` is an installed app's DID is followed, at most one app at a time per tab and one hop
// per scan, resumably (InstalledApp.moving says one is under way). The old copy is placed first (origins.ts bootTarget),
// so the carry reads the origin it runs on: one still on its legacy label is carried to its new one (relabel) first, and
// until that succeeds the move waits for the next scan.
//   1. the new DID's newest build, from the feed its document names, checked as signed by the new DID (verifySigned);
//   2. staged on the new DID's origin for this Alto (newPlacement), which checks it again;
//   3. the app's data carried there from its old origin (the boot page's alto:carry, workers/sandbox/src/carry.ts):
//      copied, then checked all there, while the old copy keeps it;
//   4. only then the record switches (replaceBundle: its DID, origin and source; its id, place on Home and live files
//      stay), with this device's grants, scopes and live files moved to the new DID, and the old DID added to
//      `movedFrom`, so removing the app erases the old copy too (origins.ts formerOriginsOf finds it from there).
// Anything failing before 4 leaves the app as it was, on its old DID, and the next scan tries again.
//
// While a follow runs it holds the Web Lock moveLock(app id), across this Alto's tabs and windows, and every open of the
// app waits on it (sandbox.ts launch, afterMove), then opens the app as the follow left it: nothing it writes during the
// carry is left on the origin it leaves. The old copy also refuses the carry while any page of it is open
// (workers/sandbox/src/carry.ts), which covers a frame that was open before the follow started.
//
// An app made on this device before Dec 19, 2026 moves to a new did:key here alone, with no host's word: device-moves.ts,
// which shares this one's lock and its last step.
//
// An app with a cloud backend needs nothing more here: once the move commits, Alto Cloud runs the new DID on the old
// one's LiveWorkers, store and Drive entries (workers/cloud/identity/did/did-alias.ts), before any device hears of it.
//
// Not followed yet: an app pinned to a key (the person narrowed it to that key's builds), one in use now (one that is
// only open lets go for the moment of the carry: release-app-tabs.ts), and one with files on a host other than the Alto cloud (a saved host,
// live-workers/saved-hosts.ts), or while one of those hosts doesn't answer. Such a host keeps what it holds for the app
// (its LiveWorkers, sign-in scopes, config) under the old DID and knows nothing of the move, so the app stays on its old
// DID there and here, and keeps working: no host says yet that it took a move (the planned GET
// /alto-host/v1/did-moves). It follows, data and all, at the first scan after its files there are gone.

import { getApp, listApps, updateApp } from "../apps/records/store";
import { movedFromOf, type AppSummary, type InstalledApp } from "../apps/records/model";
import { pinOf } from "../apps/install/app-source";
import { firstToday } from "./daily";
import { fileShellCount } from "./error-filing";
import { bootTarget, newPlacement, onLegacyLabel } from "./origins";
import { hiddenBootFrame } from "../runtime/sandbox/sandbox-frame";
import { moveDeviceGrants } from "../runtime/permissions/permissions";
import { freeEverywhere, letGo } from "../apps/updates/release-app-tabs";
import { moveLiveFiles } from "../files/livefile/records";
import { canMoveTo, readDidDocument, updateFeedsFromDidDocument } from "../../../../packages/app-bundle/src/swbn/identity";
import { parseUpdateManifest, pickUpdate } from "../../../../packages/app-bundle/src/swbn/updates";
import { DEV_ORIGINS } from "../apps/updates/dev-origins";
import { appsOnSavedHosts } from "../runtime/live-workers/saved-hosts";
import { removalOf } from "./remove-app";
import { type DidMove, committedMoves, newestDid, appNamed } from "../apps/updates/identities";
import { replaceBundle, verifySigned } from "../apps/install/install-bundle";

/**
 * The app `did` names now: the app here that runs as it or ran as it before (movedFrom), else the newest DID of its
 * committed moves, with the app here that runs as that, or still as a DID that moved there (one not followed yet, or held
 * back: holdsBack), whose DID is then the answer. So a link to, or a build of, any DID an app has had opens the copy
 * here, never a second one, which would also keep that copy from ever following its move. The public list is read only
 * when no app here has `did`. A copy being removed is no answer: its removal ends first, and the look starts over.
 * `moves`: the list, from a caller that read it already.
 */
export async function movedApp(did: string, moves?: ReadonlyMap<string, DidMove>): Promise<{ did: string; app?: AppSummary }> {
  const found = await lookFor(did, moves);
  const removing = found.app && removalOf(found.app.id);
  if (!removing) return found;
  await removing;
  return lookFor(did, moves);
}

async function lookFor(did: string, listed?: ReadonlyMap<string, DidMove>): Promise<{ did: string; app?: AppSummary }> {
  const apps = await listApps().catch(() => [] as AppSummary[]);
  const here = appNamed(apps, did);
  if (here) return { did: here.bundleId, app: here };
  const moves = listed ?? (await committedMoves().catch(() => undefined));
  const app = moves && appNamed(apps, did, moves);
  return app ? { did: app.bundleId, app } : { did: newestDid(did, moves) };
}

/**
 * Why this app doesn't follow a committed move now, or undefined when it does. `elsewhere`: the apps with files on
 * another host (appsOnSavedHosts), or undefined when one of those hosts didn't answer.
 */
export function holdsBack(app: InstalledApp, elsewhere: ReadonlyMap<string, string> | undefined): string | undefined {
  if (app.remote) return "an app from a URL has no DID";
  if (pinOf(app.source)) return "it's pinned to its key";
  // Switched already (step 4), with what this device keeps by DID still to move: no host holds the new DID's files.
  if (app.moving?.to === app.bundleId) return undefined;
  if (!elsewhere) return "a host it may have files on didn't answer";
  const host = elsewhere.get(app.bundleId);
  if (host) return `it has files on ${host}, which keeps them under its old DID`;
  return undefined;
}

/** The apps with files on another host than the Alto cloud, by DID; undefined when one of them didn't answer. */
export const appsElsewhere = (): Promise<Map<string, string> | undefined> => appsOnSavedHosts().catch(() => undefined);

/** The Web Lock a follow holds for the app `id`, which its opens wait on. */
export const moveLock = (id: string) => `alto:did-move:${id}`;

/**
 * `app` as it should open: at once when no follow of it is running in any tab; else once that follow is done, read again
 * (it may run as its new DID now).
 */
export async function afterMove<T extends { id: string }>(app: T, read: (id: string) => Promise<T | undefined>): Promise<T> {
  if (!navigator.locks) return app;
  const free = await navigator.locks.request(moveLock(app.id), { mode: "shared", ifAvailable: true }, (lock) => !!lock);
  if (free) return app;
  return navigator.locks.request(moveLock(app.id), { mode: "shared" }, async () => (await read(app.id)) ?? app);
}

/** How often a tab reads the committed moves, and how soon again while one waits only for its app to be out of use. */
export const MOVES_EVERY_MS = 6 * 60 * 60 * 1000;
export const MOVES_AGAIN_MS = 2 * 60 * 1000;

/**
 * Follows every committed move of an app installed here (the comment at the top). Never throws. True when one waits only
 * for its app to be out of use, in every window: the caller asks again in MOVES_AGAIN_MS. An open app needn't be closed:
 * once nobody uses it, its tabs, widgets and embedded pages go for the moment its data is carried (release-app-tabs.ts).
 */
export async function followMoves(): Promise<boolean> {
  const moves = await committedMoves().catch(() => undefined);
  if (!moves) return false;
  let waits = false;
  /** Apps here under their old and their new DID: from before a device kept from adding one beside the other (Dec 21, 2026). */
  let twice = 0;
  const apps = await listApps().catch(() => [] as AppSummary[]);
  const elsewhere = apps.some((a) => a.moving ?? moves.has(a.bundleId)) ? await appsElsewhere() : undefined;
  for (const summary of apps) {
    const move = summary.moving ?? moves.get(summary.bundleId);
    // To a did:key: an app made here, moving to its new key (device-moves.ts).
    if (move && !canMoveTo(move.to)) continue;
    const app = move && (await getApp(summary.id));
    if (!move || !app || holdsBack(app, elsewhere)) continue;
    // The new DID installed here already, as an app of its own: its copy has run, and isn't this one's to overwrite.
    if (summary.bundleId !== move.to && apps.some((a) => a.bundleId === move.to)) {
      twice++;
      continue;
    }
    // In use in some window: later, before anything is fetched, or an open of it waits on the lock.
    if (!(await freeEverywhere(app.id))) {
      waits = true;
      continue;
    }
    // One tab at a time per app; another tab's follow finishes it. Opens of the app in any tab wait on the lock.
    await navigator.locks
      .request(moveLock(app.id), { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        // Being removed: its record goes.
        if (removalOf(app.id)) return;
        if (await follow(app.id, move)) waits = true;
      })
      .catch(() => {});
  }
  if (twice && (await firstToday("moved-twice-counted").catch(() => false))) fileShellCount("moved-twice/apps", twice);
  return waits;
}

/** How often, and how many times, a carry is tried again while the pages that were let go of end. */
const GOING_MS = 500;
const GOING_TRIES = 12;
const isBusy = (error: unknown) => (error as { code?: unknown } | null)?.code === "carry-busy";

/**
 * The carry of the app `id`'s data (`ask`, to the new copy's boot page at `url`), with every frame of the app let go of
 * for it (release-app-tabs.ts). The caller holds the app's moveLock. Throws "carry-busy" when one is in use: later, then.
 */
export async function carryOver(id: string, url: string, ask: { type: "alto:carry" } & Record<string, unknown>): Promise<void> {
  if (!(await letGo(id))) throw Object.assign(new Error("The app is in use: it moves once it isn't."), { code: "carry-busy" });
  for (let tries = 1; ; tries++) {
    try {
      return void (await hiddenBootFrame(url, (post) => post(ask), ["alto:carried"], { timeoutMs: 180_000 }).done);
    } catch (error) {
      // A page let go of a moment ago still counts as open until the browser has ended it.
      if (!isBusy(error) || tries >= GOING_TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, GOING_MS));
    }
  }
}

/** Follows the app `id` from `from` to `to` (steps 1-4 at the top). Records a failure on the app; true when it only was in use after all. */
async function follow(id: string, { from, to, proof, op }: Pick<DidMove, "from" | "to" | "proof" | "op">): Promise<boolean> {
  const stored = await getApp(id);
  if (!stored || from === to) return false;
  // Switched already, and stopped before what this device keeps by DID moved: that, then done.
  if (stored.bundleId === to) await finish(id, from, to);
  else if (stored.bundleId !== from) await updateApp(id, { moving: undefined }, { notify: true });
  if (stored.bundleId !== from) return false;
  const moving = { from, to, ...(proof ? { proof } : {}), ...(op ? { op } : {}) };
  await updateApp(id, { moving }, { when: (a) => a.bundleId === from });
  try {
    // 0. The old copy, where it runs now: its data and key are there.
    const old = await bootTarget(stored);
    const app = old.app;
    if (await onLegacyLabel(app)) throw new Error("Its data is still on its legacy label: it moves once that's carried to its new one.");
    // 1. The new DID's newest build.
    const doc = await readDidDocument(to);
    if (!doc.reached) throw new Error(`Couldn't read ${to}'s document.`);
    const feed = updateFeedsFromDidDocument(doc.doc, to)[0];
    if (!feed) throw new Error(`${to}'s document names no update feed.`);
    const { publishedFetch } = await import("../apps/updates/updates");
    const listed = parseUpdateManifest(JSON.parse(new TextDecoder().decode(await publishedFetch("manifest", feed))), feed, DEV_ORIGINS);
    const entry = pickUpdate(listed, undefined);
    if (!entry) throw new Error(`${to}'s feed lists no build.`);
    const bytes = await publishedFetch("bundle", entry.src);
    const verified = await verifySigned(bytes);
    if (verified.identity.id !== to) throw new Error(`${to}'s feed serves a build signed as ${verified.identity.id}.`);
    const bundle = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    // 2. Staged on the new DID's origin, which checks it again.
    const next = { ...app, bundleId: to, ...(await newPlacement({ bundleId: to, remote: undefined })) };
    const { url, key } = await bootTarget(next);
    const copy = bundle.slice(0);
    await hiddenBootFrame(url, (post) => post({ type: "alto:stage", bundle: copy, apply: true, trust: {}, ...(key ? { key } : {}) }, [copy]), ["alto:staged"], { timeoutMs: 90_000 }).done;
    // 3. The data, from the old copy to the new one: copied, then checked there. The new copy is in place, so the app's
    // frames are away for the carry alone.
    const fromKey = old.key;
    await carryOver(id, url, { type: "alto:carry", to, from, ...(key ? { key } : {}), ...(fromKey ? { fromKey } : {}), ...(proof ? { proof } : {}), ...(op ? { op } : {}) });
    // 4. The switch: the record, then what this device keeps by DID.
    await replaceBundle(id, bundle, app.source?.kind === "did" ? { kind: "did", value: to } : app.source, { staged: verified });
    await finish(id, from, to);
    return false;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await updateApp(id, { moving: { ...moving, error: message } }, { notify: true, when: (a) => a.bundleId === from });
    return isBusy(error);
  }
}

/** Step 4's rest, once the record names `to`: this device's grants and live files follow, and `from` joins movedFrom. */
export async function finish(id: string, from: string, to: string): Promise<void> {
  await moveDeviceGrants(from, to);
  await moveLiveFiles(id, to);
  const app = await getApp(id);
  const movedFrom = [...movedFromOf(app ?? { bundleId: to }).filter((did) => did !== from), from];
  await updateApp(id, { moving: undefined, movedFrom }, { notify: true });
}
