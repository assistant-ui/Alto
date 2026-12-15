// Fork: the person makes an app their own, any time. The shell takes the build the app runs, rewrites its manifest
// (fork-bundle.ts) and signs it with a new key made on this device: a new did:key, so a new origin, with the person as
// its publisher ("Made on this device"). The original stays installed and keeps updating. Nothing the original kept
// under its DID comes along: the fork starts with empty storage, signed out, and asks for its permissions again.
//
// A file is forked on its host (POST /actor/<id>/_fork, workers/cloud/fork.ts): a copy of its data, into the fork just
// made once the person says yes to "Also fork your N files?", or from the Files app (appos.files.fork, files-app.ts). The vault is never copied, nor who the file is shared with.
import { appWithBundleId, getApp, installBundle, type AppSummary, type InstalledApp } from "./apps";
import { backendApp, forkStep, listLiveWorkers, uploadedBuild } from "./backend";
import { appBytes } from "./hosted";
import { CLOUD, parseLiveWorkerId } from "./live-workers/model";
import { innerBundle } from "./swbn/integrity";

/** The one confirm before a fork, on every screen that offers it. */
export function forkConfirm(app: Pick<InstalledApp, "name">): { title: string; text: string; action: string } {
  return {
    title: `Fork ${app.name}?`,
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
 * build (kept here, or still at its host), packed by appOS's packer.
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
  const { forkWbn } = await import("./fork-bundle");
  const wbn = forkWbn(innerBundle(new Uint8Array(bytes)), { did: app.bundleId, name: app.name, version: app.version, build: app.build });
  if (!wbn) throw new Error(`${app.name} can't be forked yet: its bundle wasn't packed with appOS's packer.`);
  const fork = await installBundle(wbn.buffer.slice(wbn.byteOffset, wbn.byteOffset + wbn.byteLength) as ArrayBuffer, { kind: "fork", value: `Fork of ${app.name}`, of: app.bundleId });
  // A new key each time, so never the original or an earlier fork.
  if (fork.bundleId === app.bundleId || (await appWithBundleId(fork.bundleId))?.id !== fork.id) throw new Error("The fork didn't get its own identity.");
  return fork;
}

/** The confirm after an app fork, for the files of the original the person owns. */
export function filesForkConfirm(count: number, fork: Pick<AppSummary, "name">): { title: string; text: string; action: string } {
  return {
    title: count === 1 ? "Also fork your 1 file?" : `Also fork your ${count} files?`,
    text: `Your fork of ${fork.name} gets a copy of ${count === 1 ? "it" : "each"} and will read everything in ${count === 1 ? "it" : "them"}. The ${count === 1 ? "original stays" : "originals stay"} as ${count === 1 ? "it is" : "they are"}.`,
    action: count === 1 ? "Fork file" : "Fork files",
  };
}

/** Whether a file can be forked from here: one on the appOS cloud (other hosts have no _fork yet). */
const forkableFile = (liveWorker: string | undefined): liveWorker is string => !!liveWorker && parseLiveWorkerId(liveWorker)?.host === CLOUD;

/** The files of `app` the person owns that can be forked, by id with their names. */
export async function ownedFiles(app: InstalledApp): Promise<{ id: string; title: string }[]> {
  const files = await listLiveWorkers(backendApp(app)).catch(() => []);
  return files.filter((f) => f.role === "owner" && forkableFile(f.id)).map((f) => ({ id: f.id, title: f.title ?? f.name }));
}

/**
 * Forks one file of the app `fromId`: a duplicate, or with `intoId` a copy that belongs to that app, a fork of it. The
 * caller asked the file's owner first when it names another app. The copy's id on its host and its name there.
 */
export async function forkFile(fromId: string, liveWorker: string, intoId?: string): Promise<{ id: string; title: string }> {
  const [from, into] = await Promise.all([getApp(fromId), intoId ? getApp(intoId) : undefined]);
  if (!from || (intoId && !into)) throw new Error("The app is no longer installed.");
  const app = backendApp(from);
  // The host runs a fork's copy on the fork's build, so it holds that build first.
  const target = into ? { app: into.bundleId, hash: await uploadedBuild(backendApp(into)) } : {};
  let step = await forkStep(app, liveWorker, target);
  // A big file is copied over several calls; each goes on where the last stopped.
  for (let n = 0; "more" in step; n++) {
    if (n > 10_000) throw new Error("The copy didn't finish. Try again.");
    step = await forkStep(app, liveWorker, { ...(into ? { app: into.bundleId } : {}), fork: step.more });
  }
  return step;
}

/** Forks each of `files` into the fork `intoId`, one after another. Throws once all were tried, naming how many failed. */
export async function forkFiles(fromId: string, files: { id: string }[], intoId: string): Promise<void> {
  let failed = 0;
  let last: unknown;
  for (const f of files) {
    try {
      await forkFile(fromId, f.id, intoId);
    } catch (e) {
      failed++;
      last = e;
    }
  }
  if (failed) throw new Error(`${failed === files.length ? "No file could be forked" : `${failed} of ${files.length} files couldn't be forked`}: ${last instanceof Error ? last.message : String(last)}`);
}
