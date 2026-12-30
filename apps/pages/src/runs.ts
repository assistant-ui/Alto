// What runs of a sandbox page's files once this person pressed Run: only what they ran, and what they made of it since.
//
// One rule: beside the page's files there is a copy of them that this person alone changes. Run makes it the files as they
// are, and what they type, add, rename, delete, undo and redo is done to it as well. What somebody else changes never is
// (another person, an agent, the person's own assistant): it waits for the next Run, in whatever way it reaches a file.
//
// What they do counts at once, and until the page's file has answered as one step over what was settled before. Of a step
// it didn't take, the copy goes back to what the steps around it leave. Only paths are told of here, never what the file
// holds instead: so what comes back is a text this copy had already, and never somebody else's.
import type { SandboxFile } from "../../shared/sandbox/files";

/** Files by their paths; null for one that goes. */
type Changes = Record<string, string | null>;
/** The paths of an edit that the page's file didn't take, once it has answered: refused, or kept as somebody else has it. */
export type Missed = Promise<string[]>;
/** What a change of theirs leaves at each path it touched: undefined for nothing. */
type Step = { to: Map<string, string | undefined>; /** It is answered. */ over: boolean };

export class Runs {
  /** The copy, by path, without the steps that aren't answered. */
  #settled = new Map<string, string>();
  /** Those, in their order. */
  #steps: Step[] = [];
  /** The copy with them: what runs. */
  #now = new Map<string, string>();
  /** What ran of a file while it read so, by its path and then its text: for the undo that puts that text back. Undefined where nothing did. */
  #then = new Map<string, Map<string, string | undefined>>();
  /** Of a file: a text of theirs that its next words may be typed over too, while this one runs. */
  #typed = new Map<string, { from: string; text: string }>();
  /** What they are still typing in a file, by path: the save of it takes its place. */
  #drafts = new Map<string, Step>();
  #onBack: () => void;

  /** `onBack`: what runs went back, after an edit that wasn't taken. */
  constructor(onBack: () => void) {
    this.#onBack = onBack;
  }

  #note(path: string, text: string, ran: string | undefined) {
    this.#then.set(path, (this.#then.get(path) ?? new Map()).set(text, ran));
  }

  #add(to: Step["to"]): Step {
    const step = { to, over: false };
    this.#steps.push(step);
    this.#count();
    return step;
  }

  #count() {
    const make = (copy: Map<string, string>, { to }: Step) => {
      for (const [path, text] of to) if (text === undefined) copy.delete(path); else copy.set(path, text);
      return copy;
    };
    while (this.#steps[0]?.over) make(this.#settled, this.#steps.shift()!);
    this.#now = this.#steps.reduce(make, new Map(this.#settled));
  }

  /** `missed` goes out of the step, and what was before it, or what they did there since, is what runs. */
  async #answer(step: Step, missed: Missed) {
    const paths = await missed;
    for (const path of paths) step.to.delete(path);
    step.over = true;
    this.#count();
    if (paths.length) this.#onBack();
  }

  /** Run is pressed: they are all this person's now. */
  run(files: SandboxFile[]) {
    for (const [path, text] of this.#now) this.#note(path, text, text);
    const read = new Set(files.map((f) => f.text));
    for (const texts of this.#then.values()) for (const text of texts.keys()) if (read.has(text)) texts.set(text, text);
    this.#settled = new Map(files.map((f) => [f.path, f.text]));
    this.#steps = [];
    this.#drafts.clear();
    this.#count();
  }

  /** They typed in a file, over `from`: with somebody else's words in that, it waits. Without `missed` it isn't saved yet. */
  type(path: string, text: string, from: string, missed?: Missed) {
    const [now, last] = [this.#now.get(path) ?? "", this.#typed.get(path)];
    this.#typed.delete(path);
    const draft = this.#drafts.get(path);
    this.#drafts.delete(path);
    if (now !== from && !(last?.from === from && last.text === now)) {
      if (draft) draft.over = true;
      return;
    }
    if (draft) this.#steps = this.#steps.filter((step) => step !== draft);
    const step = this.#add(new Map([[path, text]]));
    if (!missed) {
      this.#drafts.set(path, step);
      this.#typed.set(path, { from, text });
      return;
    }
    void this.#answer(step, missed).then(() => {
      if (step.to.size) return;
      const runs = this.#now.get(path) ?? "";
      // After a Run it still runs, and the file has what it was typed over. Else it is the other way round, should the file have it after all.
      if (runs === text) this.#typed.set(path, { from, text });
      else if (runs === from) this.#typed.set(path, { from: text, text: runs });
    });
  }

  /** They made a file, or renamed or deleted one. `was`: the files before. */
  change(files: Changes, was: Record<string, string>, missed: Missed) {
    this.#step(files, was, missed, (path, text) => (text === "" ? text : undefined));
  }

  /** They took back a step or made it again, their assistant's too: a file is as it ran when it read so. Else what runs of it stays. */
  undo(files: Changes, was: Record<string, string>, missed: Missed) {
    this.#step(files, was, missed, (path, text, ran) => {
      const then = this.#then.get(path);
      return then?.has(text) ? then.get(text) : (ran ?? (text === "" ? text : undefined));
    });
  }

  #step(files: Changes, was: Record<string, string>, missed: Missed, runs: (path: string, text: string, ran: string | undefined) => string | undefined) {
    const before = this.#now;
    const to: Step["to"] = new Map();
    for (const path of Object.keys(files)) {
      if (was[path] !== undefined) this.#note(path, was[path], before.get(path));
      const draft = this.#drafts.get(path);
      if (draft) draft.over = true;
      this.#drafts.delete(path);
      this.#typed.delete(path);
    }
    for (const [path, text] of Object.entries(files)) {
      // Renamed: it goes on as it ran, whoever changed it since.
      const from = text === null || was[path] !== undefined ? undefined : Object.keys(files).find((other) => files[other] === null && was[other] === text && before.has(other));
      to.set(path, text === null ? undefined : from !== undefined ? before.get(from) : runs(path, text, before.get(path)));
    }
    void this.#answer(this.#add(to), missed);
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
