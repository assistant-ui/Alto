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
import {
  cut,
  factsOf,
  IN_PROGRESS_MS,
  isSource,
  isState,
  itemOf,
  listedOf,
  MAX_TEXT_BYTES,
  OPEN,
  PREVIEW_CHARS,
  rankOf,
  seenOf,
  SOURCES,
  STATES,
  stepOf,
  stepsOf,
  type By,
  type Dashboard,
  type Facts,
  type From,
  type Item,
  type Listed,
  type Mark,
  type Page,
  type Query,
  type Source,
  type State,
  type Step,
} from "./model";

/** States an item is done in: put back in New from one of them, it came back. */
const CLOSED: readonly State[] = ["fixed", "park", "kill", "invalid"];
/** The steps an item keeps (the newest). */
const MAX_STEPS = 200;
const PAGE = 100;
/** Rows listed() reads for one answer. */
const LISTED_ROWS = 50;

/** A SQL call as a Durable Object's `ctx.storage.sql.exec(...).toArray()` makes it. */
type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return `h_${btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_")}`;
};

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
      const part = cut(item, (t) => fits([{ ...item, text: t, rest: item.size }]));
      items.push({ ...part, rest: (query.from ?? 0) + [...part.text].length });
      return { items, next: seq };
    }
    // Every row read fit: there may be older ones.
    return rows.length === LISTED_ROWS ? { items, next: Number(rows[rows.length - 1]!.seq) } : { items };
  }

  /** One item as an agent lists it, its text's first `chars` (the `posted` event's payload). */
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
