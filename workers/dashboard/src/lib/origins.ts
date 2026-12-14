// Where an installed app runs. An app used to run on its id's own origin, labelForId(its DID), the same in every appOS
// and every site, so the origin named the app to anyone who saw it; then (AUI-844 step 6) on a hash of its id and salt.
// Now (AUI-856) every page that frames an app gets its own copy, bound to that page's origin, and appOS is one such
// page: an app it installs runs on labelInSalted(its id, appOS's origin, this install's salt). The same app gets
// another origin on each install, and only this appOS can tell which app an origin is.
//
// The salt never goes to an app's origin (AUI-874): a boot page's fragment (src/lib/fragment.ts) carries the app's key
// from it (copyKey, swbn/identity.ts), which the app can read, and which tells it only how to compute its own label. The
// salt is kept in this appOS's IndexedDB ("meta"), and a copy on the keep origin (KEEP_LABEL), so an appOS that loses
// its own storage but not its apps' finds its apps' data again. Salt secrecy is privacy only: what keeps an app from another's data is the boot page's parent check.
//
// The sandbox opens neither of those old labels any more (AUI-856's cut), nor a salted label from before AUI-874, which
// hashed the salt itself, nor one from before AUI-917, which hashed the app's id, appOS's origin and its key in one
// step (labelInSalted now hashes them in two, so the app can prove its origin), nor a label of 26 characters, the
// first half of today's (before AUI-941). An app installed before and not opened since still names one (runsOn
// missing, or not the label it gets now); bootTarget places it on its new origin before it boots. From the 26-character
// one, its data comes along (the boot page there moves it, workers/sandbox/src/move.ts); from the older ones it
// started fresh. placeApp and onOldLabel are the only readers of old labels.
//
// Not salted: apps from a URL, on labelIn(their URL, appOS's origin): the sandbox's server proxies their files and
// checks that origin, and has no salt.
import { updateApp, type InstalledApp } from "./apps";
import { db, META, req } from "./db";
import { SALT_RE, writeFragment } from "./fragment";
import { toBase64Url } from "./swbn/keys";
import { copyKey, labelIn, labelInSalted, takesSalt } from "./swbn/identity";
import { sandboxOrigin } from "./sandbox";
import { hiddenBootFrame } from "./sandbox-frame";
import { BOOT_PATH, KEEP_LABEL } from "../../../sandbox/src/config";

const SALT_KEY = "origin-salt";
/** Set once the keep origin holds this salt, so it isn't framed again on every start. */
const KEPT_KEY = "origin-salt-kept";

/**
 * Where a newly installed app runs: on its origin for this appOS (labelInSalted, with this install's salt, which the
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
type Placeable = Pick<InstalledApp, "id" | "key" | "runsOn" | "remote" | "bundleId">;

/**
 * `app`, placed: one still on an old label goes to its new origin. From a 26-character label its data follows (the new
 * origin's boot page moves it, workers/sandbox/src/move.ts); from older ones it starts fresh. Only bootTarget calls it.
 */
async function placeApp<T extends Placeable>(app: T): Promise<T> {
  if (!(await onOldLabel(app))) return app;
  const placed = await newPlacement(app);
  // What the shell knew of the old origin goes with it.
  await updateApp(app.id, { ...placed, sandbox: undefined }, { notify: true });
  return { ...app, ...placed, sandbox: undefined };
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
      if (!(await req((await db()).transaction(META).objectStore(META).get(KEPT_KEY)))) void keepSalt(stored).then(() => markKept(), () => {});
      return stored;
    }
    // appOS's storage was cleared, or this is a new install: the keep origin may still hold the salt its apps use.
    const fresh = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const kept = await keepSalt(fresh).catch(() => undefined);
    const chosen = kept && SALT_RE.test(kept) ? kept : fresh;
    const tx = (await db()).transaction(META, "readwrite");
    tx.objectStore(META).put(chosen, SALT_KEY);
    if (kept === chosen) tx.objectStore(META).put(true, KEPT_KEY);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return chosen;
  })().catch((error) => {
    salt = undefined;
    throw error;
  });
  return salt;
}

/** The salt this appOS's IndexedDB holds, if any. */
async function storedSalt(): Promise<string | undefined> {
  const stored = (await req((await db()).transaction(META).objectStore(META).get(SALT_KEY))) as unknown;
  return typeof stored === "string" && SALT_RE.test(stored) ? stored : undefined;
}

async function markKept() {
  const tx = (await db()).transaction(META, "readwrite");
  tx.objectStore(META).put(true, KEPT_KEY);
}

/** Gives the keep origin `value` unless it holds one already; resolves to the one it holds. */
async function keepSalt(value: string): Promise<string | undefined> {
  const answer = await hiddenBootFrame(`${sandboxOrigin(KEEP_LABEL)}${BOOT_PATH}`, (post) => post({ type: "appos:keep-salt", salt: value }), ["appos:salt"]).done;
  return (answer as { salt?: string }).salt;
}

/**
 * Where `app` boots, the one way there: placed first (placeApp), then its origin and its boot page's address (or
 * `path`'s, the erase page's), with the app's key from the salt (copyKey) in its fragment when it runs on a salted origin. Every boot of an installed app goes
 * through here: opening it (sandbox.ts launch), staging an update (updates.ts stage) and erasing its origin (sandbox.ts
 * eraseOrigin), so an app not opened since a cut boots on its new origin whichever comes first.
 */
export async function bootTarget<T extends Placeable>(app: T, path = BOOT_PATH): Promise<{ app: T; origin: string; url: string }> {
  const placed = await placeApp(app);
  const origin = sandboxOrigin(runsOn(placed));
  const key = placed.runsOn && salts(placed) ? writeFragment({ k: await copyKeyFor(await getSalt(), placed.bundleId) }) : "";
  return { app: placed, origin, url: `${origin}${path}${key}` };
}
