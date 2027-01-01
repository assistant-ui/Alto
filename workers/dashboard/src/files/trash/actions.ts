import { named } from "alto-ui/named";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { liveWorkerHosts } from "../../runtime/live-workers/hosts";
import { getApp } from "../../apps/records/store";
import { backendApp } from "../../runtime/backend/app";
import { liveWorkerCall } from "../../runtime/live-workers/files";
import { purgeSession, restoreSession, SessionError } from "../../agents/sessions/session-client";
import { lostAnswer } from "../../platform/cloud/refusal";
import { CloudError } from "../../platform/cloud/request";
import { dropCloudTreeCache } from "../listing/cloud-cache";
import { guestOf, loadAccount } from "../../account/session";
import { personHere } from "../../account/person-here";
import { createLiveFile } from "../livefile/create";
import { deleteLiveWorkerLiveFiles, deleteLiveFile, hideLiveWorker, type Eraser } from "../livefile/remove";
import { notifyLiveFilesChanged } from "../livefile/records";
import { say } from "../../shell/panels/say";
import { type FileHost, DEVICE, hostLabel } from "../location";
import { type HomeFile, savedName } from "../listing/entries";
import { fileApp } from "../file-app";
import { deleteKind } from "./delete-kind";
import { type TrashFile, noteRestored } from "./entries";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import { callByDid } from "../../runtime/live-workers/calls";

/** Whether the shell is signed in to a file's host. */
async function signedInTo(host: FileHost): Promise<boolean> {
  if (host === DEVICE) return true;
  if (host === CLOUD) return (await loadAccount()).status === "signed-in";
  return liveWorkerHosts().some((h) => h.id === host);
}

/**
 * Deletes a Home file. A file on this device (or a workspace, or a live
 * file) goes from this device. A LiveWorker its user owns is deleted on its host
 * (the cloud's goes to Trash); one shared with them leaves this Home only.
 * Throws the host's refusal, and the file stays, or that no answer came: then it may be gone.
 */
export async function deleteFile(f: HomeFile, erase: Eraser): Promise<void> {
  const kind = deleteKind(f);
  // The file the person was asked about: not a new one that took its id since.
  if (!f.liveWorker || f.workspace) return f.liveFile ? deleteLiveFile(f.liveFile.id, erase, f.liveFile.createdAt) : undefined;
  if (kind === "remove") return hideLiveWorker(f.liveWorker, erase);
  if (!(await signedInTo(f.host)) && !(f.liveFile?.guest && guestOf(await loadAccount()))) throw new Error(`Sign in to ${hostLabel(f.host)} to delete.`);
  try {
    await liveWorkerCall(await fileApp(f.app), f.liveWorker, "_delete", { title: savedName(f) });
  } catch (e) {
    // Gone from its host already: only this device remembered it.
    if (!(e instanceof CloudError && e.code === "no-actor")) {
      lookAgain();
      throw e;
    }
  }
  trashWords?.postMessage(null);
  await deleteLiveWorkerLiveFiles(f.liveWorker, erase);
}

/** Those of several files not known to be deleted: `unsure` where the answer was lost, else `still` there. */
export type NotDeleted<F = HomeFile> = { still: F[]; unsure: F[] };
/** Deletes these files one by one, the rest though one doesn't go. `before` each: throws to stop there. */
export async function deleteFiles(files: HomeFile[], erase: Eraser, before = () => {}): Promise<NotDeleted> {
  const left: NotDeleted = { still: [], unsure: [] };
  for (const f of files) {
    before();
    await deleteFile(f, erase).catch((e: unknown) => left[lostAnswer(e) ? "unsure" : "still"].push(f));
  }
  return left;
}
/** What is said of them, with `why` the first is still there; nothing when all went. */
export function notDeleted({ still, unsure }: NotDeleted<{ title: string }>, why?: string): string {
  const names = (files: { title: string }[]) => named(files.map((f) => f.title));
  return [still.length && `Still there: ${names(still)}.${why ? ` ${why}` : ""}`, unsure.length && `No answer came for ${names(unsure)}: ${unsure.length === 1 ? "it" : "they"} may be deleted all the same.`].filter(Boolean).join(" ");
}

/** Whether the person can leave a file: someone else's in the Alto cloud, which they were given a role in. */
export const canLeave = (f: HomeFile): boolean => f.host === CLOUD && !!f.liveWorker && !f.workspace && !!f.role && f.role !== "owner";

/**
 * Leaves someone else's file, as the Share sheet's Leave does: the person's role goes on its host, and the file goes from
 * this device. Its app needn't be here.
 */
export async function leaveFile(f: HomeFile, erase: Eraser): Promise<void> {
  const account = await loadAccount();
  if (account.status !== "signed-in") throw new CloudError("signed-out", `Sign in to ${hostLabel(f.host)} to leave.`);
  try {
    await callByDid(f.app.bundleId, f.liveWorker!, "_members", { user: account.user.id }, "DELETE", "you may still be on this file");
  } finally {
    // Without an answer too: whoever lists the files next sees whether it is there.
    dropCloudTreeCache();
  }
  await deleteLiveWorkerLiveFiles(f.liveWorker!, erase);
}

/** Tells this browser's other tabs that Trash changed. */
const trashWords = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-trash");

/** After a Delete or a Put back that failed, which may be done all the same: Files and Trash are read again, in this tab too. */
function lookAgain(): void {
  // A channel of its own: trashWords doesn't hear itself.
  const words = trashWords && new BroadcastChannel(trashWords.name);
  words?.postMessage(null);
  words?.close();
  notifyLiveFilesChanged();
}

/** `changed` runs when another tab moved files to Trash or out of it, or when a Delete or a Put back failed. Returns its end. */
export function onTrashChanged(changed: () => void): () => void {
  trashWords?.addEventListener("message", changed);
  return () => trashWords?.removeEventListener("message", changed);
}

/** The restores on their way, by key. */
const restoring = new Map<string, Promise<string>>();

/** Restore: back in Files, with its title, or the next free one where another file has that by now. Resolves to the one it has. */
export function restoreFile(t: TrashFile): Promise<string> {
  // Asked again while on its way, it is the same restore: a second one would keep another record of a file in this browser (createLiveFile).
  let going = restoring.get(t.key);
  if (!going) restoring.set(t.key, (going = restore(t).finally(() => restoring.delete(t.key))));
  return going;
}

async function restore(t: TrashFile): Promise<string> {
  if (t.session) {
    await restoreSession(t.key);
    dropCloudTreeCache();
    trashWords?.postMessage(null);
    return t.title;
  }
  const who = personHere();
  const app = t.install ? undefined : await getApp(t.app.id);
  const said = await liveWorkerCall(app ? backendApp(app) : { did: t.app.bundleId }, t.key, "_restore").catch((e: unknown) => {
    lookAgain();
    throw e;
  });
  const saved = said?.title ?? t.saved;
  dropCloudTreeCache();
  noteRestored(t.key);
  trashWords?.postMessage(null);
  if (app) await createLiveFile(app, { kind: "cloud", actor: t.key, from: "home", who, ...(saved !== undefined && saved !== app.name ? { title: saved } : {}) });
  else notifyLiveFilesChanged();
  return fileName(saved) ?? t.title;
}

/**
 * Deletes a file or session in Trash for good, before its 30 days. By its app's DID: no app code runs, so its app needn't be here.
 * The cloud refuses one that isn't in Trash any more ("not-in-trash"), or was put back and deleted again since `t` was
 * read ("trashed-again").
 */
async function purge(t: TrashFile): Promise<void> {
  try {
    if (t.session) {
      await purgeSession(t.key, t.deleted, { pressed: true });
      dropCloudTreeCache();
    } else await callByDid(t.app.bundleId, t.key, "_purge", { deleted: t.deleted });
  } catch (e) {
    // Refused: Trash isn't as it was read.
    dropCloudTreeCache();
    throw e;
  }
}

/**
 * Delete forever and Empty Trash: deletes each of these for good, the ones the person was asked about. One put back
 * elsewhere since stays, one deleted already is nothing to do, and the rest go on, also past one that fails. Says so when some
 * stayed, and throws with the names of all that failed: "unsure" where an answer was lost, else "still-there", so that an
 * app hears them too (`told`). Signed out, none of the rest is tried.
 */
export async function purgeFiles(list: TrashFile[]): Promise<void> {
  const kept: TrashFile[] = [];
  const left: NotDeleted<TrashFile> = { still: [], unsure: [] };
  let refused: unknown;
  try {
    for (const t of list) {
      try {
        await purge(t);
      } catch (e) {
        const code = e instanceof CloudError || e instanceof SessionError ? e.code : undefined;
        if (code === "not-in-trash" || code === "trashed-again") kept.push(t);
        else if (code === "signed-out") throw e;
        else if (code !== "no-actor" && code !== "no-session") {
          if (list.length === 1) throw e;
          if (lostAnswer(e)) left.unsure.push(t);
          else left.still.push(t), (refused ??= e);
        }
      }
    }
  } finally {
    trashWords?.postMessage(null);
  }
  // A problem when nothing of what was asked happened.
  if (kept.length) say(kept.length === 1 ? `${kept[0]!.title} was put back elsewhere, so it wasn't deleted.` : `${kept.length} items were put back elsewhere, so they weren't deleted.`, kept.length === list.length);
  const text = notDeleted(left, refused instanceof Error ? refused.message : undefined);
  if (!text) return;
  throw left.unsure.length ? new CloudError("unsure", text, {}, false, true) : new CloudError("still-there", text);
}
