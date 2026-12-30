// What runs of a sandbox page's files once this person pressed Run: only what they ran, and what they made of it since.
//
// One rule: beside the page's files there is a copy of them that this person alone changes. Run makes it the files as they
// are, and what they type, add, rename, delete, undo and redo is done to it as well. What somebody else changes never is
// (another person, an agent, the person's own assistant): it waits for the next Run, in whatever way it reaches a file.
import type { SandboxFile } from "../../shared/sandbox/files";

/** Files by their paths; null for one that goes. */
type Changes = Record<string, string | null>;

export class Runs {
  /** The copy: what runs, by path. */
  #now = new Map<string, string>();
  /** What ran of a file while it read so, by its path and then its text: for the undo that puts that text back. Undefined where nothing did. */
  #then = new Map<string, Map<string, string | undefined>>();
  /** What they are still typing in a file, and over what: the save of it comes over the same. */
  #draft = new Map<string, { from: string; text: string }>();

  #note(path: string, text: string, ran: string | undefined) {
    this.#then.set(path, (this.#then.get(path) ?? new Map()).set(text, ran));
  }

  /** Run is pressed: they are all this person's now. */
  run(files: SandboxFile[]) {
    for (const [path, text] of this.#now) this.#note(path, text, text);
    const read = new Set(files.map((f) => f.text));
    for (const texts of this.#then.values()) for (const text of texts.keys()) if (read.has(text)) texts.set(text, text);
    this.#now = new Map(files.map((f) => [f.path, f.text]));
  }

  /** They typed in a file, over `from`: with somebody else's words in that, it waits. `draft`: it isn't saved yet. */
  type(path: string, text: string, from: string, draft = false) {
    const [now, last] = [this.#now.get(path) ?? "", this.#draft.get(path)];
    this.#draft.delete(path);
    if (now !== from && !(last?.from === from && last.text === now)) return;
    this.#now.set(path, text);
    if (draft) this.#draft.set(path, { from, text });
  }

  /** They made a file, or renamed or deleted one. `was`: the files before. */
  change(files: Changes, was: Record<string, string>) {
    this.#step(files, was, (path, text) => (text === "" ? text : undefined));
  }

  /** They took back a step or made it again, their assistant's too: a file is as it ran when it read so. Else what runs of it stays. */
  undo(files: Changes, was: Record<string, string>) {
    this.#step(files, was, (path, text, ran) => {
      const then = this.#then.get(path);
      return then?.has(text) ? then.get(text) : ran;
    });
  }

  #step(files: Changes, was: Record<string, string>, runs: (path: string, text: string, ran: string | undefined) => string | undefined) {
    const before = new Map(this.#now);
    for (const path of Object.keys(files)) if (was[path] !== undefined) this.#note(path, was[path], before.get(path));
    for (const [path, text] of Object.entries(files)) {
      // Renamed: it goes on as it ran, whoever changed it since.
      const from = text === null || was[path] !== undefined ? undefined : Object.keys(files).find((other) => files[other] === null && was[other] === text && before.has(other));
      const to = text === null ? undefined : from !== undefined ? before.get(from) : runs(path, text, before.get(path));
      if (to === undefined) this.#now.delete(path);
      else this.#now.set(path, to);
    }
  }

  /** What runs, in the order of the page's `files`, as Run has them; one that is no longer there goes last. */
  files(files: SandboxFile[]): SandboxFile[] {
    const paths = new Set([...files.map((f) => f.path).filter((path) => this.#now.has(path)), ...this.#now.keys()]);
    return [...paths].map((path) => ({ path, text: this.#now.get(path)! }));
  }
}

const byPath = (files: SandboxFile[]) => files.toSorted((a, b) => (a.path < b.path ? -1 : 1));
/** Whether two lists hold the same files, in any order. */
export const sameFiles = (a: SandboxFile[], b: SandboxFile[]) => a === b || JSON.stringify(byPath(a)) === JSON.stringify(byPath(b));
