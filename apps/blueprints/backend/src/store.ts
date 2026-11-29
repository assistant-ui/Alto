// Blueprints' records, in the file's own SQLite: each blueprint as it is now, every version, the changes agents make
// (and their conversation with the owner), and the change feed a host reads to tell its person.
//
// A blueprint is one Markdown text per system, written as how it is now and rewritten in place. Its first `# ` line is
// its title. It is one of two kinds, named when it is made:
//   philosophy  how the owner judges work. Only the owner changes it: an agent's change waits for him (a proposal).
//   spec        how a project is today. An agent's change applies at once (an edit); the owner reads it as a diff and
//               may comment, which sends it back to the agent that made it.
// A constraint is the one hard rule a spec holds: a line `Constraint: <the rule> Source: <where it comes from>`. A
// change that adds, removes or rewrites one waits for the owner like a philosophy's.
//
// Facts agents keep about a blueprint, beside its text: the code it describes (`code`, what the gardener reads) and
// how often it is read (`reads`, which with how often that code changes sets how often the gardener looks).
//
// Every change is a row in `proposals`: the whole new text, a one-line reason and who, written against a version.
//   An edit       applied at once (status applied, the version it made). A comment returns it; its author revises it
//                 (applied again, as the next version) or replies (applied again).
//   A proposal    waits (pending). Only the owner, in person, decides (index.ts says who that is): acknowledge makes it
//                 the next version (merged onto a newer version when they don't touch the same lines), reject closes
//                 it, a comment returns it to its author, who revises it or replies (pending again) or withdraws it.
import { merge3 } from "./diff";

export const KINDS = ["philosophy", "spec"] as const;
export type Kind = (typeof KINDS)[number];
export const STATUSES = ["pending", "returned", "applied", "acknowledged", "rejected", "withdrawn"] as const;
export type Status = (typeof STATUSES)[number];

/** Technical caps, so a runaway agent can't fill the file. A blueprint is meant to be short; this is far past that. */
export const MAX_TEXT = 100_000;
export const MAX_REASON = 200;
export const MAX_NOTE = 4_000;
export const MAX_BY = 60;
export const MAX_BLUEPRINTS = 500;
/** Open proposals (pending or returned) per blueprint. */
export const MAX_OPEN = 20;
const MAX_GARDEN = 16_000;
const MAX_REPOS = 10;
const MAX_PATHS = 50;
/** Change feed rows kept (a host reads them within minutes). */
const KEEP_CHANGES = 2_000;
/** How far back a blueprint's reads count. */
export const READS_DAYS = 7;
const DAY = 86_400_000;
export const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface Source {
  /** owner/name on GitHub. */
  repo: string;
  /** Paths in it: folders or files. */
  paths: string[];
}

export interface Constraint {
  rule: string;
  source: string;
}

/** What the gardener keeps about its last look at a blueprint (its own words; the store only keeps them). */
export type Garden = Record<string, unknown>;

export interface Blueprint {
  id: string;
  title: string;
  kind: Kind;
  /** The current version (1, 2, …). */
  version: number;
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
  /** The blueprint's kind (for a new one, the kind it is made as). */
  kind: Kind;
  /** The version it was written against; 0 for a new blueprint. */
  base: number;
  /** The whole text. */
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
}

export interface VersionMeta {
  version: number;
  title: string;
  /** When it was made (ms): an edit applied, a proposal acknowledged. */
  at: number;
  proposal?: number;
  by?: string;
  reason?: string;
}

export interface Change {
  seq: number;
  at: number;
  /** A change's, or a review's (reviews.ts): reviewed (an agent filed one), answered and missed (the owner's). */
  kind: "applied" | "proposed" | "revised" | "returned" | "acknowledged" | "rejected" | "withdrawn" | "replied" | "reviewed" | "answered" | "missed";
  /** The blueprint: a review's is the philosophy it was judged against. */
  blueprint: string;
  /** The change's number; 0 for a review's (its number is data.review). */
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
export const tidy = (text: string) =>
  `${text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "")}\n`;

/** The first `# ` heading. */
export const titleOf = (text: string): string | undefined => /^#[ \t]+(.+?)[ \t#]*$/m.exec(text)?.[1]?.trim() || undefined;

const CONSTRAINT = /^[ \t]*(?:[-*+][ \t]+)?Constraint:[ \t]+(.*)$/gm;

/**
 * A text's constraints: each line `Constraint: <the rule> Source: <where it comes from>` (a list item too). Refuses one
 * without its source.
 */
export function constraintsOf(text: string): Constraint[] {
  const out: Constraint[] = [];
  for (const m of text.matchAll(CONSTRAINT)) {
    const line = m[1]!.trim();
    const at = line.search(/\bSource:/);
    const rule = (at < 0 ? line : line.slice(0, at)).trim();
    const source = at < 0 ? "" : line.slice(at + "Source:".length).trim();
    if (!rule || !source) refuse(400, "no-source", `A constraint is one line with its rule and where it comes from: "Constraint: <the rule> Source: <who or what, when>". This one has no ${rule ? "Source:" : "rule"}: "${line.slice(0, 120)}"`);
    out.push({ rule, source });
  }
  return out;
}

/** Whether two texts hold the same constraints (in any order). */
const sameConstraints = (a: string, b: string) => {
  const key = (t: string) =>
    constraintsOf(t)
      .map((c) => `${c.rule}\u0000${c.source}`.replace(/\s+/g, " "))
      .sort()
      .join("\n");
  return key(a) === key(b);
};

/** A blueprint's id from its title: lowercase words and dashes. */
export const idOf = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Who an agent says it is: a short name on one line ("gardener", "nom"). */
export function byOf(v: unknown, fallback: string): string {
  const s = typeof v === "string" ? oneLine(v).replace(/[\p{Cc}\p{Cf}]/gu, "") : "";
  return (s || fallback).slice(0, MAX_BY);
}

function textOf(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) refuse(400, "empty", "Send the blueprint's whole text.");
  const text = tidy(v as string);
  if (text.length > MAX_TEXT) refuse(413, "too-big", `A blueprint is at most ${MAX_TEXT.toLocaleString("en-US")} characters, and it should be far shorter.`);
  constraintsOf(text);
  return text;
}

function reasonOf(v: unknown): string {
  const reason = typeof v === "string" ? oneLine(v) : "";
  if (!reason) refuse(400, "no-reason", "Say why in one line (reason): Simon reads it next to the change.");
  if (reason.length > MAX_REASON) refuse(400, "bad-reason", `A reason is one line of at most ${MAX_REASON} characters.`);
  return reason;
}

function noteOf(v: unknown, what: string): string {
  const text = typeof v === "string" ? v.trim() : "";
  if (!text) refuse(400, "empty", `Write the ${what}.`);
  if (text.length > MAX_NOTE) refuse(400, "too-long", `A ${what} is at most ${MAX_NOTE} characters.`);
  return text;
}

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const PATH = /^[\w.@+*\-/]{1,300}$/;

/** The code a blueprint describes, as an agent sends it: repositories on GitHub and paths in each. */
function codeOf(v: unknown): Source[] {
  if (!Array.isArray(v) || v.length > MAX_REPOS) refuse(400, "bad-code", `code is a list of up to ${MAX_REPOS} { repo: "owner/name", paths: [...] } (an empty list unbinds it).`);
  return (v as unknown[]).map((s) => {
    const o = (s ?? {}) as { repo?: unknown; paths?: unknown };
    const repo = typeof o.repo === "string" ? o.repo.trim() : "";
    if (!REPO.test(repo)) refuse(400, "bad-code", `A repo is owner/name on GitHub ("assistant-ui/appOS"), not "${String(o.repo).slice(0, 100)}".`);
    const paths = Array.isArray(o.paths) ? o.paths.map((p) => (typeof p === "string" ? p.trim().replace(/^\.?\//, "") : "")) : [];
    if (!paths.length || paths.length > MAX_PATHS || paths.some((p) => !PATH.test(p) || p.split("/").includes(".."))) refuse(400, "bad-code", `${repo}'s paths are 1 to ${MAX_PATHS} folders or files from its root (apps/harvest).`);
    return { repo, paths };
  });
}

const json = (v: unknown) => JSON.stringify(v);
const parse = <T>(v: unknown, fallback: T): T => {
  try {
    return typeof v === "string" ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};

export class Store {
  readonly #sql: Sql;
  readonly #told: (change: Change) => void;
  /** The file's SQL, for the reviews' own tables (reviews.ts). */
  readonly sql: Sql;

  /** `told` hears each change as it is recorded (the MCP server's events). */
  constructor(sql: Sql, told: (change: Change) => void = () => {}) {
    this.#sql = sql;
    this.sql = sql;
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

  // Reads.

  /**
   * Every blueprint, by title, with how many of its changes wait for Simon (pending) and how many went back to their
   * author (returned), its reads in the last READS_DAYS days, and the gardener's record (its schedule reads both).
   */
  list(now = Date.now()): (Omit<Blueprint, "text"> & { pending: number; returned: number; reads: number; summary: string })[] {
    const open = new Map<string, { pending: number; returned: number }>();
    for (const r of this.#sql(`SELECT blueprint, status, count(*) AS n FROM proposals WHERE status IN ('pending', 'returned') GROUP BY blueprint, status`)) {
      const o = open.get(String(r.blueprint)) ?? { pending: 0, returned: 0 };
      o[r.status as "pending" | "returned"] = Number(r.n);
      open.set(String(r.blueprint), o);
    }
    const reads = new Map<string, number>();
    for (const r of this.#sql(`SELECT blueprint, sum(n) AS n FROM reads WHERE day > ? GROUP BY blueprint`, Math.floor(now / DAY) - READS_DAYS)) reads.set(String(r.blueprint), Number(r.n));
    return this.#sql(`SELECT * FROM blueprints ORDER BY title COLLATE NOCASE`).map((r) => {
      const { text, ...b } = blueprintOf(r);
      return { ...b, summary: summaryOf(text), reads: reads.get(b.id) ?? 0, ...(open.get(b.id) ?? { pending: 0, returned: 0 }) };
    });
  }

  get(id: string): Blueprint | undefined {
    const [r] = this.#sql(`SELECT * FROM blueprints WHERE id = ?`, id);
    return r && blueprintOf(r);
  }

  /** Someone read the blueprint as it is now (not an older version): a use, which the gardener's schedule counts. */
  read(id: string, now = Date.now()) {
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
    return this.#sql(`SELECT version, title, at, proposal, by, reason FROM versions WHERE blueprint = ? ORDER BY version DESC`, id).map((r) => ({
      version: Number(r.version),
      title: String(r.title),
      at: Number(r.at),
      ...(r.proposal != null && { proposal: Number(r.proposal) }),
      ...(r.by != null && { by: String(r.by) }),
      ...(r.reason != null && { reason: String(r.reason) }),
    }));
  }

  proposal(id: number): Proposal | undefined {
    const [r] = this.#sql(`SELECT * FROM proposals WHERE id = ?`, id);
    return r && proposalOf(r);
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

  /** The newest edits: agents' changes to specs, applied (or returned with the owner's comment). The owner's feed. */
  edits(limit = 30): Proposal[] {
    return this.#sql(`SELECT * FROM proposals WHERE status IN ('applied', 'returned') AND version IS NOT NULL ORDER BY updated DESC, id DESC LIMIT ?`, Math.max(1, Math.min(200, limit))).map(proposalOf);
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
   * A proposal as it would land now: the text of the version it was written against, the text there is now, and the
   * new version it would make (null: it changes lines a newer version changed too, so it can't be acknowledged as it
   * is).
   */
  landing(p: Proposal): { baseText: string; currentText: string; current: number; merged: string | null } {
    const bp = this.get(p.blueprint);
    const current = bp?.version ?? 0;
    const currentText = bp?.text ?? "";
    const baseText = this.versionText(p.blueprint, p.base) ?? "";
    const merged = p.base === current ? p.text : merge3(baseText, currentText, p.text);
    return { baseText, currentText, current, merged };
  }

  changes(after = 0, limit = 100): { changes: Change[]; head: number } {
    const rows = this.#sql(`SELECT * FROM changes WHERE seq > ? ORDER BY seq LIMIT ?`, after, Math.max(1, Math.min(500, limit)));
    const [h] = this.#sql(`SELECT coalesce(max(seq), 0) AS head FROM changes`);
    return { changes: rows.map(changeOf), head: Number(h?.head ?? 0) };
  }

  // Writes. Each is one synchronous turn, so it commits whole.

  /**
   * An agent's change: a whole text, a reason and who, written against `base` (default: the version there is now). A
   * spec's applies at once as its next version (merged onto a newer version when they don't touch the same lines). A
   * philosophy's, and one that adds, removes or rewrites a constraint, waits for the owner as a proposal. A new
   * blueprint names its kind.
   */
  edit(o: { blueprint?: unknown; kind?: unknown; text: unknown; reason: unknown; by: string; via: string; base?: unknown }, now = Date.now()): Proposal {
    const text = textOf(o.text);
    const reason = reasonOf(o.reason);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const id = typeof o.blueprint === "string" && o.blueprint.trim() ? o.blueprint.trim().toLowerCase() : idOf(title);
    if (!ID.test(id)) refuse(400, "bad-id", "A blueprint's id is lowercase letters, digits and dashes, up to 40 (harvest, appos-cloud).");
    const bp = this.get(id);
    if (o.kind !== undefined && o.kind !== null && !(KINDS as readonly unknown[]).includes(o.kind)) refuse(400, "bad-kind", `kind is ${KINDS.join(" or ")}.`);
    const kind = bp?.kind ?? (o.kind as Kind | undefined) ?? refuse(400, "no-kind", `${id} is a new blueprint: say its kind, philosophy (only Simon changes it) or spec (agents edit it).`);
    if (bp && o.kind != null && o.kind !== bp.kind) refuse(400, "bad-kind", `${id} is a ${bp.kind}; an edit doesn't change its kind.`);
    const base = o.base === undefined || o.base === null ? (bp?.version ?? 0) : Number(o.base);
    if (!bp && base !== 0) refuse(404, "not-found", `There is no blueprint ${id} yet: send it whole, with base 0.`);
    if (!Number.isSafeInteger(base) || base < 0 || base > (bp?.version ?? 0)) refuse(400, "bad-base", `base is a version of ${id} (1 to ${bp?.version ?? 0}), or 0 for a new blueprint.`);
    if (!bp && this.#count() >= MAX_BLUEPRINTS) refuse(507, "full", `This file holds at most ${MAX_BLUEPRINTS} blueprints.`);
    if (this.versionText(id, base) === text) refuse(400, "no-change", `That is ${id} as it is${base ? ` in version ${base}` : ""}: nothing would change.`);
    const current = bp?.text ?? "";
    const merged = !bp || base === bp.version ? text : merge3(this.versionText(id, base) ?? "", current, text);
    if (kind === "spec" && merged !== null && sameConstraints(current, merged)) {
      if (merged === current) refuse(400, "no-change", `Version ${bp!.version} of ${id} already says that: nothing would change.`);
      const [row] = this.#sql(
        `INSERT INTO proposals (blueprint, kind, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, 'applied', 1, ?, ?) RETURNING *`,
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
      const p = this.#apply(proposalOf(row!), merged, now);
      this.#note(p.id, "agent", o.by, "edited", reason, 1, now);
      this.#change("applied", p, { title, version: p.version }, now);
      return p;
    }
    if (kind === "spec" && merged === null) refuse(409, "conflict", `This was written against version ${base}, and version ${bp!.version} changed the same lines. Read it again and edit against version ${bp!.version}.`);
    if (this.#open(id) >= MAX_OPEN) refuse(429, "too-many", `${id} has ${MAX_OPEN} open proposals already: let Simon get through them, or revise one.`);
    const [same] = this.#sql(`SELECT id FROM proposals WHERE blueprint = ? AND status IN ('pending', 'returned') AND text = ?`, id, text);
    if (same) refuse(409, "duplicate", `#${same.id} proposes that text already: it waits for Simon.`);
    const [row] = this.#sql(
      `INSERT INTO proposals (blueprint, kind, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?) RETURNING *`,
      id,
      kind,
      base,
      text,
      reason,
      o.by,
      o.via,
      now,
      now,
    );
    const p = proposalOf(row!);
    this.#note(p.id, "agent", o.by, "proposed", reason, 1, now);
    this.#change("proposed", p, { title }, now);
    return p;
  }

  /**
   * Its author's new text, after the owner's comment (or, for a proposal, before he got to it). A proposal waits for
   * him again; a returned edit applies at once as the next version.
   */
  revise(id: number, o: { text: unknown; reason: unknown; by: string; base?: unknown }, now = Date.now()): Proposal {
    const p = this.#openOne(id);
    const text = textOf(o.text);
    const reason = reasonOf(o.reason);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const bp = this.get(p.blueprint);
    const current = bp?.version ?? 0;
    if (isEdit(p)) {
      const base = o.base === undefined || o.base === null ? current : Number(o.base);
      if (!Number.isSafeInteger(base) || base < 1 || base > current) refuse(400, "bad-base", `base is a version of ${p.blueprint} (1 to ${current}).`);
      const merged = base === current ? text : merge3(this.versionText(p.blueprint, base) ?? "", bp!.text, text);
      if (merged === null) refuse(409, "conflict", `This was written against version ${base}, and version ${current} changed the same lines. Read it again and revise against version ${current}.`);
      if (merged === bp!.text) refuse(400, "no-change", `Version ${current} already says that. If nothing should change, reply to Simon's comment instead.`);
      if (!sameConstraints(bp!.text, merged as string)) refuse(409, "constraint", "That adds, removes or rewrites a constraint, which only Simon changes: send it as an edit of its own (it waits for him), and revise this one without it.");
      const [row] = this.#sql(`UPDATE proposals SET text = ?, reason = ?, base = ?, status = 'applied', revision = revision + 1, updated = ? WHERE id = ? RETURNING *`, merged, reason, current, now, id);
      const next = this.#apply(proposalOf(row!), merged as string, now);
      this.#note(id, "agent", o.by, "revised", reason, next.revision, now);
      this.#change("applied", next, { title, version: next.version }, now);
      return next;
    }
    const base = o.base === undefined || o.base === null ? p.base : Number(o.base);
    if (!Number.isSafeInteger(base) || base < 0 || base > current) refuse(400, "bad-base", `base is a version of ${p.blueprint} (0 to ${current}).`);
    if (base === p.base && text === p.text) refuse(400, "no-change", "That is the proposal's text already.");
    const [row] = this.#sql(`UPDATE proposals SET text = ?, reason = ?, base = ?, status = 'pending', revision = revision + 1, updated = ? WHERE id = ? RETURNING *`, text, reason, base, now, id);
    const next = proposalOf(row!);
    this.#note(id, "agent", o.by, "revised", reason, next.revision, now);
    this.#change("revised", next, { title }, now);
    return next;
  }

  /** Its author answers in words; its text stays. A returned change is answered: pending again, or applied again. */
  reply(id: number, o: { text: unknown; by: string }, now = Date.now()): Note {
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such change.");
    if (p.status !== "pending" && p.status !== "returned" && p.status !== "applied") refuse(409, "closed", `This proposal is ${p.status}.`);
    const text = noteOf(o.text, "reply");
    const note = this.#note(id, "agent", o.by, "reply", text, p.revision, now);
    const status = p.status === "returned" ? (isEdit(p) ? "applied" : "pending") : p.status;
    const [row] = this.#sql(`UPDATE proposals SET status = ?, updated = ? WHERE id = ? RETURNING *`, status, now, id);
    this.#change("replied", proposalOf(row!), { text }, now);
    return note;
  }

  /** Its author takes back a proposal that waits (an edit is applied already: they edit again instead). */
  withdraw(id: number, by: string, now = Date.now()): Proposal {
    const p = this.#openOne(id);
    if (isEdit(p)) refuse(409, "applied", "This edit is applied already: revise it, or reply to Simon's comment.");
    const [row] = this.#sql(`UPDATE proposals SET status = 'withdrawn', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = proposalOf(row!);
    this.#note(id, "agent", by, "withdrawn", undefined, done.revision, now);
    this.#change("withdrawn", done, {}, now);
    return done;
  }

  /**
   * Simon acknowledges revision `revision` (the one he read): it becomes the blueprint's next version. A proposal
   * written against an older version is merged onto the one there is now; one that conflicts with it can't be.
   */
  acknowledge(id: number, revision: unknown, by: string, now = Date.now()): { proposal: Proposal; version: number } {
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such proposal.");
    if (p.status !== "pending") refuse(409, "not-pending", p.status === "returned" ? "This one went back to its author: it waits for their answer." : p.status === "applied" ? "This edit is applied already: there is nothing to acknowledge." : `This proposal is ${p.status} already.`);
    this.#sameRevision(p, revision);
    const { merged, current } = this.landing(p);
    if (merged === null) refuse(409, "conflict", `This was written against version ${p.base}, and version ${current} changed the same lines. Comment to send it back for a rewrite.`);
    const [row] = this.#sql(`UPDATE proposals SET status = 'acknowledged', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = this.#apply(proposalOf(row!), merged as string, now);
    this.#note(id, "owner", by, "acknowledged", undefined, p.revision, now);
    this.#change("acknowledged", done, { title: titleOf(merged as string), version: done.version }, now);
    return { proposal: done, version: done.version! };
  }

  /** Simon closes a proposal without taking it; a note says why, if he gave one. */
  reject(id: number, o: { revision?: unknown; note?: unknown; by: string }, now = Date.now()): Proposal {
    const p = this.#openOne(id);
    if (isEdit(p)) refuse(409, "applied", "This edit is applied already: comment to send it back to its author.");
    if (o.revision !== undefined) this.#sameRevision(p, o.revision);
    const note = typeof o.note === "string" && o.note.trim() ? noteOf(o.note, "note") : undefined;
    const [row] = this.#sql(`UPDATE proposals SET status = 'rejected', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", o.by, "rejected", note, p.revision, now);
    this.#change("rejected", done, { ...(note && { comment: note }) }, now);
    return done;
  }

  /** Simon's comment on a proposal or an edit: it goes back to whoever made it, to answer. */
  comment(id: number, o: { revision?: unknown; text: unknown; by: string }, now = Date.now()): Proposal {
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
  #open = (id: string) => Number(this.#sql(`SELECT count(*) AS n FROM proposals WHERE blueprint = ? AND status IN ('pending', 'returned')`, id)[0]?.n ?? 0);

  /** `text` as the blueprint's next version (or its first), made by `p`; `p` as it is after. */
  #apply(p: Proposal, text: string, now: number): Proposal {
    const title = titleOf(text) ?? refuse(409, "no-title", 'The text would have no title (a "# " line).');
    const bp = this.get(p.blueprint);
    const version = (bp?.version ?? 0) + 1;
    if (!bp) this.#sql(`INSERT INTO blueprints (id, title, kind, version, text, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)`, p.blueprint, title, p.kind, version, text, now, now);
    else this.#sql(`UPDATE blueprints SET title = ?, version = ?, text = ?, updated = ? WHERE id = ?`, title, version, text, now, p.blueprint);
    this.#sql(`INSERT INTO versions (blueprint, version, title, text, at, proposal, by, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, p.blueprint, version, title, text, now, p.id, p.by, p.reason);
    const [row] = this.#sql(`UPDATE proposals SET version = ? WHERE id = ? RETURNING *`, version, p.id);
    return proposalOf(row!);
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
    this.record(kind, p.blueprint, p.id, { reason: p.reason, by: p.by, status: p.status, revision: p.revision, base: p.base, ...extra }, at);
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

/** An edit (applied at once, returned with a comment), not a proposal that waits: it made a version while open. */
export const isEdit = (p: Proposal) => (p.status === "applied" || p.status === "returned") && p.version !== undefined;

/** What the list shows under each blueprint, on one line: its Goal, else the first paragraph after the title. */
export function summaryOf(text: string): string {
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

function proposalOf(r: Record<string, unknown>): Proposal {
  return {
    id: Number(r.id),
    blueprint: String(r.blueprint),
    kind: r.kind === "philosophy" ? "philosophy" : "spec",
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
  };
}

function changeOf(r: Record<string, unknown>): Change {
  return { seq: Number(r.seq), at: Number(r.at), kind: String(r.kind) as Change["kind"], blueprint: String(r.blueprint), proposal: Number(r.proposal), data: parse(r.data, {}) };
}
