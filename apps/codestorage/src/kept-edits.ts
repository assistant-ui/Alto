import { alto } from "@alto-os/sdk";
import { forget, noRoom } from "alto-ui/kept";
import { bytesOf, own, THIS_PAGE } from "./changes";
import { id } from "./repository";
import { openPages, pageLock } from "./staged";
import { branch, branchNames, canWrite, creating, defaultBranch, path, setCreating, setIsFile, setPath, view } from "./state";

/** The files being edited and their text, kept for the person alone (alto-ui/own-kept) until Done or Cancel: a repository's together, the last one typed in first. Each page has its own of a file (`by`), and keeps and drops only that. */
type KeptEdit = { branch: string; path: string; text: string; by?: string } & Began;
/** The file's text an edit began from, and the file's id on the commit that text is of or was changed on (changes.ts baseOf). */
export type Began = { was: string; base?: string | null };
const editKeyOf = (repo: string) => `codestorage:edit:${repo}`;
export const editKey = () => editKeyOf(id);
/** One alone is from before there were several (Dec 28, 2026). None is left after January 28, 2027 (alto-ui/kept KEEP_DAYS). */
export type KeptEdits = KeptEdit | KeptEdit[];
export const listOf = (kept: KeptEdits | undefined) => [kept ?? []].flat();
export const isOf = (on: string, p: string) => (k: KeptEdit) => k.branch === on && k.path === p;
export const changeEdits = (to: (all: KeptEdit[]) => KeptEdit[]) =>
  own.change<KeptEdits>(editKey(), (kept) => {
    const all = to(listOf(kept));
    return all.length ? all : undefined;
  });
const isMine = (k: { by?: string }) => k.by === THIS_PAGE;
/** Of the file `p` on the branch `on`; none: it is done with. */
export const keepEdit = (on: string, p: string, edit?: Omit<KeptEdit, "branch" | "path" | "by">) => {
  if (!edit) closed.add(`${shownOn(on)}:${p}`);
  changeEdits((all) => [...(edit ? [{ branch: on, path: p, by: THIS_PAGE, ...edit }] : []), ...all.filter((k) => !(isMine(k) && isOf(on, p)(k)))]);
};
/** The files whose editor was closed in this page: another edit of one doesn't open by itself then, as if Cancel did nothing. */
const closed = new Set<string>();
const isOpenIn = (open: ReadonlySet<string | undefined>) => (k: { by?: string }) => k.by !== undefined && open.has(pageLock(k.by));
/** A draft whose branch disappeared opens on the default branch. An empty branch list says nothing yet. */
const shownOn = (on: string) => (branchNames.length && !branchNames.includes(on) ? defaultBranch : on);
export const editsOn = (on: string) => listOf(own.kept<KeptEdits>(editKey())).filter((k) => shownOn(k.branch) === on);
/** The edits of `p` on `on`, the last typed in first. */
const editsOf = (on: string, p: string) => editsOn(on).filter((k) => k.path === p);
/** The edit `k` in this page's editor from now on. One of a page that is still open stays that page's, too. */
function take(k: KeptEdit, isOpen: boolean): KeptEdit {
  const mine = { ...k, by: THIS_PAGE };
  changeEdits((all) => [mine, ...all.filter((one) => !(isOf(k.branch, k.path)(one) && (isMine(one) || (!isOpen && one.by === k.by))))]);
  return mine;
}
/** Takes the last typed in of the others' edits of `p` on `on`, as it is now, into this page's editor. False: there is none any more. */
export async function takeOther(on: string, p: string): Promise<boolean> {
  const isOpen = isOpenIn(await openPages());
  const other = editsOf(on, p).find((k) => !isMine(k));
  if (other) take(other, isOpen(other));
  return !!other;
}
/**
 * The edit of `p` on `on` to open its editor with: this page's, else one that a page which is gone left. `other`: there is
 * another, and whether it is of a page that is open.
 */
export async function leftEdit(on: string, p: string): Promise<{ left?: KeptEdit; other?: "open" | "gone" }> {
  const isOpen = isOpenIn(await openPages());
  const all = editsOf(on, p);
  const gone = closed.has(`${on}:${p}`) ? undefined : all.find((k) => !isMine(k) && !isOpen(k));
  const left = all.find(isMine) ?? (gone && take(gone, false));
  return { left, other: left || !all.length ? undefined : isOpen(all[0]!) ? "open" : "gone" };
}
/** A new file per page in a folder. A single file from before page ids belongs to the first page to reopen it. */
type KeptNew = { name: string; text: string; by?: string };
type NewFiles = KeptNew | KeptNew[];
const filesOf = (kept: NewFiles | undefined) => (Array.isArray(kept) ? kept : kept ? [kept] : []);
const newKeysOf = (repo: string) => `codestorage:new:${repo}:`;
const newKey = (on: string, dir: string) => `${newKeysOf(id)}${on}:${dir}`;
/** When the account becomes known, join what was typed while waiting with the drafts already there. */
export function joinNew(now: ReadonlyMap<string, unknown>) {
  for (const [key, value] of now) {
    if (!key.startsWith(newKeysOf(id)) || !Array.isArray(value)) continue;
    own.change<NewFiles>(key, (_, there) => [...value, ...filesOf(there)]);
  }
}
const newFiles = (on: string, dir: string) => filesOf(own.kept<NewFiles>(newKey(on, dir)));
export const keptNew = (on: string, dir: string) => newFiles(on, dir).find(isMine);
/** None: this page is done with its file. */
export function keepNew(on: string, dir: string, file?: KeptNew) {
  own.change<NewFiles>(newKey(on, dir), (was) => {
    const others = filesOf(was).filter((k) => !isMine(k));
    return file ? [{ ...file, by: THIS_PAGE }, ...others] : others.length ? others : undefined;
  });
}
/** A branch has no ":" in its name. The folder may have several. */
const locationOf = (suffix: string) => ({ on: suffix.slice(0, suffix.indexOf(":")), dir: suffix.slice(suffix.indexOf(":") + 1) });
const lostFolders = () => own.keys(newKeysOf(id)).map(locationOf).filter(({ on }) => shownOn(on) !== on);
/** Resume this page's file first, else one left by a page that closed. Keep using its key until Done or Cancel. */
export function leftNew(on: string, dir: string, open: ReadonlySet<string | undefined>) {
  const isOpen = isOpenIn(open);
  const folders = [on];
  if (on === defaultBranch) {
    for (const at of lostFolders()) if (at.dir === dir) folders.push(at.on);
  }
  for (const from of folders) {
    const left = keptNew(from, dir);
    if (left) return { on: from, left };
  }
  for (const from of folders) {
    const left = newFiles(from, dir).find((k) => !isOpen(k));
    if (!left) continue;
    own.change<NewFiles>(newKey(from, dir), (was) => filesOf(was).map((k) => k.by === left.by ? { ...k, by: THIS_PAGE } : k), "now");
    return { on: from, left };
  }
  return { on, left: undefined };
}
/** Drops all of these of the repository `repo`, whoever's: the person deleted it. */
export const forgetEdits = (repo: string) => forget((key) => key.endsWith(` ${editKeyOf(repo)}`) || key.includes(` ${newKeysOf(repo)}`));
/**
 * The file last typed in, or a new one in the folder `dir`, while the browser has no room for these: it may be only in this
 * page. Alto doesn't start the page again by itself meanwhile.
 */
export function onlyHere(): { on: string; path?: string; dir?: string } | undefined {
  const key = noRoom((k) => / codestorage:(edit|new):/.test(k));
  if (!key) return undefined;
  const suffix = key.split(` ${newKeysOf(id)}`)[1];
  if (suffix) {
    const { on, dir } = locationOf(suffix);
    return { on: shownOn(on), dir, path: keptNew(on, dir)?.name ?? "" };
  }
  const all = listOf(own.kept<KeptEdits>(editKey()));
  const last = all.find(isMine) ?? all[0];
  return { on: last ? shownOn(last.branch) : branch, path: last?.path };
}
alto.onRestart(() => (onlyHere() ? false : undefined));
/** Reopen a file left unfinished. A deleted branch may have been the only one with the file or folder. */
export async function reopen(): Promise<boolean> {
  const at = path;
  const isOpen = isOpenIn(await openPages());
  if (path !== at) return false;
  for (const left of editsOn(branch)) {
    if (path && left.path !== path) continue;
    // Another page is at it.
    if (!isMine(left) && isOpen(left)) continue;
    const data = await bytesOf(left.path).catch(() => null);
    if (path !== at) return false;
    if (data === null || (!data && left.branch === branch)) continue;
    setPath(left.path);
    setIsFile(true);
    return true;
  }
  if (!path && view === "code" && creating === undefined && canWrite && branch === defaultBranch) {
    for (const { on, dir } of lostFolders()) {
      if (!newFiles(on, dir).some((k) => isMine(k) || !isOpen(k))) continue;
      setPath(dir);
      setCreating(dir);
      return true;
    }
  }
  return false;
}

/**
 * What each open editor began from (a kept edit's, else the file it opened with): another window's
 * draft can change the file under an editor whose text stays as it was.
 */
export const began = new WeakMap<HTMLTextAreaElement, Began & { path: string }>();
