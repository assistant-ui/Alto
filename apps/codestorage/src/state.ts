import { type ReactNode } from "react";
import { DEFAULT_BRANCH } from "../shared/git";
import { type RepoMeta } from "./store";

export type View = "code" | "history" | "branches" | "insights" | "clone" | "repos";
/** Changes not committed yet: a path's new bytes, or null for deleted. */
export type Status = "added" | "modified" | "deleted";
export let meta: RepoMeta;
/** The branch shown, and its head commit (none before its first): changed together, by showAt() in committed.ts alone. */
export let branch = DEFAULT_BRANCH;
export let head: string | undefined;
export let branchNames: string[] = [];
export let defaultBranch = DEFAULT_BRANCH;
/** As last read or saved: About shows it where it can't be read now. */
export let description = "";
/** A viewer of a shared repository reads it only. */
export let canWrite = true;

// --- What goes at a sign-out

/** How many sign-outs this page has seen: each draws the whole of it anew (main.tsx), so what was typed or open in it goes too. */
export let signOuts = 0;
const starts: (() => void)[] = [];
/**
 * For what a module keeps that is the person's who is here: `start` gives all of it its first value, now and at each
 * sign-out. So whatever is added there goes with them. What is the repository's own stays outside.
 */
export function eachPerson(start: () => void) {
  starts.push(start);
  start();
}
/** They signed out: everything of theirs in the page is as in a page just opened. */
export function startOver() {
  signOuts++;
  for (const start of starts) start();
}
/** Whether nobody signed out since this was asked for: else its answer is for somebody who is gone. */
export function samePerson(): () => boolean {
  const then = signOuts;
  return () => then === signOuts;
}

export let view: View;
/** Where Code is: a folder ("" is the top), or a file. */
export let path: string;
export let isFile: boolean;
/** Making a new file in this folder. */
export let creating: string | undefined;
export let editing: boolean;
/** A file shown as plain text, or a Markdown file as its source. */
export let raw: boolean;
export let source: boolean;
export let naming: boolean;
export let editingAuthor: boolean;
/** The description's box is open: true, or what was written in it. */
export let editingDescription: boolean | string;
/** Changes that no person's name is on are here (staged.ts): "ask" whether they are theirs, "no" once they said they aren't. */
let someones: "ask" | "no" | undefined;
/** The commit Commits shows, if one. */
export let shownCommit: string | undefined;
let status: string;

/**
 * The page as render() last made it, and the changes under it. A page at a new `place` is drawn fresh; one drawn again
 * at the same place (a change undone in the bar, a return to the tab) keeps what's typed in it, an open editor's text
 * and its undo included.
 */
export let page: { place: string; node: ReactNode };
export let bar: { n: number; items: { path: string; status: Status }[] } | undefined;
/** An upload waits on this question: it would replace files with changes not committed yet. */
let asking: { paths: string[]; answer: (a: Answer) => void } | undefined;
export type Answer = "replace" | "both" | "cancel";

eachPerson(() => {
  // Who waits for the answer goes on without one.
  asking?.answer("cancel");
  view = "code";
  path = status = "";
  isFile = editing = raw = source = naming = editingAuthor = editingDescription = false;
  creating = someones = shownCommit = bar = asking = undefined;
  page = { place: "", node: null };
});

// --- The page itself

export let started = false;
/** Why the repository didn't open: shown with Try again in place of the page. */
let openFailed: string | undefined;

export const setMeta = (next: typeof meta) => void (meta = next);
export const setShown = (next: typeof branch, at: typeof head) => void ([branch, head] = [next, at]);
export const setBranchNames = (next: typeof branchNames) => void (branchNames = next);
export const setDefaultBranch = (next: typeof defaultBranch) => void (defaultBranch = next);
export const setDescription = (next: typeof description) => void (description = next);
export const setCanWrite = (next: typeof canWrite) => void (canWrite = next);
export const setView = (next: typeof view) => void (view = next);
export const setPath = (next: typeof path) => void (path = next);
export const setIsFile = (next: typeof isFile) => void (isFile = next);
export const setCreating = (next: typeof creating) => void (creating = next);
export const setEditing = (next: typeof editing) => void (editing = next);
export const setRaw = (next: typeof raw) => void (raw = next);
export const setSource = (next: typeof source) => void (source = next);
export const setEditingAuthor = (next: typeof editingAuthor) => void (editingAuthor = next);
export const setEditingDescription = (next: typeof editingDescription) => void (editingDescription = next);
export const setSomeones = (next: typeof someones) => void (someones = next);
export const setShownCommit = (next: typeof shownCommit) => void (shownCommit = next);
export const setStatus = (next: typeof status) => void (status = next);
export const setPage = (next: typeof page) => void (page = next);
export const setBar = (next: typeof bar) => void (bar = next);
export const setStarted = (next: typeof started) => void (started = next);
export const setOpenFailed = (next: typeof openFailed) => void (openFailed = next);
export const setAsking = (next: typeof asking) => void (asking = next);

const snapshot = () => ({ signOuts, status, naming, view, page, bar, started, openFailed, asking, someones, name: meta?.name ?? "", branches: branchNames.length, moved: !!meta?.movedTo });
export let shown = snapshot();
const redraws = new Set<() => void>();
export function redraw() {
  shown = snapshot();
  for (const r of redraws) r();
}

export function setNaming(on: boolean) {
  naming = on;
  redraw();
}

/** For a part of a page that shows one value as it is now, not as the page was made: useSyncExternalStore(subscribe, () => description), and redraw() once it is set. */
export const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));
