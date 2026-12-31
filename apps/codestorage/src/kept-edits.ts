import { alto } from "@alto-os/sdk";
import { forget, noRoom } from "alto-ui/kept";
import { bytesOf, own } from "./changes";
import { id } from "./repository";
import { branch, path, setIsFile, setPath } from "./state";

/** The files being edited and their text, kept for the person alone (alto-ui/own-kept) until Done or Cancel: a repository's together, the last one typed in first. */
type KeptEdit = { branch: string; path: string; text: string } & Began;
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
export const keptEdit = (p: string) => listOf(own.kept<KeptEdits>(editKey())).find(isOf(branch, p));
/** Of the file `p` on the branch `on`; none: it is done with. */
export const keepEdit = (on: string, p: string, edit?: Omit<KeptEdit, "branch" | "path">) =>
  changeEdits((all) => {
    const was = all.find(isOf(on, p));
    return [...(edit ? [{ branch: on, path: p, ...edit }] : []), ...all.filter((k) => k !== was)];
  });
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
  const [last] = listOf(own.kept<KeptEdits>(editKey()));
  return { on: last?.branch ?? branch, path: last?.path };
}
alto.onRestart(() => (onlyHere() ? false : undefined));
/** Goes to the file last typed in, unless they have gone to another one. An edit of a file that isn't there now waits for it. */
export async function reopen(): Promise<boolean> {
  const at = path;
  for (const left of listOf(own.kept<KeptEdits>(editKey()))) {
    if (left.branch !== branch || (path && left.path !== path)) continue;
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
