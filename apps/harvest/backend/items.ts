// Harvest's items: what agents post, kept in the file's own SQLite, and the
// state each one is triaged to. The file is the one place they live.
//
// Two triage them: a person on the page (list, setState), and an agent through
// the webhook URL or the file's MCP server (listed and part to read, mark with
// a note and links).

/** Keep, park and kill are a person's buttons; an agent that triages also says fixed, invalid or needs-owner. */
export const STATES = ["new", "keep", "park", "kill", "fixed", "invalid", "needs-owner"] as const;
export type State = (typeof STATES)[number];

/** What a client may say about where an item came from. Anything else in a post is dropped. */
export const FROM_KEYS = ["run", "card", "repo", "cwd", "commit"] as const;
export type From = Partial<Record<(typeof FROM_KEYS)[number], string>>;

/** A technical cap, so a runaway command can't fill the file (the platform's own webhook cap too). */
export const MAX_BYTES = 1024 * 1024;
/** How much of each item's text a list carries; get() has all of it. */
export const PREVIEW_CHARS = 4000;
/** The most of a webhook answer its sender gets (docs/backend.md, "Webhooks"): what an agent's calls fit in. */
export const ANSWER_CHARS = 2000;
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

/** An agent's triage of an item: the state it set, why, and where it happened. A person's later triage keeps it. */
export interface Mark {
  state: State;
  note: string;
  links: string[];
  /** When (ms). */
  at: number;
}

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
}

export interface Query {
  state?: State;
  /** Only items posted with this --card. */
  card?: string;
  /** Only items that arrived at or after this (ms). */
  since?: number;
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
      for (const k of FROM_KEYS) if (typeof o[k] === "string" && o[k]) from[k] = (o[k] as string).slice(0, MAX_FROM_CHARS);
    }
  }
  if (!text.trim()) return { error: "Send some text: the body, or a JSON object's `text`." };
  return { text, ...(id && { id }), from };
}

/** An agent's mark as it sends it: { status, note, links? }. */
export function parseMark(o: Record<string, unknown>): Omit<Mark, "at"> | { error: string } {
  if (!isState(o.status)) return { error: `status is one of ${STATES.join(", ")}.` };
  const note = typeof o.note === "string" ? o.note.trim() : "";
  if (!note) return { error: "Say why in a note." };
  // Its JSON, so an escaped note can't crowd a list's answer either.
  if (JSON.stringify(note).length > NOTE_CHARS + 2) return { error: `A note is at most ${NOTE_CHARS} characters.` };
  const links = o.links === undefined ? [] : o.links;
  if (!Array.isArray(links) || links.length > MAX_LINKS || !links.every((l) => typeof l === "string" && l.length <= LINK_CHARS && LINK.test(l)))
    return { error: `links: up to ${MAX_LINKS}, each a URL, a card key (AUI-1) or owner/repo#n.` };
  if (o.status === "fixed" && !links.length) return { error: "fixed needs a link: the PR, commit or card." };
  return { state: o.status, note, links: links as string[] };
}

export class Items {
  readonly #sql: Sql;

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
    try {
      // An agent's mark (JSON), from build 3.
      sql(`ALTER TABLE items ADD COLUMN mark TEXT`);
    } catch {
      // Added already.
    }
  }

  /** A new item, state `new`. A client's id that is already here is the same post again (a webhook comes at least once): nothing changes. */
  add(post: { text: string; id?: string; from?: From }, now = Date.now()): { id: string; added: boolean } {
    const id = post.id ?? newId();
    const rows = this.#sql(`INSERT INTO items (id, at, text, src) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id`, id, now, post.text, JSON.stringify(post.from ?? {}));
    return { id, added: rows.length > 0 };
  }

  /** Newest first, with each text's first `chars`. */
  #select({ state, card, since, before }: Query, chars: number, limit: number): Record<string, unknown>[] {
    const where: string[] = [];
    const args: unknown[] = [];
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
    if (before !== undefined) {
      where.push("seq < ?");
      args.push(before);
    }
    return this.#sql(
      `SELECT seq, id, at, state, substr(text, 1, ${chars}) AS text, length(text) AS size, src, mark FROM items ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`,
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

  /** An item's text from character `from` (code points, as `size` counts), as much as fits in `chars` of JSON. */
  part(id: string, from: number, chars: number): { id: string; from: number; text: string; size: number } | undefined {
    const [row] = this.#sql(`SELECT substr(text, ?, ?) AS text, length(text) AS size FROM items WHERE id = ?`, from + 1, chars, id);
    if (!row) return undefined;
    const answer = { id, from, text: String(row.text), size: Number(row.size) };
    return cut(answer, (t) => JSON.stringify({ ...answer, text: t }).length <= chars);
  }

  /** One item as an agent lists it, its text's first `chars` (the `posted` event's payload, backend/mcp.ts). */
  listedOne(id: string, chars: number): Listed | undefined {
    const [row] = this.#sql(`SELECT id, at, state, substr(text, 1, ?) AS text, length(text) AS size, src, mark FROM items WHERE id = ?`, chars, id);
    return row && listedOf(row);
  }

  /** One item with its whole text. */
  get(id: string): Item | undefined {
    const [row] = this.#sql(`SELECT id, at, state, text, length(text) AS size, src, mark FROM items WHERE id = ?`, id);
    return row && itemOf(row);
  }

  /** Triage: false when there is no such item. */
  setState(id: string, state: State, now = Date.now()): boolean {
    return this.#sql(`UPDATE items SET state = ?, state_at = ? WHERE id = ? RETURNING id`, state, now, id).length > 0;
  }

  /** An agent's triage: the state, and its mark. false when there is no such item. */
  mark(id: string, mark: Omit<Mark, "at">, now = Date.now()): boolean {
    const json = JSON.stringify({ ...mark, at: now });
    return this.#sql(`UPDATE items SET state = ?, state_at = ?, mark = ? WHERE id = ? RETURNING id`, mark.state, now, json, id).length > 0;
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
  return { id: String(r.id), at: Number(r.at), state: isState(r.state) ? r.state : "new", text: String(r.text), size: Number(r.size), from: fromOf(r.src), ...(mark && { mark }) };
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
    ...(item.mark && { note: item.mark.note }),
    ...(item.mark && item.mark.links.length > 0 && { links: item.mark.links }),
  };
}
