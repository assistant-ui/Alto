import { baseName, going, parentDir, show, showAt } from "./committed";
import { listing } from "./folder-view";
import { render } from "./render";
import { id, repo } from "./repository";
import { say } from "./say";
import { branchKey } from "./store";
import { branch, creating, editing, head, setCreating, setEditing, setIsFile, setPath, setRaw, setShownCommit, setSource, setView, view, type View } from "./state";

/** The file or folder Commits lists the history of. */
export let historyPath: string | undefined;
export let historyIsFile = false;

// --- Going places

let scroller: HTMLElement | null = null;
export const setScroller = (next: typeof scroller) => void (scroller = next);

/** Changes where the page is, then shows it from the top. */
export async function go(change: () => void) {
  change();
  await shut();
  if (scroller) scroller.scrollTop = 0;
}

/** Puts the page at a file or folder in Code, as a click on its name does: not in an editor, nor as Raw or Code. */
export function inCode(p = "", file = false) {
  setView("code");
  setPath(p);
  setIsFile(file);
  setCreating(undefined);
  setEditing(false);
  setRaw(false);
  setSource(false);
}

export const openPath = (p: string, file: boolean) => void go(() => inCode(p, file));

/** The section a followed link named, for the Markdown at its path (or its folder's README) to scroll to once shown. */
export let linkedSection: { path: string; section: string } | undefined;
export const setLinkedSection = (next: typeof linkedSection) => void (linkedSection = next);

/** A path from a link: a folder or a file, whichever the repository has there. */
export async function openLinked(p: string, section?: string) {
  linkedSection = section === undefined ? undefined : { path: p, section };
  if (!p) return openPath("", false);
  const rows = await listing(parentDir(p));
  const row = rows.find((r) => r.name === baseName(p));
  if (!row) return say(`There is no ${p} on ${branch}.`);
  openPath(p, !row.folder);
}

export const openCommit = (oid: string) => void go(() => (setView("history"), setShownCommit(oid)));

export function openHistory(p?: string, file = false) {
  void go(() => {
    setView("history");
    setShownCommit(undefined);
    historyPath = p || undefined;
    historyIsFile = file;
  });
}

export function openView(v: View) {
  void go(() => {
    setView(v);
    setShownCommit(undefined);
    if (v === "history") historyPath = undefined;
    // Code goes to the repository's top, as its name does.
    if (v === "code") inCode();
  });
}

/** Shows the branch `next`, now and when the repository opens again (with the draft, which commits to it). */
export async function goTo(next: string) {
  // Made since: gone again, it was deleted.
  if (next === unborn) unborn = undefined;
  await show(next);
  if (branch !== next) return;
  try {
    localStorage.setItem(branchKey(id), next);
  } catch {
    /* remembered for this visit only */
  }
}

/** The branch `showAgain` found gone that never had a commit: the page was on it before its first one. */
export let unborn: string | undefined;
export const leftFor = (gone: string) => `${gone === unborn ? "" : `${gone} was deleted. `}Showing ${branch}.`;

/** Shows the page as it is now. With no editor open, not on a branch deleted while one was: on the default one. */
export async function shut() {
  const names = await repo.branches().catch((): string[] => []);
  if (names.length && !names.includes(going)) {
    const gone = await showAgain().catch(() => undefined);
    if (gone && gone !== branch) say(leftFor(gone), 0);
  }
  await render();
}

/**
 * Reads the head again: of the branch shown, or of the one the page is on its way to. Answers that one's name if it was
 * deleted meanwhile, and goes to the default one, as when the repository opens; not from under what is being typed.
 */
export async function showAgain(): Promise<string | undefined> {
  const names = await repo.branches();
  const gone = names.length && !names.includes(going) ? going : undefined;
  // No head read for it: it never had one. Kept, as a new file open on it is given the default one's head below.
  unborn = gone && (gone === unborn || (gone === branch && !head)) ? gone : undefined;
  if (!gone) await (going === branch ? show(branch) : goTo(going));
  else if (view !== "code" || (!editing && creating === undefined)) await goTo(await repo.defaultBranch());
  // A new file's Done reads the folder it goes in: the default branch's, where its commit goes. The deleted one's can't be read any more.
  else if (creating !== undefined && going === branch) showAt(branch, await repo.head(await repo.defaultBranch()));
  return gone;
}

export async function switchBranch(next: string) {
  setShownCommit(undefined);
  setEditing(false);
  await goTo(next);
  await render();
}
