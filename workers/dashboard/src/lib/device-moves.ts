// Moving the apps made on this device before Dec 19, 2026 to a new key (AUI-1139). Such an app is an Ed25519 did:key,
// signed by a key this browser holds; new ones are P-384. A did:key is its key, so a new key is a new DID, on another
// origin: the app moves there with its data, as one that moved to another DID does (did-moves.ts), but on this device
// alone. Nothing is posted anywhere: only this device has the key, so no one else could have moved it, and no one waits.
//
// One app at a time, soon after Alto opens and on each scan after (updates.ts), under the app's moveLock, so no tab
// opens the app meanwhile:
//   1. a new key is made, and kept in one write with `moving` on the app's record: the op the old key signed, which the
//      new key countersigned (identity.ts MoveOp ack). A try cut short goes on with the same key;
//   2. the installed build is signed again as the new did:key, its next build, and staged on that DID's origin;
//   3. the data is carried there and checked to be all there (workers/sandbox/src/carry.ts), the old copy keeping it;
//   4. the new copy's boot page opens what it stores, up to the point where the app's own page would load;
//   5. only then the app's record switches (replaceBundle), then what this device keeps by DID (finish).
// Anything that fails, or a page that closes, before 5 leaves the app on its old DID, key and data, as it was; what the
// new origin got is erased, or, cut short, replaced by the next try. The old copy's data stays until the app is removed.
// The old key goes only once the app has opened as its new DID (retireKeys).
//
// Not moved (holdsBack): an app whose key isn't here, which nothing here can sign for; and one the cloud, a host or the
// person's account keeps something for under its DID. That takes the host's word for the move and its 72 hours
// (workers/cloud/identity/did/did-moves.ts), and the people its files are shared with would have to be told too; not built.
import { getApp, listApps, updateApp } from "../apps/records/store";
import { movedFromOf, type AppSummary, type InstalledApp } from "../apps/records/model";
import { loadAccount } from "../account/session";
import { firstToday } from "./daily";
import { APPS, KEYS, done, req, transaction } from "./db";
import { listDevApps, moveReleaseKey } from "../developer/dev-store";
import { appsElsewhere, carryOver, finish, moveLock } from "./did-moves";
import { fileShellCount, fileShellError } from "./error-filing";
import { freeEverywhere } from "../apps/updates/release-app-tabs";
import { allLiveFiles } from "../files/livefile/records";
import { bootTarget, newPlacement, onLegacyLabel } from "./origins";
import { removalOf } from "./remove-app";
import { hiddenBootFrame } from "../runtime/sandbox/sandbox-frame";
import { deleteKey, getSigner, hasKey, newSigningKey, signBuild, signerOf } from "./signing";
import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { parseDid, signMoveOp, type MoveOp } from "../../../../packages/app-bundle/src/swbn/identity";
import { namedBundle } from "../../../../packages/app-bundle/src/swbn/integrity";
import { ERASE_PATH } from "../../../sandbox/src/config";
import { replaceBundle, verifySigned } from "../apps/install/install-bundle";

/** Whether `did` is an Ed25519 did:key, as every app made on a device was before Dec 19, 2026. */
export const onOldKey = (did: string): boolean => {
  const d = parseDid(did);
  return d?.method === "key" && d.key.type === "ed25519";
};

/** How long after a try failed the next one is: a failed carry may have taken minutes, with the app's opens waiting. */
const RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * Why an app on an old key stays on it now: its key isn't here ("no-key"), something outside this device is kept under
 * its DID ("cloud"), nobody could say whether ("unknown"), or it has another build waiting ("busy").
 */
export type Hold = "no-key" | "cloud" | "unknown" | "busy";

/** How long asking outside this device may take, all of it. */
const ASK_MS = 15_000;

/** Why each app stayed at its last scan in this tab, by app id: what the daily count says. */
const holds = new Map<string, Hold>();

/** Apps known to have something in the cloud, by DID: that doesn't go away, so a tab asks once. */
const inCloud = new Set<string>();

export async function holdsBack(app: InstalledApp): Promise<Hold | undefined> {
  if (!(await hasKey(app.bundleId))) return "no-key";
  const kept = await keptElsewhere(app);
  if (kept) return kept;
  return app.pendingBundle || app.bundleUrl ? "busy" : undefined;
}

/** The holds of what is kept outside this device. */
type Elsewhere = Extract<Hold, "cloud" | "unknown">;

/**
 * What stops a move at its last check, just before the switch. The next scan looks again, which first asks outside this
 * device without the lock: it holds the app back while that stays so, and copies nothing again.
 */
const LATE: Record<Elsewhere, string> = {
  cloud: "Something of it went to the cloud meanwhile.",
  unknown: "Alto couldn't check whether it has anything in the cloud.",
};

/** Whether anything outside this device is kept under the app's DID: "unknown" when anyone who'd know didn't answer. */
async function keptElsewhere(app: Pick<InstalledApp, "id" | "bundleId">): Promise<Elsewhere | undefined> {
  // Any of the reads below that fails or takes too long says nothing: the app stays.
  return Promise.race([askElsewhere(app).catch(() => "unknown" as const), new Promise<"unknown">((done) => setTimeout(done, ASK_MS, "unknown"))]);
}

/** Whether a file of the app here is on a host, names ones there, or is shared by link. */
const filesElsewhere = async (id: string): Promise<boolean> => (await allLiveFiles()).some((f) => f.app === id && (f.kind === "cloud" || !!f.actor || !!f.actors || !!f.live));

async function askElsewhere(app: Pick<InstalledApp, "id" | "bundleId">): Promise<Elsewhere | undefined> {
  const did = app.bundleId;
  if (inCloud.has(did)) return "cloud";
  const yes = () => (inCloud.add(did), "cloud" as const);
  if (await filesElsewhere(app.id)) return yes();
  // The cloud keeps nothing for an app until it has a build of it, and says of any whether it has (signed out too).
  const res = await fetch(`/api/cloud/bundles/${encodeURIComponent(did)}/latest`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(5_000) }).catch(() => undefined);
  if (res?.ok) return yes();
  if (res?.status !== 404 || ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error !== "not-found") return "unknown";
  const hosts = await appsElsewhere();
  if (!hosts) return "unknown";
  if (hosts.has(did)) return "cloud";
  // What the person allowed it in their account: AI and its limit, notifications, connections.
  const account = await loadAccount();
  if (account.status === "signed-out") return undefined;
  if (account.status !== "signed-in") return "unknown";
  // Read again now: a grant may have been made on another device.
  const view = await (await import("../runtime/permissions/grant-outbox")).accountView(true);
  if (!view) return "unknown";
  const grants = [view.ai, view.github, view.atproto, view.notifications].map((answers) => answers.of(did));
  if (grants.some((p) => p && p !== "unread")) return "cloud";
  return grants.includes("unread") ? "unknown" : undefined;
}

/** Moves every app here that can move, tidies up after those that did, and counts them once a day. Never throws. */
export async function moveDeviceApps(): Promise<void> {
  if (!navigator.locks) return;
  for (const { id, bundleId, moving } of await listApps().catch(() => [] as AppSummary[])) {
    const switched = moving?.to === bundleId && onOldKey(moving.from) && !onOldKey(moving.to);
    if (!switched && (!onOldKey(bundleId) || (moving?.retryAt ?? 0) > Date.now())) continue;
    // What is kept outside this device is asked before the lock, which the app's opens wait on. Under it, what is on
    // this device is asked again at once, and the rest once more just before the switch (move), within ASK_MS.
    if (!switched) {
      const asked = await getApp(id).catch(() => undefined);
      if (!asked || asked.remote) continue;
      const hold = await holdsBack(asked).catch(() => "unknown" as const);
      if (hold) {
        holds.set(id, hold);
        continue;
      }
      holds.delete(id);
      // In use in some window: at a later scan, before an open of it waits on the lock.
      if (!(await freeEverywhere(id))) continue;
    }
    await navigator.locks
      .request(moveLock(id), { ifAvailable: true }, async (lock) => {
        const app = lock && (await getApp(id));
        if (!app || removalOf(id)) return;
        // Switched, and stopped before what this device keeps by DID followed.
        if (app.moving?.to === app.bundleId) return settle(id, app.moving.from, app.bundleId);
        if (switched || app.bundleId !== bundleId || app.pendingBundle || app.bundleUrl || (await filesElsewhere(id))) return;
        await move(app);
      })
      .catch(() => fileShellError("key-move", "An app's move to its new key couldn't finish; the next scan goes on with it"));
  }
  await retireKeys().catch(() => {});
  await countDaily().catch(() => {});
}

/** The move this app is on, begun now unless it was before: its new key and the op, kept in one write. */
async function begin(app: InstalledApp): Promise<{ from: string; to: string; op: MoveOp }> {
  const { moving, bundleId: from } = app;
  if (moving?.from === from && moving.op && (await hasKey(moving.to))) return { from, to: moving.to, op: moving.op };
  const old = await getSigner(from);
  if (!old) throw new Error("Its key isn't here.");
  const key = await newSigningKey();
  const op = await signMoveOp(from, key.did, old.sign, signerOf(key).sign);
  const tx = await transaction([APPS, KEYS], "readwrite");
  const kept = done(tx);
  const now = (await req(tx.objectStore(APPS).get(app.id))) as InstalledApp | undefined;
  if (now?.bundleId === from) {
    tx.objectStore(KEYS).put(key);
    tx.objectStore(APPS).put({ ...now, moving: { from, to: key.did, op } } satisfies InstalledApp);
  }
  await kept;
  if (now?.bundleId !== from) throw new Error("The app was removed or changed meanwhile.");
  return { from, to: key.did, op };
}

/** Steps 1 to 5 at the top, for an app nothing holds back. A failure is kept on the app's record. */
async function move(stored: InstalledApp): Promise<void> {
  const { id, bundleId: from } = stored;
  /** Where the new copy is, once there may be one: erased if the app doesn't switch to it. */
  let made: { url: string; key?: string; to: string } | undefined;
  /** Whether the next scan tries again, not the next day's: nothing is wrong with the app or its copy. */
  let soon = false;
  try {
    const { to, op } = await begin(stored);
    const old = await bootTarget(stored);
    if (await onLegacyLabel(old.app)) throw new Error("Its data is still being brought over from before.");
    const app = await getApp(id);
    if (app?.bundleId !== from) return;
    const over = app.hash ?? (await sha256Hex(app.bundle));
    if (!app.hash) await updateApp(id, { hash: over }, { when: (a) => !a.hash && a.bundleId === from });
    const signed = await signBuild(namedBundle(new Uint8Array(app.bundle), to), to);
    const verified = await verifySigned(signed);
    const bundle = signed.buffer.slice(signed.byteOffset, signed.byteOffset + signed.byteLength) as ArrayBuffer;
    const next = await bootTarget({ ...app, bundleId: to, ...(await newPlacement({ bundleId: to, remote: undefined })) });
    const key = next.key ? { key: next.key } : {};
    made = { url: `${next.origin}${ERASE_PATH}`, ...key, to };
    const copy = bundle.slice(0);
    const staged = await hiddenBootFrame(next.url, (post) => post({ type: "alto:stage", bundle: copy, apply: true, trust: {}, ...key }, [copy]), ["alto:staged"], { timeoutMs: 90_000 }).done;
    await carryOver(id, next.url, { type: "alto:carry", to, from, op, ...key, ...(old.key ? { fromKey: old.key } : {}) });
    // It opens as itself, from what its origin stores: the frame goes as it says so, before the app's page would load.
    const opened = await hiddenBootFrame(
      next.url,
      (post) => post({ type: "alto:open", hash: staged.hash, bundleHash: staged.bundleHash, trust: staged.trust, ...key }),
      ["alto:loaded", "alto:need-bundle"],
      { timeoutMs: 30_000 },
    ).done;
    if (opened.type !== "alto:loaded" || opened.bundleHash !== staged.bundleHash) throw new Error("Its new copy didn't open.");
    // Asked again: a file of it may have gone to a host meanwhile.
    const late = await keptElsewhere(app);
    if (late) {
      soon = true;
      throw new Error(LATE[late]);
    }
    await replaceBundle(id, bundle, undefined, { staged: verified, over });
    await settle(id, from, to);
  } catch (error) {
    const now = await getApp(id).catch(() => undefined);
    // Switched: the next scan settles it. Never erase the copy it runs on.
    if (now && now.bundleId !== from) return;
    if (made) {
      const { url, key, to } = made;
      await hiddenBootFrame(url, (post) => post({ type: "alto:erase", id: to, ...(key ? { key } : {}) }), ["alto:erased"], { timeoutMs: 60_000 }).done.catch(() => {});
    }
    const moving = now?.moving;
    if (!moving) return;
    if ((error as { code?: unknown } | null)?.code === "carry-busy") soon = true;
    await updateApp(
      id,
      { moving: { ...moving, error: error instanceof Error ? error.message : String(error), retryAt: soon ? 0 : Date.now() + RETRY_MS } },
      { notify: true, when: (a) => a.bundleId === from },
    ).catch(() => {});
  }
}

/** The rest, once the record names `to`: a dev app it was promoted from signs with the new key, then did-moves.ts finish. */
async function settle(id: string, from: string, to: string): Promise<void> {
  await moveReleaseKey(from, to);
  await finish(id, from, to);
}

/** Deletes the old key of each app that moved and has opened since as its new DID (`sandbox`, which its boot page told). */
async function retireKeys(): Promise<void> {
  for (const app of await listApps()) {
    if (app.moving || onOldKey(app.bundleId) || app.sandbox?.identity?.id !== app.bundleId) continue;
    for (const did of movedFromOf(app)) {
      if (onOldKey(did) && (await hasKey(did)) && !(await listDevApps()).some((d) => d.releaseKey === did || d.signingKey === did)) await deleteKey(did);
    }
  }
}

const COUNTED_KEY = "old-key-apps-counted";

/**
 * Once a day per browser that has or had such apps, how many: counts alone, never which (error-filing.ts). They say
 * when Ed25519 bundles can stop running.
 */
async function countDaily(): Promise<void> {
  const apps = await listApps();
  const old = apps.filter((a) => onOldKey(a.bundleId));
  const moved = apps.filter((a) => !onOldKey(a.bundleId) && parseDid(a.bundleId)?.method === "key" && movedFromOf(a).some(onOldKey));
  if (!old.length && !moved.length) return;
  if (!(await firstToday(COUNTED_KEY))) return;
  const held = (why: Hold) => old.filter((a) => holds.get(a.id) === why).length;
  fileShellCount("old-key-apps/installed", old.length);
  fileShellCount("old-key-apps/moved", moved.length);
  fileShellCount("old-key-apps/no-key", held("no-key"));
  fileShellCount("old-key-apps/cloud", held("cloud"));
  fileShellCount("old-key-apps/failed", old.filter((a) => a.moving?.retryAt).length);
}
