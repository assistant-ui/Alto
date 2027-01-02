// Blueprints' SQLite schema, legacy migrations, row types, and row mappers.
import { MAX_RULE } from "../../shared/limits";
import { CONSTRAINT_LINE, oneLine, tidy, type Source } from "./validate";

export const KINDS = ["philosophy", "spec"] as const;
export type Kind = (typeof KINDS)[number];
/** What a change is to: a blueprint's text (the blueprint's kind), or its constraints list. */
export type Of = Kind | "constraint";
export const STATUSES = ["pending", "returned", "applied", "acknowledged", "archived", "rejected", "withdrawn"] as const;
export type Status = (typeof STATUSES)[number];

/** One of a blueprint's constraints: a hard rule the owner made. */
export interface Constraint {
  id: number;
  blueprint: string;
  text: string;
  created: number;
  updated: number;
}

/** What the gardener keeps about its last look at a blueprint (its own words; the store only keeps them). */
export type Garden = Record<string, unknown>;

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
  /** Why applied edits go straight to history, and who chose that. */
  noLook?: { reason: string; who: Note["who"]; by: string };
}

export interface Note {
  id: number;
  /** owner: Simon, in person; agent: whoever made the change. */
  who: "owner" | "agent";
  by: string;
  kind: "edited" | "proposed" | "revised" | "comment" | "reply" | "acknowledged" | "archived" | "rejected" | "withdrawn";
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

export interface Look {
  base: number;
  version: number;
  through: number;
  edits: (Pick<Proposal, "id" | "by" | "reason"> & { version: number; reply?: string })[];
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
   * said looks good), archived (edits closed without a look), rejected, withdrawn, replied.
   * The owner's own changes include constrained (a constraint made, changed or removed), removed and restored
   * (a blueprint). Review events include reviewed (an agent filed one), answered and missed (the owner's
   * response, with data.removed for a miss taken back).
   */
  kind: "look-setting" | "applied" | "proposed" | "revised" | "returned" | "acknowledged" | "archived" | "rejected" | "withdrawn" | "replied" | "constrained" | "removed" | "restored" | "reviewed" | "answered" | "missed";
  /** The blueprint: a review's is the philosophy it was judged against. */
  blueprint: string;
  /** The change's number; 0 for a review's (its number is data.review) and the owner's own. */
  proposal: number;
  data: Record<string, unknown>;
}

/** A SQL call as a Durable Object's `ctx.storage.sql.exec(...).toArray()` makes it. */
export type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

export const parse = <T>(v: unknown, fallback: T): T => {
  try {
    return typeof v === "string" ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};

/** Creates the store's tables and indexes if absent, and runs legacy migrations. */
export function initSchema(sql: Sql, onConstraintMigration: (proposal: Proposal, text: string, reason: string, now: number) => void) {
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
  migrateKinds(sql);
  const columns = new Set(sql("PRAGMA table_info(blueprints)").map((column) => column.name));
  if (!columns.has("noLook")) sql("ALTER TABLE blueprints ADD COLUMN noLook TEXT");
  if (!columns.has("lookedThrough")) sql("ALTER TABLE blueprints ADD COLUMN lookedThrough INTEGER");
  migrateRecords(sql, onConstraintMigration);
  // Only removing a blueprint ever marked an edit rejected. Repair its note and feed entry before changing the status.
  const edits = `SELECT id FROM proposals WHERE status = 'rejected' AND edit = 1`;
  if (sql(`${edits} LIMIT 1`).length) {
    sql(`UPDATE notes SET kind = 'archived' WHERE kind = 'rejected' AND proposal IN (${edits})`);
    sql(`UPDATE changes SET kind = 'archived', data = json_set(data, '$.status', 'archived') WHERE kind = 'rejected' AND proposal IN (${edits})`);
    sql(`UPDATE proposals SET status = 'archived' WHERE status = 'rejected' AND edit = 1`);
  }
  if (!sql("PRAGMA table_info(constraints)").some((column) => column.name === "attempt")) sql("ALTER TABLE constraints ADD COLUMN attempt TEXT");
  // Files from before an acknowledged constraint change kept the rule it replaced.
  try {
    sql(`SELECT was FROM proposals LIMIT 0`);
  } catch {
    sql(`ALTER TABLE proposals ADD COLUMN was TEXT`);
  }
}

/**
 * Files from before kinds (Blueprints 0.0.3 and older) gain `kind` and `code`. Every change there was a proposal the
 * owner acknowledged, and a blueprint bound to code (a `Code:` line in its text) was a project's spec, so that one is
 * a spec and every other one a philosophy: nothing the owner didn't treat as a spec becomes editable. Its `Code:`
 * lines stay text until an agent edits them out and sets `code`.
 */
function migrateKinds(sql: Sql) {
  try {
    sql(`SELECT kind FROM blueprints LIMIT 0`);
    return;
  } catch {
    // A file from before kinds.
  }
  sql(`ALTER TABLE blueprints ADD COLUMN kind TEXT NOT NULL DEFAULT 'spec'`);
  sql(`ALTER TABLE blueprints ADD COLUMN code TEXT`);
  sql(`ALTER TABLE proposals ADD COLUMN kind TEXT NOT NULL DEFAULT 'spec'`);
  const bound = (text: unknown) => /^Code:[ \t]/m.test(String(text));
  for (const r of sql(`SELECT id, text FROM blueprints`)) if (!bound(r.text)) sql(`UPDATE blueprints SET kind = 'philosophy' WHERE id = ?`, r.id);
  sql(`UPDATE proposals SET kind = coalesce((SELECT kind FROM blueprints WHERE blueprints.id = proposals.blueprint), kind)`);
  for (const r of sql(`SELECT id, text FROM proposals WHERE blueprint NOT IN (SELECT id FROM blueprints)`)) if (!bound(r.text)) sql(`UPDATE proposals SET kind = 'philosophy' WHERE id = ?`, r.id);
}

/**
 * Files from before constraints were records (Blueprints 0.0.6 and older). A change gains `edit` (it was one when
 * its first note says so) and `target` (a constraint's change), and its revision's text is kept from now on. Each
 * `Constraint: <the rule> Source: <…>` line in a blueprint as it is now becomes a record in its constraints list (its
 * source goes: the owner made it, by acknowledging the text that brought it), and the line leaves the text in a new
 * version, an edit by Blueprints, which the owner reads like any edit.
 */
function migrateRecords(sql: Sql, onConstraintMigration: (proposal: Proposal, text: string, reason: string, now: number) => void) {
  try {
    sql(`SELECT edit FROM proposals LIMIT 0`);
    return;
  } catch {
    // A file from before constraints were records.
  }
  sql(`ALTER TABLE proposals ADD COLUMN edit INTEGER NOT NULL DEFAULT 0`);
  sql(`ALTER TABLE proposals ADD COLUMN target INTEGER`);
  sql(`UPDATE proposals SET edit = 1 WHERE id IN (SELECT proposal FROM notes WHERE kind = 'edited')`);
  sql(`INSERT OR IGNORE INTO revisions (proposal, revision, text) SELECT id, revision, text FROM proposals`);
  const now = Date.now();
  for (const r of sql(`SELECT id, kind, text FROM blueprints ORDER BY id`)) {
    const text = String(r.text);
    const lines = [...text.matchAll(CONSTRAINT_LINE)];
    if (!lines.length) continue;
    for (const m of lines) {
      const line = m[1]!.trim();
      const at = line.search(/\bSource:/);
      const rule = oneLine(at < 0 ? line : line.slice(0, at));
      if (rule) sql(`INSERT INTO constraints (blueprint, text, created, updated) VALUES (?, ?, ?, ?)`, r.id, rule.slice(0, MAX_RULE), now, now);
    }
    const rest = tidy(text.replace(new RegExp(`${CONSTRAINT_LINE.source}\\n?`, "gm"), ""));
    const reason = lines.length === 1 ? "Its constraint is a record in its constraints list now, which only the owner changes" : "Its constraints are records in its constraints list now, which only the owner changes";
    const [row] = sql(
      `INSERT INTO proposals (blueprint, kind, edit, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, 1, (SELECT version FROM blueprints WHERE id = ?), ?, ?, 'Blueprints', 'upgrade', 'applied', 1, ?, ?) RETURNING *`,
      r.id,
      r.kind,
      r.id,
      rest,
      reason,
      now,
      now,
    );
    onConstraintMigration(proposalOf(row!), rest, reason, now);
  }
}

export function blueprintOf(r: Record<string, unknown>): Blueprint {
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
    noLook: parse<Blueprint["noLook"]>(r.noLook, undefined),
  };
}

export function constraintOf(r: Record<string, unknown>): Constraint {
  return { id: Number(r.id), blueprint: String(r.blueprint), text: String(r.text), created: Number(r.created), updated: Number(r.updated) };
}

export function proposalOf(r: Record<string, unknown>): Proposal {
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

export function versionMetaOf(r: Record<string, unknown>): VersionMeta {
  return {
    version: Number(r.version),
    title: String(r.title),
    at: Number(r.at),
    ...(r.proposal != null && { proposal: Number(r.proposal) }),
    ...(r.by != null && { by: String(r.by) }),
    ...(r.reason != null && { reason: String(r.reason) }),
    ...(Number(r.removed) === 1 && { removed: true as const }),
  };
}

export function noteRowOf(r: Record<string, unknown>): Note {
  return {
    id: Number(r.id),
    who: r.who === "owner" ? "owner" : "agent",
    by: String(r.by),
    kind: String(r.kind) as Note["kind"],
    ...(r.text != null && { text: String(r.text) }),
    revision: Number(r.revision),
    at: Number(r.at),
  };
}

export function changeOf(r: Record<string, unknown>): Change {
  return { seq: Number(r.seq), at: Number(r.at), kind: String(r.kind) as Change["kind"], blueprint: String(r.blueprint), proposal: Number(r.proposal), data: parse(r.data, {}) };
}
