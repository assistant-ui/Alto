// Harvest's items: what agents post, kept in the file's own SQLite, and the
// state each one is triaged to. The file is the one place they live.
//
// Two triage them: a person on the page (list), and an agent through the
// webhook URL or the file's MCP server (listed and part to read; whole, at a
// URL the webhook signed). Every door
// marks the same way (parseMark, mark): each status but in-progress says why,
// in a note, and fixed also says where, in a link.
//
// An item an agent started is in-progress; one it puts off is snoozed until a
// time. Both go back to New by themselves (back): in-progress an hour after its
// last mark, snoozed at its time. Harvest itself sets that status ("harvest").

/** Park and kill are a person's buttons; an agent also says in-progress, snoozed, fixed, invalid or needs-owner. */
export const STATES = ["new", "in-progress", "snoozed", "park", "kill", "fixed", "invalid", "needs-owner"] as const;
export type State = (typeof STATES)[number];

/** What a client may say about where an item came from. Anything else in a post is dropped. */
export const FROM_KEYS = ["run", "card", "repo", "cwd", "commit"] as const;
export type From = Partial<Record<(typeof FROM_KEYS)[number], string>>;

/** An item in progress that nobody marks again for this long goes back to New. */
export const IN_PROGRESS_MS = 60 * 60_000;
/** The furthest a snooze reaches (a schedule's own limit is a year). */
export const MAX_SNOOZE_MS = 365 * 86_400_000;

/** A technical cap, so a runaway command can't fill the file (the platform's own webhook cap too). */
export const MAX_BYTES = 1024 * 1024;
/** How much of each item's text a list carries; get() has all of it. */
export const PREVIEW_CHARS = 4000;
/** The most of a webhook answer its sender gets (docs/backend.md, "Webhooks"): what an agent's calls fit in. */
export const ANSWER_CHARS = 2000;
/** How much of each item's text a signed read carries (index.ts): the CLI prints up to this much (its MAX_TEXT). */
export const WHOLE_CHARS = 64 * 1024;
/** A signed read's page: whole items while its JSON fits in this, and always one. */
export const READ_CHARS = 2_000_000;
/** Rows whole() reads for one page. */
const WHOLE_ROWS = 100;
/** An agent's note on its mark, and its links (a PR, a card): short, so a list's answer has room for text. */
export const NOTE_CHARS = 500;
export const MAX_LINKS = 3;
const LINK_CHARS = 200;
const MAX_FROM_CHARS = 1000;
const PAGE = 100;
/** Rows listed() reads for one answer: more than ever fit in 2,000 characters. */
const LISTED_ROWS = 50;
const ID = /^[A-Za-z0-9_-]{6,64}$/;
/** An http(s) URL, a card key (AUI-421) or a GitHub ref (assistant-ui/appOS#120). */
const LINK = /^(?:https?:\/\/\S+|[A-Z][A-Z0-9]{0,15}-\d{1,9}|[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,9})$/;

/** The last triage of an item that said why: the state it set, the note, and where it happened. An in-progress without a note keeps it. */
export interface Mark {
  state: State;
  note: string;
  links: string[];
  /** A snooze's end (ms): when it goes back to New. Only snoozed has one, and the item keeps it (Item.until), not the mark. */
  until?: number;
  /** When (ms). */
  at: number;
}

/** Who last set an item's status: a person on the page, an agent (the webhook URL, MCP, a CLI's token), or Harvest itself (back to New). */
export type By = "page" | "agent" | "harvest";

export interface Item {
  id: string;
  /** When it arrived (ms). */
  at: number;
  state: State;
  /** The text as posted; in a list, its first PREVIEW_CHARS. */
  text: string;
  /** The whole text's length in characters. */
  size: number;
  from: From;
  mark?: Mark;
  /** When its status last changed (ms), and who changed it; none while it was never triaged. */
  changed?: number;
  changedBy?: By;
  /** When it goes back to New by itself (ms): in-progress, an hour after its last mark; snoozed, at the snooze's end. */
  until?: number;
}

export interface Page {
  items: Item[];
  /** Pass as `before` for the next, older page. */
  next?: number;
  counts: Record<State, number>;
}

/** An item as an agent lists it. */
export interface Listed {
  id: string;
  /** When it arrived (ISO). */
  created: string;
  status: State;
  card?: string;
  repo?: string;
  /** Whole, or cut when it has fewer characters than size: part() gives the rest. */
  text: string;
  /** The whole text's length in characters (code points, as SQLite counts them). */
  size: number;
  note?: string;
  links?: string[];
  /** When its status last changed (ISO), and who changed it. */
  changed?: string;
  changedBy?: By;
  /** When it goes back to New by itself (ISO). */
  until?: string;
}

/** An item as the `marked` event carries it: as listed, and the status it had before (keep: an item kept before Keep went away, in build 11, back in New). */
export type Marked = Listed & { from: State | "keep" };

/** A change as the MCP server's events tell it: `posted` a new item, `marked` a status change. */
export type Told = { event: "posted"; item: Listed } | { event: "marked"; item: Marked };

export interface Query {
  /** Only this item (harvest show). */
  id?: string;
  state?: State;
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
export type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

export const isState = (v: unknown): v is State => typeof v === "string" && (STATES as readonly string[]).includes(v);

const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return `h_${btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_")}`;
};

/**
 * A post's body as an item: a JSON object with a string `text` (and `id` and
 * the From keys, if the client has them), or else the whole body as the text.
 */
export function parsePost(contentType: string | null, body: string): { text: string; id?: string; from: From } | { error: string } {
  let text = body;
  let id: string | undefined;
  const from: From = {};
  if ((contentType ?? "").toLowerCase().includes("json")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = undefined;
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && typeof (parsed as { text?: unknown }).text === "string") {
      const o = parsed as Record<string, unknown>;
      text = o.text as string;
      if (typeof o.id === "string" && ID.test(o.id)) id = o.id;
      Object.assign(from, originOf(o));
    }
  }
  if (!text.trim()) return { error: "Send some text: the body, or a JSON object's `text`." };
  return { text, ...(id && { id }), from };
}

/** Where a post says it came from, through any door (the webhook's JSON, MCP's post): the From keys it names, each cut short. */
export function originOf(o: Record<string, unknown>): From {
  const from: From = {};
  for (const k of FROM_KEYS) if (typeof o[k] === "string" && o[k]) from[k] = (o[k] as string).slice(0, MAX_FROM_CHARS);
  return from;
}

/**
 * A mark as any door sends it: { status, note?, links?, until? }. Every status but in-progress (an agent starting on it)
 * needs a note; fixed also needs a link; snoozed needs until (ms), when it comes back, and nothing else takes one. Keep,
 * gone since build 11, is refused with what to send instead.
 */
export function parseMark(o: Record<string, unknown>, now = Date.now()): Omit<Mark, "at"> | { error: string } {
  if (o.status === "keep") return { error: "Keep is gone: mark it park if it can wait, or in-progress if you're working on it." };
  if (!isState(o.status)) return { error: `status is one of ${STATES.join(", ")}.` };
  const note = typeof o.note === "string" ? o.note.trim() : "";
  if (!note && o.status !== "in-progress") return { error: "Say why in a note: every status but in-progress needs one." };
  // Its JSON, so an escaped note can't crowd a list's answer either.
  if (JSON.stringify(note).length > NOTE_CHARS + 2) return { error: `A note is at most ${NOTE_CHARS} characters.` };
  const links = o.links === undefined ? [] : o.links;
  if (!Array.isArray(links) || links.length > MAX_LINKS || !links.every((l) => typeof l === "string" && l.length <= LINK_CHARS && LINK.test(l)))
    return { error: `links: up to ${MAX_LINKS}, each a URL, a card key (AUI-1) or owner/repo#n.` };
  if (o.status === "fixed" && !links.length) return { error: "fixed needs a link: the PR, commit or card." };
  if (o.status !== "snoozed") return o.until === undefined ? { state: o.status, note, links: links as string[] } : { error: "until is for snoozed only." };
  const until = o.until;
  if (typeof until !== "number" || !Number.isSafeInteger(until) || until <= now || until > now + MAX_SNOOZE_MS)
    return { error: "snoozed needs until: when it comes back to New, within a year." };
  return { state: o.status, note, links: links as string[], until };
}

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
    // it goes back to New by itself (in-progress, snoozed), from build 7.
    for (const column of ["mark TEXT", "state_by TEXT", "back_at INTEGER"]) {
      try {
        sql(`ALTER TABLE items ADD COLUMN ${column}`);
      } catch {
        // Added already.
      }
    }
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

  /** A new item, state `new`. A client's id that is already here is the same post again (a webhook comes at least once): nothing changes. */
  add(post: { text: string; id?: string; from?: From }, now = Date.now()): { id: string; added: boolean } {
    const id = post.id ?? newId();
    const rows = this.#sql(`INSERT INTO items (id, at, text, src) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id`, id, now, post.text, JSON.stringify(post.from ?? {}));
    return { id, added: rows.length > 0 };
  }

  /** Newest first, with each text's first `chars`. */
  #select({ id, state, card, since, changedSince, before }: Query, chars: number, limit: number): Record<string, unknown>[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (id !== undefined) {
      where.push("id = ?");
      args.push(id);
    }
    if (state) {
      where.push("state = ?");
      args.push(state);
    }
    if (card) {
      where.push("json_extract(src, '$.card') = ?");
      args.push(card);
    }
    if (since !== undefined) {
      where.push("at >= ?");
      args.push(since);
    }
    if (changedSince !== undefined) {
      where.push("state_at >= ?");
      args.push(changedSince);
    }
    if (before !== undefined) {
      where.push("seq < ?");
      args.push(before);
    }
    return this.#sql(
      `SELECT seq, id, at, state, substr(text, 1, ${chars}) AS text, length(text) AS size, src, mark, state_at, state_by, back_at FROM items ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`,
      ...args,
      limit,
    );
  }

  /** Newest first, one page; every state unless one is named. */
  list({ limit = PAGE, ...query }: Query & { limit?: number } = {}): Page {
    const n = Math.max(1, Math.min(PAGE, Math.floor(limit)));
    const rows = this.#select(query, PREVIEW_CHARS, n + 1);
    const more = rows.length > n;
    const page = rows.slice(0, n);
    const counts = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<State, number>;
    for (const r of this.#sql(`SELECT state, count(*) AS n FROM items GROUP BY state`)) if (isState(r.state)) counts[r.state] = Number(r.n);
    return { items: page.map(itemOf), ...(more && { next: Number(page[page.length - 1]!.seq) }), counts };
  }

  /**
   * A page for an agent whose answer is at most `chars` of JSON (a webhook's answer is cut there): as many
   * items as fit, whole, newest first. An item too long to fit alone comes cut (part() has the rest).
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

  /**
   * A page of a signed read (index.ts): newest first, each text's first `chars` (code points, as `size` counts), as
   * many items as fit in `budget` characters of JSON, and always one. `next` as listed()'s: pass it as `before`.
   */
  whole(query: Query, chars: number, budget: number): { items: Listed[]; next?: number } {
    const rows = this.#select(query, chars, WHOLE_ROWS + 1);
    const items: Listed[] = [];
    let used = 0;
    for (const [i, row] of rows.entries()) {
      const item = listedOf(row);
      used += JSON.stringify(item).length + 1;
      // The next page starts with it.
      if (i === WHOLE_ROWS || (items.length > 0 && used > budget)) return { items, next: Number(row.seq) + 1 };
      items.push(item);
    }
    return { items };
  }

  /** An item's text from character `from` (code points, as `size` counts), as much as fits in `chars` of JSON. */
  part(id: string, from: number, chars: number): { id: string; from: number; text: string; size: number } | undefined {
    const [row] = this.#sql(`SELECT substr(text, ?, ?) AS text, length(text) AS size FROM items WHERE id = ?`, from + 1, chars, id);
    if (!row) return undefined;
    const answer = { id, from, text: String(row.text), size: Number(row.size) };
    return cut(answer, (t) => JSON.stringify({ ...answer, text: t }).length <= chars);
  }

  /** One item as an agent lists it, its text's first `chars` (the `posted` event's payload, mcp.ts). */
  listedOne(id: string, chars: number): Listed | undefined {
    const [row] = this.#sql(`SELECT id, at, state, substr(text, 1, ?) AS text, length(text) AS size, src, mark, state_at, state_by, back_at FROM items WHERE id = ?`, chars, id);
    return row && listedOf(row);
  }

  /** One item with its whole text. */
  get(id: string): Item | undefined {
    const [row] = this.#sql(`SELECT id, at, state, text, length(text) AS size, src, mark, state_at, state_by, back_at FROM items WHERE id = ?`, id);
    return row && itemOf(row);
  }

  /**
   * Triage, through any door, by `by`: the state, and the mark when it says something (an in-progress with no note and
   * no links changes the state only, so the item keeps the reason it had). In-progress goes back to New an
   * hour from now unless marked again; snoozed at its until. The state it had, or undefined when there is no such item.
   */
  mark(id: string, { until, ...mark }: Omit<Mark, "at">, by: By, now = Date.now()): State | undefined {
    const [row] = this.#sql(`SELECT state FROM items WHERE id = ?`, id);
    if (!row) return undefined;
    const back = mark.state === "in-progress" ? now + IN_PROGRESS_MS : mark.state === "snoozed" ? (until ?? null) : null;
    if (!mark.note && !mark.links.length) this.#sql(`UPDATE items SET state = ?, state_at = ?, state_by = ?, back_at = ? WHERE id = ?`, mark.state, now, by, back, id);
    else this.#sql(`UPDATE items SET state = ?, state_at = ?, state_by = ?, back_at = ?, mark = ? WHERE id = ?`, mark.state, now, by, back, JSON.stringify({ ...mark, at: now }), id);
    return isState(row.state) ? row.state : "new";
  }

  /** When the next item goes back to New by itself (ms), if any does. */
  nextBack(): number | undefined {
    const [row] = this.#sql(`SELECT min(back_at) AS at FROM items`);
    return typeof row?.at === "number" ? row.at : undefined;
  }

  /** Every item due by `now` back to New, set by Harvest itself, its mark saying why: each id and the state it had. */
  back(now = Date.now()): { id: string; from: State }[] {
    const due = this.#sql(`SELECT id, state FROM items WHERE back_at <= ?`, now);
    for (const r of due) {
      const note = r.state === "snoozed" ? "Its snooze ended." : "An hour in progress with no mark.";
      this.#sql(`UPDATE items SET state = 'new', state_at = ?, state_by = 'harvest', back_at = NULL, mark = ? WHERE id = ?`, now, JSON.stringify({ state: "new", note, links: [], at: now }), r.id);
    }
    return due.map((r) => ({ id: String(r.id), from: isState(r.state) ? r.state : "new" }));
  }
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
  const by = r.state_by === "page" || r.state_by === "agent" || r.state_by === "harvest" ? r.state_by : undefined;
  return {
    id: String(r.id),
    at: Number(r.at),
    state: isState(r.state) ? r.state : "new",
    text: String(r.text),
    size: Number(r.size),
    from: fromOf(r.src),
    ...(mark && { mark }),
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
    ...(card && { card }),
    ...(repo && { repo }),
    text: item.text,
    size: item.size,
    ...(item.mark?.note && { note: item.mark.note }),
    ...(item.mark && item.mark.links.length > 0 && { links: item.mark.links }),
    ...(item.changed !== undefined && { changed: new Date(item.changed).toISOString() }),
    ...(item.changedBy && { changedBy: item.changedBy }),
    ...(item.until !== undefined && { until: new Date(item.until).toISOString() }),
  };
}
