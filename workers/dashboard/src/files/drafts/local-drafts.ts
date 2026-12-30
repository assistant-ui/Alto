import { keepsUnsentFor, type InstalledApp } from "../../apps/records/model";
import { listApps } from "../../apps/records/store";
import { LIVE_FILES, done, req, store } from "../../platform/storage/db";
import { say } from "../../shell/panels/say";
import { driveChange } from "../listing/cloud-cache";
import { type LiveFile, notifyLiveFilesChanged, allLiveFiles, inCloud } from "../livefile/records";

/** The LiveWorkers of the drafts made without an account that are open in this page: at its address, beside that, or in a frame that runs. */
export async function openDrafts(): Promise<string[]> {
  const at = [/^\/apps\/([^/]+)/.exec(location.pathname)?.[1], new URLSearchParams(location.search).get("side")];
  const open = (id: string) => at.includes(id) || !!document.querySelector(`.app-pane[data-app-id="${CSS.escape(id)}"] iframe`);
  return (await allLiveFiles()).flatMap((g) => (g.guest && g.actor && open(g.id) ? [g.actor] : []));
}

/** These drafts, made here without an account (`moved`: their LiveWorkers), are `user`'s now. Whose, it says: accounts may have gone on with somebody who was still signed in there. */
export async function draftsClaimed({ id: user, name, email }: { id: string; name: string | null; email: string | null }, moved: readonly string[]): Promise<void> {
  const files = await store("readwrite", LIVE_FILES);
  const theirs = ((await req(files.getAll())) as LiveFile[]).filter((g) => g.guest && g.actor && moved.includes(g.actor));
  for (const g of theirs) files.put({ ...g, of: user, guest: undefined, drafted: true });
  await done(files.transaction);
  if (theirs.length) notifyLiveFilesChanged();
  // The name it had here: the cloud knew it only as a draft. One a person gave stays theirs; taken there, it is numbered as an app's is.
  await Promise.all(
    theirs.map((g) => {
      if (!g.title) return;
      const rename = (auto: boolean) => driveChange({ op: "rename", ...(auto && { auto }), app: g.did, id: g.actor, name: g.title!.replace(/[/\\]/g, "-") });
      return (g.named ? rename(false).catch(() => rename(true)) : rename(true)).catch(() => {});
    }),
  );
  const whose = name || email;
  const account = whose ? `${whose}'s account` : "your account";
  if (moved.length) say(moved.length === 1 ? `Your draft is in ${account} now.` : `Your ${moved.length} drafts are in ${account} now.`);
}

/** What pages of these files kept here of a person's that the files don't have goes: words that never got further. Where it can't be reached now, the app's next page clears it once it is a day old. */
async function unsentGone(gone: readonly LiveFile[]): Promise<void> {
  if (!gone.length) return;
  const [{ eraseUnsent }, apps] = await Promise.all([import("../../runtime/sandbox/erase"), listApps()]);
  await Promise.all(
    gone.map(async (g) => {
      const app = apps.find((a) => a.id === g.app);
      if (app) await eraseUnsent(app, g.id).catch(() => {});
    }),
  );
}

/** The files of `user` here whose pages may keep on this device what the file doesn't have: drafts they took, and files that began in their page. */
const keeping = (user: string) => (g: LiveFile) => g.of === user && (!!g.drafted || !!g.unmade);
/**
 * A file of theirs on a host, of an app whose pages said that they keep here the commands a file of this person's never
 * answered (the app's `keepsUnsent`: packages/sdk/src/statewire/keep-unsent.ts). It doesn't say which file: any may be it.
 */
const mayKeep = (user: string, apps: readonly Pick<InstalledApp, "id" | "keepsUnsent">[]) => (g: LiveFile) => g.of === user && !!g.actor && apps.some((a) => a.id === g.app && keepsUnsentFor(a, user));

/**
 * The files of `user` that have such things kept here now, by their page closed with something unsent: asked of each app's
 * erase page, and those of which it couldn't be learnt (`unknown`: no answer, as with no network), which may have. For what a
 * person is told as they sign out. One whose page is open in this window says so itself. Only what
 * a page would still read is named (the erase page's unsentOf: a day); older words go unnamed, as nothing shows them any more.
 * A file is asked for by its id and by its LiveWorker's: the erase page knows what a page kept by one or the other.
 * It takes `ms` at most: what was found by then is `kept`, and the files of every app that hadn't answered are `unknown`.
 * An app still in line for its page then, or once `gone` says that nobody waits, isn't asked any more.
 */
export async function unsentOf(user: string, ms: number, gone?: AbortSignal): Promise<{ kept: LiveFile[]; unknown: LiveFile[] }> {
  const open = (id: string) => !!document.querySelector(`.app-pane[data-app-id="${CSS.escape(id)}"] iframe`);
  const apps = await listApps();
  const theirs = (await allLiveFiles()).filter((g) => (keeping(user)(g) || mayKeep(user, apps)(g)) && !open(g.id));
  // Nothing of theirs can be kept here: no app's page is opened to ask.
  if (!theirs.length) return { kept: [], unknown: [] };
  const { unsentKept } = await import("../../runtime/sandbox/erase");
  const names = (g: LiveFile) => [...(keeping(user)(g) ? [g.id] : []), ...(g.actor ? [g.actor] : [])];
  const kept: string[] = [];
  // Of an app that isn't here any more nothing is kept.
  const asked = new Map([...new Set(theirs.map((g) => g.app))].flatMap((id) => (apps.some((a) => a.id === id) ? [[id, theirs.flatMap((g) => (g.app === id ? names(g) : []))] as const] : [])));
  const over = new AbortController();
  const end = () => over.abort();
  const timer = setTimeout(end, ms);
  gone?.addEventListener("abort", end, { once: true });
  if (gone?.aborted) end();
  await Promise.race([
    new Promise<void>((late) => over.signal.addEventListener("abort", () => late(), { once: true })),
    Promise.all(
      [...asked].map(async ([id, files]) => {
        const said = await unsentKept(apps.find((a) => a.id === id)!, files, over.signal).catch(() => undefined);
        // After the end nothing counts: what it left open is not known.
        if (!said || over.signal.aborted) return;
        asked.delete(id);
        kept.push(...said);
      }),
    ),
  ]);
  clearTimeout(timer);
  gone?.removeEventListener("abort", end);
  end();
  // An app whose erase page didn't say, or not in time: not known.
  const unknown = [...asked.values()].flat();
  const among = (named: string[]) => theirs.filter((g) => names(g).some((name) => named.includes(name)));
  return { kept: among(kept), unknown: among(unknown) };
}

/**
 * `user` signed out at `before`: what the pages of their files kept here goes. The ids of the apps where it couldn't be
 * reached: tried again. A file that never was made goes with what was kept of it: nobody else may make it. One that came
 * here after the sign-out is left alone: it is of a later sign-in of theirs. `old`: only where a page would read none of it
 * any more (the erase page's unsentOf: a day); a file with something newer stays, and its app is among those to try again.
 */
export async function unsentOfLeaverGone(user: string, before: number, old = false): Promise<string[]> {
  let theirs = (await allLiveFiles()).filter((g) => keeping(user)(g) && g.createdAt <= before);
  if (!theirs.length) return [];
  const [{ eraseUnsent, unsentKept }, apps] = await Promise.all([import("../../runtime/sandbox/erase"), listApps()]);
  const missed = new Set<string>();
  if (old) {
    const read = new Set<string>();
    await Promise.all(
      [...new Set(theirs.map((g) => g.app))].map(async (id) => {
        const app = apps.find((a) => a.id === id);
        // Not known is not none.
        const files = theirs.flatMap((g) => (g.app === id ? [g.id] : []));
        const said = app && ((await unsentKept(app, files)) ?? files);
        if (said?.length) missed.add(id);
        for (const file of said ?? []) read.add(file);
      }),
    );
    theirs = theirs.filter((g) => !read.has(g.id));
  }
  const gone: string[] = [];
  await Promise.all(
    theirs.map(async (g) => {
      const app = apps.find((a) => a.id === g.app);
      if (!app) return void gone.push(g.id);
      await eraseUnsent(app, g.id).then(() => gone.push(g.id), () => missed.add(g.app));
    }),
  );
  const files = await store("readwrite", LIVE_FILES);
  for (const g of (await req(files.getAll())) as LiveFile[]) {
    if (!gone.includes(g.id) || !keeping(user)(g)) continue;
    if (g.unmade) files.delete(g.id);
    else files.put({ ...g, drafted: undefined });
  }
  await done(files.transaction);
  notifyLiveFilesChanged();
  return [...missed];
}

/**
 * `user` signed in: what was kept here of drafts that others took to their own account goes, but for that of `but` in the
 * cloud. A file on a host of somebody's own is shown to everybody on this device, so nothing of others stays with it.
 */
export async function draftsOfOthersGone(user: string, but: readonly string[]): Promise<void> {
  const isOthers = (g: LiveFile) => !!g.drafted && g.of !== user && !(but.includes(g.of ?? "") && inCloud(g));
  const files = await store("readonly", LIVE_FILES);
  const theirs = ((await req(files.getAll())) as LiveFile[]).filter(isOthers);
  if (!theirs.length) return;
  await unsentGone(theirs);
  const now = await store("readwrite", LIVE_FILES);
  for (const g of (await req(now.getAll())) as LiveFile[]) if (isOthers(g)) now.put({ ...g, drafted: undefined });
  await done(now.transaction);
}

/** These drafts leave this device: they were deleted, or another account has them. */
export async function draftsLeft(ids: readonly string[]): Promise<void> {
  const files = await store("readwrite", LIVE_FILES);
  const gone = ((await req(files.getAll())) as LiveFile[]).filter((g) => g.guest && g.actor && ids.includes(g.actor));
  for (const g of gone) files.delete(g.id);
  await done(files.transaction);
  notifyLiveFilesChanged();
  await unsentGone(gone);
}

/**
 * Leaves of the drafts made without an account those the cloud still has (`there`): the others were deleted. One whose tab is
 * open here stays, as its page says so.
 */
export async function keepGuestDrafts(there: ReadonlySet<string>, open: readonly string[]): Promise<void> {
  const gone = (g: LiveFile) => !!g.guest && !!g.actor && !there.has(g.actor) && !open.includes(g.id);
  if (!(await allLiveFiles()).some(gone)) return;
  const files = await store("readwrite", LIVE_FILES);
  const ended = ((await req(files.getAll())) as LiveFile[]).filter(gone);
  for (const g of ended) files.delete(g.id);
  await done(files.transaction);
  notifyLiveFilesChanged();
  await unsentGone(ended);
}
