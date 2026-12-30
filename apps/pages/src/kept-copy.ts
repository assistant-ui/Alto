// A page's own copy of what its file last showed (alto-ui/copies), so that the page can be read while its
// file can't be reached: offline, its host away. It is shown as what it is, with when it is from, and nothing on it changes.
//
// Only where the shell says a copy of this file may be kept, and under what (its hello's `kept`, in no SDK type). This
// origin is Pages' for everybody who signs in on this browser, and without network it has no way to tell who is here; the
// shell has (it decides whose files open here at all), so the shell says it, file by file, with a key that is one
// person's and one file's. A copy is under that key and is read back by it alone: no file gets another's, nobody gets
// somebody else's, and a file the shell opens without that word gets none, whatever is still here. As the person signs out it goes.
import type { LiveFile } from "@alto-os/sdk";
import { copies, type Copy } from "alto-ui/copies";
import { onPageAway } from "alto-ui/on-page-away";

export type { Copy };
// "pages2": a build that was on main for some hours of Dec 29, 2026, and in no release, made "pages" with another store.
// What is in that one goes with the next sign-out, as every copy does.
const kept = copies("pages2");
/** How long after a change the copy is written: a page that is being typed on changes at every key. */
const WAIT_MS = 2000;

/** The key under which a copy of `file` may be kept and shown, as the shell says; undefined: none of this file. */
export const keepsCopy = (file: LiveFile | undefined): string | undefined => {
  const key = (file as { kept?: unknown } | undefined)?.kept;
  return typeof key === "string" && key ? key : undefined;
};

/** Call `fn` as the person signs out, when what the page shows of a copy goes, and once somebody is signed in again. */
export const { onLeft, onBack } = kept;
/** The copy kept under `key`, if any. */
export const readCopy = <T>(key: string): Promise<Copy<T> | undefined> => kept.get<T>(key);

let due: { key: string; value: unknown; timer: ReturnType<typeof setTimeout> } | undefined;
function write() {
  const now = due;
  if (!now) return;
  clearTimeout(now.timer);
  due = undefined;
  void kept.put(now.key, now.value);
}
/** Keeps `value` as what the file shows now, under its `key`: a moment after its last change, and as the page goes. */
export function keepCopy(key: string, value: unknown): void {
  if (due) clearTimeout(due.timer);
  due = { key, value, timer: setTimeout(write, WAIT_MS) };
}
onPageAway(write);
// What was about to be written as they signed out isn't.
onLeft(() => due && (clearTimeout(due.timer), (due = undefined)));

/** The file is no longer the person's to read, or is gone: so is its copy. */
export function dropCopy(key: string): void {
  if (due?.key === key) (clearTimeout(due.timer), (due = undefined));
  void kept.drop(key);
}
