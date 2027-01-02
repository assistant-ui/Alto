import { baseName } from "../../../../packages/protocol/src/file-names";
import { deviceId } from "../account/account-resource";
import { bytesHash } from "../../../../packages/app-bundle/src/swbn/integrity";
import type { InstalledApp } from "../apps/records/model";
import { tellRefused } from "../lib/guest";
import { newLiveWorker } from "../runtime/live-workers/files";
import { CloudError } from "../platform/cloud/request";
import { dropCloudTreeCache } from "./listing/cloud-cache";
import { loadAccount } from "../account/session";
import { getLiveFile, updateLiveFile, type LiveFile } from "./livefile/records";
import { moveLiveFileTo } from "./livefile/hosts";
import { canMakeOnHosts, firstClass, classMovedTo } from "./picker/picker";
import { noteDraft, noteUnsaved, startsAsDraft } from "./drafts/drafts";
import { guestDraftOf } from "./drafts/guest-files";
import { buildOf, backendApp } from "../runtime/backend/app";

function withMoveLock<T>(id: string, move: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(`alto:move-file:${id}`, move) : move();
}

/**
 * The first change to a file that began in its page: it is made now, under the same id here, and its page goes on with it.
 * Signed in, it is a file of the person's as New makes one; without an account, a draft of the guest's. Answers its
 * LiveWorker: every window that asks for this file gets the same one. Throws why not; its page asks again by itself.
 */
export async function makeBegun(app: InstalledApp, id: string, title?: string): Promise<string> {
  // Its page has something the cloud doesn't, from now until it is made (Save says so).
  noteUnsaved(id);
  const make = async () => {
    const g = await getLiveFile(id);
    if (!g || g.app !== app.id) throw new CloudError("no-file", "This file is no longer here.");
    if (g.actor) return g.actor;
    // First, as it may not be made for long: until then only its page has what is on it.
    if (g.unmade === "untouched") await updateLiveFile(id, { unmade: true });
    const cls = firstClass(app)!;
    const account = await loadAccount();
    if (account.status !== "signed-in" && account.status !== "signed-out") throw new CloudError("unreachable", "Alto can't reach the cloud right now.");
    const guest = account.status === "signed-out";
    // Read before who is signed in was: one that somebody began (LiveFile.unmade) is made for them alone.
    if (g.of && (account.status !== "signed-in" || account.user.id !== g.of)) throw new CloudError("no-file", "This file is no longer here.");
    // Nobody could be told apart from the next visitor: said, not made for nobody.
    if (guest && !navigator.cookieEnabled) throw new CloudError("guest-cookies", "This browser blocks cookies, so Alto can't keep it. Allow them for this site, then reload.");
    // New's own create may have gone out under g.once and made a file whose answer was lost: the same one again.
    const own = await onceFor(g);
    const once = g.once ?? own;
    // In the folder picked for it, as New makes it there: not a draft then.
    const draft = !g.folder && startsAsDraft(app);
    const suggested = g.named ? undefined : baseName(title, "") || undefined;
    const create = (under?: string) => newLiveWorker(backendApp(app), cls, { appTitle: suggested, title: g.title, named: g.named, ...(app.home ? { home: "if-free" as const } : { draft }), ...(g.folder ? { folder: g.folder } : {}), ...(under && { once: under }) });
    // The blank file New's create left may be in Trash since: then under the record's own id (madeUnder).
    const made = guest
      ? await guestDraftOf(app.bundleId, cls, await buildOf(backendApp(app)), once, suggested)
      : await madeUnder(create, ...new Set([once, own]));
    const actor = made.id;
    noteUnsaved(id, false);
    noteDraft(id, guest || draft);
    await moveLiveFileTo(id, actor, guest, made.title ?? suggested);
    dropCloudTreeCache();
    return actor;
  };
  try {
    const actor = await withMoveLock(id, make);
    tellRefused(id, undefined);
    return actor;
  } catch (e) {
    tellRefused(id, e instanceof CloudError && e.code.startsWith("guest-") ? e : undefined);
    throw e;
  }
}

/** What a create is sent under so that the same one, sent again, finds the file the first made (the cloud's ?once=). */
export const newOnce = (): Promise<string> => bytesHash(crypto.getRandomValues(new Uint8Array(32)));

/**
 * What `make` makes under the first of the ids `under` (the cloud's ?once=) that it isn't refused for: a file made under
 * one before is in Trash since ("exists"), and stays there. Refused for each, it is made under none: another file.
 */
async function madeUnder<T>(make: (once?: string) => Promise<T>, ...under: string[]): Promise<T> {
  for (const once of under) {
    try {
      return await make(once);
    } catch (e) {
      if (!(e instanceof CloudError) || e.code !== "exists") throw e;
    }
  }
  return make();
}

/** A host that can't take a new file now: signed out, no cloud here, or it doesn't answer. */
const NO_HOST = new Set(["signed-out", "no-cloud", "unreachable", "cloud-unavailable", "unavailable", "no-host", "no-answer"]);

/**
 * What a file on this device is made under on a host. The same id every time: the next open, after one cut off midway, finds
 * the LiveWorker it made. The device and the time are in it because an app's first file has the app's own id, everywhere and again.
 */
const onceFor = (g: LiveFile): Promise<string> => bytesHash(new TextEncoder().encode(`${deviceId()}\n${g.id}\n${g.createdAt}`));

/** The cloud wouldn't take a file of this device: said over its page (StaysHere), once a file until Alto is loaded again. */
export const STAYS_HERE = "alto:stays-here";
const told = new Set<string>();
/** Nothing where nobody decided it (no connection, a deploy): it is tried again the next time the file opens. */
function tellStaysHere(file: string, e: unknown): void {
  if (!(e instanceof CloudError) || !e.answered || e.lost || told.has(file)) return;
  told.add(file);
  window.dispatchEvent(new CustomEvent(STAYS_HERE, { detail: { file, words: e.message } }));
}

/**
 * A file on this device of an app with LiveWorkers moves to a host when it opens (at the app's hello): the
 * host new files go to (the person's default host; the app has no say). A LiveWorker of the app's first class is made
 * there, as New would have made it signed in, and the live file becomes it under the same id; an app that kept data
 * for the file in its frame moves it in (frame storage is only a cache: Safari wipes it at every quit). Answers the
 * LiveWorker, or undefined when the file stays on this device: the app has no LiveWorkers, or no host can take it
 * now (signed out, offline). A file already on a host answers its own. One move per file at a time, in every window:
 * a second finds the first's.
 */
export async function moveToHost(app: InstalledApp, id: string): Promise<string | undefined> {
  const cls = classMovedTo(app);
  if (!cls || !(await canMakeOnHosts())) return undefined;
  const move = async () => {
    const g = await getLiveFile(id);
    if (!g || g.app !== app.id) return undefined;
    if (g.actor) return g.actor;
    // A file shared by link (alto.shareFile) and a workspace are already where they belong.
    if (g.kind !== "local" || g.live || g.actors) return undefined;
    const make = (once?: string) => newLiveWorker(backendApp(app), cls, { ...(g.title ? { title: g.title, named: g.named } : {}), once });
    let actor: string;
    try {
      actor = (await madeUnder(make, await onceFor(g))).id;
    } catch (e) {
      if (e instanceof CloudError && NO_HOST.has(e.code)) return undefined;
      tellStaysHere(id, e);
      throw e;
    }
    return (await moveLiveFileTo(id, actor))?.actor;
  };
  return withMoveLock(id, move);
}
