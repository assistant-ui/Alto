// Blueprints' records, in the file's own SQLite: each blueprint as it is now, every version Simon acknowledged, the
// proposals that wait for him (and their conversation), and the change feed a host reads to tell its person.
//
// A blueprint is one Markdown text per system, written as how it is now and rewritten in place. Its first `# ` line is
// its title. Two kinds of `Label: value` line are read as facts about it:
//   Code: <owner/repo> <path>[, <path>…]      the code it describes (one line per repository): what the gardener reads
//   Importance: core | high | normal | low    how often the gardener checks it (default normal)
// They are text like the rest, so changing them is a proposal Simon acknowledges like any other.
//
// Every change is a proposal: the whole new text, a one-line reason and who proposed it, written against a version.
// Only the owner, in person, decides (index.ts says who that is): acknowledge makes it the next version (merged onto a
// newer version when they don't touch the same lines), reject closes it, a comment sends it back to its proposer, who
// revises it (pending again) or withdraws it.
import { merge3 } from "./diff";

export const STATUSES = ["pending", "returned", "acknowledged", "rejected", "withdrawn"] as const;
export type Status = (typeof STATUSES)[number];
const OPEN: readonly Status[] = ["pending", "returned"];
export const IMPORTANCE = ["core", "high", "normal", "low"] as const;
export type Importance = (typeof IMPORTANCE)[number];

/** Technical caps, so a runaway agent can't fill the file. A blueprint is meant to be short; this is far past that. */
export const MAX_TEXT = 100_000;
export const MAX_REASON = 200;
export const MAX_NOTE = 4_000;
export const MAX_BY = 60;
export const MAX_BLUEPRINTS = 500;
/** Open proposals (pending or sent back) per blueprint. */
export const MAX_OPEN = 20;
const MAX_GARDEN = 16_000;
/** Change feed rows kept (a host reads them within minutes). */
const KEEP_CHANGES = 2_000;
export const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface Source {
  /** owner/name on GitHub. */
  repo: string;
  /** Paths in it: folders or files. */
  paths: string[];
}

/** What the gardener keeps about its last look at a blueprint (its own words; the store only keeps them). */
export type Garden = Record<string, unknown>;

export interface Blueprint {
  id: string;
  title: string;
  /** The acknowledged version (1, 2, …). */
  version: number;
  text: string;
  sources: Source[];
  importance: Importance;
  /** When the first version was acknowledged, and the last (ms). */
  created: number;
  updated: number;
  garden?: Garden;
}

export interface Note {
  id: number;
  /** owner: Simon, in person; agent: whoever proposes. */
  who: "owner" | "agent";
  by: string;
  kind: "proposed" | "revised" | "comment" | "reply" | "acknowledged" | "rejected" | "withdrawn";
  text?: string;
  revision: number;
  at: number;
}

export interface Proposal {
  id: number;
  blueprint: string;
  /** The version it was written against; 0 for a new blueprint. */
  base: number;
  /** The whole text it proposes. */
  text: string;
  reason: string;
  by: string;
  /** How it came: through its host for an agent (host), an agent's CLI token (cli), MCP (mcp), or the page. */
  via: string;
  status: Status;
  /** 1, then one more each time its proposer revises it. */
  revision: number;
  created: number;
  updated: number;
  decided?: number;
  /** The version it became. */
  version?: number;
}

export interface VersionMeta {
  version: number;
  title: string;
  /** When Simon acknowledged it (ms). */
  at: number;
  proposal?: number;
  by?: string;
  reason?: string;
}

export interface Change {
  seq: number;
  at: number;
  /** A proposal's, or a review's (reviews.ts): reviewed (an agent filed one), answered and missed (the owner's). */
  kind: "proposed" | "revised" | "returned" | "acknowledged" | "rejected" | "withdrawn" | "replied" | "reviewed" | "answered" | "missed";
  /** The blueprint: a review's is the philosophy it was judged against. */
  blueprint: string;
  /** The proposal; 0 for a review's (its number is data.review). */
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

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const PATH = /^[\w.@+*\-/]{1,300}$/;

/** The `Code:` lines: the repositories and paths a blueprint describes. A line that doesn't read as one is left out. */
export function sourcesOf(text: string): Source[] {
  const out: Source[] = [];
  for (const m of text.matchAll(/^Code:[ \t]+(\S+)[ \t]+(.+)$/gm)) {
    const repo = m[1]!.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
    const paths = m[2]!
      .split(/[,\s]+/)
      .map((p) => p.trim().replace(/^\.?\//, "").replace(/`/g, ""))
      .filter((p) => p && PATH.test(p) && !p.split("/").includes(".."));
    if (REPO.test(repo) && paths.length) out.push({ repo, paths });
  }
  return out;
}

export const importanceOf = (text: string): Importance => {
  const v = /^Importance:[ \t]+(\w+)/m.exec(text)?.[1]?.toLowerCase();
  return (IMPORTANCE as readonly string[]).includes(v ?? "") ? (v as Importance) : "normal";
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
  }

  // Reads.

  /**
   * Every blueprint, by title, with how many of its proposals wait for Simon and how many went back to their proposer,
   * and the gardener's record (its schedule reads it).
   */
  list(): (Omit<Blueprint, "text"> & { pending: number; returned: number; summary: string })[] {
    const open = new Map<string, { pending: number; returned: number }>();
    for (const r of this.#sql(`SELECT blueprint, status, count(*) AS n FROM proposals WHERE status IN ('pending', 'returned') GROUP BY blueprint, status`)) {
      const o = open.get(String(r.blueprint)) ?? { pending: 0, returned: 0 };
      o[r.status as "pending" | "returned"] = Number(r.n);
      open.set(String(r.blueprint), o);
    }
    return this.#sql(`SELECT id, title, version, text, created, updated, garden FROM blueprints ORDER BY title COLLATE NOCASE`).map((r) => {
      const text = String(r.text);
      const garden = parse<Garden | undefined>(r.garden, undefined);
      return {
        id: String(r.id),
        title: String(r.title),
        version: Number(r.version),
        sources: sourcesOf(text),
        importance: importanceOf(text),
        created: Number(r.created),
        updated: Number(r.updated),
        summary: summaryOf(text),
        ...(open.get(String(r.id)) ?? { pending: 0, returned: 0 }),
        ...(garden && { garden }),
      };
    });
  }

  get(id: string): Blueprint | undefined {
    const [r] = this.#sql(`SELECT * FROM blueprints WHERE id = ?`, id);
    if (!r) return undefined;
    const text = String(r.text);
    const garden = parse<Garden | undefined>(r.garden, undefined);
    return {
      id: String(r.id),
      title: String(r.title),
      version: Number(r.version),
      text,
      sources: sourcesOf(text),
      importance: importanceOf(text),
      created: Number(r.created),
      updated: Number(r.updated),
      ...(garden && { garden }),
    };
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

  /** Newest first; open ones only unless a status is named. */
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
    return this.#sql(`SELECT * FROM proposals ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`, ...args, Math.max(1, Math.min(500, limit))).map(proposalOf);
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
   * is). For a proposal that's no longer open, what it became.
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

  /** A new proposal: a whole text, a reason and who. `base` defaults to the version there is now. */
  propose(o: { blueprint?: unknown; text: unknown; reason: unknown; by: string; via: string; base?: unknown }, now = Date.now()): Proposal {
    const text = textOf(o.text);
    const reason = reasonOf(o.reason);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const id = typeof o.blueprint === "string" && o.blueprint.trim() ? o.blueprint.trim().toLowerCase() : idOf(title);
    if (!ID.test(id)) refuse(400, "bad-id", "A blueprint's id is lowercase letters, digits and dashes, up to 40 (harvest, appos-cloud).");
    const bp = this.get(id);
    const base = o.base === undefined || o.base === null ? (bp?.version ?? 0) : Number(o.base);
    if (!bp && base !== 0) refuse(404, "not-found", `There is no blueprint ${id} yet: propose it whole, with base 0.`);
    if (!Number.isSafeInteger(base) || base < 0 || base > (bp?.version ?? 0)) refuse(400, "bad-base", `base is a version of ${id} (1 to ${bp?.version ?? 0}), or 0 for a new blueprint.`);
    if (!bp && this.#count() >= MAX_BLUEPRINTS) refuse(507, "full", `This file holds at most ${MAX_BLUEPRINTS} blueprints.`);
    if (this.versionText(id, base) === text) refuse(400, "no-change", `That is ${id} as it is${base ? ` in version ${base}` : ""}: nothing would change.`);
    if (this.#open(id) >= MAX_OPEN) refuse(429, "too-many", `${id} has ${MAX_OPEN} open proposals already: let Simon get through them, or revise one.`);
    const [row] = this.#sql(
      `INSERT INTO proposals (blueprint, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?) RETURNING *`,
      id,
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

  /** The proposer's new text for an open proposal (after Simon's comment, or before he got to it): pending again. */
  revise(id: number, o: { text: unknown; reason: unknown; by: string; base?: unknown }, now = Date.now()): Proposal {
    const p = this.#openOne(id);
    const text = textOf(o.text);
    const reason = reasonOf(o.reason);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const current = this.get(p.blueprint)?.version ?? 0;
    const base = o.base === undefined || o.base === null ? p.base : Number(o.base);
    if (!Number.isSafeInteger(base) || base < 0 || base > current) refuse(400, "bad-base", `base is a version of ${p.blueprint} (0 to ${current}).`);
    if (base === p.base && text === p.text) refuse(400, "no-change", "That is the proposal's text already.");
    const [row] = this.#sql(
      `UPDATE proposals SET text = ?, reason = ?, base = ?, status = 'pending', revision = revision + 1, updated = ? WHERE id = ? RETURNING *`,
      text,
      reason,
      base,
      now,
      id,
    );
    const next = proposalOf(row!);
    this.#note(id, "agent", o.by, "revised", reason, next.revision, now);
    this.#change("revised", next, { title }, now);
    return next;
  }

  /** The proposer answers Simon's comment in words; the proposal stays where it is. */
  reply(id: number, o: { text: unknown; by: string }, now = Date.now()): Note {
    const p = this.#openOne(id);
    const text = noteOf(o.text, "reply");
    const note = this.#note(id, "agent", o.by, "reply", text, p.revision, now);
    this.#change("replied", p, { text }, now);
    return note;
  }

  withdraw(id: number, by: string, now = Date.now()): Proposal {
    this.#openOne(id);
    const [row] = this.#sql(`UPDATE proposals SET status = 'withdrawn', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const p = proposalOf(row!);
    this.#note(id, "agent", by, "withdrawn", undefined, p.revision, now);
    this.#change("withdrawn", p, {}, now);
    return p;
  }

  /**
   * Simon acknowledges revision `revision` (the one he read): it becomes the blueprint's next version. A proposal
   * written against an older version is merged onto the one there is now; one that conflicts with it can't be.
   */
  acknowledge(id: number, revision: unknown, by: string, now = Date.now()): { proposal: Proposal; version: number } {
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such proposal.");
    if (p.status !== "pending") refuse(409, "not-pending", p.status === "returned" ? "This one went back to its proposer: it waits for their revision." : `This proposal is ${p.status} already.`);
    this.#sameRevision(p, revision);
    const { merged, current } = this.landing(p);
    if (merged === null) refuse(409, "conflict", `This was written against version ${p.base}, and version ${current} changed the same lines. Comment to send it back for a rewrite.`);
    const text = merged as string;
    const title = titleOf(text) ?? refuse(409, "no-title", 'The text would have no title (a "# " line).');
    const version = current + 1;
    if (current === 0)
      this.#sql(`INSERT INTO blueprints (id, title, version, text, created, updated) VALUES (?, ?, ?, ?, ?, ?)`, p.blueprint, title, version, text, now, now);
    else this.#sql(`UPDATE blueprints SET title = ?, version = ?, text = ?, updated = ? WHERE id = ?`, title, version, text, now, p.blueprint);
    this.#sql(`INSERT INTO versions (blueprint, version, title, text, at, proposal, by, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, p.blueprint, version, title, text, now, p.id, p.by, p.reason);
    const [row] = this.#sql(`UPDATE proposals SET status = 'acknowledged', decided = ?, updated = ?, version = ? WHERE id = ? RETURNING *`, now, now, version, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", by, "acknowledged", undefined, p.revision, now);
    this.#change("acknowledged", done, { title, version }, now);
    return { proposal: done, version };
  }

  /** Simon closes it without taking it; a note says why, if he gave one. */
  reject(id: number, o: { revision?: unknown; note?: unknown; by: string }, now = Date.now()): Proposal {
    const p = this.#openOne(id);
    if (o.revision !== undefined) this.#sameRevision(p, o.revision);
    const note = typeof o.note === "string" && o.note.trim() ? noteOf(o.note, "note") : undefined;
    const [row] = this.#sql(`UPDATE proposals SET status = 'rejected', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", o.by, "rejected", note, p.revision, now);
    this.#change("rejected", done, { ...(note && { comment: note }) }, now);
    return done;
  }

  /** Simon's comment: the proposal goes back to whoever proposed it, to revise or withdraw. */
  comment(id: number, o: { revision?: unknown; text: unknown; by: string }, now = Date.now()): Proposal {
    const p = this.#openOne(id);
    if (o.revision !== undefined) this.#sameRevision(p, o.revision);
    const text = noteOf(o.text, "comment");
    const [row] = this.#sql(`UPDATE proposals SET status = 'returned', updated = ? WHERE id = ? RETURNING *`, now, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", o.by, "comment", text, p.revision, now);
    this.#change("returned", done, { comment: text }, now);
    return done;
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

  #openOne(id: number): Proposal {
    const p = this.proposal(id) ?? refuse(404, "not-found", "No such proposal.");
    if (!OPEN.includes(p.status)) refuse(409, "closed", `This proposal is ${p.status}.`);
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

/** What the list shows under each blueprint, on one line: its Goal, else the first paragraph after the title. */
export function summaryOf(text: string): string {
  const goal = /^Goal:[ \t]+(.+)$/m.exec(text)?.[1];
  if (goal) return clip(oneLine(goal.replace(/[`*_]/g, "")));
  for (const block of text.split(/\n\s*\n/)) {
    const b = block.trim();
    if (!b || b.startsWith("#") || /^(Code|Importance):/m.test(b.split("\n")[0]!) || b.startsWith("```")) continue;
    if (b.split("\n").every((l) => /^[A-Z][\w /-]{0,30}:\s/.test(l))) continue;
    return clip(oneLine(b.replace(/^[-*+]\s+/gm, "").replace(/[`*_]/g, "")));
  }
  return "";
}

const clip = (line: string) => (line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line);

function proposalOf(r: Record<string, unknown>): Proposal {
  return {
    id: Number(r.id),
    blueprint: String(r.blueprint),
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
