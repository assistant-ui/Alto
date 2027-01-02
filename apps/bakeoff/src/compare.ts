// A run against its base: the snapshot its files are compared with, and how they differ from it. A run's files are its
// repository at its end (store.ts), so two runs compare file by file, from what the file keeps already.
//
// The base is a run's own starting point unless the page is told otherwise (?base= in its URL):
//   - a convert run (Play) starts from the files of the run it converts (seed.mjs), so that run is its base, and the
//     diff is exactly what its agent changed;
//   - a build run from another run's files (its base, RunBase) starts from them as a convert run does, so that run is
//     its base too. One from a git repository has no run of its base to compare with: unless it repeats a run (below),
//     it is compared with the empty repository, and the repository's files count as added too;
//   - a build run starts from an empty repository, so against that every file is added. Run on a prompt that ran before
//     (Run again), its base is the last run of the same prompt, and the same base (a repository at the same commit
//     and folder), that finished: what this attempt did differently;
//   - a craft run starts from an empty repository too, and Run again's base is the last craft run of the same request
//     and target, never a build run of the same words.
import { lineCounter } from "alto-ui/diff-counts";
import { LIMITS, seedOf, type File, type Run } from "../shared/runs";

/** The snapshot a run is compared with: another run's files, or the empty repository every build run starts from. */
export type Base = number | "empty";

/**
 * A base as a key for comparing two runs' bases: a repository by its address, folder and the commit it started at (the
 * one fetched, or the ref asked for before then), so Run again, which asks for the commit its run fetched, matches it.
 */
const baseKey = (run: Run) => (!run.base ? "" : "run" in run.base ? `run ${run.base.run}` : JSON.stringify([run.base.url, run.base.path ?? "", run.base.commit ?? run.base.ref ?? ""]));

/** The base a run is compared with when none is picked, as the top of this file says. */
export function defaultBase(run: Run, runs: readonly Run[], samePrompt: readonly number[]): Base {
  const seed = seedOf(run);
  if (seed !== undefined && runs.some((r) => r.id === seed)) return seed;
  const sameJob = (r: Run) => !r.craft === !run.craft && r.craft?.target === run.craft?.target && baseKey(r) === baseKey(run);
  const matching = new Set(samePrompt);
  const last = runs.filter((r) => r.id < run.id && r.from === undefined && sameJob(r) && r.status === "done" && matching.has(r.id)).sort((a, b) => b.id - a.id)[0];
  return last ? last.id : "empty";
}

/** The base in a page's query (?base=<run id> or ?base=empty), or undefined for the default. */
export function baseOfQuery(search: string): Base | undefined {
  const v = new URLSearchParams(search).get("base");
  return v === "empty" ? "empty" : v && /^\d+$/.test(v) ? Number(v) : undefined;
}

export type Change = "added" | "changed" | "removed" | "same" | "comparing";

/**
 * A file of the run or of its base, and how it changed. The rows of its line diff aren't here: a page makes them only for
 * a file it shows (lineDiff). Its line counts are, by a diff within lineCounter's limits.
 */
export interface Compared {
  path: string;
  change: Change;
  /** The file in the run; a removed one, in the base. */
  file: File;
  /** The file in the base, when it had one. */
  before?: File;
  /**
   * Lines added and removed (lineCounter). None for a changed text file kept without its text, past what the runner keeps
   * (collect.mjs): uncounted. A binary file (binary on either side, as git counts it) has a count, of no lines, so a
   * missing one always means uncounted.
   */
  add?: number;
  del?: number;
  /**
   * A base file the run has no match for that it may still have: "seed", a convert run never had it (the run it converts
   * kept it without its text, so seed.mjs left it out); "cut", the run holds as many files as a run keeps (collect.mjs),
   * so it may be one of those past the limit.
   */
  omitted?: "seed" | "cut";
}

/** Whether a file is binary: on either side, as git counts it, so it has no lines. */
export const isBinary = (file: File, was?: File) => file.skipped === "binary" || was?.skipped === "binary";

/** The run's files against its base's, every path of either, by path. `seeded`: the base is the run a convert run started from. */
export function compare(files: readonly File[], base: readonly File[], seeded = false): Compared[] {
  const before = new Map(base.map((f) => [f.path, f]));
  const cut = files.length >= LIMITS.files;
  const lines = lineCounter();
  const out: Compared[] = files.map((file) => {
    const was = before.get(file.path);
    before.delete(file.path);
    if (!was) return { path: file.path, change: "added", file, add: file.lines, del: 0 };
    if (file.text !== undefined && was.text !== undefined) {
      if (file.text === was.text && file.mode === was.mode) return { path: file.path, change: "same", file, before: was, add: 0, del: 0 };
      return { path: file.path, change: "changed", file, before: was, ...lines(was.text, file.text) };
    }
    // Older runs have no blob ids. Equal sizes alone cannot tell whether a text changed.
    if ((!file.oid || !was.oid) && !file.skipped && !was.skipped && file.mode === was.mode && file.size === was.size && file.lines === was.lines)
      return { path: file.path, change: "comparing", file, before: was };
    // A file kept without its text (binary, too large) on either side: the same when both have one blob id, else
    // changed if anything known of it did (files sent before blob ids were kept have none). With a binary side it's
    // binary, which has no lines. A text one too large to keep has them, but which changed isn't known: not every one did.
    const same = file.mode === was.mode && (file.oid && was.oid ? file.oid === was.oid : file.size === was.size && file.lines === was.lines && file.text === was.text);
    if (same) return { path: file.path, change: "same", file, before: was, add: 0, del: 0 };
    if (isBinary(file, was)) return { path: file.path, change: "changed", file, before: was, add: 0, del: 0 };
    return { path: file.path, change: "changed", file, before: was };
  });
  for (const was of before.values()) {
    out.push({ path: was.path, change: "removed", file: was, before: was, add: 0, del: was.lines, ...(seeded && was.skipped ? { omitted: "seed" as const } : cut ? { omitted: "cut" as const } : {}) });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * How many files changed each way, the lines added and removed, and how many files' lines weren't counted. A file the
 * run may still have (omitted) isn't one it removed: it counts nowhere here, and its card says why.
 */
export function totals(compared: readonly Compared[]): Record<Change, number> & { add: number; del: number; uncounted: number } {
  const t = { added: 0, changed: 0, removed: 0, same: 0, comparing: 0, add: 0, del: 0, uncounted: 0 };
  for (const c of compared) {
    if (c.omitted) continue;
    t[c.change]++;
    t.add += c.add ?? 0;
    t.del += c.del ?? 0;
    if (c.add === undefined || c.del === undefined) t.uncounted++;
  }
  return t;
}
