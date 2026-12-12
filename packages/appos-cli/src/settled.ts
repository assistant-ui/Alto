// A copy of assistant-ui/board packages/cli/src/settled.ts at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Whether an open step's reason already went away, read before a task moves to another board (AUI-118: a review ask on
 * a PR closed 12 hours before was carried over, and read as new there). Only a step that is about one PR: a pr step, or
 * a person's ask or choice that names exactly one PR (a pull request URL or `owner/repo#n`), or a review of one (its
 * `of.ref` the PR's URL; a check after a release, which names its merged PR, is not). Its PR's state is
 * read with the GitHub CLI (`gh`), where this machine has it signed in; anything it can't read is taken as open, so the
 * step moves as it is.
 */
import { execFile } from "node:child_process";
import type { Step } from "./protocol.ts";

export type PrState = "open" | "merged" | "closed";
/** A PR's state by its `owner/repo#n`, or undefined when it can't be read. */
export type PrReader = (ref: string) => Promise<PrState | undefined>;

const URL_REF = /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/g;
const SHORT_REF = /(?<![\w./-])([\w.-]+)\/([\w.-]+)#(\d+)\b/g;

/** The one PR a step is about (`owner/repo#n`), or undefined: none, or several. */
export function prOf(s: Step): string | undefined {
  const d = s.data as Record<string, unknown>;
  if (s.type === "pr") return typeof d.ref === "string" ? d.ref : undefined;
  if (s.type !== "user.ask" && s.type !== "user.review" && s.type !== "user.choose") return undefined;
  // A review is about a PR only when it names one as what it reviews: a check after a release names its merged PR on purpose.
  const text = s.type === "user.review" ? String((d.of as { ref?: unknown } | undefined)?.ref ?? "") : ["question", "prompt", "detail", "link"].map((k) => (typeof d[k] === "string" ? (d[k] as string) : "")).join("\n");
  const refs = new Set<string>();
  for (const re of s.type === "user.review" ? [URL_REF] : [URL_REF, SHORT_REF]) for (const m of text.matchAll(re)) refs.add(`${m[1]}/${m[2]}#${m[3]}`.toLowerCase());
  return refs.size === 1 ? [...refs][0] : undefined;
}

/** `gh api` for the PR's state; undefined on any failure (no gh, not signed in, no access, a timeout). */
export const ghPrState: PrReader = (ref) =>
  new Promise((resolve) => {
    const m = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(ref);
    if (!m) return resolve(undefined);
    execFile("gh", ["api", `repos/${m[1]}/${m[2]}/pulls/${m[3]}`, "--jq", '.state + " " + (.merged | tostring)'], { timeout: 10_000 }, (error, stdout) => {
      if (error) return resolve(undefined);
      const [state, merged] = stdout.trim().split(" ");
      resolve(merged === "true" ? "merged" : state === "closed" ? "closed" : state === "open" ? "open" : undefined);
    });
  });

let reader: PrReader = ghPrState;
/** Tests read PRs from a table. */
export const setPrReader = (r: PrReader) => void (reader = r);

/**
 * Each open step whose PR already merged or closed, with why ("acme/app#7 merged"). A pr step says so itself when its
 * state is in; else its PR is read once per ref.
 */
export async function settledSteps(steps: readonly Step[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const seen = new Map<string, Promise<PrState | undefined>>();
  for (const s of steps) {
    const ref = prOf(s);
    if (!ref) continue;
    const own = s.type === "pr" ? (s.data as { state?: string }).state : undefined;
    const state = own === "merged" || own === "closed" ? own : await (seen.get(ref) ?? seen.set(ref, reader(ref).catch(() => undefined)).get(ref)!);
    if (state === "merged") out.set(s.id, `${ref} merged`);
    else if (state === "closed") out.set(s.id, `${ref} was closed unmerged`);
  }
  return out;
}
