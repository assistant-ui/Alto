import { deviceId } from "../account/account-resource";
import { bytesHash } from "../../../../packages/app-bundle/src/swbn/integrity";
import type { InstalledApp } from "../apps/records/model";
import { tellRefused } from "../lib/guest";
import { newLiveWorker } from "../runtime/live-workers/files";
import { CloudError } from "../platform/cloud/request";
import { dropCloudTreeCache } from "./listing/cloud-cache";
import { loadAccount } from "../account/session";
import { getLiveFile, type LiveFile } from "./livefile/records";
import { moveLiveFileTo } from "./livefile/hosts";
import { canMakeOnHosts, firstClass, classMovedTo } from "./picker/picker";
import { noteDraft, startsAsDraft } from "./drafts/drafts";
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
export async function makeBegun(app: InstalledApp, id: string): Promise<string> {
  const make = async () => {
    const g = await getLiveFile(id);
    if (!g || g.app !== app.id) throw new CloudError("no-file", "This file is no longer here.");
    if (g.actor) return g.actor;
    const cls = firstClass(app)!;
    const account = await loadAccount();
    if (account.status !== "signed-in" && account.status !== "signed-out") throw new CloudError("unreachable", "Alto can't reach the cloud right now.");
    const guest = account.status === "signed-out";
    // Nobody could be told apart from the next visitor: said, not made for nobody.
    if (guest && !navigator.cookieEnabled) throw new CloudError("guest-cookies", "This browser blocks cookies, so Alto can't keep it. Allow them for this site, then reload.");
    const once = await onceFor(g);
    const actor = guest
      ? await guestDraftOf(app.bundleId, cls, await buildOf(backendApp(app)), once)
      : (await newLiveWorker(backendApp(app), cls, { ...(g.title ? { title: g.title } : {}), ...(app.home ? { home: "if-free" as const } : { draft: startsAsDraft(app) }), once })).id;
    noteDraft(id, guest || startsAsDraft(app));
    await moveLiveFileTo(id, actor, guest);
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

/** A host that can't take a new file now: signed out, no cloud here, or it doesn't answer. */
const NO_HOST = new Set(["signed-out", "no-cloud", "unreachable", "cloud-unavailable", "unavailable", "no-host", "no-answer"]);

/**
 * What a file on this device is made under on a host. The same id every time: the next open, after one cut off midway, finds
 * the LiveWorker it made. The device and the time are in it because an app's first file has the app's own id, everywhere and again.
 */
const onceFor = (g: LiveFile): Promise<string> => bytesHash(new TextEncoder().encode(`${deviceId()}\n${g.id}\n${g.createdAt}`));

/**
 * A file on this device of an app with LiveWorkers moves to a host when it opens (sandbox.ts, at the app's hello): the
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
    const make = (once?: string) => newLiveWorker(backendApp(app), cls, { ...(g.title ? { title: g.title } : {}), once });
    let actor: string;
    try {
      const once = await onceFor(g);
      // That LiveWorker is in Trash since: another one.
      actor = (await make(once).catch((e) => (e instanceof CloudError && e.code === "exists" ? make() : Promise.reject(e)))).id;
    } catch (e) {
      if (e instanceof CloudError && NO_HOST.has(e.code)) return undefined;
      throw e;
    }
    return (await moveLiveFileTo(id, actor))?.actor;
  };
  return withMoveLock(id, move);
}
