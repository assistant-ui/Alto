import { type Entry } from "../shared/git";
import { changes } from "./changes";
import { repo } from "./repository";
import { branch, head, setShown, type Status } from "./state";

export { head };

// --- The committed tree, by folder, for the head being shown

export const treeAt = (commit: string | undefined, dir: string): Promise<Map<string, Entry>> =>
  commit ? repo.list(commit, dir).then((es) => new Map(es.map((e) => [e.name, e]))) : Promise.resolve(new Map());

let folders = new Map<string, Promise<Map<string, Entry>>>();
export function committed(dir: string): Promise<Map<string, Entry>> {
  let got = folders.get(dir);
  if (!got) {
    got = treeAt(head, dir);
    const mine = got;
    folders.set(dir, got);
    // One that couldn't be read is asked for again the next time.
    got.catch(() => folders.get(dir) === mine && folders.delete(dir));
  }
  return got;
}
export const parentDir = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
export const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
/** What the commit `at` has at `p`: its id, or null. */
export const oidAt = async (at: string | undefined, p: string) => (await (at === head ? committed(parentDir(p)) : treeAt(at, parentDir(p)))).get(baseName(p))?.oid ?? null;

export async function isCommitted(p: string) {
  return (await committed(parentDir(p))).get(baseName(p))?.type === "blob";
}

export async function statusOf(p: string): Promise<Status | undefined> {
  if (!changes.has(p)) return undefined;
  if (changes.get(p) === null) return "deleted";
  return (await isCommitted(p)) ? "modified" : "added";
}

/** The branch asked for last: the one shown, or the one that will be once its head is read. */
export let going = branch;
let asks = 0;
/** Goes to the branch `next`: shown at its head once that is read, unless something else was asked for or known meanwhile. */
export async function show(next: string) {
  const ask = ++asks;
  going = next;
  try {
    const at = await repo.head(next);
    if (ask === asks) showAt(next, at);
  } catch (e) {
    if (ask === asks) going = branch;
    throw e;
  }
}
/** Shows the branch `name` at its head `at`, known now (none before its first commit), unless the page has gone to another. In place of `gone`, a branch just deleted. */
export function showAt(name: string, at: string | undefined, gone?: string) {
  if (going === gone) going = name;
  if (name === going) asks++;
  else if (name !== branch && gone !== branch) return;
  setShown(name, at);
  folders = new Map();
}
