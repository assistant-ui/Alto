// Fork: the person makes an app their own, any time. The shell takes the build the app runs, rewrites its manifest
// and signs it with a new key made on this device: a new did:key, so a new origin, with the person as
// its publisher ("Made on this device"). The original stays installed and keeps updating. Nothing the original kept
// under its DID comes along: the fork starts with empty storage, signed out, and asks for its permissions again.
//
// A file is forked on its host (POST /actor/<id>/_fork): a copy of its data, into the fork just
// made once the person says yes to "Also fork your N files?", or from the Files app (alto.files.fork). The vault is never copied, nor who the file is shared with.
import { named } from "alto-ui/named";
import { appWithBundleId, getApp, listApps } from "../records/store";
import type { AppSummary, InstalledApp } from "../records/model";
import { backendApp } from "../../runtime/backend/app";
import { forkStep } from "../../runtime/live-workers/files";
import { CloudError } from "../../platform/cloud/request";
import { driveChange } from "../../files/listing/cloud-cache";
import { appBytes } from "../bundles/bytes";
import { fileApp } from "../../files/file-app";
import { notifyLiveFilesChanged } from "../../files/livefile/records";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { innerBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { installBundle } from "../install/install-bundle";
import { filesUnread } from "../../files/listing/unread";
import { uploadedBuild } from "../../runtime/backend/builds";
import { workersOnHost } from "../../runtime/live-workers/listing";

/** The one confirm before a fork, on every screen that offers it. */
export function forkConfirm(app: Pick<InstalledApp, "name" | "bundleId">): { title: string; text: string; action: string } {
  return {
    title: `Fork ${shownName(app.name, app.bundleId)}?`,
    text: "It becomes your own app. Nobody checks or updates it, and it starts empty, without the original's sign-ins or permissions.",
    action: "Fork",
  };
}

/** Why an app can't be forked, or undefined when it can be tried. */
export function forkRefusal(app: Pick<InstalledApp, "remote" | "name">): string | undefined {
  return app.remote ? `${app.name} runs from a website, so there is no app file to fork.` : undefined;
}

/**
 * Forks the installed app `id`: installs the build it runs as a new app of the person's own, beside it. Needs the whole
 * build (kept here, or still at its host), packed by Alto's packer. Only the one fork flow calls it,
 * which asks first.
 */
export async function forkApp(id: string): Promise<AppSummary> {
  const app = await getApp(id);
  if (!app) throw new Error("This app is no longer installed.");
  const refusal = forkRefusal(app);
  if (refusal) throw new Error(refusal);
  let bytes: ArrayBuffer;
  try {
    bytes = await appBytes(app);
  } catch (e) {
    throw new Error(`${app.name} can't be forked now: its build isn't on this device and couldn't be fetched (${e instanceof Error ? e.message : String(e)}).`);
  }
  if (!bytes.byteLength) throw new Error(`${app.name} can't be forked: its build isn't on this device.`);
  // Loaded here only: it brings the packer, which the home screen has no other use for.
  const { forkName, forkWbn } = await import("./fork-bundle");
  const name = forkName(app.name, (app.heritage ?? []).map((h) => h.name), (await listApps()).map((a) => a.name));
  const wbn = forkWbn(innerBundle(new Uint8Array(bytes)), { did: app.bundleId, name: app.name, version: app.version, build: app.build }, name);
  if (!wbn) throw new Error(`${app.name} can't be forked yet: its bundle wasn't packed with Alto's packer.`);
  const fork = await installBundle(wbn.buffer.slice(wbn.byteOffset, wbn.byteOffset + wbn.byteLength) as ArrayBuffer, { kind: "fork", value: `Fork of ${app.name}`, of: app.bundleId });
  // A new key each time, so never the original or an earlier fork.
  if (fork.bundleId === app.bundleId || (await appWithBundleId(fork.bundleId))?.id !== fork.id) throw new Error("The fork didn't get its own identity.");
  return fork;
}

/** The confirm after an app fork, for the files of the original the person owns. */
export function filesForkConfirm(count: number, fork: Pick<AppSummary, "name">): { title: string; text: string; action: string } {
  return {
    title: count === 1 ? "Also fork your 1 file?" : `Also fork your ${count} files?`,
    text: `${fork.name} gets a copy of ${count === 1 ? "it" : "each"} and will read everything in ${count === 1 ? "it" : "them"}. The ${count === 1 ? "original stays" : "originals stay"} as ${count === 1 ? "it is" : "they are"}.`,
    action: count === 1 ? "Fork file" : "Fork files",
  };
}

/** Whether a file can be forked from here: one on the Alto cloud (other hosts have no _fork yet). */
const forkableFile = (liveWorker: string | undefined): liveWorker is string => !!liveWorker && parseLiveWorkerId(liveWorker)?.host === CLOUD;

/** A file of the person's that can be forked. `home`: the app's home file, whose copy is the fork's. */
interface OwnedFile {
  id: string;
  title: string;
  home?: true;
}

/** The files of `app` the person owns that can be forked, by id with their names. */
export async function ownedFiles(app: InstalledApp): Promise<OwnedFile[]> {
  // Only the cloud's can be forked: no other host is asked.
  const files = await workersOnHost(backendApp(app), CLOUD);
  if (!files) throw filesUnread();
  return files.filter((f) => f.role === "owner" && forkableFile(f.id)).map((f) => ({ id: f.id, title: f.title ?? f.name, ...(f.home ? { home: true as const } : {}) }));
}

/**
 * Forks one file of the app `from`, which needn't be on this device: a duplicate, or with `intoId` a copy that belongs to that app, a fork of it. The
 * caller asked the file's owner first when it names another app. The copy's id on its host and its name there.
 */
export async function forkFile(from: Pick<AppSummary, "id" | "bundleId">, liveWorker: string, intoId?: string): Promise<{ id: string; title: string }> {
  const [app, into] = await Promise.all([fileApp(from), intoId ? getApp(intoId) : undefined]);
  if (intoId && !into) throw new Error("The app is no longer installed.");
  // No copy is asked for till it is there: with its answer lost, none may be made all the same.
  const buildOf = (fork: InstalledApp, again: boolean) =>
    uploadedBuild(backendApp(fork), again).catch((e: unknown) => {
      throw e instanceof CloudError && e.lost ? new CloudError(e.code, "The Alto cloud didn't answer. Try again.") : e;
    });
  const copy = async (again: boolean) => {
    // The host runs a fork's copy on the fork's build, so it holds that build first.
    let step = await forkStep(app, liveWorker, into ? { app: into.bundleId, hash: await buildOf(into, again) } : {});
    // A big file is copied over several calls; each goes on where the last stopped.
    for (let n = 0; "more" in step; n++) {
      if (n > 10_000) throw new Error("The copy didn't finish. Try again.");
      step = await forkStep(app, liveWorker, { ...(into ? { app: into.bundleId } : {}), fork: step.more });
    }
    return step;
  };
  return copy(false).catch((e: unknown) => {
    // It lost the fork's build since, at the last call too, and keeps nothing of the copy then: once more from the start,
    // with that build sent again. One its publisher took out says so there.
    if (!into || !(e instanceof CloudError && e.code === "bundle-unknown")) throw e;
    return copy(true);
  });
}

/** Forks each of `files` into the fork `intoId`, one after another. Throws once all were tried, naming how many failed and those whose answer was lost, which may be copied. */
export async function forkFiles(fromId: string, files: OwnedFile[], intoId: string): Promise<void> {
  const [from, into] = await Promise.all([getApp(fromId), getApp(intoId)]);
  if (!from) throw new Error("The app is no longer installed.");
  let failed = 0;
  let last: unknown;
  const unsure: string[] = [];
  for (const f of files) {
    try {
      const copy = await forkFile(from, f.id, intoId);
      // A home file still called what its app is: the fork's is called what the fork is. The name alone, so a no is fine.
      if (f.home && into && f.title === from.name) await driveChange({ op: "rename", auto: true, app: into.bundleId, id: copy.id, name: into.name }).catch(() => {});
    } catch (e) {
      // The copy's own lost answer (forkStep), not one of the build sent before it: nothing is copied then.
      if (e instanceof CloudError && e.code === "unsure") unsure.push(f.title);
      else {
        failed++;
        last = e;
      }
    }
  }
  // The fork may be open already, on a start page that lists its files: it lists them again.
  notifyLiveFilesChanged();
  const said = [
    failed && `${failed === files.length ? "No file could be forked" : `${failed} of ${files.length} files couldn't be forked`}: ${last instanceof Error ? last.message : String(last)}`,
    unsure.length && `No answer came for ${named(unsure)}: ${unsure.length === 1 ? "it" : "they"} may be copied all the same. Look before you try again.`,
  ].filter(Boolean);
  if (said.length) throw new Error(said.join(" "));
}
