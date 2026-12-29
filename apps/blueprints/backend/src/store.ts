// Blueprints' records, in the file's own SQLite: each blueprint as it is now, every version, its constraints, the
// changes agents make (and their conversation with the owner), and the change feed a host reads to tell its person.
//
// A blueprint is one Markdown text per system, written as how it is now and rewritten in place. Its first `# ` line is
// its title. It is one of two kinds, named when it is made:
//   philosophy  how the owner judges work. Only the owner changes it: an agent's change waits for him (a proposal).
//   spec        how a project is today. An agent's change applies at once (an edit); the owner reads it as a diff and
//               says it looks good, or sends it back with a comment to the agent that made it.
// A blueprint removed is one whose newest version is empty: it leaves the list, and its versions stay. Only the owner
// removes one (an agent proposes it), and only he restores one: a next version with its last text.
//
// A constraint is a record in a blueprint's constraints list, one hard rule in a line, never a line of its text. One
// exists only once the owner made it, or acknowledged an agent's proposal of it; only he changes or removes one. His
// words, his comments and the texts he acknowledges never make one.
//
// Facts agents keep about a blueprint, beside its text: the code it describes (`code`, what the gardener reads) and
// how often it is read (`reads`, which with how often that code changes sets how often the gardener looks).
//
// Every change is a row in `proposals`: the whole new text (a constraint's: its rule; a removal's: nothing), a
// one-line reason and who, written against a version. Each revision's text is kept (`revisions`), so a revision reads
// as a diff from the one the owner last looked at.
//   An edit       applied at once (status applied: it waits for the owner's look). He says it looks good
//                 (acknowledged), or comments, which returns it to its author, who revises it (applied again, as the
//                 next version) or replies (applied again).
//   A proposal    waits (pending). Only the owner, in person, decides (index.ts says who that is): acknowledge makes it
//                 the next version (merged onto a newer version when they don't touch the same lines), the constraint
//                 it names, or the removal; reject closes it; a comment returns it to its author, who revises it or
//                 replies (pending again) or withdraws it.
import { notDone } from "alto-ui/as-seen";
import { merge3 } from "./diff";

const KINDS = ["philosophy", "spec"] as const;
type Kind = (typeof KINDS)[number];
/** What a change is to: a blueprint's text (the blueprint's kind), or its constraints list. */
type Of = Kind | "constraint";
export const STATUSES = ["pending", "returned", "applied", "acknowledged", "rejected", "withdrawn"] as const;
export type Status = (typeof STATUSES)[number];

/** Technical caps, so a runaway agent can't fill the file. A blueprint is meant to be short; this is far past that. */
const MAX_TEXT = 100_000;
const MAX_REASON = 200;
const MAX_NOTE = 4_000;
const MAX_BY = 60;
const MAX_BLUEPRINTS = 500;
/** A constraint is one rule in a line. */
const MAX_RULE = 500;
const MAX_CONSTRAINTS = 50;
/** Open proposals (pending or returned) per blueprint. */
const MAX_OPEN = 20;
const MAX_GARDEN = 16_000;
const MAX_REPOS = 10;
const MAX_PATHS = 50;
/** The most rows of what writers add without the owner (changes, notes, reviews) a file keeps, far past real use: a writer in a loop would otherwise grow it to its quota, and then every member's writes fail. */
const MAX_ROWS = { proposals: 20_000, notes: 100_000, reviews: 20_000 };
/** Change feed rows kept (a host reads them within minutes). */
const KEEP_CHANGES = 2_000;
/** How far back a blueprint's reads count. */
const READS_DAYS = 7;
const DAY = 86_400_000;
export const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

interface Source {
  /** owner/name on GitHub. */
  repo: string;
  /** Paths in it: folders or files. */
  paths: string[];
}

/** One of a blueprint's constraints: a hard rule the owner made. */
export interface Constraint {
  id: number;
  blueprint: string;
  text: string;
  created: number;
  updated: number;
}

/** What the gardener keeps about its last look at a blueprint (its own words; the store only keeps them). */
type Garden = Record<string, unknown>;

export interface Blueprint {
  id: string;
  title: string;
  kind: Kind;
  /** The current version (1, 2, …). */
  version: number;
  /** Empty once it was removed. */
  text: string;
  /** The code it describes, as agents set it. */
  code: Source[];
  /** When its first version was made, and its last (ms). */
  created: number;
  updated: number;
  garden?: Garden;
}

export interface Note {
  id: number;
  /** owner: Simon, in person; agent: whoever made the change. */
  who: "owner" | "agent";
  by: string;
  kind: "edited" | "proposed" | "revised" | "comment" | "reply" | "acknowledged" | "rejected" | "withdrawn";
  text?: string;
  revision: number;
  at: number;
}

export interface Proposal {
  id: number;
  blueprint: string;
  /** What it changes: the blueprint's text (its kind; for a new one, the kind it is made as), or a constraint. */
  kind: Of;
  /** An edit: applied when it was made, and the owner's to look at. Otherwise a proposal that waits for him. */
  edit: boolean;
  /** A constraint's change: the constraint it changes or removes (none: a new one). */
  target?: number;
  /** The version it was written against; 0 for a new blueprint, and for a constraint. */
  base: number;
  /** The whole text; a constraint's rule; empty for a removal (of the blueprint, or of the constraint). */
  text: string;
  reason: string;
  by: string;
  /** How it came: through its host for an agent (host), an agent's CLI token (cli), MCP (mcp), or the page. */
  via: string;
  status: Status;
  /** 1, then one more each time its author revises it. */
  revision: number;
  created: number;
  updated: number;
  decided?: number;
  /** The version it made: an edit's newest, a proposal's once acknowledged. */
  version?: number;
  /** A constraint's change, acknowledged: the rule it changed or removed, as it was then (none from before this was kept). */
  was?: string;
}

export interface VersionMeta {
  version: number;
  title: string;
  /** When it was made (ms): an edit applied, a proposal acknowledged, a removal. */
  at: number;
  proposal?: number;
  by?: string;
  reason?: string;
  /** The version that removed the blueprint. */
  removed?: true;
}

export interface Change {
  seq: number;
  at: number;
  /**
   * A change's: applied (an edit), proposed, revised, returned, acknowledged (a proposal taken, or an edit the owner
   * said looks good), rejected, withdrawn, replied; the owner's own: constrained (a constraint he made, changed or
   * removed), removed and restored (a blueprint). A review's (reviews.ts): reviewed (an agent filed one), answered and
   * missed (the owner's; a miss he took back is missed with data.removed).
   */
  kind: "applied" | "proposed" | "revised" | "returned" | "acknowledged" | "rejected" | "withdrawn" | "replied" | "constrained" | "removed" | "restored" | "reviewed" | "answered" | "missed";
  /** The blueprint: a review's is the philosophy it was judged against. */
  blueprint: string;
  /** The change's number; 0 for a review's (its number is data.review) and the owner's own. */
  proposal: number;
  data: Record<string, unknown>;
}

/** A SQL call as a Durable Object's `ctx.storage.sql.exec(...).toArray()` makes it. */
export type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** A refusal with its HTTP status and a code a client can act on. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const refuse = (status: number, code: string, message: string): never => {
  throw new Refusal(status, code, message);
};

/** A text as kept: one newline style, no trailing space at line ends, one final newline. */
const tidy = (text: string) =>
  `${text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "")}\n`;

/** The first `# ` heading; a closing run of #s goes only after a space (`# Build C#` keeps its #). */
export const titleOf = (text: string): string | undefined => /^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m.exec(text)?.[1]?.trim() || undefined;

/** Why a new text for a blueprint that is there is refused where it names no version: with the text there is, or to be read. */
const noBase = (bp: Blueprint): string =>
  notDone({ what: bp.id, named: undefined, now: bp.version, by: "version", text: bp.text, why: `${bp.id} is there already, and this names no version it was written from (base).` });

/** A line that names itself a constraint (a list item too): how constraints were written before they were records. */
const CONSTRAINT_LINE = /^[ \t]*(?:[-*+][ \t]+)?Constraint:[ \t]+(.*)$/gm;

/** A blueprint's id from its title: lowercase words and dashes. */
const idOf = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Who an agent says it is: a short name on one line ("gardener", "nom"). */
export function byOf(v: unknown, fallback: string): string {
  const s = typeof v === "string" ? oneLine(v).replace(/[\p{Cc}\p{Cf}]/gu, "") : "";
  return (s || fallback).slice(0, MAX_BY);
}

function textOf(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) refuse(400, "empty", "Send the blueprint's whole text.");
  const text = tidy(v as string);
  if (text.length > MAX_TEXT) refuse(413, "too-big", `A blueprint is at most ${MAX_TEXT.toLocaleString("en-US")} characters, and it should be far shorter.`);
  if (new RegExp(CONSTRAINT_LINE.source, "m").test(text))
    refuse(400, "constraint-line", "A constraint is never a line of a blueprint's text: it is a record in the blueprint's constraints list, and only the owner makes one. Take the Constraint: line out, and propose the constraint on its own (propose_constraint, POST /constraints).");
  return text;
}

/** A constraint's rule: one line. */
function ruleOf(v: unknown): string {
  const rule = typeof v === "string" ? oneLine(v) : "";
  if (!rule) refuse(400, "empty", "Write the constraint: one rule, in a line.");
  if (rule.length > MAX_RULE) refuse(400, "too-long", `A constraint is one rule of at most ${MAX_RULE} characters.`);
  return rule;
}

function reasonOf(v: unknown): string {
  const reason = typeof v === "string" ? oneLine(v) : "";
  if (!reason) refuse(400, "no-reason", "Say why in one line (reason): the owner reads it next to the change.");
  if (reason.length > MAX_REASON) refuse(400, "bad-reason", `A reason is one line of at most ${MAX_REASON} characters.`);
  return reason;
}

function noteOf(v: unknown, what: string): string {
  const text = typeof v === "string" ? v.trim() : "";
  if (!text) refuse(400, "empty", `Write the ${what}.`);
  if (text.length > MAX_NOTE) refuse(400, "too-long", `A ${what} is at most ${MAX_NOTE} characters.`);
  return text;
}

export const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const PATH = /^[\w.@+*\-/]{1,300}$/;

/** The code a blueprint describes, as an agent sends it: repositories on GitHub and paths in each. */
function codeOf(v: unknown): Source[] {
  if (!Array.isArray(v) || v.length > MAX_REPOS) refuse(400, "bad-code", `code is a list of up to ${MAX_REPOS} { repo: "owner/name", paths: [...] } (an empty list unbinds it).`);
  return (v as unknown[]).map((s) => {
    const o = (s ?? {}) as { repo?: unknown; paths?: unknown };
    const repo = typeof o.repo === "string" ? o.repo.trim() : "";
    if (!REPO.test(repo)) refuse(400, "bad-code", `A repo is owner/name on GitHub ("assistant-ui/alto"), not "${String(o.repo).slice(0, 100)}".`);
    const paths = Array.isArray(o.paths) ? o.paths.map((p) => (typeof p === "string" ? p.trim().replace(/^\.?\//, "") : "")) : [];
    if (!paths.length || paths.length > MAX_PATHS || paths.some((p) => !PATH.test(p) || p.split("/").includes(".."))) refuse(400, "bad-code", `${repo}'s paths are 1 to ${MAX_PATHS} folders or files from its root (apps/harvest).`);
    return { repo, paths };
  });
}

const json = (v: unknown) => JSON.stringify(v);
export const parse = <T>(v: unknown, fallback: T): T => {
  try {
    return typeof v === "string" ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};

/** What waits for the owner: a proposal to decide, or an edit he hasn't looked at. */
const WAITING = `(status = 'pending' OR (edit = 1 AND status = 'applied'))`;

/** What a constraint's change reads as in a diff: its rule as a line of text. */
export const ruleText = (rule: string) => (rule ? `${rule}\n` : "");

export class Store {
  readonly #sql: Sql;
  readonly #told: (change: Change) => void;

  /** `told` hears each change as it is recorded (the MCP server's events, the page's live state). */
  constructor(sql: Sql, told: (change: Change) => void = () => {}) {
    this.#sql = sql;
    this.#told = told;
    sql(`CREATE TABLE IF NOT EXISTS blueprints (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      version INTEGER NOT NULL,
      text TEXT NOT NULL,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL,
      garden TEXT
    )`);
    sql(`CREATE TABLE IF NOT EXISTS versions (
      blueprint TEXT NOT NULL,
      version INTEGER NOT NULL,
      title TEXT NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL,
      proposal INTEGER,
      by TEXT,
      reason TEXT,
      PRIMARY KEY (blueprint, version)
    )`);
    sql(`CREATE TABLE IF NOT EXISTS proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blueprint TEXT NOT NULL,
      base INTEGER NOT NULL,
      text TEXT NOT NULL,
      reason TEXT NOT NULL,
      by TEXT NOT NULL,
      via TEXT NOT NULL,
      status TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL,
      decided INTEGER,
      version INTEGER
    )`);
    sql(`CREATE INDEX IF NOT EXISTS proposals_open ON proposals (status, blueprint)`);
    sql(`CREATE TABLE IF NOT EXISTS revisions (
      proposal INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      text TEXT NOT NULL,
      PRIMARY KEY (proposal, revision)
    )`);
    sql(`CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      proposal INTEGER NOT NULL,
      who TEXT NOT NULL,
      by TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT,
      revision INTEGER NOT NULL,
      at INTEGER NOT NULL
    )`);
    sql(`CREATE INDEX IF NOT EXISTS notes_by_proposal ON notes (proposal, id)`);
    sql(`CREATE TABLE IF NOT EXISTS constraints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blueprint TEXT NOT NULL,
      text TEXT NOT NULL,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL
    )`);
    sql(`CREATE TABLE IF NOT EXISTS changes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      blueprint TEXT NOT NULL,
      proposal INTEGER NOT NULL,
      data TEXT NOT NULL
    )`);
    sql(`CREATE TABLE IF NOT EXISTS reads (
      blueprint TEXT NOT NULL,
      day INTEGER NOT NULL,
      n INTEGER NOT NULL,
      PRIMARY KEY (blueprint, day)
    )`);
    this.#kinds();
    this.#records();
    // Files from before an acknowledged constraint change kept the rule it replaced.
    try {
      this.#sql(`SELECT was FROM proposals LIMIT 0`);
    } catch {
      this.#sql(`ALTER TABLE proposals ADD COLUMN was TEXT`);
    }
  }

  /**
   * Files from before kinds (Blueprints 0.0.3 and older) gain `kind` and `code`. Every change there was a proposal the
   * owner acknowledged, and a blueprint bound to code (a `Code:` line in its text) was a project's spec, so that one is
   * a spec and every other one a philosophy: nothing the owner didn't treat as a spec becomes editable. Its `Code:`
   * lines stay text until an agent edits them out and sets `code`.
   */
  #kinds() {
    try {
      this.#sql(`SELECT kind FROM blueprints LIMIT 0`);
      return;
    } catch {
      // A file from before kinds.
    }
    this.#sql(`ALTER TABLE blueprints ADD COLUMN kind TEXT NOT NULL DEFAULT 'spec'`);
    this.#sql(`ALTER TABLE blueprints ADD COLUMN code TEXT`);
    this.#sql(`ALTER TABLE proposals ADD COLUMN kind TEXT NOT NULL DEFAULT 'spec'`);
    const bound = (text: unknown) => /^Code:[ \t]/m.test(String(text));
    for (const r of this.#sql(`SELECT id, text FROM blueprints`)) if (!bound(r.text)) this.#sql(`UPDATE blueprints SET kind = 'philosophy' WHERE id = ?`, r.id);
    this.#sql(`UPDATE proposals SET kind = coalesce((SELECT kind FROM blueprints WHERE blueprints.id = proposals.blueprint), kind)`);
    for (const r of this.#sql(`SELECT id, text FROM proposals WHERE blueprint NOT IN (SELECT id FROM blueprints)`)) if (!bound(r.text)) this.#sql(`UPDATE proposals SET kind = 'philosophy' WHERE id = ?`, r.id);
  }

  /**
   * Files from before constraints were records (Blueprints 0.0.6 and older). A change gains `edit` (it was one when
   * its first note says so) and `target` (a constraint's change), and its revision's text is kept from now on. Each
   * `Constraint: <the rule> Source: <…>` line in a blueprint as it is now becomes a record in its constraints list (its
   * source goes: the owner made it, by acknowledging the text that brought it), and the line leaves the text in a new
   * version, an edit by Blueprints, which the owner reads like any edit.
   */
  #records() {
    try {
      this.#sql(`SELECT edit FROM proposals LIMIT 0`);
      return;
    } catch {
      // A file from before constraints were records.
    }
    this.#sql(`ALTER TABLE proposals ADD COLUMN edit INTEGER NOT NULL DEFAULT 0`);
    this.#sql(`ALTER TABLE proposals ADD COLUMN target INTEGER`);
    this.#sql(`UPDATE proposals SET edit = 1 WHERE id IN (SELECT proposal FROM notes WHERE kind = 'edited')`);
    this.#sql(`INSERT OR IGNORE INTO revisions (proposal, revision, text) SELECT id, revision, text FROM proposals`);
    const now = Date.now();
    for (const r of this.#sql(`SELECT id, kind, text FROM blueprints ORDER BY id`)) {
      const text = String(r.text);
      const lines = [...text.matchAll(CONSTRAINT_LINE)];
      if (!lines.length) continue;
      for (const m of lines) {
        const line = m[1]!.trim();
        const at = line.search(/\bSource:/);
        const rule = oneLine(at < 0 ? line : line.slice(0, at));
        if (rule) this.#sql(`INSERT INTO constraints (blueprint, text, created, updated) VALUES (?, ?, ?, ?)`, r.id, rule.slice(0, MAX_RULE), now, now);
      }
      const rest = tidy(text.replace(new RegExp(`${CONSTRAINT_LINE.source}\\n?`, "gm"), ""));
      const reason = lines.length === 1 ? "Its constraint is a record in its constraints list now, which only the owner changes" : "Its constraints are records in its constraints list now, which only the owner changes";
      const [row] = this.#sql(
        `INSERT INTO proposals (blueprint, kind, edit, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, 1, (SELECT version FROM blueprints WHERE id = ?), ?, ?, 'Blueprints', 'upgrade', 'applied', 1, ?, ?) RETURNING *`,
        r.id,
        r.kind,
        r.id,
        rest,
        reason,
        now,
        now,
      );
      const p = this.#apply(proposalOf(row!), rest, now);
      this.#revision(p, rest);
      this.#note(p.id, "agent", p.by, "edited", reason, 1, now);
      this.#change("applied", p, { title: titleOf(rest), version: p.version }, now);
    }
  }

  // Reads.

  /**
   * Every blueprint (but the removed ones), by title, with how many of its changes wait for Simon (`waiting`: a
   * proposal, or an edit he hasn't looked at) and how many went back to their author (`back`), its reads in the last
   * READS_DAYS days, and the gardener's record (its schedule reads both).
   */
  list(): (Omit<Blueprint, "text"> & { waiting: number; back: number; reads: number; summary: string })[] {
    const now = Date.now();
    const open = new Map<string, { waiting: number; back: number }>();
    for (const r of this.#sql(`SELECT blueprint, status = 'returned' AS back, count(*) AS n FROM proposals WHERE ${WAITING} OR status = 'returned' GROUP BY blueprint, back`)) {
      const o = open.get(String(r.blueprint)) ?? { waiting: 0, back: 0 };
      o[Number(r.back) ? "back" : "waiting"] = Number(r.n);
      open.set(String(r.blueprint), o);
    }
    const reads = new Map<string, number>();
    for (const r of this.#sql(`SELECT blueprint, sum(n) AS n FROM reads WHERE day > ? GROUP BY blueprint`, Math.floor(now / DAY) - READS_DAYS)) reads.set(String(r.blueprint), Number(r.n));
    return this.#sql(`SELECT * FROM blueprints WHERE text != '' ORDER BY title COLLATE NOCASE`).map((r) => {
      const { text, ...b } = blueprintOf(r);
      return { ...b, summary: summaryOf(text), reads: reads.get(b.id) ?? 0, ...(open.get(b.id) ?? { waiting: 0, back: 0 }) };
    });
  }

  /** The removed blueprints, newest removal first, for the list's quiet Removed group. */
  removed(): Pick<Blueprint, "id" | "title" | "kind" | "version" | "updated">[] {
    return this.#sql(`SELECT id, title, kind, version, updated FROM blueprints WHERE text = '' ORDER BY updated DESC`).map((r) => {
      const { id, title, kind, version, updated } = blueprintOf({ ...r, text: "" });
      return { id, title, kind, version, updated };
    });
  }

  get(id: string): Blueprint | undefined {
    const [r] = this.#sql(`SELECT * FROM blueprints WHERE id = ?`, id);
    return r && blueprintOf(r);
  }

  /** The owner or an editor (or their agent) read the blueprint as it is now (not an older version): a use, which the gardener's schedule counts. */
  read(id: string) {
    const now = Date.now();
    const day = Math.floor(now / DAY);
    this.#sql(`INSERT INTO reads (blueprint, day, n) VALUES (?, ?, 1) ON CONFLICT (blueprint, day) DO UPDATE SET n = n + 1`, id, day);
    this.#sql(`DELETE FROM reads WHERE blueprint = ? AND day <= ?`, id, day - READS_DAYS);
  }

  /** One version's text (0: none yet, the empty text a new blueprint is written against). */
  versionText(id: string, version: number): string | undefined {
    if (version === 0) return "";
    const [r] = this.#sql(`SELECT text FROM versions WHERE blueprint = ? AND version = ?`, id, version);
    return r ? String(r.text) : undefined;
  }

  history(id: string): VersionMeta[] {
    return this.#sql(`SELECT version, title, at, proposal, by, reason, text = '' AS removed FROM versions WHERE blueprint = ? ORDER BY version DESC`, id).map((r) => ({
      version: Number(r.version),
      title: String(r.title),
      at: Number(r.at),
      ...(r.proposal != null && { proposal: Number(r.proposal) }),
      ...(r.by != null && { by: String(r.by) }),
      ...(r.reason != null && { reason: String(r.reason) }),
      ...(Number(r.removed) === 1 && { removed: true as const }),
    }));
  }

  /** The constraints of every blueprint there is, or of one: by blueprint, oldest first. */
  constraints(blueprint?: string): Constraint[] {
    const live = `blueprint IN (SELECT id FROM blueprints WHERE text != '')`;
    return (blueprint ? this.#sql(`SELECT * FROM constraints WHERE blueprint = ? AND ${live} ORDER BY id`, blueprint) : this.#sql(`SELECT * FROM constraints WHERE ${live} ORDER BY blueprint, id`)).map(constraintOf);
  }

  constraint(id: number): Constraint | undefined {
    const [r] = this.#sql(`SELECT * FROM constraints WHERE id = ?`, id);
    return r && constraintOf(r);
  }

  proposal(id: number): Proposal | undefined {
    const [r] = this.#sql(`SELECT * FROM proposals WHERE id = ?`, id);
    return r && proposalOf(r);
  }

  /** A revision's text (its whole text, a constraint's rule, nothing for a removal). */
  revisionText(id: number, revision: number): string | undefined {
    const [r] = this.#sql(`SELECT text FROM revisions WHERE proposal = ? AND revision = ?`, id, revision);
    return r ? String(r.text) : undefined;
  }

  /** Newest first (by when it last moved); open ones (pending, returned) unless a status is named. */
  proposals({ status, blueprint, limit = 100 }: { status?: Status | "open" | "all"; blueprint?: string; limit?: number } = {}): Proposal[] {
    const where: string[] = [];
    const args: unknown[] = [];
    const s = status ?? "open";
    if (s === "open") where.push(`status IN ('pending', 'returned')`);
    else if (s !== "all") {
      where.push("status = ?");
      args.push(s);
    }
    if (blueprint) {
      where.push("blueprint = ?");
      args.push(blueprint);
    }
    return this.#sql(`SELECT * FROM proposals ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated DESC, id DESC LIMIT ?`, ...args, Math.max(1, Math.min(500, limit))).map(proposalOf);
  }

  /** What waits for Simon, oldest first, as he goes through it: proposals to decide, and edits he hasn't looked at. */
  waiting(limit = 200): Proposal[] {
    return this.#sql(`SELECT * FROM proposals WHERE ${WAITING} ORDER BY updated, id LIMIT ?`, Math.max(1, Math.min(500, limit))).map(proposalOf);
  }

  notes(proposal: number): Note[] {
    return this.#sql(`SELECT * FROM notes WHERE proposal = ? ORDER BY id`, proposal).map((r) => ({
      id: Number(r.id),
      who: r.who === "owner" ? "owner" : "agent",
      by: String(r.by),
      kind: String(r.kind) as Note["kind"],
      ...(r.text != null && { text: String(r.text) }),
      revision: Number(r.revision),
      at: Number(r.at),
    }));
  }

  /**
   * A proposal as it would land now: the text of the version it was written against, the text there is now, and what
   * acknowledging it would make (null: it can't be acknowledged as it is: it changes lines a newer version changed too,
   * its blueprint was removed, or the constraint it names is gone). A constraint's texts are its rule's.
   */
  landing(p: Proposal): { baseText: string; currentText: string; current: number; merged: string | null } {
    if (p.kind === "constraint") {
      const now = p.target === undefined ? undefined : this.constraint(p.target);
      const currentText = ruleText(now?.text ?? "");
      return { baseText: currentText, currentText, current: 0, merged: p.target !== undefined && !now ? null : ruleText(p.text) };
    }
    const bp = this.get(p.blueprint);
    const current = bp?.version ?? 0;
    const currentText = bp?.text ?? "";
    const baseText = this.versionText(p.blueprint, p.base) ?? "";
    if (bp && !bp.text) return { baseText, currentText, current, merged: null };
    const merged = !p.text ? "" : p.base === current ? p.text : merge3(baseText, currentText, p.text);
    return { baseText, currentText, current, merged };
  }

  changes(after = 0, limit = 100): { changes: Change[]; head: number } {
    const rows = this.#sql(`SELECT * FROM changes WHERE seq > ? ORDER BY seq LIMIT ?`, after, Math.max(1, Math.min(500, limit)));
    return { changes: rows.map(changeOf), head: this.head() };
  }

  /** The change feed's newest row: it moves with every change, which is how a page knows to read again. */
  head(): number {
    const [h] = this.#sql(`SELECT coalesce(max(seq), 0) AS head FROM changes`);
    return Number(h?.head ?? 0);
  }

  // Writes. Each is one synchronous turn, so it commits whole.

  /**
   * An agent's change: a whole text, a reason and who, written against `base`, the version it read: needed for
   * a blueprint that is there, or a line that somebody changed since would go unread (alto-ui/as-seen). A
   * spec's applies at once as its next version (merged onto a newer version when they don't touch the same lines); a
   * philosophy's waits for the owner as a proposal. A new blueprint names its kind.
   */
  edit(o: { blueprint?: unknown; kind?: unknown; text: unknown; reason: unknown; by: string; via: string; base?: unknown }): Proposal {
    const now = Date.now();
    const text = textOf(o.text);
    const reason = reasonOf(o.reason);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const id = typeof o.blueprint === "string" && o.blueprint.trim() ? o.blueprint.trim().toLowerCase() : idOf(title);
    if (!ID.test(id)) refuse(400, "bad-id", "A blueprint's id is lowercase letters, digits and dashes, up to 40 (harvest, alto-cloud).");
    const bp = this.get(id);
    // An id made from a new title that another blueprint has (long titles cut at 40, punctuation dropped): never an edit of it.
    if (bp && !(typeof o.blueprint === "string" && o.blueprint.trim()) && (titleOf(bp.text) ?? bp.title) !== title) refuse(409, "id-taken", `${id} is "${bp.title}", another blueprint. To edit it, name it (blueprint: ${id}); for a new one, give it an id of its own.`);
    if (bp && !bp.text) refuse(409, "removed", `${id} was removed in version ${bp.version}, and its versions stay in its history. Simon can restore it there; a new blueprint takes another id.`);
    if (o.kind !== undefined && o.kind !== null && !(KINDS as readonly unknown[]).includes(o.kind)) refuse(400, "bad-kind", `kind is ${KINDS.join(" or ")}.`);
    const kind = bp?.kind ?? (o.kind as Kind | undefined) ?? refuse(400, "no-kind", `${id} is a new blueprint: say its kind, philosophy (only the owner changes it) or spec (agents edit it).`);
    if (bp && o.kind != null && o.kind !== bp.kind) refuse(400, "bad-kind", `${id} is a ${bp.kind}; an edit doesn't change its kind.`);
    if (bp && (o.base === undefined || o.base === null)) refuse(409, "no-base", noBase(bp));
    const base = Number(o.base ?? 0);
    if (!bp && base !== 0) refuse(404, "not-found", `There is no blueprint ${id} yet: send it whole, with base 0.`);
    if (!Number.isSafeInteger(base) || base < 0 || base > (bp?.version ?? 0)) refuse(400, "bad-base", `base is the version of ${id} you wrote this from, as you read it with its text.`);
    if (!bp && this.#count() >= MAX_BLUEPRINTS) refuse(507, "full", `This file holds at most ${MAX_BLUEPRINTS} blueprints.`);
    if (this.versionText(id, base) === text) refuse(400, "no-change", `That is ${id} as it is${base ? ` in version ${base}` : ""}: nothing would change.`);
    if (kind === "spec") {
      const current = bp?.text ?? "";
      const merged = !bp || base === bp.version ? text : merge3(this.versionText(id, base) ?? "", current, text);
      if (merged === null) refuse(409, "conflict", `This was written against version ${base}, and a newer version changed the same lines. Read it again, then edit against the version you read.`);
      if (merged === current) refuse(400, "no-change", `${id} already says that: nothing would change.`);
      this.room("proposals");
      const [row] = this.#sql(
        `INSERT INTO proposals (blueprint, kind, edit, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'applied', 1, ?, ?) RETURNING *`,
        id,
        kind,
        bp?.version ?? 0,
        merged,
        reason,
        o.by,
        o.via,
        now,
        now,
      );
      const p = this.#apply(proposalOf(row!), merged as string, now);
      this.#revision(p, merged as string);
      this.#note(p.id, "agent", o.by, "edited", reason, 1, now);
      this.#change("applied", p, { title: titleOf(merged as string) ?? title, version: p.version }, now);
      return p;
    }
    return this.#propose({ blueprint: id, kind, base, text, reason, by: o.by, via: o.via }, { title }, now);
  }

  /**
   * Its author's new text, after the owner's comment (or, for a proposal, before he got to it). A proposal waits for
   * him again; a returned edit applies at once as the next version. A constraint's is its new rule.
   */
  revise(id: number, o: { text: unknown; reason: unknown; by: string; base?: unknown }): Proposal {
    const now = Date.now();
    const p = this.#openOne(id);
    const reason = reasonOf(o.reason);
    if (p.kind === "constraint") {
      const rule = ruleOf(o.text);
      if (rule === p.text) refuse(400, "no-change", "That is the proposal's rule already.");
      return this.#revised(p, { text: rule, reason, base: 0, by: o.by }, { title: this.get(p.blueprint)?.title ?? p.blueprint, constraint: p.target ?? null, rule }, now);
    }
    if (!p.text) refuse(409, "removal", "A removal has no text to revise: reply to the owner's comment, or withdraw it.");
    const text = textOf(o.text);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const bp = this.get(p.blueprint);
    const current = bp?.version ?? 0;
    if (p.edit) {
      if (o.base === undefined || o.base === null) refuse(409, "no-base", noBase(bp!));
      const base = Number(o.base);
      if (!Number.isSafeInteger(base) || base < 1 || base > current) refuse(400, "bad-base", `base is the version of ${p.blueprint} you wrote this from, as you read it with its text.`);
      const merged = base === current ? text : merge3(this.versionText(p.blueprint, base) ?? "", bp!.text, text);
      if (merged === null) refuse(409, "conflict", `This was written against version ${base}, and a newer version changed the same lines. Read it again, then revise against the version you read.`);
      if (merged === bp!.text) refuse(400, "no-change", `${p.blueprint} already says that. If nothing should change, reply to the owner's comment instead.`);
      const [row] = this.#sql(`UPDATE proposals SET text = ?, reason = ?, base = ?, status = 'applied', revision = revision + 1, updated = ? WHERE id = ? RETURNING *`, merged, reason, current, now, id);
      const next = this.#apply(proposalOf(row!), merged as string, now);
      this.#revision(next, merged as string);
      this.#note(id, "agent", o.by, "revised", reason, next.revision, now);
      this.#change("applied", next, { title: titleOf(merged as string) ?? title, version: next.version }, now);
      return next;
    }
    const base = o.base === undefined || o.base === null ? p.base : Number(o.base);
    if (!Number.isSafeInteger(base) || base < 0 || base > current) refuse(400, "bad-base", `base is the version of ${p.blueprint} you wrote this from, as you read it with its text.`);
    if (base === p.base && text === p.text) refuse(400, "no-change", "That is the proposal's text already.");
    return this.#revised(p, { text, reason, base, by: o.by }, { title }, now);
  }

  /** Its author answers in words; its text stays. A returned change is answered: pending again, or applied again. */
  reply(id: number, o: { text: unknown; by: string }): Note {
    const now = Date.now();
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such change.");
    if (p.status !== "pending" && p.status !== "returned" && p.status !== "applied") refuse(409, "closed", `This proposal is ${p.status}.`);
    const text = noteOf(o.text, "reply");
    this.room("notes");
    const note = this.#note(id, "agent", o.by, "reply", text, p.revision, now);
    const status = p.status === "returned" ? (p.edit ? "applied" : "pending") : p.status;
    const [row] = this.#sql(`UPDATE proposals SET status = ?, updated = ? WHERE id = ? RETURNING *`, status, now, id);
    this.#change("replied", proposalOf(row!), { text }, now);
    return note;
  }

  /** Its author takes back a proposal that waits (an edit is applied already: they edit again instead). */
  withdraw(id: number, by: string): Proposal {
    const now = Date.now();
    // A repeat by the one who withdrew it (an answer lost on the way, say) answers as the first did: MCP's withdraw is idempotent.
    const was = this.proposal(id);
    if (was?.status === "withdrawn" && this.notes(id).filter((n) => n.kind === "withdrawn").at(-1)?.by === by) return was;
    const p = this.#openOne(id);
    if (p.edit) refuse(409, "applied", "This edit is applied already: revise it, or reply to the owner's comment.");
    const [row] = this.#sql(`UPDATE proposals SET status = 'withdrawn', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = proposalOf(row!);
    this.#note(id, "agent", by, "withdrawn", undefined, done.revision, now);
    this.#change("withdrawn", done, {}, now);
    return done;
  }

  /**
   * Simon acknowledges revision `revision` (the one he read). An edit: it looks good, and leaves what waits for him. A
   * proposal: it takes effect, as the blueprint's next version (merged onto the one there is now, unless they changed
   * the same lines), as the constraint it names, or as the blueprint's removal.
   */
  acknowledge(id: number, revision: unknown, by: string, seen: { current?: unknown; rule?: unknown } = {}): { proposal: Proposal; version?: number; constraint?: Constraint } {
    const now = Date.now();
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such proposal.");
    if (p.edit) {
      if (p.status !== "applied") refuse(409, "not-waiting", p.status === "returned" ? "This edit went back to its author with your comment: it waits for their answer." : `This edit is ${p.status === "acknowledged" ? "looked at already" : p.status}.`);
      this.#sameRevision(p, revision);
      const [row] = this.#sql(`UPDATE proposals SET status = 'acknowledged', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
      const done = proposalOf(row!);
      this.#note(id, "owner", by, "acknowledged", undefined, p.revision, now);
      this.#change("acknowledged", done, { title: titleOf(done.text) ?? this.get(p.blueprint)?.title, version: done.version, edit: true }, now);
      return { proposal: done, version: done.version };
    }
    if (p.status !== "pending") refuse(409, "not-pending", p.status === "returned" ? "This one went back to its author: it waits for their answer." : `This proposal is ${p.status} already.`);
    this.#sameRevision(p, revision);
    const { merged, current, currentText } = this.landing(p);
    // Read landing on another version (or rule) than there is now: what he saw isn't what it would do.
    const moved = p.kind === "constraint" ? typeof seen.rule === "string" && seen.rule !== currentText : seen.current !== undefined && seen.current !== null && Number(seen.current) !== current;
    if (moved) refuse(409, "moved", p.kind === "constraint" ? "That constraint changed since you read it. Read it again." : `${p.blueprint} is at version ${current} now, newer than the one you read this against: read it again.`);
    if (merged === null)
      refuse(
        409,
        "conflict",
        p.kind === "constraint" ? "The constraint it changes is gone: reject it, or comment to send it back." : !this.get(p.blueprint)?.text && this.get(p.blueprint) ? `${p.blueprint} was removed: reject this one.` : `This was written against version ${p.base}, and version ${current} changed the same lines. Comment to send it back for a rewrite.`,
      );
    const [row] = this.#sql(`UPDATE proposals SET status = 'acknowledged', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    let done = proposalOf(row!);
    this.#note(id, "owner", by, "acknowledged", undefined, p.revision, now);
    if (p.kind === "constraint") {
      // The rule it replaces, kept with it: its diff says what changed after the rule is gone.
      if (p.target !== undefined) done = proposalOf(this.#sql(`UPDATE proposals SET was = ? WHERE id = ? RETURNING *`, this.constraint(p.target)?.text ?? "", id)[0]!);
      const constraint = this.#constrain(p.blueprint, p.target, p.text, now);
      this.#change("acknowledged", done, { title: this.get(p.blueprint)?.title, constraint: constraint?.id ?? p.target, rule: p.text }, now);
      return { proposal: done, ...(constraint && { constraint }) };
    }
    const title = this.get(p.blueprint)?.title;
    done = this.#apply(done, merged as string, now);
    if (!merged) this.#closeOpen(p.blueprint, by, now, id);
    this.#change("acknowledged", done, { title: titleOf(merged as string) ?? title, version: done.version, ...(!merged && { removed: true }) }, now);
    return { proposal: done, version: done.version! };
  }

  /** Simon closes a proposal without taking it; a note says why, if he gave one. */
  reject(id: number, o: { revision?: unknown; note?: unknown; by: string }): Proposal {
    const now = Date.now();
    const p = this.#openOne(id);
    if (p.edit) refuse(409, "applied", "This edit is applied already: comment to send it back to its author.");
    if (o.revision !== undefined) this.#sameRevision(p, o.revision);
    const note = typeof o.note === "string" && o.note.trim() ? noteOf(o.note, "note") : undefined;
    const [row] = this.#sql(`UPDATE proposals SET status = 'rejected', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", o.by, "rejected", note, p.revision, now);
    this.#change("rejected", done, { ...(note && { comment: note }) }, now);
    return done;
  }

  /** Simon's comment on a proposal or an edit: it goes back to whoever made it, to answer. */
  comment(id: number, o: { revision?: unknown; text: unknown; by: string }): Proposal {
    const now = Date.now();
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such change.");
    if (p.status !== "pending" && p.status !== "returned" && p.status !== "applied") refuse(409, "closed", `This proposal is ${p.status}.`);
    if (o.revision !== undefined) this.#sameRevision(p, o.revision);
    const text = noteOf(o.text, "comment");
    const [row] = this.#sql(`UPDATE proposals SET status = 'returned', updated = ? WHERE id = ? RETURNING *`, now, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", o.by, "comment", text, p.revision, now);
    this.#change("returned", done, { comment: text, ...(done.version !== undefined && { version: done.version }) }, now);
    return done;
  }

  /**
   * A constraint made, changed or removed (`remove`). The owner in person (`owner`): it takes effect at once. An agent:
   * a proposal that waits for him, with a reason.
   */
  constrain(o: { blueprint: unknown; id?: unknown; text?: unknown; remove?: unknown; was?: unknown; reason?: unknown; by: string; via: string; owner: boolean }): { proposal?: Proposal; constraint?: Constraint } {
    const now = Date.now();
    const blueprint = typeof o.blueprint === "string" ? o.blueprint.trim() : "";
    const bp = (ID.test(blueprint) && this.get(blueprint)) || undefined;
    if (!bp?.text) refuse(404, "not-found", `No blueprint ${blueprint.slice(0, 40)}.`);
    const target = o.id === undefined || o.id === null ? undefined : Number(o.id);
    const existing = target === undefined ? undefined : this.constraint(target);
    if (target !== undefined && existing?.blueprint !== blueprint) refuse(404, "no-constraint", `${blueprint} has no constraint ${String(o.id).slice(0, 20)}.`);
    // `was`: the rule as its changer read it; changed since (another window, an agent's proposal taken), refused.
    if (typeof o.was === "string" && existing && existing.text !== o.was) refuse(409, "changed", `The constraint changed while you had it open. It reads now: ${existing.text}`);
    const remove = o.remove === true;
    if (remove && target === undefined) refuse(400, "no-constraint", "Name the constraint to remove (id).");
    const text = remove ? "" : ruleOf(o.text);
    if (existing && text === existing.text) refuse(400, "no-change", "That is the constraint as it is.");
    if (target === undefined && this.constraints(blueprint).length >= MAX_CONSTRAINTS) refuse(507, "full", `A blueprint has at most ${MAX_CONSTRAINTS} constraints.`);
    if (o.owner) {
      const constraint = this.#constrain(blueprint, target, text, now);
      this.record("constrained", blueprint, 0, { constraint: constraint?.id ?? target, rule: text, ...(remove && { removed: true }) }, now);
      return constraint ? { constraint } : {};
    }
    const reason = reasonOf(o.reason);
    const [same] = this.#sql(`SELECT id FROM proposals WHERE blueprint = ? AND kind = 'constraint' AND status IN ('pending', 'returned') AND target IS ? AND text = ?`, blueprint, target ?? null, text);
    if (same) refuse(409, "duplicate", `#${same.id} proposes that already: it waits for the owner.`);
    return { proposal: this.#propose({ blueprint, kind: "constraint", target, base: 0, text, reason, by: o.by, via: o.via }, { title: bp!.title, constraint: target ?? null, rule: text }, now) };
  }

  /**
   * A blueprint removed: its newest version is empty, it leaves the list, and its versions stay. The owner in person
   * (`owner`): at once, and what was still open on it closes. An agent: a proposal that waits for him, with a reason.
   */
  remove(id: string, o: { version?: unknown; reason?: unknown; by: string; via: string; owner: boolean }): { proposal?: Proposal; version?: number } {
    const now = Date.now();
    const bp = this.get(id) ?? refuse(404, "not-found", `No blueprint ${id}.`);
    if (!bp.text) refuse(409, "removed", `${id} was removed already, in version ${bp.version}.`);
    // `version`: the one its remover read; a newer one came in since, refused, so it's looked at first.
    if (o.version !== undefined && o.version !== null && Number(o.version) !== bp.version) refuse(409, "changed", `Version ${bp.version} came in while you had this open: look at it first.`);
    if (o.owner) {
      const reason = typeof o.reason === "string" && o.reason.trim() ? reasonOf(o.reason) : "Removed";
      const version = this.#version(id, bp.kind, "", { by: o.by, reason }, now);
      this.#closeOpen(id, o.by, now);
      this.record("removed", id, 0, { title: bp.title, version, by: o.by }, now);
      return { version };
    }
    const reason = reasonOf(o.reason);
    const [same] = this.#sql(`SELECT id FROM proposals WHERE blueprint = ? AND kind != 'constraint' AND status IN ('pending', 'returned') AND text = ''`, id);
    if (same) refuse(409, "duplicate", `#${same.id} proposes removing it already: it waits for the owner.`);
    return { proposal: this.#propose({ blueprint: id, kind: bp.kind, base: bp.version, text: "", reason, by: o.by, via: o.via }, { title: bp.title, removal: true }, now) };
  }

  /** The owner in person brings a removed blueprint back: its last text as its next version, its constraints with it. */
  restore(id: string, by: string): { version: number } {
    const now = Date.now();
    const bp = this.get(id) ?? refuse(404, "not-found", `No blueprint ${id}.`);
    if (bp.text) refuse(409, "not-removed", `${id} isn't removed.`);
    const last = this.#sql(`SELECT version, text FROM versions WHERE blueprint = ? AND text != '' ORDER BY version DESC LIMIT 1`, id)[0] ?? refuse(409, "no-text", `${id} has no version to restore.`);
    const from = Number(last.version);
    const version = this.#version(id, bp.kind, String(last.text), { by, reason: `Restored version ${from}` }, now);
    this.record("restored", id, 0, { title: bp.title, version, from, by }, now);
    return { version };
  }

  /** The code a blueprint describes, as an agent sets it (an empty list unbinds it). */
  setCode(id: string, code: unknown): Source[] {
    if (!this.get(id)) refuse(404, "not-found", `No blueprint ${id}.`);
    const list = codeOf(code);
    this.#sql(`UPDATE blueprints SET code = ? WHERE id = ?`, list.length ? json(list) : null, id);
    return list;
  }

  /** The gardener's own record of its last look (what it read, when): kept as given, never part of the text. */
  setGarden(id: string, garden: unknown): Garden {
    if (!this.get(id)) refuse(404, "not-found", `No blueprint ${id}.`);
    if (!garden || typeof garden !== "object" || Array.isArray(garden)) refuse(400, "bad-garden", "garden is an object.");
    const text = json(garden);
    if (text.length > MAX_GARDEN) refuse(413, "too-big", `The gardener's record is at most ${MAX_GARDEN} characters.`);
    this.#sql(`UPDATE blueprints SET garden = ? WHERE id = ?`, text, id);
    return garden as Garden;
  }

  #count = () => Number(this.#sql(`SELECT count(*) AS n FROM blueprints`)[0]?.n ?? 0);

  /** Refuses a writer's next row of `table` once the file keeps MAX_ROWS of them. */
  room(table: keyof typeof MAX_ROWS) {
    const max = MAX_ROWS[table];
    if (Number(this.#sql(`SELECT count(*) AS n FROM ${table}`)[0]?.n ?? 0) >= max) refuse(507, "full", `This file keeps at most ${max.toLocaleString("en-US")} ${table}.`);
  }
  #open = (id: string) => Number(this.#sql(`SELECT count(*) AS n FROM proposals WHERE blueprint = ? AND status IN ('pending', 'returned')`, id)[0]?.n ?? 0);

  /** A proposal that waits for the owner: its first revision, note and change. */
  #propose(o: { blueprint: string; kind: Of; target?: number; base: number; text: string; reason: string; by: string; via: string }, extra: Record<string, unknown>, now: number): Proposal {
    if (this.#open(o.blueprint) >= MAX_OPEN) refuse(429, "too-many", `${o.blueprint} has ${MAX_OPEN} open proposals already: let the owner get through them, or revise one.`);
    if (o.kind !== "constraint" && o.text) {
      const [same] = this.#sql(`SELECT id FROM proposals WHERE blueprint = ? AND status IN ('pending', 'returned') AND text = ?`, o.blueprint, o.text);
      if (same) refuse(409, "duplicate", `#${same.id} proposes that text already: it waits for the owner.`);
    }
    this.room("proposals");
    const [row] = this.#sql(
      `INSERT INTO proposals (blueprint, kind, edit, target, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?) RETURNING *`,
      o.blueprint,
      o.kind,
      o.target ?? null,
      o.base,
      o.text,
      o.reason,
      o.by,
      o.via,
      now,
      now,
    );
    const p = proposalOf(row!);
    this.#revision(p, o.text);
    this.#note(p.id, "agent", o.by, "proposed", o.reason, 1, now);
    this.#change("proposed", p, extra, now);
    return p;
  }

  /** A proposal's next revision: it waits for the owner again. */
  #revised(p: Proposal, o: { text: string; reason: string; base: number; by: string }, extra: Record<string, unknown>, now: number): Proposal {
    const [row] = this.#sql(`UPDATE proposals SET text = ?, reason = ?, base = ?, status = 'pending', revision = revision + 1, updated = ? WHERE id = ? RETURNING *`, o.text, o.reason, o.base, now, p.id);
    const next = proposalOf(row!);
    this.#revision(next, o.text);
    this.#note(p.id, "agent", o.by, "revised", o.reason, next.revision, now);
    this.#change("revised", next, extra, now);
    return next;
  }

  #revision(p: Proposal, text: string) {
    this.#sql(`INSERT OR REPLACE INTO revisions (proposal, revision, text) VALUES (?, ?, ?)`, p.id, p.revision, text);
  }

  /** `text` as the blueprint's next version (or its first; "" removes it). Its number. */
  #version(id: string, kind: Kind, text: string, made: { proposal?: number; by: string; reason: string }, now: number): number {
    const bp = this.get(id);
    const title = titleOf(text) ?? bp?.title ?? refuse(409, "no-title", 'The text would have no title (a "# " line).');
    const version = (bp?.version ?? 0) + 1;
    if (!bp) this.#sql(`INSERT INTO blueprints (id, title, kind, version, text, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, title, kind, version, text, now, now);
    else this.#sql(`UPDATE blueprints SET title = ?, version = ?, text = ?, updated = ? WHERE id = ?`, title, version, text, now, id);
    this.#sql(`INSERT INTO versions (blueprint, version, title, text, at, proposal, by, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, version, title, text, now, made.proposal ?? null, made.by, made.reason);
    return version;
  }

  /** `text` as the blueprint's next version, made by `p`; `p` as it is after. */
  #apply(p: Proposal, text: string, now: number): Proposal {
    const version = this.#version(p.blueprint, p.kind === "constraint" ? "spec" : p.kind, text, { proposal: p.id, by: p.by, reason: p.reason }, now);
    const [row] = this.#sql(`UPDATE proposals SET version = ? WHERE id = ? RETURNING *`, version, p.id);
    return proposalOf(row!);
  }

  /** A constraint made (no `target`), changed, or removed (an empty `text`): what it is after, if it still is. */
  #constrain(blueprint: string, target: number | undefined, text: string, now: number): Constraint | undefined {
    if (target === undefined) {
      const [r] = this.#sql(`INSERT INTO constraints (blueprint, text, created, updated) VALUES (?, ?, ?, ?) RETURNING *`, blueprint, text, now, now);
      return constraintOf(r!);
    }
    if (!text) {
      this.#sql(`DELETE FROM constraints WHERE id = ?`, target);
      return undefined;
    }
    const [r] = this.#sql(`UPDATE constraints SET text = ?, updated = ? WHERE id = ? RETURNING *`, text, now, target);
    return constraintOf(r!);
  }

  /** What was still open on a blueprint that is removed now (but `except`) closes with it: rejected, saying why. */
  #closeOpen(id: string, by: string, now: number, except = 0) {
    for (const r of this.#sql(`SELECT * FROM proposals WHERE blueprint = ? AND id != ? AND (status IN ('pending', 'returned') OR (edit = 1 AND status = 'applied'))`, id, except)) {
      const p = proposalOf(r);
      const [row] = this.#sql(`UPDATE proposals SET status = 'rejected', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, p.id);
      const note = "The blueprint was removed.";
      this.#note(p.id, "owner", by, "rejected", note, p.revision, now);
      this.#change("rejected", proposalOf(row!), { comment: note }, now);
    }
  }

  #openOne(id: number): Proposal {
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such change.");
    if (p.status !== "pending" && p.status !== "returned") refuse(409, "closed", p.status === "applied" ? "This edit is applied: edit the blueprint again." : `This proposal is ${p.status}.`);
    return p;
  }

  #sameRevision(p: Proposal, revision: unknown) {
    if (revision === undefined || revision === null) refuse(400, "no-revision", "Say which revision you read (revision).");
    if (Number(revision) !== p.revision) refuse(409, "revised", `It was revised while you read it (now revision ${p.revision}). Read it again.`);
  }

  #note(proposal: number, who: Note["who"], by: string, kind: Note["kind"], text: string | undefined, revision: number, at: number): Note {
    const [r] = this.#sql(`INSERT INTO notes (proposal, who, by, kind, text, revision, at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`, proposal, who, by, kind, text ?? null, revision, at);
    return { id: Number(r!.id), who, by, kind, ...(text !== undefined && { text }), revision, at };
  }

  #change(kind: Change["kind"], p: Proposal, extra: Record<string, unknown>, at: number) {
    this.record(kind, p.blueprint, p.id, { reason: p.reason, by: p.by, status: p.status, revision: p.revision, base: p.base, of: p.kind, ...(p.edit && { edit: true }), ...extra }, at);
  }

  /** One row on the change feed, told at once. */
  record(kind: Change["kind"], blueprint: string, proposal: number, data: Record<string, unknown>, at = Date.now()) {
    const [r] = this.#sql(`INSERT INTO changes (at, kind, blueprint, proposal, data) VALUES (?, ?, ?, ?, ?) RETURNING seq`, at, kind, blueprint, proposal, json(data));
    const seq = Number(r!.seq);
    if (seq % 100 === 0) this.#sql(`DELETE FROM changes WHERE seq <= ?`, seq - KEEP_CHANGES);
    try {
      this.#told({ seq, at, kind, blueprint, proposal, data });
    } catch (e) {
      console.error("blueprints: telling of a change failed", e);
    }
  }
}

/** The revision the owner last looked at, from a change's notes: the one he acknowledged or commented on (0: none). */
export const seenOf = (notes: Note[]) => Math.max(0, ...notes.filter((n) => n.who === "owner").map((n) => n.revision));

/** What the list shows under each blueprint, on one line: its Goal, else the first paragraph after the title. */
function summaryOf(text: string): string {
  const goal = /^Goal:[ \t]+(.+)$/m.exec(text)?.[1];
  if (goal) return clip(oneLine(goal.replace(/[`*_]/g, "")));
  for (const block of text.split(/\n\s*\n/)) {
    const b = block.trim();
    if (!b || b.startsWith("#") || b.startsWith("```")) continue;
    if (b.split("\n").every((l) => /^[A-Z][\w /-]{0,30}:\s/.test(l))) continue;
    return clip(oneLine(b.replace(/^[-*+]\s+/gm, "").replace(/[`*_]/g, "")));
  }
  return "";
}

const clip = (line: string) => (line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line);

function blueprintOf(r: Record<string, unknown>): Blueprint {
  const garden = parse<Garden | undefined>(r.garden, undefined);
  return {
    id: String(r.id),
    title: String(r.title),
    kind: r.kind === "philosophy" ? "philosophy" : "spec",
    version: Number(r.version),
    text: String(r.text),
    code: parse<Source[]>(r.code, []),
    created: Number(r.created),
    updated: Number(r.updated),
    ...(garden && { garden }),
  };
}

function constraintOf(r: Record<string, unknown>): Constraint {
  return { id: Number(r.id), blueprint: String(r.blueprint), text: String(r.text), created: Number(r.created), updated: Number(r.updated) };
}

function proposalOf(r: Record<string, unknown>): Proposal {
  return {
    id: Number(r.id),
    blueprint: String(r.blueprint),
    kind: r.kind === "philosophy" || r.kind === "constraint" ? r.kind : "spec",
    edit: Number(r.edit ?? 0) === 1,
    ...(r.target != null && { target: Number(r.target) }),
    base: Number(r.base),
    text: String(r.text),
    reason: String(r.reason),
    by: String(r.by),
    via: String(r.via),
    status: (STATUSES as readonly string[]).includes(String(r.status)) ? (r.status as Status) : "pending",
    revision: Number(r.revision),
    created: Number(r.created),
    updated: Number(r.updated),
    ...(r.decided != null && { decided: Number(r.decided) }),
    ...(r.version != null && { version: Number(r.version) }),
    ...(r.was != null && { was: String(r.was) }),
  };
}

function changeOf(r: Record<string, unknown>): Change {
  return { seq: Number(r.seq), at: Number(r.at), kind: String(r.kind) as Change["kind"], blueprint: String(r.blueprint), proposal: Number(r.proposal), data: parse(r.data, {}) };
}
