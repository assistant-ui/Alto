// Harvest's items: what agents post, kept in the file's own SQLite, and the
// state each one is triaged to. The file is the one place they live.
//
// Two triage them: a person on the page (list), and an agent through the
// file's MCP server (listed). Every door marks the same way (parseMark, mark): each status but in-progress says why,
// in a note, and fixed also says where, in a link.
//
// An item an agent started is in-progress; one it puts off is snoozed until a
// time. Both go back to New by themselves (back): in-progress an hour after its
// last mark, snoozed at its time, and so does a park given a time. Harvest itself sets that status ("harvest").
//
// Each item has a source: a hunch review's finding (every item from before sources reads as one), an error case, or
// a slow-frame group (nomOS's bridge posts those two, AUI-907). An error or perf item has a key, its case's (ER-12,
// PF-3): a post with a key it has already updates that item in place (upsert), its text and its facts (severity,
// count, last seen, route, app), so a case is one item however often it comes. Every change to an item goes in its
// history; an item put back in New from fixed, park, kill or invalid came back, and says how often.

/** Park and kill are a person's buttons; an agent also says in-progress, snoozed, fixed, invalid or needs-owner. */
export const STATES = ["new", "in-progress", "snoozed", "park", "kill", "fixed", "invalid", "needs-owner"] as const;
export type State = (typeof STATES)[number];

/** Where an item came from: a review finding (and every item from before sources), an error case, a slow-frame group. */
export const SOURCES = ["review", "error", "perf"] as const;
export type Source = (typeof SOURCES)[number];
export const isSource = (v: unknown): v is Source => typeof v === "string" && (SOURCES as readonly string[]).includes(v);

/** An error or perf item's severity, as its case has it; the open ones list most severe first. */
export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** States an item is done in: put back in New from one of them, it came back. */
const CLOSED: readonly State[] = ["fixed", "park", "kill", "invalid"];
/** The states an item goes back to New from by itself: in-progress after an hour, snoozed at its until, park at its until when it has one. Every door schedules the return after such a mark. */
export const RETURNS: readonly State[] = ["in-progress", "snoozed", "park"];
/** The states the dashboard counts as open: waiting for someone to fix or decide it. */
export const OPEN: readonly State[] = ["new", "in-progress", "needs-owner"];

/** What an error or perf item says of its case beside its text, updated in place as the case moves. */
export interface Facts {
  severity?: Severity;
  /** How often it happened. */
  count?: number;
  /** When it was first and last seen (ISO). */
  firstSeen?: string;
  lastSeen?: string;
  /** The route or page it happened on, and the app or service. */
  route?: string;
  app?: string;
  /** The command that shows the case whole (nomos errors show ER-12). */
  show?: string;
  /** A slow-frame group's 95th percentile (ms). */
  p95?: number;
}
const FACT_STRINGS = ["firstSeen", "lastSeen", "route", "app", "show"] as const;
const FACT_CHARS = 300;
/** A case's key: ER-12, PF-3, up to 100 characters. */
export const isKey = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][\w.:-]{0,99}$/.test(v);

/** A post's facts, the known keys only, each checked and cut short; an error for anything else. */
export function parseFacts(raw: unknown): Facts | { error: string } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "facts is an object: severity, count, firstSeen, lastSeen, route, app, show, p95." };
  const o = raw as Record<string, unknown>;
  const facts: Facts = {};
  if (o.severity !== undefined) {
    if (!(SEVERITIES as readonly unknown[]).includes(o.severity)) return { error: `facts.severity is one of ${SEVERITIES.join(", ")}.` };
    facts.severity = o.severity as Severity;
  }
  for (const k of ["count", "p95"] as const)
    if (o[k] !== undefined) {
      if (typeof o[k] !== "number" || !Number.isFinite(o[k]) || (o[k] as number) < 0) return { error: `facts.${k} is a number, 0 or more.` };
      facts[k] = Math.round(o[k] as number);
    }
  for (const k of FACT_STRINGS)
    if (o[k] !== undefined) {
      if (typeof o[k] !== "string") return { error: `facts.${k} is a string.` };
      if ((k === "firstSeen" || k === "lastSeen") && Number.isNaN(Date.parse(o[k] as string))) return { error: `facts.${k} is a time (ISO 8601).` };
      if ((o[k] as string).trim()) facts[k] = (o[k] as string).trim().slice(0, FACT_CHARS);
    }
  return facts;
}

/** A severity as a number to sort by (critical 4, none 0). */
const rankOf = (s: Severity | undefined) => (s ? SEVERITIES.indexOf(s) + 1 : 0);

/** One change in an item's history: posted, its facts' severity changed (updated), a status set (marked), or Harvest's own return to New (back). */
export interface Step {
  at: number;
  what: "posted" | "updated" | "marked" | "back";
  state?: State;
  note?: string;
  by?: By;
}
/** The steps an item keeps (the newest). */
const MAX_STEPS = 200;

/** What a client may say about where an item came from. Anything else in a post is dropped. */
const FROM_KEYS = ["run", "card", "repo", "cwd", "commit"] as const;
export type From = Partial<Record<(typeof FROM_KEYS)[number], string>>;

/** An item in progress that nobody marks again for this long goes back to New. */
export const IN_PROGRESS_MS = 60 * 60_000;
/** The furthest a snooze reaches (a schedule's own limit is a year). */
const MAX_SNOOZE_MS = 365 * 86_400_000;

/** A technical cap, so a runaway command can't fill the file. */
export const MAX_BYTES = 1024 * 1024;
/** All items' text, far past real use and under the file's quota, so a full Harvest still takes marks. */
export const MAX_TEXT_BYTES = 100 * MAX_BYTES;
/** How much of each item's text a list carries; get() has all of it. */
export const PREVIEW_CHARS = 4000;
/** An agent's note on its mark, and its links (a PR, a card): short, so a list's answer has room for text. */
const NOTE_CHARS = 500;
const MAX_LINKS = 3;
const LINK_CHARS = 200;
const MAX_FROM_CHARS = 1000;
const PAGE = 100;
/** Rows listed() reads for one answer. */
const LISTED_ROWS = 50;
/** An http(s) URL, a card key (AUI-421) or a GitHub ref (assistant-ui/appOS#120). */
const LINK = /^(?:https?:\/\/\S+|[A-Z][A-Z0-9]{0,15}-\d{1,9}|[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,9})$/;

/** The last triage of an item that said why: the state it set, the note, and where it happened. An in-progress without a note keeps it. */
export interface Mark {
  state: State;
  note: string;
  links: string[];
  /** A snooze's or a park's end (ms): when it goes back to New. The item keeps it (Item.until), not the mark. */
  until?: number;
  /** When (ms). */
  at: number;
}

/** Who last set an item's status: a person on the page, an agent (MCP, a CLI's token), or Harvest itself (back to New). */
export type By = "page" | "agent" | "harvest";

export interface Item {
  id: string;
  /** When it arrived (ms). */
  at: number;
  state: State;
  source: Source;
  /** An error or perf item's case (ER-12, PF-3): one item per key and source. */
  key?: string;
  facts?: Facts;
  /** How often it was put back in New from fixed, park, kill or invalid, and when last (ms). */
  cameBack?: { times: number; at: number };
  /** Every change to it, oldest first (get() only). */
  history?: Step[];
  /** The text as posted; in a list, its first PREVIEW_CHARS. */
  text: string;
  /** The whole text's length in characters. */
  size: number;
  from: From;
  mark?: Mark;
  /** When a post last replaced its text and facts (ms); none while it was never replaced. */
  updated?: number;
  /** When its status last changed (ms), and who changed it; none while it was never triaged. */
  changed?: number;
  changedBy?: By;
  /** When it goes back to New by itself (ms): in-progress, an hour after its last mark; snoozed, at the snooze's end; park, at its end when it has one. */
  until?: number;
}

export interface Page {
  items: Item[];
  /** Pass as `before` for the next, older page (as `offset` when sorted). */
  next?: number;
  /** The items in each state, of the source asked for (all sources when none was). */
  counts: Record<State, number>;
  /** The items of each source. */
  sources: Record<Source, number>;
}

/** A source's dashboard (GET /dashboard): its counts, what's open (most severe, then most recently seen), what came back while open, and what's parked. */
export interface Dashboard {
  source: Source;
  counts: Record<State, number>;
  sources: Record<Source, number>;
  open: Item[];
  back: Item[];
  /** How many came back in all (`back` is the first rows of them). */
  backCount: number;
  parked: Item[];
}

/** An item as an agent lists it. */
export interface Listed {
  id: string;
  /** When it arrived (ISO). */
  created: string;
  status: State;
  /** review (every item from before sources), error or perf. */
  source: Source;
  key?: string;
  facts?: Facts;
  card?: string;
  repo?: string;
  /** How often it came back (put back in New from fixed, park, kill or invalid), and when last (ISO). */
  cameBack?: { times: number; last: string };
  /** Every change to it, oldest first, each time ISO (a list by id only). */
  history?: (Omit<Step, "at"> & { at: string })[];
  /** Whole, or cut when it has fewer characters than size. */
  text: string;
  /** The whole text's length in characters (code points, as SQLite counts them). */
  size: number;
  /** When a post under its key last replaced its text (ISO): a read in parts that sees it change starts again. */
  updated?: string;
  note?: string;
  links?: string[];
  /** When its status last changed (ISO), and who changed it. */
  changed?: string;
  changedBy?: By;
  /** When it goes back to New by itself (ISO). */
  until?: string;
}

/** An item as the `marked` event carries it: as listed, and the status it had before (keep: an item kept before Keep went away, in build 11, back in New). */
type Marked = Listed & { from: State | "keep" };

/** A change as the MCP server's events tell it: `posted` a new item, `marked` a status change. */
export type Told = { event: "posted"; item: Listed } | { event: "marked"; item: Marked };

export interface Query {
  /** Only this item (harvest show). */
  id?: string;
  /** With id: its text from this character on (0-based, in characters as size counts them), for an item a list cut. */
  from?: number;
  state?: State;
  /** Only items in one of these states. */
  states?: readonly State[];
  /** Only items of this source (review: also those from before sources). */
  source?: Source;
  /** Only the item with this key (with source). */
  key?: string;
  /** Only items that came back. */
  cameBack?: boolean;
  /** Most severe first, then most recently seen; a page's next is then an offset. */
  sort?: "severity" | "came-back";
  offset?: number;
  /** Only items posted with this --card. */
  card?: string;
  /** Only items that arrived at or after this (ms). */
  since?: number;
  /** Only items whose status changed at or after this (ms). */
  changedSince?: number;
  /** A page's `next`: only items older than it. */
  before?: number;
}

/** A SQL call as a Durable Object's `ctx.storage.sql.exec(...).toArray()` makes it. */
type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

export const isState = (v: unknown): v is State => typeof v === "string" && (STATES as readonly string[]).includes(v);

const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return `h_${btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_")}`;
};

/** Where a post says it came from (MCP's post): the From keys it names, each cut short. */
export function originOf(o: Record<string, unknown>): From {
  const from: From = {};
  for (const k of FROM_KEYS) if (typeof o[k] === "string" && o[k]) from[k] = (o[k] as string).slice(0, MAX_FROM_CHARS);
  return from;
}

/**
 * A mark as any door sends it: { status, note?, links?, until? }. Every status but in-progress (an agent starting on it)
 * needs a note; fixed also needs a link; snoozed needs until (ms), when it comes back, park may take one, and nothing else does. Keep,
 * gone since build 11, is refused with what to send instead.
 */
export function parseMark(o: Record<string, unknown>): Omit<Mark, "at"> | { error: string } {
  const now = Date.now();
  if (o.status === "keep") return { error: "Keep is gone: mark it park if it can wait, or in-progress if you're working on it." };
  if (!isState(o.status)) return { error: `status is one of ${STATES.join(", ")}.` };
  const note = typeof o.note === "string" ? o.note.trim() : "";
  if (!note && o.status !== "in-progress") return { error: "Say why in a note: every status but in-progress needs one." };
  // Its JSON, so an escaped note can't crowd a list's answer either.
  if (JSON.stringify(note).length > NOTE_CHARS + 2) return { error: `A note is at most ${NOTE_CHARS} characters.` };
  const links = o.links === undefined ? [] : o.links;
  if (!Array.isArray(links) || links.length > MAX_LINKS || !links.every((l) => typeof l === "string" && l.length <= LINK_CHARS && LINK.test(l)))
    return { error: `A link is a URL, a card key (AUI-1) or owner/repo#n, up to ${MAX_LINKS}.` };
  if (o.status === "fixed" && !links.length) return { error: "fixed needs a link: the PR, commit or card." };
  // A park may say when it ends (a known error case's expiry); a snooze must.
  if (o.status !== "snoozed" && (o.status !== "park" || o.until === undefined)) return o.until === undefined ? { state: o.status, note, links: links as string[] } : { error: "until is for snoozed and park only." };
  const until = o.until;
  if (until === undefined) return { error: "snoozed needs until: when it comes back to New." };
  if (typeof until !== "number" || !Number.isSafeInteger(until) || until <= now || until > now + MAX_SNOOZE_MS)
    return { error: "until is a time within the next year: when it comes back to New." };
  return { state: o.status, note, links: links as string[], until };
}

/** The columns every read takes, the text as `text`. */
const COLUMNS = "seq, id, at, state, length(text) AS size, src, mark, state_at, state_by, back_at, source, key, facts, came_back, came_back_at, updated_at";

export class Items {
  readonly #sql: Sql;
  /** The items this start moved from keep back to New. */
  readonly unkept: string[] = [];

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS items (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      at INTEGER NOT NULL,
      text TEXT NOT NULL,
      src TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'new',
      state_at INTEGER
    )`);
    sql(`CREATE INDEX IF NOT EXISTS items_by_state ON items (state, seq)`);
    // Columns later builds added: an agent's mark (JSON), from build 3; who last set the status (By), from build 4; when
    // it goes back to New by itself (in-progress, snoozed), from build 7; its source (null: a review's, as every item
    // from before), its case's key, its facts (JSON), their severity's rank and last seen (ms) to sort by, when its
    // facts last changed, and how often and when it came back, from build 21 (AUI-907).
    for (const column of ["mark TEXT", "state_by TEXT", "back_at INTEGER", "source TEXT", "key TEXT", "facts TEXT", "rank INTEGER", "seen INTEGER", "updated_at INTEGER", "came_back INTEGER", "came_back_at INTEGER"]) {
      try {
        sql(`ALTER TABLE items ADD COLUMN ${column}`);
      } catch {
        // Added already.
      }
    }
    sql(`CREATE UNIQUE INDEX IF NOT EXISTS items_by_key ON items (source, key) WHERE key IS NOT NULL`);
    // Each item's history, from build 21: an item from before has none, and reads as posted and its last mark (stepsOf).
    sql(`CREATE TABLE IF NOT EXISTS steps (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, at INTEGER NOT NULL, what TEXT NOT NULL, state TEXT, note TEXT, by TEXT)`);
    sql(`CREATE INDEX IF NOT EXISTS steps_by_item ON steps (id, seq)`);
    // Keep, until build 10: each kept item goes back to New, set by Harvest itself, so it's triaged again. Its mark
    // says so and keeps the note and links it had, and so does a keep's mark that an in-progress with no note left on
    // another item. Once done, nothing is kept. CASE, so a mark that isn't JSON is passed over, never an error.
    const now = Date.now();
    const kept = sql(`SELECT id, state, mark FROM items WHERE state = 'keep' OR CASE WHEN json_valid(mark) THEN json_extract(mark, '$.state') END = 'keep'`);
    for (const r of kept) {
      let old: Partial<Mark> | null = null;
      try {
        old = JSON.parse(String(r.mark)) as Partial<Mark> | null;
      } catch {
        // No mark.
      }
      const state: State = r.state === "keep" || !isState(r.state) ? "new" : r.state;
      const note = old?.note ? `Was kept (Keep is gone): ${old.note}` : "Was kept (Keep is gone).";
      const mark = JSON.stringify({ state, note, links: Array.isArray(old?.links) ? old.links : [], at: now } satisfies Mark);
      if (r.state === "keep") {
        sql(`UPDATE items SET state = 'new', state_at = ?, state_by = 'harvest', back_at = NULL, mark = ? WHERE id = ?`, now, mark, r.id);
        this.unkept.push(String(r.id));
      } else sql(`UPDATE items SET mark = ? WHERE id = ?`, mark, r.id);
    }
  }

  /**
   * An item from before steps (build 21) has none, and reads as posted and its last mark (stepsOf): those are written
   * as its first steps before anything changes it, so its first new step adds to them instead of standing alone.
   */
  #keepHistory(id: string) {
    if (this.#sql(`SELECT 1 FROM steps WHERE id = ? LIMIT 1`, id).length) return;
    const [row] = this.#sql(`SELECT ${COLUMNS} FROM items WHERE id = ?`, id);
    if (!row) return;
    for (const step of stepsOf(itemOf({ ...row, text: "" }), [])) this.#step(id, step);
  }

  /** One step in an item's history; the oldest go past MAX_STEPS. */
  #step(id: string, step: Step) {
    this.#sql(`INSERT INTO steps (id, at, what, state, note, by) VALUES (?, ?, ?, ?, ?, ?)`, id, step.at, step.what, step.state ?? null, step.note ?? null, step.by ?? null);
    this.#sql(`DELETE FROM steps WHERE id = ? AND seq NOT IN (SELECT seq FROM steps WHERE id = ? ORDER BY seq DESC LIMIT ?)`, id, id, MAX_STEPS);
  }

  /** The items' text has reached MAX_TEXT_BYTES. octet_length reads each row's header, not its text. */
  full(): boolean {
    return Number(this.#sql(`SELECT total(octet_length(text)) AS n FROM items`)[0]!.n) >= MAX_TEXT_BYTES;
  }

  /** A new item, state `new`. */
  add(post: { text: string; from?: From; source?: Source; key?: string; facts?: Facts }): string {
    const now = Date.now();
    const id = newId();
    const facts = post.facts && Object.keys(post.facts).length ? post.facts : undefined;
    this.#sql(
      `INSERT INTO items (id, at, text, src, source, key, facts, rank, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, now, post.text, JSON.stringify(post.from ?? {}), post.source && post.source !== "review" ? post.source : null, post.key ?? null,
      facts ? JSON.stringify(facts) : null, rankOf(facts?.severity), seenOf(facts) ?? now,
    );
    this.#step(id, { at: now, what: "posted" });
    return id;
  }

  /**
   * A post with a key: the item of that source and key, its text and facts made the post's (a change of severity goes
   * in its history), or a new one. Its status stays as it is: the poster marks it (back to New when its case came back).
   */
  upsert(post: { text: string; from?: From; source: Source; key: string; facts?: Facts }): { id: string; created: boolean } {
    const source = post.source === "review" ? null : post.source;
    const [row] = this.#sql(`SELECT id, facts FROM items WHERE source IS ? AND key = ?`, source, post.key);
    if (!row) return { id: this.add(post), created: true };
    const id = String(row.id);
    const before = factsOf(row.facts);
    this.#keepHistory(id);
    const facts = post.facts ?? {};
    const now = Date.now();
    this.#sql(`UPDATE items SET text = ?, facts = ?, rank = ?, seen = coalesce(?, seen), updated_at = ? WHERE id = ?`, post.text, Object.keys(facts).length ? JSON.stringify(facts) : null, rankOf(facts.severity), seenOf(facts) ?? null, now, id);
    if ((before?.severity ?? undefined) !== facts.severity) this.#step(id, { at: now, what: "updated", note: `Severity ${before?.severity ?? "none"} → ${facts.severity ?? "none"}` });
    return { id, created: false };
  }

  /** Newest first (or as `sort` says), with each text's first `chars`. */
  #select({ id, from = 0, state, states, source, key, cameBack, sort, offset, card, since, changedSince, before }: Query, chars: number, limit: number): Record<string, unknown>[] {
    const where: string[] = [];
    const args: unknown[] = [];
    const is = (clause: string, ...values: unknown[]) => {
      where.push(clause);
      args.push(...values);
    };
    if (id !== undefined) is("id = ?", id);
    if (state) is("state = ?", state);
    if (states?.length) is(`state IN (${states.map(() => "?").join(", ")})`, ...states);
    if (source) is("coalesce(source, 'review') = ?", source);
    if (key !== undefined) is("key = ?", key);
    if (cameBack) where.push("came_back_at IS NOT NULL");
    if (card) is("json_extract(src, '$.card') = ?", card);
    if (since !== undefined) is("at >= ?", since);
    if (changedSince !== undefined) is("state_at >= ?", changedSince);
    if (before !== undefined && !sort) is("seq < ?", before);
    const order = sort === "severity" ? "coalesce(rank, 0) DESC, coalesce(seen, at) DESC, seq DESC" : sort === "came-back" ? "came_back_at DESC, seq DESC" : "seq DESC";
    return this.#sql(
      `SELECT ${COLUMNS}, substr(text, ${from + 1}, ${chars}) AS text FROM items ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ? OFFSET ?`,
      ...args,
      limit,
      sort ? (offset ?? 0) : 0,
    );
  }

  /** The items in each state (of one source, or all), and the items of each source. */
  #counts(source?: Source): { counts: Record<State, number>; sources: Record<Source, number> } {
    const counts = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<State, number>;
    const sources = Object.fromEntries(SOURCES.map((s) => [s, 0])) as Record<Source, number>;
    for (const r of this.#sql(`SELECT coalesce(source, 'review') AS source, state, count(*) AS n FROM items GROUP BY 1, 2`)) {
      if (isSource(r.source)) sources[r.source] += Number(r.n);
      if (isState(r.state) && (!source || r.source === source)) counts[r.state] += Number(r.n);
    }
    return { counts, sources };
  }

  /** Newest first, one page; every state unless one is named. */
  list(query: Query = {}): Page {
    const rows = this.#select(query, PREVIEW_CHARS, PAGE + 1);
    const more = rows.length > PAGE;
    const page = rows.slice(0, PAGE);
    const next = !more ? undefined : query.sort ? (query.offset ?? 0) + PAGE : Number(page[page.length - 1]!.seq);
    return { items: page.map(itemOf), ...(next !== undefined && { next }), ...this.#counts(query.source) };
  }

  /** A source's dashboard: what's open, most severe first then most recently seen; what of it came back; what's parked, with why and until when. */
  dashboard(source: Source, rows = 50): Dashboard {
    const read = (q: Query) => this.#select({ source, ...q }, PREVIEW_CHARS, rows).map(itemOf);
    return {
      source,
      ...this.#counts(source),
      open: read({ states: OPEN, sort: "severity" }),
      back: read({ states: OPEN, cameBack: true, sort: "came-back" }),
      backCount: Number(this.#sql(`SELECT count(*) AS n FROM items WHERE coalesce(source, 'review') = ? AND state IN (${OPEN.map(() => "?").join(", ")}) AND came_back_at IS NOT NULL`, source, ...OPEN)[0]?.n ?? 0),
      parked: read({ state: "park", sort: "severity" }),
    };
  }

  /**
   * A page for an agent whose answer is at most `chars` of JSON: as many items as fit, whole, newest first. An item
   * too long to fit alone comes cut.
   */
  listed(query: Query, chars: number): { items: Listed[]; next?: number } {
    const items: Listed[] = [];
    // `next` is a seq (at most 2^53, 16 digits): count it at its longest.
    const fits = (page: Listed[]) => JSON.stringify({ items: page, next: Number.MAX_SAFE_INTEGER }).length <= chars;
    const rows = this.#select(query, chars, LISTED_ROWS);
    for (const row of rows) {
      const seq = Number(row.seq);
      const item = listedOf(row);
      if (fits([...items, item])) {
        items.push(item);
        continue;
      }
      // The next page starts with it.
      if (items.length) return { items, next: seq + 1 };
      items.push(cut(item, (t) => fits([{ ...item, text: t }])));
      return { items, next: seq };
    }
    // Every row read fit: there may be older ones.
    return rows.length === LISTED_ROWS ? { items, next: Number(rows[rows.length - 1]!.seq) } : { items };
  }

  /** One item as an agent lists it, its text's first `chars` (the `posted` event's payload, mcp.ts). */
  listedOne(id: string, chars: number): Listed | undefined {
    const [row] = this.#sql(`SELECT ${COLUMNS}, substr(text, 1, ?) AS text FROM items WHERE id = ?`, chars, id);
    return row && listedOf(row);
  }

  /** One item with its whole text and its history. */
  get(id: string): Item | undefined {
    const [row] = this.#sql(`SELECT ${COLUMNS}, text FROM items WHERE id = ?`, id);
    if (!row) return undefined;
    const item = itemOf(row);
    const steps = this.#sql(`SELECT at, what, state, note, by FROM steps WHERE id = ? ORDER BY seq`, id).map(stepOf);
    return { ...item, history: stepsOf(item, steps) };
  }

  /**
   * Triage, through any door, by `by`: the state, and the mark when it says something (an in-progress with no note and
   * no links changes the state only, so the item keeps the reason it had). In-progress goes back to New an
   * hour from now unless marked again; snoozed at its until, and park when it has one. Back in New from fixed, park,
   * kill or invalid, it came back. The state it had, or undefined when there is no such item.
   */
  mark(id: string, { until, ...mark }: Omit<Mark, "at">, by: By): State | undefined {
    const now = Date.now();
    const [row] = this.#sql(`SELECT state FROM items WHERE id = ?`, id);
    if (!row) return undefined;
    const was: State = isState(row.state) ? row.state : "new";
    this.#keepHistory(id);
    const back = mark.state === "in-progress" ? now + IN_PROGRESS_MS : mark.state === "snoozed" || mark.state === "park" ? (until ?? null) : null;
    const came = mark.state === "new" && CLOSED.includes(was);
    if (!mark.note && !mark.links.length) this.#sql(`UPDATE items SET state = ?, state_at = ?, state_by = ?, back_at = ? WHERE id = ?`, mark.state, now, by, back, id);
    else this.#sql(`UPDATE items SET state = ?, state_at = ?, state_by = ?, back_at = ?, mark = ? WHERE id = ?`, mark.state, now, by, back, JSON.stringify({ ...mark, at: now }), id);
    if (came) this.#sql(`UPDATE items SET came_back = coalesce(came_back, 0) + 1, came_back_at = ? WHERE id = ?`, now, id);
    this.#step(id, { at: now, what: "marked", state: mark.state, ...(mark.note && { note: mark.note }), by });
    return was;
  }

  /** When the file last changed (ms): its newest post, status change or facts' update; 0 while it has no items. */
  lastChange(): number {
    const [row] = this.#sql(`SELECT max(max(at, coalesce(state_at, 0), coalesce(updated_at, 0))) AS at FROM items`);
    return typeof row?.at === "number" ? row.at : 0;
  }

  /** When the next item goes back to New by itself (ms), if any does. */
  nextBack(): number | undefined {
    const [row] = this.#sql(`SELECT min(back_at) AS at FROM items`);
    return typeof row?.at === "number" ? row.at : undefined;
  }

  /** Every item due by `now` back to New, set by Harvest itself, its mark saying why: each id and the state it had. A park that ended came back. */
  back(): { id: string; from: State }[] {
    const now = Date.now();
    const due = this.#sql(`SELECT id, state FROM items WHERE back_at <= ?`, now);
    for (const r of due) {
      this.#keepHistory(String(r.id));
      const note = r.state === "snoozed" ? "Its snooze ended." : r.state === "park" ? "Its park ended." : "An hour in progress with no mark.";
      this.#sql(`UPDATE items SET state = 'new', state_at = ?, state_by = 'harvest', back_at = NULL, mark = ? WHERE id = ?`, now, JSON.stringify({ state: "new", note, links: [], at: now }), r.id);
      if (r.state === "park") this.#sql(`UPDATE items SET came_back = coalesce(came_back, 0) + 1, came_back_at = ? WHERE id = ?`, now, r.id);
      this.#step(String(r.id), { at: now, what: "back", state: "new", note, by: "harvest" });
    }
    return due.map((r) => ({ id: String(r.id), from: isState(r.state) ? r.state : "new" }));
  }
}

/** When facts say it was last seen (ms), if they do. */
function seenOf(facts: Facts | undefined): number | undefined {
  const at = facts?.lastSeen ? Date.parse(facts.lastSeen) : NaN;
  return Number.isNaN(at) ? undefined : at;
}

function factsOf(raw: unknown): Facts | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const f = parseFacts(JSON.parse(raw));
    return "error" in f || !Object.keys(f).length ? undefined : f;
  } catch {
    return undefined;
  }
}

function stepOf(r: Record<string, unknown>): Step {
  const by = r.by === "page" || r.by === "agent" || r.by === "harvest" ? r.by : undefined;
  const what = r.what === "posted" || r.what === "updated" || r.what === "marked" || r.what === "back" ? r.what : "marked";
  return { at: Number(r.at), what, ...(isState(r.state) && { state: r.state }), ...(typeof r.note === "string" && r.note && { note: r.note }), ...(by && { by }) };
}

/** An item's history: its steps, or for one from before steps were kept, its arrival and its last mark. */
function stepsOf(item: Item, steps: Step[]): Step[] {
  if (steps.length) return steps;
  const posted: Step = { at: item.at, what: "posted" };
  const m = item.mark;
  return m ? [posted, { at: item.changed ?? m.at, what: item.changedBy === "harvest" ? "back" : "marked", state: item.state, ...(m.note && { note: m.note }), ...(item.changedBy && { by: item.changedBy }) }] : [posted];
}

/** The longest start of `o.text` that `fits` (never half a surrogate pair). */
function cut<T extends { text: string }>(o: T, fits: (text: string) => boolean): T {
  let lo = 0;
  let hi = o.text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(o.text.slice(0, mid))) lo = mid;
    else hi = mid - 1;
  }
  const code = o.text.charCodeAt(lo - 1);
  if (lo > 0 && code >= 0xd800 && code <= 0xdbff) lo--;
  return { ...o, text: o.text.slice(0, lo) };
}

function markOf(raw: unknown): Mark | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const m = JSON.parse(raw) as Mark;
    return isState(m.state) ? m : undefined;
  } catch {
    return undefined;
  }
}

function fromOf(raw: unknown): From {
  try {
    return JSON.parse(String(raw)) as From;
  } catch {
    return {};
  }
}

function itemOf(r: Record<string, unknown>): Item {
  const mark = markOf(r.mark);
  const facts = factsOf(r.facts);
  const by = r.state_by === "page" || r.state_by === "agent" || r.state_by === "harvest" ? r.state_by : undefined;
  return {
    id: String(r.id),
    at: Number(r.at),
    state: isState(r.state) ? r.state : "new",
    text: String(r.text),
    size: Number(r.size),
    from: fromOf(r.src),
    source: isSource(r.source) ? r.source : "review",
    ...(typeof r.key === "string" && { key: r.key }),
    ...(facts && { facts }),
    ...(typeof r.came_back_at === "number" && { cameBack: { times: Number(r.came_back ?? 1), at: r.came_back_at } }),
    ...(mark && { mark }),
    ...(typeof r.updated_at === "number" && { updated: r.updated_at }),
    ...(typeof r.state_at === "number" && { changed: r.state_at }),
    ...(by && { changedBy: by }),
    ...(typeof r.back_at === "number" && { until: r.back_at }),
  };
}

/** Provenance that a list has room for: short (a card key, owner/repo), else left to the page. */
const short = (s: string | undefined) => (s && JSON.stringify(s).length <= 102 ? s : undefined);

function listedOf(r: Record<string, unknown>): Listed {
  const item = itemOf(r);
  const card = short(item.from.card);
  const repo = short(item.from.repo);
  return {
    id: item.id,
    created: new Date(item.at).toISOString(),
    status: item.state,
    source: item.source,
    ...(item.key && { key: item.key }),
    ...(item.facts && { facts: item.facts }),
    ...(card && { card }),
    ...(repo && { repo }),
    text: item.text,
    size: item.size,
    ...(typeof r.updated_at === "number" && { updated: new Date(r.updated_at).toISOString() }),
    ...(item.mark?.note && { note: item.mark.note }),
    ...(item.mark && item.mark.links.length > 0 && { links: item.mark.links }),
    ...(item.changed !== undefined && { changed: new Date(item.changed).toISOString() }),
    ...(item.changedBy && { changedBy: item.changedBy }),
    ...(item.until !== undefined && { until: new Date(item.until).toISOString() }),
    ...(item.cameBack && { cameBack: { times: item.cameBack.times, last: new Date(item.cameBack.at).toISOString() } }),
  };
}
