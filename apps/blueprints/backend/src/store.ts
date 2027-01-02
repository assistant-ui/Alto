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
//                 next version) or replies (applied again). One look closes all of a blueprint's edits up to the
//                 version shown. Removal archives open edits, and a spec that needs no look (noLook) each one at once.
//   A proposal    waits (pending). Only the owner, in person, decides (the LiveWorker says who that is): acknowledge makes it
//                 the next version (merged onto a newer version when they don't touch the same lines), the constraint
//                 it names, or the removal; reject closes it; a comment returns it to its author, who revises it or
//                 replies (pending again) or withdraws it.
import { merge3, unified } from "./diff";
import {
  blueprintOf,
  changeOf,
  constraintOf,
  noteRowOf,
  proposalOf,
  versionMetaOf,
  type Blueprint,
  type Change,
  type Constraint,
  type Garden,
  type Kind,
  type Look,
  type Note,
  type Proposal,
  type Sql,
  type Status,
  type VersionMeta,
} from "./schema";
import { codeOf, refuse, ruleText, summaryOf, titleOf, type Source } from "./validate";
import { notSaved } from "../../../shared/whole-commands";

const MAX_GARDEN = 16_000;
/** The most rows of what writers add without the owner (changes, notes, reviews) a file keeps, far past real use: a writer in a loop would otherwise grow it to its quota, and then every member's writes fail. */
const MAX_ROWS = { proposals: 20_000, notes: 100_000, reviews: 20_000 };
/** Change feed rows kept (a host reads them within minutes). */
const KEEP_CHANGES = 2_000;
/** How far back a blueprint's reads count. */
const READS_DAYS = 7;
const DAY = 86_400_000;
/** How many proposals a list answers at most, the newest. */
export const MOST_PROPOSALS = 100;
/** How many of the changes that wait for the owner a list answers at most, the oldest. */
const MOST_WAITING = 200;

const json = (v: unknown) => JSON.stringify(v);

/** At most `most` rows of a query (without its LIMIT), read by `of`, and whether there are more. */
export function upTo<T>(sql: Sql, most: number, of: (row: Record<string, unknown>) => T, query: string, ...args: unknown[]): { rows: T[]; more: boolean } {
  const rows = sql(`${query} LIMIT ?`, ...args, most + 1);
  return { rows: rows.slice(0, most).map(of), more: rows.length > most };
}

/** The notes (n) a look shows of its edits (p): what was said on each one the owner commented on or an agent answered. */
const IN_LOOK = `p.status = 'applied' AND p.edit = 1 AND (n.kind IN ('comment', 'reply') OR (n.kind = 'revised' AND n.revision > 1))
  AND EXISTS (SELECT 1 FROM notes WHERE proposal = p.id AND kind IN ('comment', 'reply'))`;
/** What waits for the owner: a proposal to decide, or an edit he hasn't looked at. */
const WAITING = `(status = 'pending' OR (edit = 1 AND status = 'applied'))`;
/** Applied edits share a decision per blueprint. Each proposal and each returned conversation stands alone. */
const DECISION = "CASE WHEN status = 'applied' THEN 0 ELSE id END";

export class Store {
  readonly #sql: Sql;
  readonly #told: (change: Change) => void;

  /** Proposals runs the schema upgrades before the first read. `told` hears each change as it is recorded. */
  constructor(sql: Sql, told: (change: Change) => void = () => {}) {
    this.#sql = sql;
    this.#told = told;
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
    for (const r of this.#sql(`SELECT blueprint, status = 'returned' AS back, count(DISTINCT ${DECISION}) AS n FROM proposals WHERE ${WAITING} OR status = 'returned' GROUP BY blueprint, back`)) {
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
    try {
      this.#sql(`INSERT INTO reads (blueprint, day, n) VALUES (?, ?, 1) ON CONFLICT (blueprint, day) DO UPDATE SET n = n + 1`, id, day);
    } catch (e) {
      // No room to count it: it is read all the same.
      if (!notSaved(e)) throw e;
    }
    this.#sql(`DELETE FROM reads WHERE blueprint = ? AND day <= ?`, id, day - READS_DAYS);
  }

  /** One version's text (0: none yet, the empty text a new blueprint is written against). */
  versionText(id: string, version: number): string | undefined {
    if (version === 0) return "";
    const [r] = this.#sql(`SELECT text FROM versions WHERE blueprint = ? AND version = ?`, id, version);
    return r ? String(r.text) : undefined;
  }

  history(id: string): VersionMeta[] {
    return this.#sql(`SELECT version, title, at, proposal, by, reason, text = '' AS removed FROM versions WHERE blueprint = ? ORDER BY version DESC`, id).map(versionMetaOf);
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

  /** The newest MOST_PROPOSALS (by when it last moved), and whether there are more; open ones (pending, returned) unless a status is named. */
  proposals({ status, blueprint }: { status?: Status | "open" | "all"; blueprint?: string } = {}): { rows: Proposal[]; more: boolean } {
    if (status === "applied") return this.waiting(blueprint, true);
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
    return upTo(this.#sql, MOST_PROPOSALS, proposalOf, `SELECT * FROM proposals ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated DESC, id DESC`, ...args);
  }

  /** Group before limiting. The newest edit opens the group, in the place of its oldest member. */
  waiting(blueprint?: string, editsOnly = false): { rows: (Proposal & { count?: number; authors?: string[] })[]; more: boolean; total: number } {
    const groups = `SELECT blueprint, ${DECISION} AS decision, max(version) AS latest,
        min(updated) AS oldest, count(*) AS n, json_group_array(DISTINCT by) AS authors
      FROM proposals WHERE ${editsOnly ? "status = 'applied'" : WAITING} ${blueprint ? "AND blueprint = ?" : ""}
      GROUP BY blueprint, decision`;
    const args = blueprint ? [blueprint] : [];
    const result = upTo(
      this.#sql,
      editsOnly ? MOST_PROPOSALS : MOST_WAITING,
      (r) => ({ ...proposalOf(r), ...(Number(r.edit) === 1 && { count: Number(r.n), authors: JSON.parse(String(r.authors)) as string[] }) }),
      `SELECT p.*, g.n, g.authors FROM (${groups}) g JOIN proposals p ON p.blueprint = g.blueprint
        AND (p.id = g.decision OR (g.decision = 0 AND p.version = g.latest AND p.edit = 1))
        ORDER BY ${editsOnly ? "p.updated DESC, p.id DESC" : "g.oldest, p.id"}`,
      ...args,
    );
    const total = result.more ? Number(this.#sql(`SELECT count(*) AS n FROM (${groups})`, ...args)[0]!.n) : result.rows.length;
    return { ...result, total };
  }

  /**
   * No list limit here. Only the endpoints need their texts. Keep a gap in older, individually decided edits visible.
   * notes: what was said on the edits the owner commented on or an agent answered, edit by edit.
   */
  look(id: string): { look: Look; notes: Note[]; diff: string } {
    const bp = this.get(id)!;
    const edits = this.#sql(`SELECT id, version, by, reason,
        (SELECT text FROM notes WHERE proposal = p.id AND kind = 'reply' AND revision = p.revision ORDER BY id DESC LIMIT 1) AS reply
      FROM proposals p WHERE blueprint = ? AND status = 'applied' AND edit = 1 ORDER BY version`, id)
      .map((r) => ({ id: Number(r.id), version: Number(r.version), by: String(r.by), reason: String(r.reason), ...(r.reply != null && { reply: String(r.reply) }) }));
    // A reply can reopen an edit older than the last combined look. Older files only have individual decisions.
    const base = Number(this.#sql(`SELECT coalesce(lookedThrough, (
      SELECT max(v.version) FROM versions v LEFT JOIN proposals p ON v.proposal = p.id
      WHERE v.blueprint = ? AND v.version < ? AND (v.proposal IS NULL OR p.status IN ('acknowledged', 'archived'))
    ), 0) AS base FROM blueprints WHERE id = ?`, id, edits[0]!.version, id)[0]!.base);
    const through = Number(this.#sql("SELECT max(id) AS last FROM notes")[0]!.last);
    const notes = this.#sql(`SELECT n.* FROM notes n JOIN proposals p ON n.proposal = p.id
      WHERE p.blueprint = ? AND ${IN_LOOK} ORDER BY p.version, n.id`, id).map(noteRowOf);
    return { look: { base, version: bp.version, through, edits }, notes, diff: unified(this.versionText(id, base)!, bp.text) };
  }

  /** Whether one of the look's notes on its edits up to `version` came after note `through`. */
  newsInLook(id: string, version: number, through: number): boolean {
    return this.#sql(`SELECT 1 FROM notes n JOIN proposals p ON n.proposal = p.id
      WHERE p.blueprint = ? AND ${IN_LOOK} AND p.version <= ? AND n.id > ? LIMIT 1`, id, version, through).length > 0;
  }

  notes(proposal: number): Note[] {
    return this.#sql(`SELECT * FROM notes WHERE proposal = ? ORDER BY id`, proposal).map(noteRowOf);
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

  // Writes.

  /** Bring back a removed blueprint, or restore an older text as the next version. */
  restore(id: string, by: string, target?: unknown, current?: unknown): { version: number } {
    const now = Date.now();
    const bp = this.get(id) ?? refuse(404, "not-found", `No blueprint ${id}.`);
    if (target !== undefined && (!Number.isSafeInteger(target) || Number(target) < 1)) refuse(400, "bad-version", "Choose a version to restore.");
    if (target !== undefined && current !== bp.version) refuse(409, "changed", "The blueprint changed. Read it again before restoring.");
    if (target === undefined && bp.text) refuse(409, "not-removed", `${id} isn't removed.`);
    const last = this.#sql(`SELECT version, text FROM versions WHERE blueprint = ? AND text != '' AND (? IS NULL OR version = ?) ORDER BY version DESC LIMIT 1`, id, target ?? null, target ?? null)[0]
      ?? refuse(409, "no-text", "There is no text to restore at that version.");
    if (last.text === bp.text) refuse(409, "no-change", "The blueprint already has this text.");
    const from = Number(last.version);
    const version = this.version(id, bp.kind, String(last.text), { by, reason: `Restored version ${from}` }, now);
    this.record("restored", id, 0, { title: titleOf(String(last.text)), version, from, by }, now);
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

  count(): number {
    return Number(this.#sql(`SELECT count(*) AS n FROM blueprints`)[0]?.n ?? 0);
  }

  /** Refuses a writer's next row of `table` once the file keeps MAX_ROWS of them. */
  room(table: keyof typeof MAX_ROWS) {
    const max = MAX_ROWS[table];
    if (Number(this.#sql(`SELECT count(*) AS n FROM ${table}`)[0]?.n ?? 0) >= max) refuse(507, "full", `This file keeps at most ${max.toLocaleString("en-US")} ${table}.`);
  }

  /** `text` as the blueprint's next version (or its first; "" removes it). Its number. */
  version(id: string, kind: Kind, text: string, made: { proposal?: number; by: string; reason: string }, now: number): number {
    const bp = this.get(id);
    const title = titleOf(text) ?? bp?.title ?? refuse(409, "no-title", 'The text would have no title (a "# " line).');
    const version = (bp?.version ?? 0) + 1;
    if (!bp) this.#sql(`INSERT INTO blueprints (id, title, kind, version, text, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, title, kind, version, text, now, now);
    else this.#sql(`UPDATE blueprints SET title = ?, version = ?, text = ?, updated = ? WHERE id = ?`, title, version, text, now, id);
    this.#sql(`INSERT INTO versions (blueprint, version, title, text, at, proposal, by, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, version, title, text, now, made.proposal ?? null, made.by, made.reason);
    return version;
  }

  /** The constraint an attempt to add these words made, if it is still there with them: other words are a constraint of their own. */
  attempted(blueprint: string, attempt: string, text: string): Constraint | undefined {
    const [r] = this.#sql(`SELECT * FROM constraints WHERE blueprint = ? AND attempt = ? AND text = ?`, blueprint, attempt, text);
    return r && constraintOf(r);
  }

  /** A constraint made (no `target`; `attempt`: by which try), changed, or removed (an empty `text`): what it is after, if it still is. */
  writeConstraint(blueprint: string, target: number | undefined, text: string, now: number, attempt?: string): Constraint | undefined {
    if (target === undefined) {
      const [r] = this.#sql(`INSERT INTO constraints (blueprint, text, created, updated, attempt) VALUES (?, ?, ?, ?, ?) RETURNING *`, blueprint, text, now, now, attempt ?? null);
      return constraintOf(r!);
    }
    if (!text) {
      this.#sql(`DELETE FROM constraints WHERE id = ?`, target);
      return undefined;
    }
    const [r] = this.#sql(`UPDATE constraints SET text = ?, updated = ? WHERE id = ? RETURNING *`, text, now, target);
    return constraintOf(r!);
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
