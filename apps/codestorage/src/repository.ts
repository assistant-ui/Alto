import { alto, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { type RepoFs } from "../shared/fs";
import { Repo } from "../shared/git";
import { bringIn, MoveFailed } from "./move";
import { ServerRepo } from "./server";
import { deleteRepo, getMeta, hasRepo, openFs, putMeta } from "./store";
import { followStaged, saveStaged, setAdopted } from "./changes";
import { readOpenWeb } from "./clone-view";
import { show } from "./committed";
import { reopen } from "./kept-edits";
import { render } from "./render";
import { nameFile, NEW_NAME, rename, typedName } from "./repo-name";
import { say } from "./say";
import { canWrite, meta, redraw, setCanWrite, setMeta, setOpenFailed, setStarted } from "./state";

export let id = "dev";
export let repo: Repo<RepoFs> | ServerRepo;
/** A repository on this device (git over IndexedDB). */
export let local: Repo<RepoFs> | undefined;
/** A repository on the server: its LiveWorker holds it. */
export let server: ServerRepo | undefined;
export let worker: LiveWorker | undefined;
/** On a host other than the Alto cloud, which has no addresses yet. */
export let otherHost = false;

// --- On the server, or on this device

/**
 * This file, just moved to the server and empty there, takes in the repository this device kept for it: its history,
 * name and description (its draft stays this file's). The copy here is deleted only once the server's reads back whole
 * (bringIn); if anything fails, it stays as it was, the next open tries again, and Alto hears of it.
 */
async function adopt() {
  const was = await getMeta(id);
  const named = was && was.name !== NEW_NAME ? was.name : undefined;
  try {
    await bringIn(await Repo.open(await openFs(id)), server!);
    if (named) await server!.setName(named);
  } catch (e) {
    // Only which step failed goes to Alto: an error's words can name a branch.
    alto.reportError("move-to-server-failed", e instanceof MoveFailed ? e.step : "finish");
    return say(`Couldn't move ${named ?? "the repository"} to the server: it stays on this device. ${errorText(e)}`, 0);
  }
  // Nothing of it stays on this device; its file says where it went (moved in place: it is this file).
  await deleteRepo(id, true);
  setAdopted(true);
  say(`Moved ${named ?? "the repository"} to the server.`, 4000);
  if (named) await rename(named);
}

export function openRepository() {
  setOpenFailed(undefined);
  redraw();
  start().catch((e: unknown) => {
    setOpenFailed(errorText(e));
    redraw();
  });
}

async function start() {
  let file: Awaited<ReturnType<typeof alto.liveFile>>;
  try {
    file = await alto.liveFile();
    id = file?.id ?? "primary";
  } catch {
    id = "dev";
  }
  const had = await getMeta(id);
  setMeta(had ?? { id, name: NEW_NAME });
  // Alto moves a file on this device to the person's host as soon as one takes it (signed in), keeping its id: the
  // repository this origin kept for it moves into it below. Signed out, it stays here.
  // A file in the Alto cloud: its LiveWorker holds the repository. Anything else keeps it on this device.
  if (file?.kind === "cloud" && file.actor) {
    worker = await alto.liveWorkers.open(file.actor);
    server = new ServerRepo(worker);
    repo = server;
    otherHost = !file.actor.startsWith("cloud-");
    await readOpenWeb();
    const refs = await server.refs();
    setCanWrite(refs.role !== "viewer");
    const typed = typedName(file.title);
    if (refs.name) setMeta({ ...meta, name: refs.name });
    else if (typed && meta.name === NEW_NAME) {
      // Made through New with a name: the repository takes it, rather than renaming the file "New repository".
      setMeta({ ...meta, name: typed });
      if (canWrite) await server.setName(typed).catch(() => {});
    }
    await putMeta(meta);
    // Only into the person's own, empty repository, never one shared with them. The copy here goes once the server's
    // reads back whole, so a move cut short runs again on the next open.
    if (!Object.keys(refs.branches).length && worker.roles.includes("owner")) {
      if (had && !had.movedTo && (await hasRepo(id))) await adopt();
    }
  } else {
    // v1, a repository on this device. Remove this path on Jan 12, 2027 (fs.ts, store.ts's git and moves,
    // adopt, move.ts, the Moved screen, Repo's bundle and pack code): until then, each one moves itself to the server
    // the first time it is opened (below).
    if (!had) await putMeta(meta);
    local = await Repo.open(await openFs(id));
    repo = local;
  }
  const names = await repo.branches();
  let remembered: string | null = null;
  try {
    remembered = localStorage.getItem(`codestorage:branch:${id}`);
  } catch {
    /* none */
  }
  await show(remembered && names.includes(remembered) ? remembered : await repo.defaultBranch());
  // A person's once it is known who it is (followStaged).
  await saveStaged();
  void nameFile();
  setStarted(true);
  await followStaged();
  await reopen();
  await render();
}
