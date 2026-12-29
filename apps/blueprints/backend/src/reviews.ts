// Hunch reviews, in the file's own SQLite: an agent's review of one change (a pull request, a commit or a range),
// judged against a philosophy blueprint, and the owner's review of that review. The loop it serves:
//
//   1. Verify     the agent checks each hunch against the code: fine (its hunch was wrong), problem, or exception
//                 (the code is right, and departs from the philosophy).
//   2. Compare    the owner reviews the change as usual and sets his hunches beside the agent's: agree or disagree
//                 with each verdict (a one-line note), and the hunches it missed.
//   3. Calibrate  a one-off divergence is error rate; the gardener reads them across reviews and proposes a
//                 philosophy edit only where one principle diverges again and again (no proposal comes from here).
//   4. Delegate   trust per principle over its last reviews (trust below), so the owner sees where his gate could
//                 loosen. Each hunch quotes the opening words of one line of the philosophy as it is now, kept as
//                 that line, or is "not in the philosophy" when no line covers it (filing refuses any other name), so
//                 one principle is counted under one name. An unwritten hunch also names the principle it rests on, in
//                 a few words. Trust counts every name under the line it opens as the philosophy is now, so reviews
//                 filed before a line changed join it; a name that opens no line is its own row, not written.
//                 A security restsOn is refused while the philosophy has "It is efficient and secure"; a restsOn no
//                 list knows files marked newName, for the gardener to classify (security.ts).
//
// Agents file reviews (owner or editor, never the owner in person: index.ts); only the owner in person answers and adds
// misses. A review is kept as filed; the owner's answers and misses are its own rows.
import { ID, oneLine, parse, REPO, Refusal, type Sql, type Store } from "./store";
import { classifyName, SECURE_LINE } from "./security";

const VERDICTS = ["fine", "problem", "exception"] as const;
type Verdict = (typeof VERDICTS)[number];
const STATES = ["open", "merged", "closed", "landed"] as const;

export interface Evidence {
  /** A file from the repo's root, and a line in it: the page links it into the diff (changed) or the file at head. */
  path?: string;
  line?: number;
  /** The line is one the change adds or edits. */
  changed?: boolean;
  text: string;
}

export interface Hunch {
  /** h1, h2, … */
  id: string;
  /** A principle of the philosophy (its bullet's first sentence, principlesOf), or UNWRITTEN. */
  principle: string;
  /** The philosophy doesn't say it (yet): the principle is UNWRITTEN. */
  unwritten?: boolean;
  /** An unwritten hunch's own name for the principle it rests on ("Correctness"); none on a philosophy's line. */
  restsOn?: string;
  /** Its restsOn is on no list of security.ts's: the Blueprints gardener classifies it, security or not. */
  newName?: boolean;
  /** The suspicion, in one line, as written before checking it. */
  hunch: string;
  /** The hunch it came up while checking. */
  found?: string;
  verdict: Verdict;
  why: string;
  /** A problem's fix. */
  fix?: string;
  /** An exception's line: what the philosophy should say. */
  philosophy?: string;
  /** Why an agent made the mistake, and what would stop it next time. */
  underTheHood?: string;
  evidence: Evidence[];
}

interface Subject {
  kind: "pr" | "commits";
  /** owner/name on GitHub. */
  repo: string;
  number?: number;
  /** A commit, or a..b. */
  range?: string;
  title: string;
  url: string;
  author?: string;
  /** An agent made it. */
  agent?: boolean;
  state?: (typeof STATES)[number];
  additions?: number;
  deletions?: number;
  files?: number;
  /** Its head commit (evidence links open files there). */
  head?: string;
}

export interface Judged {
  /** The philosophy blueprint it was judged against. */
  blueprint: string;
  /** Its acknowledged version; 0 when it was still a pending proposal. */
  version: number;
  proposal?: number;
  revision?: number;
}

export interface Review {
  id: number;
  /** owner/repo#n, or owner/repo@range. */
  ref: string;
  subject: Subject;
  philosophy: Judged;
  summary: string;
  /** What stays the owner's to decide (a public API, an npm version, a breaking change). */
  needsSimon: string[];
  /** In order of importance. */
  hunches: Hunch[];
  by: string;
  via: string;
  created: number;
  /** The last answer or miss (ms). */
  updated: number;
}

export interface Answer {
  hunch: string;
  agree: boolean;
  note?: string;
  by: string;
  at: number;
}

export interface Miss {
  /** m1, m2, … */
  id: string;
  text: string;
  principle?: string;
  by: string;
  at: number;
}

/** A review as lists carry it: its counts, not its hunches. */
export interface ReviewSummary {
  id: number;
  ref: string;
  blueprint: string;
  kind: Subject["kind"];
  title: string;
  url: string;
  summary: string;
  hunches: number;
  problems: number;
  exceptions: number;
  dropped: number;
  needsSimon: number;
  answered: number;
  agreed: number;
  misses: number;
  /** Hunches the owner hasn't judged yet. */
  waiting: boolean;
  by: string;
  created: number;
  updated: number;
}

/** One principle's numbers over its last reviews: the agent against the code, and against the owner. */
export interface PrincipleTrust {
  principle: string;
  unwritten: boolean;
  /** The reviews counted (its last TRUST_WINDOW that name it). */
  reviews: number;
  hunches: number;
  /** Problems and exceptions: hunches the code bore out. */
  held: number;
  /** Fine: hunches the agent dropped itself after checking. */
  dropped: number;
  answered: number;
  agreed: number;
  missed: number;
  /** agreed / (answered + missed), or null before any answer. */
  agreement: number | null;
}

export interface Trust {
  window: number;
  principles: PrincipleTrust[];
  overall: Omit<PrincipleTrust, "principle" | "unwritten">;
}

/** Technical caps, so a runaway agent can't fill the file. A good review is far shorter. */
const MAX_HUNCHES = 20;
const MAX_EVIDENCE = 12;
const MAX_MISSES = 20;
const MAX_ANSWER_NOTE = 300;
const MAX_BODY = 100_000;
/** How many of a principle's reviews its trust counts. */
const TRUST_WINDOW = 10;
const LIST_LIMIT = 200;

const PATH = /^[\w.@+\-/[\]()]{1,300}$/;
const SHA = /^[0-9a-f]{7,40}$/;
const RANGE = /^[0-9a-f]{7,40}(?:\.\.[0-9a-f]{7,40})?$/;
const HUNCH_ID = /^h\d{1,3}$/;

const refuse = (code: string, message: string): never => {
  throw new Refusal(400, code, message);
};
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" ? "\n" : " "));

function text(v: unknown, what: string, max: number, o: { optional?: boolean; line?: boolean } = {}): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (o.optional) return undefined;
    refuse("bad-review", `${what} is missing.`);
  }
  if (typeof v !== "string") return refuse("bad-review", `${what} is text.`);
  const s = o.line ? oneLine(clean(v)) : clean(v).replace(/[ \t]+\n/g, "\n").trim();
  if (!s) return o.optional ? undefined : refuse("bad-review", `${what} is empty.`);
  if (s.length > max) refuse("bad-review", `${what} is at most ${max} characters.`);
  return s;
}
const count = (v: unknown, what: string): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Number.isSafeInteger(v) || (v as number) < 0) refuse("bad-review", `${what} is a whole number.`);
  return v as number;
};
const flag = (v: unknown, what: string): boolean | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") refuse("bad-review", `${what} is true or false.`);
  return v as boolean;
};
const object = (v: unknown, what: string): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) refuse("bad-review", `${what} is an object.`);
  return v as Record<string, unknown>;
};

/** A principle as trust groups it: one line, no final period, any case. */
export const principleKey = (p: string) => oneLine(p).replace(/[.:;]+$/, "").toLowerCase();
/** A hunch's principle when no line of the philosophy covers it. */
export const UNWRITTEN = "not in the philosophy";
/** Trust's row for unwritten hunches and misses that name no principle (filed before restsOn). */
const UNNAMED = "unnamed";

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

/** A review as file() takes it, as JSON Schema: MCP's file_review parameters (mcp.ts). file() checks the rest. */
export const REVIEW_SCHEMA = {
  subject: {
    type: "object",
    description: "The change reviewed: a pull request (number) or commits (range).",
    properties: {
      kind: { type: "string", enum: ["pr", "commits"] },
      repo: { type: "string", description: "owner/name on GitHub." },
      number: { type: "integer" },
      range: { type: "string", description: "A commit's sha, or a..b." },
      title: { type: "string" },
      url: { type: "string", description: "The change's https link." },
      author: { type: "string" },
      agent: { type: "boolean", description: "An agent made it." },
      state: { type: "string", enum: STATES },
      additions: { type: "integer" },
      deletions: { type: "integer" },
      files: { type: "integer" },
      head: { type: "string", description: "Its head commit's sha: evidence links open files there." },
    },
    required: ["kind", "repo", "title", "url"],
  },
  philosophy: {
    type: "object",
    description: "The philosophy blueprint it was judged against: the version read, or the pending proposal (and its revision).",
    properties: { blueprint: { type: "string" }, version: { type: "integer" }, proposal: { type: "integer" }, revision: { type: "integer" } },
    required: ["blueprint"],
  },
  summary: { type: "string", description: "A few lines." },
  needsSimon: { type: "array", items: { type: "string" }, description: "What stays the owner's to decide (a public API, an npm version, a breaking change), a line each." },
  hunches: {
    type: "array",
    description: `In order of importance; at most ${MAX_HUNCHES}, few and sharp.`,
    items: {
      type: "object",
      properties: {
        id: { type: "string", description: "h1, h2 and so on." },
        principle: { type: "string", description: `The opening words of one line of the philosophy as it is now, exactly; or "${UNWRITTEN}" when no line covers it.` },
        restsOn: { type: "string", description: `Only with "${UNWRITTEN}": the principle it rests on, in a few words (Correctness).` },
        hunch: { type: "string", description: "The suspicion, in one line, as written before checking it." },
        found: { type: "string", description: "The hunch it came up while checking (its id)." },
        verdict: { type: "string", enum: VERDICTS, description: "fine (the hunch was wrong), problem, or exception (the code is right, and departs from the philosophy)." },
        why: { type: "string" },
        fix: { type: "string", description: "A problem's fix." },
        philosophy: { type: "string", description: "An exception's line: what the philosophy should say." },
        underTheHood: { type: "string", description: "Why an agent made the mistake, and what would stop it next time." },
        evidence: {
          type: "array",
          description: `At most ${MAX_EVIDENCE}.`,
          items: {
            type: "object",
            properties: { path: { type: "string", description: "A file from the repo's root." }, line: { type: "integer" }, changed: { type: "boolean", description: "The change adds or edits the line." }, text: { type: "string" } },
            required: ["text"],
          },
        },
      },
      required: ["id", "principle", "hunch", "verdict", "why"],
    },
  },
} as const;

function subjectOf(v: unknown): Subject {
  const s = object(v, "subject");
  const kind = s.kind === "pr" || s.kind === "commits" ? s.kind : refuse("bad-review", "subject.kind is pr or commits.");
  const repo = typeof s.repo === "string" && REPO.test(s.repo) ? s.repo : refuse("bad-review", "subject.repo is owner/name.");
  const url = text(s.url, "subject.url", 500, { line: true })!;
  if (!/^https:\/\/[^\s/]+\//.test(url)) refuse("bad-review", "subject.url is an https link to the change.");
  const out: Subject = { kind, repo, title: text(s.title, "subject.title", 300, { line: true })!, url };
  if (kind === "pr") {
    if (!Number.isSafeInteger(s.number) || (s.number as number) < 1) refuse("bad-review", "A pull request has its number.");
    out.number = s.number as number;
  } else {
    if (typeof s.range !== "string" || !RANGE.test(s.range)) refuse("bad-review", "Commits have a range: a sha, or a..b.");
    out.range = s.range as string;
  }
  const author = text(s.author, "subject.author", 60, { optional: true, line: true });
  if (author) out.author = author;
  const agent = flag(s.agent, "subject.agent");
  if (agent !== undefined) out.agent = agent;
  if (s.state !== undefined) {
    if (!(STATES as readonly unknown[]).includes(s.state)) refuse("bad-review", `subject.state is ${STATES.join(", ")}.`);
    out.state = s.state as Subject["state"];
  }
  for (const k of ["additions", "deletions", "files"] as const) {
    const n = count(s[k], `subject.${k}`);
    if (n !== undefined) out[k] = n;
  }
  if (s.head !== undefined) {
    if (typeof s.head !== "string" || !SHA.test(s.head)) refuse("bad-review", "subject.head is a commit sha.");
    out.head = s.head as string;
  }
  return out;
}

function judgedOf(v: unknown): Judged {
  const j = object(v, "philosophy");
  const blueprint = typeof j.blueprint === "string" && ID.test(j.blueprint) ? j.blueprint : refuse("bad-review", "philosophy.blueprint is the philosophy's id.");
  const version = count(j.version, "philosophy.version") ?? 0;
  const proposal = count(j.proposal, "philosophy.proposal");
  const revision = count(j.revision, "philosophy.revision");
  if (!version && !proposal) refuse("bad-review", "philosophy names the version read, or the pending proposal.");
  return { blueprint, version, ...(proposal && { proposal }), ...(revision && { revision }) };
}

function evidenceOf(v: unknown, at: string): Evidence {
  if (typeof v === "string") return { text: text(v, at, 300, { line: true })! };
  const e = object(v, at);
  const out: Evidence = { text: text(e.text, `${at}.text`, 300, { line: true })! };
  if (e.path !== undefined) {
    const path = typeof e.path === "string" ? e.path.replace(/^\.?\//, "") : "";
    if (!PATH.test(path) || path.split("/").includes("..")) refuse("bad-review", `${at}.path is a file from the repo's root.`);
    out.path = path;
  }
  if (e.line !== undefined) {
    if (!out.path || !Number.isSafeInteger(e.line) || (e.line as number) < 1) refuse("bad-review", `${at}.line is a line of its path.`);
    out.line = e.line as number;
  }
  const changed = flag(e.changed, `${at}.changed`);
  if (changed && out.path) out.changed = true;
  return out;
}

function hunchesOf(v: unknown, principles: string[], blueprint: string): Hunch[] {
  if (!Array.isArray(v) || !v.length) return refuse("bad-review", "hunches is a list of at least one.");
  if (v.length > MAX_HUNCHES) refuse("bad-review", `At most ${MAX_HUNCHES} hunches: few, sharp ones.`);
  const ids = new Set<string>();
  const out = v.map((raw, i) => {
    const at = `hunches[${i}]`;
    const h = object(raw, at);
    const id = typeof h.id === "string" && HUNCH_ID.test(h.id) ? h.id : refuse("bad-review", `${at}.id is h1, h2 and so on.`);
    if (ids.has(id)) refuse("bad-review", `Two hunches are ${id}.`);
    ids.add(id);
    const verdict = (VERDICTS as readonly unknown[]).includes(h.verdict) ? (h.verdict as Verdict) : refuse("bad-review", `${at}.verdict is fine, problem or exception.`);
    const evidence = h.evidence === undefined ? [] : Array.isArray(h.evidence) ? h.evidence : refuse("bad-review", `${at}.evidence is a list.`);
    if (evidence.length > MAX_EVIDENCE) refuse("bad-review", `${at} has at most ${MAX_EVIDENCE} pieces of evidence.`);
    const named = principleKey(text(h.principle, `${at}.principle`, 160, { line: true })!);
    const principle = named === UNWRITTEN ? UNWRITTEN : lineOf(named, principles);
    if (!principle) refuse("bad-review", `${at}.principle opens no one line of ${blueprint} as it is now. Quote the opening words of one exactly: ${principles.map((p) => `"${p}"`).join(", ")}; or "${UNWRITTEN}" when no line covers it, with a short name of its own as its restsOn.`);
    const hunch: Hunch = {
      id,
      principle: principle!,
      hunch: text(h.hunch, `${at}.hunch`, 300, { line: true })!,
      verdict,
      why: text(h.why, `${at}.why`, 1200)!,
      evidence: evidence.map((e, j) => evidenceOf(e, `${at}.evidence[${j}]`)),
    };
    if (principle === UNWRITTEN) {
      const restsOn = text(h.restsOn, `${at}.restsOn`, 60, { optional: true, line: true })?.replace(/[.:;]+$/, "");
      if (!restsOn) refuse("bad-review", `${at} is not in the philosophy: name the principle it rests on in a few words as its restsOn ("Correctness").`);
      const key = principleKey(restsOn!);
      if (key === UNWRITTEN || key === UNNAMED) refuse("bad-review", `${at}.restsOn is the principle's own name, not "${UNWRITTEN}" or "${UNNAMED}" ("Correctness").`);
      const line = lineOf(key, principles);
      if (line) refuse("bad-review", `${at}.restsOn is a line of ${blueprint}: name "${line}" as its principle.`);
      const kind = classifyName(restsOn!);
      const secure = kind === "security" ? lineOf(SECURE_LINE, principles) : undefined;
      if (secure) refuse("bad-review", `${at}.restsOn "${restsOn}" is security: security, secrets, auth, trust of origins and data leaks fall under "${secure}". Quote it as the principle, with no restsOn; never file them as ${UNWRITTEN}.`);
      hunch.unwritten = true;
      hunch.restsOn = restsOn!;
      if (kind === "new") hunch.newName = true;
    } else if (h.restsOn !== undefined && h.restsOn !== null) refuse("bad-review", `${at}.restsOn goes only with "${UNWRITTEN}": its principle is the philosophy's line.`);
    if (h.found !== undefined) hunch.found = typeof h.found === "string" && HUNCH_ID.test(h.found) && h.found !== id ? h.found : refuse("bad-review", `${at}.found is another hunch's id.`);
    const fix = text(h.fix, `${at}.fix`, 1200, { optional: true });
    if (verdict === "problem" && !fix) refuse("bad-review", `${at} is a problem: say the fix.`);
    if (fix) hunch.fix = fix;
    const philosophy = text(h.philosophy, `${at}.philosophy`, 400, { optional: true });
    if (verdict === "exception" && !philosophy) refuse("bad-review", `${at} is an exception: say what the philosophy should say.`);
    if (philosophy) hunch.philosophy = philosophy;
    const under = text(h.underTheHood, `${at}.underTheHood`, 800, { optional: true });
    if (under) hunch.underTheHood = under;
    return hunch;
  });
  for (const h of out) if (h.found && !ids.has(h.found)) refuse("bad-review", `${h.id} was found while checking ${h.found}, which isn't a hunch here.`);
  return out;
}

/**
 * The principles a philosophy names, as hunches quote them: each list item up to its first period or colon ("It works"
 * from "It works: the goal gets done first.").
 */
function principlesOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(.+)$/gm)) {
    const first = m[1]!.replace(/[`*_]/g, "").split(/(?<=[.!?:])\s/)[0]!.trim().replace(/[.:]$/, "");
    if (first && first.length <= 160 && !out.some((p) => principleKey(p) === principleKey(first))) out.push(first);
  }
  return out;
}

type Body = Pick<Review, "subject" | "philosophy" | "summary" | "needsSimon" | "hunches">;

export class Reviews {
  readonly #store: Store;
  readonly #sql: Sql;

  /** `sql` is the file's SQL, the store's too, for the reviews' own tables. */
  constructor(store: Store, sql: Sql) {
    this.#store = store;
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref TEXT NOT NULL,
      blueprint TEXT NOT NULL,
      body TEXT NOT NULL,
      by TEXT NOT NULL,
      via TEXT NOT NULL,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL
    )`);
    sql(`CREATE INDEX IF NOT EXISTS reviews_by_blueprint ON reviews (blueprint, id)`);
    sql(`CREATE TABLE IF NOT EXISTS review_answers (
      review INTEGER NOT NULL,
      hunch TEXT NOT NULL,
      agree INTEGER NOT NULL,
      note TEXT,
      by TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (review, hunch)
    )`);
    sql(`CREATE TABLE IF NOT EXISTS review_misses (
      review INTEGER NOT NULL,
      n INTEGER NOT NULL,
      text TEXT NOT NULL,
      principle TEXT,
      by TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (review, n)
    )`);
    // The misses taken back: their ids are never given again, so the change feed's misses stay apart.
    sql(`CREATE TABLE IF NOT EXISTS review_misses_taken (review INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (review, n))`);
  }

  // Reads.

  get(id: number): Review | undefined {
    const [r] = this.#sql(`SELECT * FROM reviews WHERE id = ?`, id);
    return r && reviewOf(r);
  }

  answers(id: number): Answer[] {
    return this.#sql(`SELECT * FROM review_answers WHERE review = ? ORDER BY at`, id).map((r) => ({
      hunch: String(r.hunch),
      agree: Number(r.agree) === 1,
      ...(r.note != null && { note: String(r.note) }),
      by: String(r.by),
      at: Number(r.at),
    }));
  }

  misses(id: number): Miss[] {
    return this.#sql(`SELECT * FROM review_misses WHERE review = ? ORDER BY n`, id).map(missOf);
  }

  /** Newest first, with the owner's counts; one philosophy's, if named. */
  list(blueprint?: string): ReviewSummary[] {
    const rows = blueprint ? this.#sql(`SELECT * FROM reviews WHERE blueprint = ? ORDER BY id DESC LIMIT ?`, blueprint, LIST_LIMIT) : this.#sql(`SELECT * FROM reviews ORDER BY id DESC LIMIT ?`, LIST_LIMIT);
    const reviews = rows.map(reviewOf);
    if (!reviews.length) return [];
    // The same reviews by a subquery, not one bound id each: Durable Objects' SQLite takes at most 100 bound values.
    const these = blueprint ? `SELECT id FROM reviews WHERE blueprint = ? ORDER BY id DESC LIMIT ?` : `SELECT id FROM reviews ORDER BY id DESC LIMIT ?`;
    const bound = blueprint ? [blueprint, LIST_LIMIT] : [LIST_LIMIT];
    const answers = new Map<number, Answer[]>();
    for (const a of this.#sql(`SELECT review, hunch, agree FROM review_answers WHERE review IN (${these})`, ...bound)) {
      const list = answers.get(Number(a.review)) ?? [];
      list.push({ hunch: String(a.hunch), agree: Number(a.agree) === 1, by: "", at: 0 });
      answers.set(Number(a.review), list);
    }
    const misses = new Map<number, number>();
    for (const m of this.#sql(`SELECT review, count(*) AS n FROM review_misses WHERE review IN (${these}) GROUP BY review`, ...bound)) misses.set(Number(m.review), Number(m.n));
    return reviews.map((r) => {
      const said = (answers.get(r.id) ?? []).filter((a) => r.hunches.some((h) => h.id === a.hunch));
      return {
        id: r.id,
        ref: r.ref,
        blueprint: r.philosophy.blueprint,
        kind: r.subject.kind,
        title: r.subject.title,
        url: r.subject.url,
        summary: r.summary,
        hunches: r.hunches.length,
        problems: r.hunches.filter((h) => h.verdict === "problem").length,
        exceptions: r.hunches.filter((h) => h.verdict === "exception").length,
        dropped: r.hunches.filter((h) => h.verdict === "fine").length,
        needsSimon: r.needsSimon.length,
        answered: said.length,
        agreed: said.filter((a) => a.agree).length,
        misses: misses.get(r.id) ?? 0,
        waiting: said.length < r.hunches.length,
        by: r.by,
        created: r.created,
        updated: r.updated,
      };
    });
  }

  /** How many reviews were judged against a blueprint. */
  countFor(blueprint: string): number {
    return Number(this.#sql(`SELECT count(*) AS n FROM reviews WHERE blueprint = ?`, blueprint)[0]?.n ?? 0);
  }

  /**
   * Trust per principle (step 4): over each principle's last TRUST_WINDOW reviews that name it (in a hunch or a miss),
   * how often the code bore out its hunches (held, or dropped by the agent itself), and how often the owner agreed with
   * its verdicts, each miss counting against it. Newest principles last seen first.
   */
  trust(blueprint?: string): Trust {
    // Its reviews' answers and misses by a subquery, not one bound id each: Durable Objects' SQLite takes at most 100.
    const these = blueprint ? `SELECT id FROM reviews WHERE blueprint = ? ORDER BY id DESC LIMIT 1000` : `SELECT id FROM reviews ORDER BY id DESC LIMIT 1000`;
    const bound = blueprint ? [blueprint] : [];
    const reviews = this.#sql(`SELECT * FROM reviews WHERE id IN (${these}) ORDER BY id DESC`, ...bound).map(reviewOf);
    const answers = new Map<string, boolean>();
    const missed = new Map<number, Miss[]>();
    if (reviews.length) {
      for (const a of this.#sql(`SELECT review, hunch, agree FROM review_answers WHERE review IN (${these})`, ...bound)) answers.set(`${a.review}:${a.hunch}`, Number(a.agree) === 1);
      for (const m of this.#sql(`SELECT * FROM review_misses WHERE review IN (${these}) ORDER BY n`, ...bound)) {
        const list = missed.get(Number(m.review)) ?? [];
        list.push(missOf(m));
        missed.set(Number(m.review), list);
      }
    }
    // A name counts under the line of its review's philosophy, as it is now, that it opens.
    const lines = new Map<string, string[]>();
    const lineIn = (r: Review, name: string) => {
      const at = `${r.philosophy.blueprint}:${r.philosophy.proposal ?? ""}`;
      let list = lines.get(at);
      if (!list) lines.set(at, (list = this.principles(r.philosophy.blueprint, r.philosophy.proposal)));
      return lineOf(name, list);
    };
    type Acc = PrincipleTrust & { key: string };
    const by = new Map<string, Acc>();
    const fresh = (principle: string, unwritten: boolean): Acc => ({ key: principleKey(principle), principle, unwritten, reviews: 0, hunches: 0, held: 0, dropped: 0, answered: 0, agreed: 0, missed: 0, agreement: null });
    const overall = fresh("", false);
    let overallReviews = 0;
    // Newest review first: a principle counts its first TRUST_WINDOW.
    for (const r of reviews) {
      const seen = new Set<string>();
      const take = (name: string) => {
        const line = lineIn(r, name);
        const key = principleKey(line ?? name);
        let acc = by.get(key);
        if (!acc) by.set(key, (acc = fresh(line ?? name, !line)));
        if (line) acc.unwritten = false;
        if (!seen.has(key)) {
          seen.add(key);
          acc.reviews++;
        }
        return acc.reviews <= TRUST_WINDOW ? acc : undefined;
      };
      const counted = overallReviews++ < TRUST_WINDOW;
      for (const h of r.hunches) {
        const acc = take(nameOf(h));
        const said = answers.get(`${r.id}:${h.id}`);
        for (const a of [acc, counted ? overall : undefined]) {
          if (!a) continue;
          a.hunches++;
          if (h.verdict === "fine") a.dropped++;
          else a.held++;
          if (said !== undefined) {
            a.answered++;
            if (said) a.agreed++;
          }
        }
      }
      for (const m of missed.get(r.id) ?? []) {
        // A miss names a line of the philosophy, a name an unwritten hunch rests on, or nothing (unnamed).
        const named = m.principle && principleKey(m.principle) !== UNWRITTEN ? m.principle : undefined;
        const acc = take(named ?? UNNAMED);
        if (acc) acc.missed++;
        if (counted) overall.missed++;
      }
    }
    const rate = (a: Acc) => (a.answered + a.missed ? a.agreed / (a.answered + a.missed) : null);
    // The philosophy's own principles first, then the ones it doesn't say yet; the most reviewed first in each.
    const principles = [...by.values()]
      .map(({ key: _k, ...a }) => ({ ...a, reviews: Math.min(a.reviews, TRUST_WINDOW), agreement: rate({ ...a, key: "" }) }))
      .sort((a, b) => Number(a.unwritten) - Number(b.unwritten) || b.reviews - a.reviews || b.hunches - a.hunches);
    const { key: _k, principle: _p, unwritten: _u, ...o } = overall;
    return { window: TRUST_WINDOW, principles, overall: { ...o, reviews: Math.min(overallReviews, TRUST_WINDOW), agreement: rate(overall) } };
  }

  // Writes.

  /**
   * The principles of a philosophy as it is now, or of the pending proposal of it that a review read before its first
   * version. A spec, or a proposal of another blueprint, has none.
   */
  principles(blueprint: string, proposal?: number): string[] {
    const bp = this.#store.get(blueprint);
    if (bp) return bp.kind === "philosophy" ? principlesOf(bp.text) : [];
    const p = proposal ? this.#store.proposal(proposal) : undefined;
    return p?.blueprint === blueprint && p.kind === "philosophy" ? principlesOf(p.text) : [];
  }

  /** An agent files a review: each hunch names a principle of the philosophy as it is now. Its change on the feed is `reviewed`. */
  file(input: Record<string, unknown>, by: string, via: string): Review {
    const now = Date.now();
    const subject = subjectOf(input.subject);
    const philosophy = judgedOf(input.philosophy);
    const principles = this.principles(philosophy.blueprint, philosophy.proposal);
    if (!principles.length) refuse("bad-review", `${philosophy.blueprint} is no philosophy here: philosophy.blueprint names the one the review read.`);
    const body: Body = {
      subject,
      philosophy,
      summary: text(input.summary, "summary", 800)!,
      needsSimon: (input.needsSimon === undefined ? [] : Array.isArray(input.needsSimon) ? input.needsSimon : refuse("bad-review", "needsSimon is a list.")).map((n, i) => text(n, `needsSimon[${i}]`, 300, { line: true })!),
      hunches: hunchesOf(input.hunches, principles, philosophy.blueprint),
    };
    if (body.needsSimon.length > 10) refuse("bad-review", "At most 10 needsSimon lines.");
    const json = JSON.stringify(body);
    if (json.length > MAX_BODY) throw new Refusal(413, "too-big", `A review is at most ${MAX_BODY.toLocaleString("en-US")} characters, and a good one is far shorter.`);
    const ref = subject.kind === "pr" ? `${subject.repo}#${subject.number}` : `${subject.repo}@${subject.range}`;
    this.#store.room("reviews");
    const who = by;
    const [row] = this.#sql(`INSERT INTO reviews (ref, blueprint, body, by, via, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`, ref, body.philosophy.blueprint, json, who, via, now, now);
    const review = reviewOf(row!);
    const h = review.hunches;
    this.#store.record("reviewed", review.philosophy.blueprint, 0, {
      review: review.id,
      ref,
      title: subject.title,
      by: who,
      summary: review.summary,
      hunches: h.length,
      problems: h.filter((x) => x.verdict === "problem").length,
      exceptions: h.filter((x) => x.verdict === "exception").length,
      needsSimon: review.needsSimon.length,
    }, now);
    return review;
  }

  /** The owner agrees or disagrees with one hunch's verdict (again: the new answer stands). */
  answer(id: number, o: { hunch: unknown; agree: unknown; note?: unknown; by: string }): { answer: Answer; complete: boolean } {
    const now = Date.now();
    const review = this.get(id) ?? fail404();
    const hunch = review.hunches.find((h) => h.id === o.hunch) ?? refuse("bad-hunch", "Name one of this review's hunches.");
    if (typeof o.agree !== "boolean") refuse("bad-answer", "agree is true or false.");
    const note = text(o.note, "A note", MAX_ANSWER_NOTE, { optional: true, line: true });
    this.#sql(
      `INSERT INTO review_answers (review, hunch, agree, note, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (review, hunch) DO UPDATE SET agree = excluded.agree, note = excluded.note, by = excluded.by, at = excluded.at`,
      id,
      hunch.id,
      o.agree ? 1 : 0,
      note ?? null,
      o.by,
      now,
    );
    this.#sql(`UPDATE reviews SET updated = ? WHERE id = ?`, now, id);
    const answers = this.answers(id).filter((a) => review.hunches.some((h) => h.id === a.hunch));
    const complete = answers.length === review.hunches.length;
    const answer: Answer = { hunch: hunch.id, agree: o.agree as boolean, ...(note && { note }), by: o.by, at: now };
    this.#store.record("answered", review.philosophy.blueprint, 0, {
      review: id,
      ref: review.ref,
      title: review.subject.title,
      hunch: hunch.id,
      principle: hunch.principle,
      verdict: hunch.verdict,
      agree: answer.agree,
      ...(note && { note }),
      complete,
      answered: answers.length,
      agreed: answers.filter((a) => a.agree).length,
      hunches: review.hunches.length,
      misses: this.misses(id).length,
    }, now);
    return { answer, complete };
  }

  /** A hunch the owner had that the review didn't: one line, and its principle if any. It counts against trust. */
  miss(id: number, o: { text: unknown; principle?: unknown; by: string }): Miss {
    const now = Date.now();
    const review = this.get(id) ?? fail404();
    const line = text(o.text, "The hunch", 300, { line: true })!;
    const principle = text(o.principle, "Its principle", 160, { optional: true, line: true })?.replace(/\.$/, "");
    if (this.misses(id).length >= MAX_MISSES) throw new Refusal(429, "too-many", `A review keeps at most ${MAX_MISSES} missed hunches.`);
    const n = Number(this.#sql(`SELECT coalesce(max(n), 0) AS n FROM (SELECT n FROM review_misses WHERE review = ? UNION ALL SELECT n FROM review_misses_taken WHERE review = ?)`, id, id)[0]?.n ?? 0) + 1;
    this.#sql(`INSERT INTO review_misses (review, n, text, principle, by, at) VALUES (?, ?, ?, ?, ?, ?)`, id, n, line, principle ?? null, o.by, now);
    this.#sql(`UPDATE reviews SET updated = ? WHERE id = ?`, now, id);
    const miss: Miss = { id: `m${n}`, text: line, ...(principle && { principle }), by: o.by, at: now };
    const answered = this.answers(id).filter((a) => review.hunches.some((h) => h.id === a.hunch)).length;
    this.#store.record("missed", review.philosophy.blueprint, 0, { review: id, ref: review.ref, title: review.subject.title, miss: miss.id, text: line, ...(principle && { principle }), complete: answered === review.hunches.length, answered, hunches: review.hunches.length }, now);
    return miss;
  }

  /** The owner takes a miss back (a slip, the wrong principle): it stops counting against trust, and the feed says so. */
  unmiss(id: number, miss: string, by: string): string {
    const now = Date.now();
    const review = this.get(id) ?? fail404();
    const [gone] = this.#sql(`DELETE FROM review_misses WHERE review = ? AND n = ? RETURNING n`, id, Number(miss.slice(1)));
    if (!gone) throw new Refusal(404, "not-found", "No such miss.");
    this.#sql(`INSERT INTO review_misses_taken (review, n) VALUES (?, ?)`, id, gone.n);
    this.#sql(`UPDATE reviews SET updated = ? WHERE id = ?`, now, id);
    this.#store.record("missed", review.philosophy.blueprint, 0, { review: id, ref: review.ref, title: review.subject.title, miss, removed: true, by }, now);
    return miss;
  }
}

const fail404 = (): never => {
  throw new Refusal(404, "not-found", "No such review.");
};

/**
 * The name trust counts a hunch under: its principle; an unwritten one's restsOn (a review from before the marker named
 * it as its principle); one filed with the bare marker and no name is UNNAMED.
 */
const nameOf = (h: Hunch) => h.restsOn ?? (principleKey(h.principle) === UNWRITTEN ? UNNAMED : h.principle);

function reviewOf(r: Record<string, unknown>): Review {
  const body = parse<Body>(r.body, { subject: { kind: "pr", repo: "", title: "", url: "" }, philosophy: { blueprint: String(r.blueprint), version: 0 }, summary: "", needsSimon: [], hunches: [] });
  return { id: Number(r.id), ref: String(r.ref), ...body, by: String(r.by), via: String(r.via), created: Number(r.created), updated: Number(r.updated) };
}

function missOf(r: Record<string, unknown>): Miss {
  return { id: `m${Number(r.n)}`, text: String(r.text), ...(r.principle != null && { principle: String(r.principle) }), by: String(r.by), at: Number(r.at) };
}
