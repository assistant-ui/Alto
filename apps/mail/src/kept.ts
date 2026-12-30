// The page's own copy of what it showed (alto-ui/copies), so Mail opens with the last inbox and the messages already
// read even when its file can't be reached (offline, the host asleep). At most MAX entries, oldest out first.
// Each entry is kept under [the file's LiveWorker id, key] and read back only for that file: this origin is Mail's on
// this browser, the same for every file and every person who signs in here. As the person signs out it goes.
import { copies } from "alto-ui/copies";
import { COPIES } from "alto-ui/kept-names";

const MAX = 400;
try {
  // Its names before: until Dec 28, 2026, which no sign-out cleared, and until Dec 30, with messages cut off.
  for (const name of ["mail", `${COPIES}mail`]) indexedDB.deleteDatabase(name);
} catch {
  // A browser that keeps nothing.
}
const kept = copies("mail-2", MAX);

/** What the page kept as `key` for the file `file` (its LiveWorker's id), if anything. */
export const keptGet = async <T>(file: string, key: string): Promise<T | undefined> => (await kept.get<T>([file, key]))?.value;
export const keptPut = (file: string, key: string, value: unknown): Promise<void> => kept.put([file, key], value);
/** Forgets everything kept (after a sign-out). */
export const keptClear = (): Promise<void> => kept.clear();
