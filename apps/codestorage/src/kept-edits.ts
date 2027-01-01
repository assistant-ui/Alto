import { alto } from "@alto-os/sdk";
import { forget, noRoom } from "alto-ui/kept";
import { bytesOf, own, THIS_PAGE } from "./changes";
import { id } from "./repository";
import { openPages, pageLock } from "./staged";
import { branch, eachPerson, path, setIsFile, setPath } from "./state";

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
const isMine = (k: KeptEdit) => k.by === THIS_PAGE;
/** Of the file `p` on the branch `on`; none: it is done with. */
export const keepEdit = (on: string, p: string, edit?: Omit<KeptEdit, "branch" | "path" | "by">) => {
  if (!edit) closed.add(`${on}:${p}`);
  changeEdits((all) => [...(edit ? [{ branch: on, path: p, by: THIS_PAGE, ...edit }] : []), ...all.filter((k) => !(isMine(k) && isOf(on, p)(k)))]);
};
/** The files whose editor was closed in this page: another edit of one doesn't open by itself then, as if Cancel did nothing. */
const closed = new Set<string>();
eachPerson(() => closed.clear());
const isOpenIn = (open: ReadonlySet<string | undefined>) => (k: KeptEdit) => k.by !== undefined && open.has(pageLock(k.by));
/** The edits of `p` on `on`, the last typed in first. */
const editsOf = (on: string, p: string) => listOf(own.kept<KeptEdits>(editKey())).filter(isOf(on, p));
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
/** A new file being written in the folder `dir` on the branch `on`, kept as an edit is. */
type KeptNew = { name: string; text: string };
const newKeysOf = (repo: string) => `codestorage:new:${repo}:`;
const newKey = (on: string, dir: string) => `${newKeysOf(id)}${on}:${dir}`;
export const keptNew = (on: string, dir: string) => own.kept<KeptNew>(newKey(on, dir));
/** None: it is done with. */
export const keepNew = (on: string, dir: string, file?: KeptNew) => own.keep(newKey(on, dir), file);
/** Drops all of these of the repository `repo`, whoever's: the person deleted it. */
export const forgetEdits = (repo: string) => forget((key) => key.endsWith(` ${editKeyOf(repo)}`) || key.includes(` ${newKeysOf(repo)}`));
/**
 * The file last typed in, or a new one in the folder `dir`, while the browser has no room for these: it may be only in this
 * page. Alto doesn't start the page again by itself meanwhile.
 */
export function onlyHere(): { on: string; path?: string; dir?: string } | undefined {
  const key = noRoom((k) => / codestorage:(edit|new):/.test(k));
  if (!key) return undefined;
  // A branch has no ":" in its name.
  const [, on, dir] = /^([^:]*):(.*)$/s.exec(key.split(` ${newKeysOf(id)}`)[1] ?? "") ?? [];
  if (on !== undefined && dir !== undefined) return { on, dir, path: keptNew(on, dir)?.name ?? "" };
  const all = listOf(own.kept<KeptEdits>(editKey()));
  const last = all.find(isMine) ?? all[0];
  return { on: last?.branch ?? branch, path: last?.path };
}
alto.onRestart(() => (onlyHere() ? false : undefined));
/** Goes to the file last typed in, unless they have gone to another one. An edit of a file that isn't there now waits for it. */
export async function reopen(): Promise<boolean> {
  const at = path;
  const isOpen = isOpenIn(await openPages());
  if (path !== at) return false;
  for (const left of listOf(own.kept<KeptEdits>(editKey()))) {
    if (left.branch !== branch || (path && left.path !== path)) continue;
    // Another page is at it.
    if (!isMine(left) && isOpen(left)) continue;
    const data = await bytesOf(left.path).catch(() => undefined);
    if (path !== at) return false;
    if (!data) continue;
    setPath(left.path);
    setIsFile(true);
    return true;
  }
  return false;
}

/**
 * What each open editor began from (a kept edit's, else the file it opened with): another window's
 * draft can change the file under an editor whose text stays as it was.
 */
export const began = new WeakMap<HTMLTextAreaElement, Began & { path: string }>();
