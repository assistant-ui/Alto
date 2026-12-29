import { listApps } from "../../apps/records/store";
import { LIVE_FILES, done, req, store } from "../../lib/db";
import { say } from "../../lib/say";
import { driveChange } from "../listing/cloud-cache";
import { type LiveFile, notifyLiveFilesChanged, allLiveFiles } from "../livefile/records";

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
  // The name it had here: the cloud knew it only as a draft.
  await Promise.all(theirs.map((g) => g.title && driveChange({ op: "rename", auto: true, app: g.did, id: g.actor, name: g.title.replace(/[/\\]/g, "-") }).catch(() => {})));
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

/** `user` signed in: what was kept here of drafts that somebody before them took to their own account goes. */
export async function draftsOfOthersGone(user: string): Promise<void> {
  const files = await store("readonly", LIVE_FILES);
  const theirs = ((await req(files.getAll())) as LiveFile[]).filter((g) => g.drafted && g.of !== user);
  if (!theirs.length) return;
  await unsentGone(theirs);
  const now = await store("readwrite", LIVE_FILES);
  for (const g of (await req(now.getAll())) as LiveFile[]) if (g.drafted && g.of !== user) now.put({ ...g, drafted: undefined });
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
