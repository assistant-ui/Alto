import { isSigned, parseSignedBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { createLiveFile } from "../../files/livefile/create";
import { liveFilesOf } from "../../files/livefile/records";
import { appBytes } from "../bundles/bytes";
import { offered } from "./offered";
import { canPublish } from "../../lib/publisher";
import { say } from "../../lib/say";
import { type AppSource, type AppSummary, summarize } from "../records/model";
import { getApp } from "../records/store";
import { installBundle, replaceBundle, alreadyHere } from "./install-bundle";

/** A file name for an app's bundle: "<name>-<version>-build-<build>.wbn", without what it doesn't have. */
function appFileName(app: Pick<AppSummary, "name" | "version" | "build">): string {
  const slug = app.name.trim().replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "app";
  return `${[slug, app.version, app.build && `build-${app.build}`].filter(Boolean).join("-")}.wbn`;
}

/**
 * Saves the app's stored bundle, unchanged: the bundle its origin verified.
 * A did:key app keeps its DID and origin wherever it is installed next. Its author, about to hand it out, hears that only
 * the key here can sign an update of it.
 */
export async function downloadApp(id: string): Promise<void> {
  const app = await getApp(id);
  if (!app) throw new Error(`No installed app with id ${id}`);
  // An app its host serves: its bundle from there, checked.
  const bytes = await appBytes(app);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = appFileName(app);
  document.body.append(a);
  a.click();
  a.remove();
  if (app.signedHere && canPublish(app)) say("Updates for this app can only come from this browser.");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Brings in a .wbn file, however it came (dropped, picked, opened with installed Alto): a new app, or a newer build of
 * one here (`added`). A file that brings nothing new (the build that is here, an older one, or one of the DID the app moved
 * from) leaves the app as it is. An app with a problem takes its own file again, which may mend it: replaceBundle still asks its copy.
 */
export async function installFromFile(file: File): Promise<{ app: AppSummary; added: boolean }> {
  if (!/\.wbn$/i.test(file.name)) throw new Error("Only app bundles (.wbn) can be opened.");
  const bytes = await file.arrayBuffer();
  const source: AppSource = { kind: "file", value: file.name };
  const here = await alreadyHere(bytes);
  const input = new Uint8Array(bytes);
  const moved = here && isSigned(input) && parseSignedBundle(input).did !== here.bundleId;
  // Brought by a link before, it is one they added now.
  const theirs = async (id: string) => (await import("../../lib/first-open")).addedByPerson(id);
  if (here && (moved || !here.problem)) {
    await theirs(here.id);
    return { app: summarize(here), added: false };
  }
  // A file is as good as a link to it: one of an app offered to the team alone is refused the same.
  if (!here && isSigned(input)) await offered(parseSignedBundle(input).did);
  const app = here ? await replaceBundle(here.id, bytes, source, { installing: true }) : await installBundle(bytes, source);
  await theirs(app.id);
  return { app, added: true };
}

/**
 * Opens an app file (a .wbn opened with Alto): no install step.
 * Its code is brought in as a drop's is, and the app's most recent live file opens, or a new one
 * in Recent. Returns the live file's id.
 */
export async function openFile(file: File): Promise<string> {
  const { app } = await installFromFile(file);
  const liveFile = (await liveFilesOf(app.id))[0] ?? (await createLiveFile(app, { from: "file" }));
  return liveFile.id;
}
