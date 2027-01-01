import { CLOUD } from "../../../../packages/protocol/src/live-workers";
import { loadAccount } from "../account/session";
import { personHere } from "../account/person-here";
import type { InstalledApp } from "../apps/records/model";
import { backendApp } from "../runtime/backend/app";
import { newLiveWorker } from "../runtime/live-workers/files";
import { CloudError } from "../platform/cloud/request";
import { dropCloudTreeCache } from "./listing/cloud-cache";
import { createLiveFile, mustBeHere, newLiveFile } from "./livefile/create";
import { liveFileTitle } from "./livefile/names";
import { liveFilesOf, updateLiveFile, type LiveFile } from "./livefile/records";
import { canMakeOnHosts, classesOf, createFile, lastPlace, newHosts, newOnHost, rememberPlace, firstClass } from "./picker/picker";
import { noteDraft, startsAsDraft, takeBlank } from "./drafts/drafts";
import { startId } from "../shell/tabs/tab-ids";
import { looksUp } from "../platform/telemetry/timing-watch";
import { type FileHost, DEVICE } from "./location";
import { liveFileForLiveWorker } from "./opening/open-file";
import { beginsInPage } from "./drafts/guest-files";
import { nameKey } from "../../../../packages/protocol/src/file-names";
import { newOnce } from "./move-to-host";
import { quotedName } from "../../../../packages/protocol/src/shown-name";

/**
 * Whether the app has nowhere to keep a file without an account: its files are LiveWorkers, and it moves none in that
 * its frame kept on this device (alto.movesIn), or only those from before (alto.needsAccount), so a new file there would hold nothing. Signed out, such an app opens on its
 * start page, which says so (apps/start/start-pane.tsx).
 */
export const keepsFilesOnHosts = (app: InstalledApp): boolean => !app.remote && (!app.movesIn || !!app.needsAccount) && !!firstClass(app);

/**
 * Whether the cloud was never asked for a new file, so made none: who is signed in, or the app's token, couldn't be read, or
 * its build didn't go up (said before the call went out: calls.ts refusal's `unsent`), or this browser has no network at
 * all. A call that went out and got no answer may have made one.
 */
const unasked = (e: unknown): boolean => e instanceof CloudError && ((e.details.unsent === true && (e.code === "unreachable" || e.code === "cloud-unavailable")) || (e.code === "cloud-unavailable" && !navigator.onLine));

/**
 * The new file the cloud couldn't be asked for (`e`), for an app whose files begin in their page (beginsInPage): it
 * begins there, and is made at the first change to it once the cloud answers (move-to-host.ts makeBegun): for whoever was
 * signed in last, and them alone; where nobody was, for whoever is then. Its page says that it isn't saved yet. `title`: its
 * name, else New's for a file on this device; `named`: a person typed it; `once`: what the create went under; `folder`: the one picked for it. Throws `e` for anything else.
 */
async function begunInstead(app: InstalledApp, e: unknown, { title, named, once, folder, who }: { title?: string; named?: boolean; once?: string; folder?: string; who?: string | null } = {}): Promise<string> {
  if (!unasked(e) || !beginsInPage(app)) throw e;
  return (await createLiveFile(app, { from: "new", unmade: true, who, ...(title && { title, named }), ...(once && { once }), ...(folder && { folder }) })).id;
}

/**
 * What New's create goes under, for an app whose files begin in their page: a create that went out as the line dropped may
 * have made a file, and the one at the first change (makeBegun) then finds that one in place of making a second.
 */
const onceOf = async (app: InstalledApp): Promise<string | undefined> => (beginsInPage(app) ? newOnce() : undefined);

/**
 * New: a LiveWorker on `host` (the default one) when the app has LiveWorkers, else a file on this device. Returns the live
 * file id; signed out, for an app that keeps files on hosts alone, its start page's.
 */
export async function newFile(app: InstalledApp, host?: string): Promise<string> {
  const cls = app.remote ? undefined : firstClass(app);
  if (!cls) return (await newLiveFile(app)).id;
  await loadAccount();
  const who = personHere();
  const once = host === undefined || host === CLOUD ? await onceOf(app) : undefined;
  let made: { id: string };
  try {
    made = await newLiveWorker(backendApp(app), cls, { host, ...(once && { once }) });
  } catch (e) {
    if (e instanceof CloudError && e.code === "signed-out" && keepsFilesOnHosts(app)) return startId(app.id);
    // No host to make it on (signed out of the cloud, or no cloud here): a file on this device, and the app says why.
    if (e instanceof CloudError && (e.code === "signed-out" || e.code === "no-cloud")) return (await newLiveFile(app, beginsInPage(app))).id;
    return begunInstead(app, e, { once, who });
  }
  return liveFileForLiveWorker(app, made.id, "new", undefined, who);
}

/** Where New makes a file: the host the person last made or picked one of the app's files on, else the default; this device for an app without LiveWorkers or a host. */
export async function newPlace(app: InstalledApp): Promise<string> {
  if (app.remote || !classesOf(app).length || !(await canMakeOnHosts())) return DEVICE;
  return lastPlace(app.bundleId)?.host ?? newHosts()[0];
}

/**
 * New as the shell offers it (alto.newLiveFile(), an app's start page): a draft for an app whose files start as one
 * (drafts.ts) when it goes to the cloud, the one host with drafts: one of theirs left blank, else a new one; else the New dialog (host, folder, name), or a
 * file on this device when the app has no LiveWorkers or there is no host to make one on. The live file id (or what
 * newFile answers signed out), or null when the person cancelled.
 */
export async function newOf(app: InstalledApp): Promise<string | null> {
  const found = looksUp();
  const place = await newPlace(app);
  if (place === DEVICE) return found(await newFile(app));
  if (place === CLOUD && startsAsDraft(app)) {
    const blank = await takeBlank(app);
    if (blank) return found(blank);
    let made: { id: string };
    await loadAccount();
    const who = personHere();
    const once = await onceOf(app);
    try {
      made = await newLiveWorker(backendApp(app), classesOf(app)[0], { host: CLOUD, draft: true, title: "Untitled", ...(once && { once }) });
    } catch (e) {
      return found(await begunInstead(app, e, { title: "Untitled", once, who }));
    }
    dropCloudTreeCache();
    const id = await liveFileForLiveWorker(app, made.id, "new", "Untitled", who);
    noteDraft(id);
    return found(id);
  }
  const id = await createFile(app);
  return id ? found(await liveFileForLiveWorker(app, id, "new")) : null;
}

/** Where a new file goes and what it is called: a host, or this device, a folder in the cloud ("" its top) and a name ("" none). */
export interface NewFileAt {
  host: FileHost;
  folder: string;
  name: string;
}

/** New with the place and the name given already (apps/start/new-file-panel.tsx), so nothing is asked. With neither a name nor a folder it is newOf's, a draft where it makes one. `exact`: the person typed the name, so one that is taken is refused ("name-taken"), not numbered. The live file id, as newOf's. */
export async function makeFile(app: InstalledApp, { host, folder, name }: NewFileAt, { exact = false } = {}): Promise<string | null> {
  const found = looksUp();
  const who = personHere();
  if (host === DEVICE) {
    const same = (g: LiveFile) => !g.actor && !g.actors && nameKey(liveFileTitle(g, app)) === nameKey(name);
    if (exact && name && (await liveFilesOf(app.id)).some(same)) throw new CloudError("name-taken", `There's already ${quotedName(name, 120)} here.`);
    const id = await newFile(app);
    if (name && id !== startId(app.id)) await updateLiveFile(id, { title: name, ...(exact && { named: true }) });
    return found(id);
  }
  rememberPlace(app.bundleId, { host, folder });
  if (host === CLOUD && !name && !folder && startsAsDraft(app)) return newOf(app);
  const named = name || app.name;
  let id: string;
  const once = host === CLOUD ? await onceOf(app) : undefined;
  try {
    id = await newOnHost(app, host, undefined, { name: named, folder, exact: exact && !!name, once });
  } catch (e) {
    mustBeHere(who);
    if (host !== CLOUD) throw e;
    // It keeps its name and the folder picked for it (makeBegun).
    return found(await begunInstead(app, e, { title: name, named: exact, once, folder, who }));
  }
  dropCloudTreeCache();
  return found(await liveFileForLiveWorker(app, id, "new", host === CLOUD && named !== app.name ? named : undefined, who));
}
