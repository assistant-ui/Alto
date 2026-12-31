import type { AppSummary, InstalledApp } from "../../apps/records/model";
import { openedHere } from "../../apps/install/opened";
import { addedByPerson, pressedInAlto } from "../../runtime/permissions/first-open";
import { personHere } from "../../account/person-here";
import { findOrCreateLiveFile } from "../livefile/create";
import type { LiveFile } from "../livefile/records";
import { looksUp } from "../../platform/telemetry/timing-watch";
import { drawn } from "../../runtime/sandbox/picture";
import type { HomeFile } from "../listing/entries";
import { installRef } from "../file-app";

/** This device's live file for a LiveWorker file: the one it has, or a new one. Returns the live file's id to open. */
export async function liveFileForLiveWorker(app: Pick<InstalledApp, "id" | "bundleId" | "name">, liveWorker: string, from: LiveFile["from"] = "home", title?: string, who?: string | null): Promise<string> {
  // Found or made in one go: two presses at once open one.
  return (await findOrCreateLiveFile(app, (files) => files.find((g) => g.kind === "cloud" && g.actor === liveWorker), { kind: "cloud", actor: liveWorker, from, who, ...(title ? { title } : {}) })).id;
}

/**
 * Opens a Home file: the live file id to navigate to. Someone else's file brings an app the person didn't add, which
 * this press counts for; a file of their own, one they had. `who`: whose list it is from, if that was read before (create.ts mustBeHere).
 */
export async function openHomeFile(f: HomeFile, who = personHere()): Promise<string> {
  if (f.liveFile) return f.liveFile.id;
  const found = looksUp();
  const app = f.install ? await installRef(f.install, f.role === "owner" ? undefined : "link") : f.app;
  if (f.install) await pressedInAlto(app.id);
  else if (f.role && f.role !== "owner") await openedHere(app.id, "link");
  // Its picture alone brought the app here (fileShown), or a try of it: with a file of theirs opened, it is one they have.
  else if (f.role === "owner" && f.app.brought?.as === "try") await addedByPerson(app.id);
  return found(await liveFileForLiveWorker(app, f.liveWorker!, "home", f.saved !== app.name ? f.saved : undefined, who));
}

/**
 * What a file runs as where Alto shows it itself, on Home or in Browse (showFileIn): its app here, and this
 * device's live file for it. One never opened here runs on a live file of the frame's own, kept nowhere, so showing a
 * file doesn't open it (it isn't in Recents). And it adds no app: one that isn't here comes only opened, for
 * a file of the person's own that has a picture (`drawn`). Someone else's file brings none until it is opened.
 */
export async function fileShown(f: HomeFile): Promise<{ appId: string; liveFile: LiveFile }> {
  const app = f.install ? await appToShow(f) : f.app;
  return { appId: app.id, liveFile: f.liveFile ?? { id: crypto.randomUUID(), app: app.id, did: app.bundleId, kind: "cloud", actor: f.liveWorker!, from: "file", createdAt: Date.now() } };
}

/** The apps on their way here for a picture, by DID: several files of one are shown at once. */
const coming = new Map<string, Promise<AppSummary>>();
async function appToShow(f: HomeFile): Promise<AppSummary> {
  const did = f.app.bundleId;
  if (f.role !== "owner" || !drawn(did)) throw new Error(`${f.app.name} isn't here yet. Opening the file adds it.`);
  const had = coming.get(did);
  if (had) return had;
  const got = installRef(f.install!, "try").then(async (app) => {
    // The file is theirs, so its app is one they pressed in before, as when they open it (openHomeFile).
    await pressedInAlto(app.id);
    return app;
  });
  coming.set(did, got);
  return got.finally(() => coming.delete(did));
}
