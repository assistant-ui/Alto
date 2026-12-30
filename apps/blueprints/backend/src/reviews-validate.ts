// Pure principle matching and input validation for hunch reviews.
import { undrawn } from "../../../../packages/protocol/src/shown-name";
import { ID, REPO, Refusal, oneLine } from "./validate";
import { classifyName, SECURE_LINE } from "./security";
import { MAX_EVIDENCE, MAX_HUNCHES, STATES, UNWRITTEN, VERDICTS, type Evidence, type Hunch, type Judged, type Subject, type Verdict } from "./reviews-schema";

/** Technical caps, so a runaway agent can't fill the file. A good review is far shorter. */
export const MAX_MISSES = 20;
export const MAX_ANSWER_NOTE = 300;
export const MAX_BODY = 100_000;

const PATH = /^[\w.@+\-/[\]()]{1,300}$/;
const SHA = /^[0-9a-f]{7,40}$/;
const RANGE = /^[0-9a-f]{7,40}(?:\.\.[0-9a-f]{7,40})?$/;
const HUNCH_ID = /^h\d{1,3}$/;

export const badReview = (code: string, message: string): never => {
  throw new Refusal(400, code, message);
};
/** Control and format characters become spaces, except line breaks and those an emoji or a word (a Persian one) is written with. */
const clean = (s: string) => undrawn(s, (c) => (c !== "\n" && /[\p{Cc}\p{Cf}]/u.test(c) ? " " : c));

export function reviewText(v: unknown, what: string, max: number, o: { optional?: boolean; line?: boolean } = {}): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (o.optional) return undefined;
    badReview("bad-review", `${what} is missing.`);
  }
  if (typeof v !== "string") return badReview("bad-review", `${what} is text.`);
  const s = o.line ? oneLine(clean(v)) : clean(v).replace(/[ \t]+\n/g, "\n").trim();
  if (!s) return o.optional ? undefined : badReview("bad-review", `${what} is empty.`);
  if (s.length > max) badReview("bad-review", `${what} is at most ${max} characters.`);
  return s;
}
const count = (v: unknown, what: string): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Number.isSafeInteger(v) || (v as number) < 0) badReview("bad-review", `${what} is a whole number.`);
  return v as number;
};
const flag = (v: unknown, what: string): boolean | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") badReview("bad-review", `${what} is true or false.`);
  return v as boolean;
};
const object = (v: unknown, what: string): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) badReview("bad-review", `${what} is an object.`);
  return v as Record<string, unknown>;
};

/** A principle as trust groups it: one line, no final period, any case. */
export const principleKey = (p: string) => oneLine(p).replace(/[.:;]+$/, "").toLowerCase();
/** Trust's row for unwritten hunches and misses that name no principle (filed before restsOn). */
export const UNNAMED = "unnamed";

/**
 * The principle a name quotes: the one it is, or else the one it opens (its opening words, ending at a word's end,
 * "Fix at the lowest layer" of "Fix at the lowest layer you can reach; …"). None when it opens no principle, or several.
 */
export function lineOf(name: string, principles: string[]): string | undefined {
  const key = principleKey(name);
  if (!key) return undefined;
  const exact = principles.find((p) => principleKey(p) === key);
  if (exact) return exact;
  const opened = principles.filter((p) => {
    const k = principleKey(p);
    return k.startsWith(key) && !/[\p{L}\p{N}]/u.test(k[key.length]!);
  });
  return opened.length === 1 ? opened[0] : undefined;
}

export function subjectOf(v: unknown): Subject {
  const s = object(v, "subject");
  const kind = s.kind === "pr" || s.kind === "commits" ? s.kind : badReview("bad-review", "subject.kind is pr or commits.");
  const repo = typeof s.repo === "string" && REPO.test(s.repo) ? s.repo : badReview("bad-review", "subject.repo is owner/name.");
  const url = reviewText(s.url, "subject.url", 500, { line: true })!;
  if (!/^https:\/\/[^\s/]+\//.test(url)) badReview("bad-review", "subject.url is an https link to the change.");
  const out: Subject = { kind, repo, title: reviewText(s.title, "subject.title", 300, { line: true })!, url };
  if (kind === "pr") {
    if (!Number.isSafeInteger(s.number) || (s.number as number) < 1) badReview("bad-review", "A pull request has its number.");
    out.number = s.number as number;
  } else {
    if (typeof s.range !== "string" || !RANGE.test(s.range)) badReview("bad-review", "Commits have a range: a sha, or a..b.");
    out.range = s.range as string;
  }
  const author = reviewText(s.author, "subject.author", 60, { optional: true, line: true });
  if (author) out.author = author;
  const agent = flag(s.agent, "subject.agent");
  if (agent !== undefined) out.agent = agent;
  if (s.state !== undefined) {
    if (!(STATES as readonly unknown[]).includes(s.state)) badReview("bad-review", `subject.state is ${STATES.join(", ")}.`);
    out.state = s.state as Subject["state"];
  }
  for (const k of ["additions", "deletions", "files"] as const) {
    const n = count(s[k], `subject.${k}`);
    if (n !== undefined) out[k] = n;
  }
  if (s.head !== undefined) {
    if (typeof s.head !== "string" || !SHA.test(s.head)) badReview("bad-review", "subject.head is a commit sha.");
    out.head = s.head as string;
  }
  return out;
}

export function judgedOf(v: unknown): Judged {
  const j = object(v, "philosophy");
  const blueprint = typeof j.blueprint === "string" && ID.test(j.blueprint) ? j.blueprint : badReview("bad-review", "philosophy.blueprint is the philosophy's id.");
  const version = count(j.version, "philosophy.version") ?? 0;
  const proposal = count(j.proposal, "philosophy.proposal");
  const revision = count(j.revision, "philosophy.revision");
  if (!version && !proposal) badReview("bad-review", "philosophy names the version read, or the pending proposal.");
  return { blueprint, version, ...(proposal && { proposal }), ...(revision && { revision }) };
}

function evidenceOf(v: unknown, at: string): Evidence {
  if (typeof v === "string") return { text: reviewText(v, at, 300, { line: true })! };
  const e = object(v, at);
  const out: Evidence = { text: reviewText(e.text, `${at}.text`, 300, { line: true })! };
  if (e.path !== undefined) {
    const path = typeof e.path === "string" ? e.path.replace(/^\.?\//, "") : "";
    if (!PATH.test(path) || path.split("/").includes("..")) badReview("bad-review", `${at}.path is a file from the repo's root.`);
    out.path = path;
  }
  if (e.line !== undefined) {
    if (!out.path || !Number.isSafeInteger(e.line) || (e.line as number) < 1) badReview("bad-review", `${at}.line is a line of its path.`);
    out.line = e.line as number;
  }
  const changed = flag(e.changed, `${at}.changed`);
  if (changed && out.path) out.changed = true;
  return out;
}

export function hunchesOf(v: unknown, principles: string[], blueprint: string): Hunch[] {
  if (!Array.isArray(v) || !v.length) return badReview("bad-review", "hunches is a list of at least one.");
  if (v.length > MAX_HUNCHES) badReview("bad-review", `At most ${MAX_HUNCHES} hunches: few, sharp ones.`);
  const ids = new Set<string>();
  const out = v.map((raw, i) => {
    const at = `hunches[${i}]`;
    const h = object(raw, at);
    const id = typeof h.id === "string" && HUNCH_ID.test(h.id) ? h.id : badReview("bad-review", `${at}.id is h1, h2 and so on.`);
    if (ids.has(id)) badReview("bad-review", `Two hunches are ${id}.`);
    ids.add(id);
    const verdict = (VERDICTS as readonly unknown[]).includes(h.verdict) ? (h.verdict as Verdict) : badReview("bad-review", `${at}.verdict is fine, problem or exception.`);
    const evidence = h.evidence === undefined ? [] : Array.isArray(h.evidence) ? h.evidence : badReview("bad-review", `${at}.evidence is a list.`);
    if (evidence.length > MAX_EVIDENCE) badReview("bad-review", `${at} has at most ${MAX_EVIDENCE} pieces of evidence.`);
    const named = principleKey(reviewText(h.principle, `${at}.principle`, 160, { line: true })!);
    const principle = named === UNWRITTEN ? UNWRITTEN : lineOf(named, principles);
    if (!principle) badReview("bad-review", `${at}.principle opens no one line of ${blueprint} as it is now. Quote the opening words of one exactly: ${principles.map((p) => `"${p}"`).join(", ")}; or "${UNWRITTEN}" when no line covers it, with a short name of its own as its restsOn.`);
    const hunch: Hunch = {
      id,
      principle: principle!,
      hunch: reviewText(h.hunch, `${at}.hunch`, 300, { line: true })!,
      verdict,
      why: reviewText(h.why, `${at}.why`, 1200)!,
      evidence: evidence.map((e, j) => evidenceOf(e, `${at}.evidence[${j}]`)),
    };
    if (principle === UNWRITTEN) {
      const restsOn = reviewText(h.restsOn, `${at}.restsOn`, 60, { optional: true, line: true })?.replace(/[.:;]+$/, "");
      if (!restsOn) badReview("bad-review", `${at} is not in the philosophy: name the principle it rests on in a few words as its restsOn ("Correctness").`);
      const key = principleKey(restsOn!);
      if (key === UNWRITTEN || key === UNNAMED) badReview("bad-review", `${at}.restsOn is the principle's own name, not "${UNWRITTEN}" or "${UNNAMED}" ("Correctness").`);
      const line = lineOf(key, principles);
      if (line) badReview("bad-review", `${at}.restsOn is a line of ${blueprint}: name "${line}" as its principle.`);
      const kind = classifyName(restsOn!);
      const secure = kind === "security" ? lineOf(SECURE_LINE, principles) : undefined;
      if (secure) badReview("bad-review", `${at}.restsOn "${restsOn}" is security: security, secrets, auth, trust of origins and data leaks fall under "${secure}". Quote it as the principle, with no restsOn; never file them as ${UNWRITTEN}.`);
      hunch.unwritten = true;
      hunch.restsOn = restsOn!;
      if (kind === "new") hunch.newName = true;
    } else if (h.restsOn !== undefined && h.restsOn !== null) badReview("bad-review", `${at}.restsOn goes only with "${UNWRITTEN}": its principle is the philosophy's line.`);
    if (h.found !== undefined) hunch.found = typeof h.found === "string" && HUNCH_ID.test(h.found) && h.found !== id ? h.found : badReview("bad-review", `${at}.found is another hunch's id.`);
    const fix = reviewText(h.fix, `${at}.fix`, 1200, { optional: true });
    if (verdict === "problem" && !fix) badReview("bad-review", `${at} is a problem: say the fix.`);
    if (fix) hunch.fix = fix;
    const philosophy = reviewText(h.philosophy, `${at}.philosophy`, 400, { optional: true });
    if (verdict === "exception" && !philosophy) badReview("bad-review", `${at} is an exception: say what the philosophy should say.`);
    if (philosophy) hunch.philosophy = philosophy;
    const under = reviewText(h.underTheHood, `${at}.underTheHood`, 800, { optional: true });
    if (under) hunch.underTheHood = under;
    return hunch;
  });
  for (const h of out) if (h.found && !ids.has(h.found)) badReview("bad-review", `${h.id} was found while checking ${h.found}, which isn't a hunch here.`);
  return out;
}

/**
 * The principles a philosophy names, as hunches quote them: each list item up to its first period or colon ("It works"
 * from "It works: the goal gets done first.").
 */
export function principlesOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(.+)$/gm)) {
    const first = m[1]!.replace(/[`*_]/g, "").split(/(?<=[.!?:])\s/)[0]!.trim().replace(/[.:]$/, "");
    if (first && first.length <= 160 && !out.some((p) => principleKey(p) === principleKey(first))) out.push(first);
  }
  return out;
}
