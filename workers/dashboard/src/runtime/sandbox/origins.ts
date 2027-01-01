// Where an installed app runs. An app used to run on its id's own origin, labelForId(its DID), the same in every Alto
// and every site, so the origin named the app to anyone who saw it; then (AUI-844 step 6) on a hash of its id and salt.
// Now (AUI-856) every page that frames an app gets its own copy, bound to that page's origin, and Alto is one such
// page: an app it installs runs on labelInSalted(its id, Alto's origin, this install's salt). The same app gets
// another origin on each install, and only this Alto can tell which app an origin is.
//
// The salt never goes to an app's origin (AUI-874): boot and erase messages carry the app's copy key (`key`,
// copyKey), which tells the app only how to compute its own label. The
// salt is kept in this Alto's IndexedDB ("meta"), and a copy on the keep origin (KEEP_LABEL), so an Alto that loses
// its own storage but not its apps' finds its apps' data again. Salt secrecy is privacy only: what keeps an app from another's data is the boot page's parent check.
//
// The sandbox opens neither of those old labels any more (AUI-856's cut), nor a salted label from before AUI-874, which
// hashed the salt itself, nor one from before AUI-917, which hashed the app's id, Alto's origin and its key in one
// step (labelInSalted now hashes them in two, so the app can prove its origin), nor a label of 26 characters, the
// first half of today's (before AUI-941). An app installed before and not opened since still names one (runsOn
// missing, or not the label it gets now); bootTarget places it on its new origin before it boots, where it starts fresh.
// A salted label under the tags from before AUI-1105 (the legacy tags) still opens: bootTarget carries its data
// to the label it gets now first (relabel); removing the app erases that legacy copy too (formerOriginsOf, which finds
// it from the app's DID). placeApp, onOldLabel, onLegacyLabel, eraseTarget and formerOriginsOf are the
// only readers of old labels.
//
// Not salted: apps from a URL, on labelIn(their URL, Alto's origin): the sandbox's server proxies their files and
// checks that origin, and has no salt.
import { getApp, updateApp } from "../../apps/records/store";
import { movedFromOf, type InstalledApp } from "../../apps/records/model";
import { META, done, req, transaction } from "../../platform/storage/db";
import { toBase64Url } from "../../../../../packages/app-bundle/src/swbn/keys";
import { copyKey, labelIn, labelInSalted, legacyCopyKey, legacyLabelInSalted, SALT_RE, takesSalt } from "../../../../../packages/app-bundle/src/swbn/identity";
import { sandboxOrigin } from "./origin";
import { hiddenBootFrame } from "../../../../../packages/shell/src/sandbox-frame";
import { BOOT_PATH, KEEP_LABEL } from "../../../../sandbox/src/config";

const SALT_KEY = "origin-salt";
/** Set once the keep origin holds this salt, so it isn't framed again on every start. */
const KEPT_KEY = "origin-salt-kept";

/**
 * Where a newly installed app runs: on its origin for this Alto (labelInSalted, with this install's salt, which the
 * first install makes), or for an app that doesn't salt, labelIn(its id, this origin). Never its id's own.
 */
export async function newPlacement(app: Pick<InstalledApp, "remote" | "bundleId">): Promise<Pick<InstalledApp, "runsOn">> {
  return { runsOn: salts(app) ? await labelInSalted(app.bundleId, location.origin, await getSalt()) : await labelIn(app.bundleId, location.origin) };
}

const placedLabels = new Map<string, string>();
const copiedKeys = new Map<string, string>();

async function saltedLabelFor(did: string, currentSalt: string): Promise<string> {
  const cacheKey = `${currentSalt}\0${location.origin}\0${did}`;
  let hit = placedLabels.get(cacheKey);
  if (!hit) {
    hit = await labelInSalted(did, location.origin, currentSalt);
    placedLabels.set(cacheKey, hit);
  }
  return hit;
}

async function copyKeyFor(currentSalt: string, did: string): Promise<string> {
  const cacheKey = `${currentSalt}\0${did}`;
  let hit = copiedKeys.get(cacheKey);
  if (!hit) {
    hit = await copyKey(currentSalt, did);
    copiedKeys.set(cacheKey, hit);
  }
  return hit;
}

/**
 * Whether `app` still names a label that no longer opens: any but the one it gets now (newPlacement). From before
 * AUI-856 (its id's own, or the salted one), a salted one from before AUI-874 (labelInSalted hashed the salt itself
 * then) or AUI-917 (in one step), or one of 26 characters from before AUI-941.
 */
async function onOldLabel(app: Placeable): Promise<boolean> {
  const now = salts(app) ? await saltedLabelFor(app.bundleId, await getSalt()) : await labelIn(app.bundleId, location.origin);
  return runsOn(app) !== now;
}

/** What placing an app reads and writes. */
type Placeable = Pick<InstalledApp, "id" | "key" | "runsOn" | "remote" | "bundleId" | "tried">;

/**
 * `app`, placed: one on a legacy label is carried to its new origin (relabel); one still on an older label goes there
 * and starts fresh. Only bootTarget calls it.
 */
async function placeApp<T extends Placeable>(app: T): Promise<T> {
  if (await onLegacyLabel(app)) return relabel(app);
  if (!(await onOldLabel(app))) return app;
  const placed = await newPlacement(app);
  // What the shell knew of the old origin goes with it.
  await updateApp(app.id, { ...placed, sandbox: undefined }, { notify: true });
  return { ...app, ...placed, sandbox: undefined };
}

/**
 * Whether `app` runs on its salted label under the tags from before AUI-1105 (the legacy tags). Such a copy
 * still opens there; Alto carries it to its new label (relabel) first.
 */
export async function onLegacyLabel(app: Placeable): Promise<boolean> {
  return salts(app) && !!app.runsOn && app.runsOn === (await legacyLabelInSalted(app.bundleId, location.origin, await getSalt()));
}

/**
 * A salted copy on its legacy label, moved to its new one with its data (AUI-1105): the new origin's boot page carries
 * the old copy's IndexedDB, localStorage and origin private file system over (relabel), checks it all
 * arrived, and only then does the app switch. One tab at a time (a Web Lock). A carry that fails (a page of the app
 * open, the old origin not answering) leaves the app on its legacy label, where it opens as before, and is tried again
 * at its next boot. What isn't carried: Cache Storage, cookies, sessionStorage and the companion origin's storage,
 * as in a DID move. The legacy copy keeps its data, as a former origin of the app, until the app is removed.
 */
async function relabel<T extends Placeable>(app: T): Promise<T> {
  const run = async (): Promise<T> => {
    // Read again under the lock: another tab may have moved it meanwhile, and carrying again would put the legacy
    // copy's data over what the app wrote on its new origin since.
    const stored = await getApp(app.id);
    if (stored && stored.runsOn !== app.runsOn) return { ...app, runsOn: stored.runsOn, sandbox: undefined };
    if (!(await onLegacyLabel(app))) return app;
    const placed = await newPlacement(app);
    const salt = await getSalt();
    const url = `${sandboxOrigin(placed.runsOn!)}${BOOT_PATH}`;
    const [key, fromKey] = await Promise.all([copyKeyFor(salt, app.bundleId), legacyCopyKey(salt, app.bundleId)]);
    try {
      await hiddenBootFrame(url, (post) => post({ type: "alto:carry", from: app.bundleId, to: app.bundleId, key, fromKey, relabel: true }), ["alto:carried"], { timeoutMs: 180_000 }).done;
    } catch {
      return app;
    }
    await updateApp(app.id, { ...placed, sandbox: undefined }, { notify: true });
    return { ...app, ...placed, sandbox: undefined };
  };
  return navigator.locks ? navigator.locks.request(`alto:relabel:${app.id}`, run) : run();
}

/** The label of the origin `app` runs on: its placed one, else (not placed yet: bootTarget places it) its id's own. */
export function runsOn(app: Pick<InstalledApp, "key" | "runsOn">): string {
  return app.runsOn ?? app.key;
}

/** Whether `app` runs on a salted origin when placed: any app with a signed id (an installed app or a dev preview), not a URL app. */
export function salts(app: Pick<InstalledApp, "remote" | "bundleId">): boolean {
  return !app.remote && takesSalt(app.bundleId);
}

// --- The salt

let salt: Promise<string> | undefined;

/** Seeds the in-memory salt from an existing multi-store META read when both the salt and its kept marker exist. */
export function primeSalt(stored: unknown, kept: unknown): void {
  if (!salt && kept === true && typeof stored === "string" && SALT_RE.test(stored)) {
    salt = Promise.resolve(stored);
  }
}

/** This install's salt: kept, else recalled from the keep origin, else made (and kept there). */
export function getSalt(): Promise<string> {
  salt ??= (async () => {
    const stored = await storedSalt();
    if (stored) {
      if (!(await req((await transaction(META)).objectStore(META).get(KEPT_KEY)))) void keepSalt(stored).then(() => markKept(), () => {});
      return stored;
    }
    // Alto's storage was cleared, or this is a new install: the keep origin may still hold the salt its apps use.
    const fresh = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const kept = await keepSalt(fresh).catch(() => undefined);
    const chosen = kept && SALT_RE.test(kept) ? kept : fresh;
    const tx = await transaction(META, "readwrite");
    tx.objectStore(META).put(chosen, SALT_KEY);
    if (kept === chosen) tx.objectStore(META).put(true, KEPT_KEY);
    await done(tx);
    return chosen;
  })().catch((error) => {
    salt = undefined;
    throw error;
  });
  return salt;
}

/** The salt this Alto's IndexedDB holds, if any. */
async function storedSalt(): Promise<string | undefined> {
  const stored = (await req((await transaction(META)).objectStore(META).get(SALT_KEY))) as unknown;
  return typeof stored === "string" && SALT_RE.test(stored) ? stored : undefined;
}

async function markKept() {
  const tx = await transaction(META, "readwrite");
  tx.objectStore(META).put(true, KEPT_KEY);
}

/** Gives the keep origin `value` unless it holds one already; resolves to the one it holds. */
async function keepSalt(value: string): Promise<string | undefined> {
  const answer = await hiddenBootFrame(`${sandboxOrigin(KEEP_LABEL)}${BOOT_PATH}`, (post) => post({ type: "alto:keep-salt", salt: value }), ["alto:salt"]).done;
  return (answer as { salt?: string }).salt;
}

/** The salt of copies to try (InstalledApp.tried): from this install's own, so another origin than the app's, and the same each time. */
const trySalt = async (): Promise<string> => copyKey(await getSalt(), "try");

/**
 * Where `app` boots, the one way there: placed first (placeApp), then its origin, boot/erase page URL, and (for a
 * salted origin) the app's copy key (`key`) to pass in boot/erase postMessage commands. Every boot of an installed app
 * goes through here: opening it (`launch`), staging an update (an update's stage), following a DID move
 * (`follow`) and erasing its origin (eraseTarget, but for one on its legacy label), so an app not opened
 * since a cut boots on its new origin whichever comes first.
 */
export async function bootTarget<T extends Placeable>(app: T, path = BOOT_PATH): Promise<{ app: T; origin: string; url: string; key?: string }> {
  // A copy to try: nothing the app keeps is there, and nothing of it is the app's.
  if (app.tried && salts(app)) {
    const salt = await trySalt();
    const label = await saltedLabelFor(app.bundleId, salt);
    const at = sandboxOrigin(label);
    return { app: { ...app, runsOn: label }, origin: at, url: `${at}${path}`, key: await copyKeyFor(salt, app.bundleId) };
  }
  const placed = await placeApp(app);
  const origin = sandboxOrigin(runsOn(placed));
  // A copy left on its legacy label (relabel failed) opens there with its legacy key.
  const key =
    placed.runsOn && salts(placed)
      ? (await onLegacyLabel(placed))
        ? await legacyCopyKey(await getSalt(), placed.bundleId)
        : await copyKeyFor(await getSalt(), placed.bundleId)
      : undefined;
  return { app: placed, origin, url: `${origin}${path}`, ...(key ? { key } : {}) };
}

/**
 * Where to erase `app`'s copy: as bootTarget, but one on its legacy label is erased there, with its legacy key, not
 * carried first (formerOriginsOf erases its new label too, which a carry cut short may have filled).
 */
export async function eraseTarget<T extends Placeable>(app: T, path: string): Promise<{ origin: string; url: string; key?: string }> {
  if (app.tried || !(await onLegacyLabel(app))) return bootTarget(app, path);
  const origin = sandboxOrigin(runsOn(app));
  return { origin, url: `${origin}${path}`, key: await legacyCopyKey(await getSalt(), app.bundleId) };
}

/** A copy of an app on an origin it ran on before: what its erase page needs to erase it (eraseAppData). */
export interface OldCopy {
  runsOn: string;
  bundleId: string;
  key?: string;
}

/**
 * The origins besides the one it runs on (runsOn) where `app`'s copies may keep its data, for removing it, found again
 * each time from the DIDs it ran as (its own, and every one it moved from, movedFromOf): an unsalted one's own label,
 * and a salted one's under both tags while the legacy ones open, with each one's key. That covers a
 * relabel's legacy copy, each DID move's old copy, and the new origin a relabel or a DID move cut short may have filled.
 */
export async function formerOriginsOf(app: Placeable & Pick<InstalledApp, "movedFrom" | "formerOrigins" | "moving">): Promise<OldCopy[]> {
  const found: OldCopy[] = [];
  for (const did of new Set([app.bundleId, ...movedFromOf(app), ...(app.moving ? [app.moving.from, app.moving.to] : [])])) {
    if (!salts({ remote: app.remote, bundleId: did })) {
      if (did !== app.bundleId) found.push({ bundleId: did, runsOn: await labelIn(did, location.origin) });
      continue;
    }
    const salt = await getSalt();
    found.push({ bundleId: did, runsOn: await saltedLabelFor(did, salt), key: await copyKeyFor(salt, did) });
    found.push({ bundleId: did, runsOn: await legacyLabelInSalted(did, location.origin, salt), key: await legacyCopyKey(salt, did) });
  }
  const here = runsOn(app);
  return found.filter((o, i) => o.runsOn !== here && found.findIndex((p) => p.runsOn === o.runsOn) === i);
}
