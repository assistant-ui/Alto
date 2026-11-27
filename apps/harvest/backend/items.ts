// Harvest's items: what agents post, kept in the file's own SQLite, and the
// state a person triages each one to. The file is the one place they live.
//
// A later absorber (clustering, summaries) reads list() and writes setState()
// like the page does; v1 has none.

export const STATES = ["new", "keep", "park", "kill"] as const;
export type State = (typeof STATES)[number];

/** What a client may say about where an item came from. Anything else in a post is dropped. */
export const FROM_KEYS = ["run", "card", "repo", "cwd", "commit"] as const;
export type From = Partial<Record<(typeof FROM_KEYS)[number], string>>;

/** A technical cap, so a runaway command can't fill the file (the platform's own webhook cap too). */
export const MAX_BYTES = 1024 * 1024;
/** How much of each item's text a list carries; get() has all of it. */
export const PREVIEW_CHARS = 4000;
const MAX_FROM_CHARS = 1000;
const PAGE = 100;
const ID = /^[A-Za-z0-9_-]{6,64}$/;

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
}

export interface Page {
  items: Item[];
  /** Pass as `before` for the next, older page. */
  next?: number;
  counts: Record<State, number>;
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
  }

  /** A new item, state `new`. A client's id that is already here is the same post again (a webhook comes at least once): nothing changes. */
  add(post: { text: string; id?: string; from?: From }, now = Date.now()): { id: string; added: boolean } {
    const id = post.id ?? newId();
    const rows = this.#sql(`INSERT INTO items (id, at, text, src) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id`, id, now, post.text, JSON.stringify(post.from ?? {}));
    return { id, added: rows.length > 0 };
  }

  /** Newest first, one page; every state unless one is named. */
  list({ state, before, limit = PAGE }: { state?: State; before?: number; limit?: number } = {}): Page {
    const n = Math.max(1, Math.min(PAGE, Math.floor(limit)));
    const where: string[] = [];
    const args: unknown[] = [];
    if (state) {
      where.push("state = ?");
      args.push(state);
    }
    if (before !== undefined) {
      where.push("seq < ?");
      args.push(before);
    }
    const rows = this.#sql(
      `SELECT seq, id, at, state, substr(text, 1, ${PREVIEW_CHARS}) AS text, length(text) AS size, src FROM items ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`,
      ...args,
      n + 1,
    );
    const more = rows.length > n;
    const page = rows.slice(0, n);
    const counts = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<State, number>;
    for (const r of this.#sql(`SELECT state, count(*) AS n FROM items GROUP BY state`)) if (isState(r.state)) counts[r.state] = Number(r.n);
    return { items: page.map(itemOf), ...(more && { next: Number(page[page.length - 1]!.seq) }), counts };
  }

  /** One item with its whole text. */
  get(id: string): Item | undefined {
    const [row] = this.#sql(`SELECT id, at, state, text, length(text) AS size, src FROM items WHERE id = ?`, id);
    return row && itemOf(row);
  }

  /** Triage: false when there is no such item. */
  setState(id: string, state: State, now = Date.now()): boolean {
    return this.#sql(`UPDATE items SET state = ?, state_at = ? WHERE id = ? RETURNING id`, state, now, id).length > 0;
  }
}

function itemOf(r: Record<string, unknown>): Item {
  let from: From = {};
  try {
    from = JSON.parse(String(r.src)) as From;
  } catch {
    /* none */
  }
  return { id: String(r.id), at: Number(r.at), state: isState(r.state) ? r.state : "new", text: String(r.text), size: Number(r.size), from };
}
