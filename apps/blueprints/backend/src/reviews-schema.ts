// Hunch review data shapes, MCP filing JSON Schema, SQLite tables, and row mappers.
import { parse, type Sql } from "./schema";

export const VERDICTS = ["fine", "problem", "exception"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const STATES = ["open", "merged", "closed", "landed"] as const;

/** A hunch's principle when no line of the philosophy covers it. */
export const UNWRITTEN = "not in the philosophy";

/** Technical caps shared by the filing JSON Schema and review validator. A good review is far shorter. */
export const MAX_HUNCHES = 20;
export const MAX_EVIDENCE = 12;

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
  /** Its restsOn is on no security list: the Blueprints gardener classifies it, security or not. */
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

export interface Subject {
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

export type Body = Pick<Review, "subject" | "philosophy" | "summary" | "needsSimon" | "hunches">;

/** A review as file() takes it, as JSON Schema: MCP's file_review parameters. file() checks the rest. */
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
    additionalProperties: false,
  },
  philosophy: {
    type: "object",
    description: "The philosophy blueprint it was judged against: the version read, or the pending proposal (and its revision).",
    properties: { blueprint: { type: "string" }, version: { type: "integer" }, proposal: { type: "integer" }, revision: { type: "integer" } },
    required: ["blueprint"],
    additionalProperties: false,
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
        unwritten: { type: "boolean", description: "As read_review gives it. Not used: principle says it." },
        restsOn: { type: "string", description: `Only with "${UNWRITTEN}": the principle it rests on, in a few words (Correctness).` },
        newName: { type: "boolean", description: "As read_review gives it. Not used: restsOn says it." },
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
            additionalProperties: false,
          },
        },
      },
      required: ["id", "principle", "hunch", "verdict", "why"],
      additionalProperties: false,
    },
  },
} as const;

/** Creates the hunch review tables and indexes if absent. */
export function initReviewsSchema(sql: Sql) {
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

export function reviewOf(r: Record<string, unknown>): Review {
  const body = parse<Body>(r.body, { subject: { kind: "pr", repo: "", title: "", url: "" }, philosophy: { blueprint: String(r.blueprint), version: 0 }, summary: "", needsSimon: [], hunches: [] });
  return { id: Number(r.id), ref: String(r.ref), ...body, by: String(r.by), via: String(r.via), created: Number(r.created), updated: Number(r.updated) };
}

export function answerOf(r: Record<string, unknown>): Answer {
  return {
    hunch: String(r.hunch),
    agree: Number(r.agree) === 1,
    ...(r.note != null && { note: String(r.note) }),
    by: String(r.by),
    at: Number(r.at),
  };
}

export function missOf(r: Record<string, unknown>): Miss {
  return { id: `m${Number(r.n)}`, text: String(r.text), ...(r.principle != null && { principle: String(r.principle) }), by: String(r.by), at: Number(r.at) };
}
