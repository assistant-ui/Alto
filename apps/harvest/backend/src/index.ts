// Harvest's LiveWorker (appos.actors.Harvest): one file of feedback that
// agents post to and a person triages. Its items live in this LiveWorker's
// own SQLite (items.ts).
//
//   POST <the file's webhook URL>   from anyone who has the URL (no sign-in,
//       for now). A webhook answer is at most 2,000 characters (docs/backend.md,
//       "Webhooks"), and the URL takes POSTs only, so each call says what it is:
//     an item: a JSON object { text, id?, run?, card?, repo?, cwd?, commit? }
//       or any other body as the text, up to 1 MB. Answers { id }. On a host
//       behind a tailnet the URL is appOS's relay, which answers 202 itself; a
//       client that wants to know the id sends its own.
//     an agent's triage: a JSON object with `op` (and `text: ""`, so a Harvest
//       from before triage refuses it rather than keeping it as an item):
//       { op: "list", id?, status?, card?, since?, changedSince?, before? }
//            newest first, as many as fit: { items: [{ id, created, status,
//            card?, repo?, text, size, note?, links?, changed?, changedBy? }],
//            next? }. Pass next as before for more. changedSince (ms): only
//            items whose status changed since (changed, by "page" or "agent").
//       { op: "list", …, whole: true }   { url }: a URL this LiveWorker signed
//            for that one listing, good for READ_TTL seconds. A GET there
//            answers { items, next? }, each text whole up to WHOLE_CHARS, as
//            many as fit in READ_CHARS, and next the next page's signed URL.
//            One webhook call reads a whole listing (harvest list) or item
//            (harvest show, by id), not 2,000 characters at a time, and its
//            GETs aren't webhook deliveries (120 a minute) but signed reads
//            (600). Without an address to sign at, the answer is the page.
//       { op: "get", id, from? }   the text from character `from`: { id, from, text, size }
//       { op: "mark", id, status, note?, links?, until? }   triage it: { id, status }
//     Only who has the webhook URL gets a signed read's URL, and it reads
//     no more than their own list calls could.
//   Through appOS, signed in (the page):
//     GET  /items?state=<state>&before=<n>   newest first
//     GET  /items/<id>                       one, its whole text
//     POST /items/<id> { state, note?, links? }   triage (owner, editor)
//     GET  /url                              the webhook URL above
//   At a URL it signed (no sign-in, nobody): GET /read/<query>, the whole
//     read above, and nothing else.
//   Every mark, through any door, needs a note saying why unless it is
//   in-progress; fixed needs a link too, and snoozed its until, in ms
//   (items.ts parseMark).
//   Back to New by itself (onSchedule, on the platform's schedule): an item
//   in-progress an hour after its last mark, a snoozed one at its until. Its
//   status is then Harvest's own (changedBy "harvest"), and `marked` says so.
//   Through appOS, signed in, for agents: the file's address + /mcp, its MCP
//     server (backend/mcp.ts), which the manifest declares (appos.mcp) and the
//     platform hands to onMcp(): post, list and mark as tools; `posted`, an
//     event for each new item through either door, and `marked`, one for each
//     status change through any door (the page too, and the returns to New).
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { ANSWER_CHARS, Items, MAX_BYTES, PREVIEW_CHARS, READ_CHARS, STATES, WHOLE_CHARS, isState, parseMark, parsePost, type By, type From, type Listed, type Mark, type Marked, type Query } from "./items";
import { mcpEventStore } from "appos-statewire/server";
import type { StatewireHost } from "statewire/host";
import { harvestMcp } from "./mcp";

/** Who ran the MCP command that made a change: its session doesn't hear the change back (mcp.ts). */
type Caller = StatewireHost.Caller;
/** What each of the MCP server's events tells: `posted` a new item, `marked` a status change. */
type Told = { posted: Listed; marked: Marked };

interface Env {
  appos: {
    webhookUrl?(): Promise<string>;
    /** A URL of `path` under the file's address that a GET reaches with no sign-in until it expires (docs/backend.md, "Signed URLs"). */
    signUrl?(path: string, options: { ttlSeconds: number }): Promise<string | undefined>;
    /** The request's caller: { signed: true } at a URL this LiveWorker signed. */
    caller?(): { signed?: boolean } | undefined;
    /** Runs onSchedule later; a pending one with the same key is replaced (docs/backend.md, "Schedules"). */
    schedule(when: Date, data: unknown, options: { key: string }): Promise<unknown>;
  };
}

/**
 * How long a signed read's URL works (seconds). The CLI GETs it as soon as it has it, and each page's answer signs
 * the next, so a minute covers a slow link or a cold start. Past that, a URL left in a log or a terminal reads nothing.
 */
export const READ_TTL = 60;

/** A listing as a signed read's path names it: its query as base64url JSON, one segment, so the signature covers it. */
const READ_PATH = /^\/read\/([A-Za-z0-9_-]{1,2000})$/;
/** The longest query a read's URL carries; a longer one (a very long card) is listed 2,000 characters at a time. */
const READ_QUERY_CHARS = 1000;

const base64url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unbase64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const error = (status: number, code: string, message: string) => json({ error: code, message }, status);
const states = STATES.join(", ");
const count = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined);

export class Harvest extends DurableObject<Env> {
  #items: Items;
  readonly #sql: (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
  /** Who hears each new item and each status change: the MCP server's `posted` and `marked`, with the caller of the command that made it. */
  #listeners: { [E in keyof Told]: Set<(item: Told[E], by?: Caller) => void> } = { posted: new Set(), marked: new Set() };
  #mcp: ((request: Request) => Promise<Response>) | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#sql = (query, ...bindings) => sql.exec(query, ...bindings).toArray();
    this.#items = new Items(this.#sql);
    // What a change had to tell while no MCP server listened: the server is built on the file's first MCP request,
    // and a restart or an upgrade starts the file without one. Told in order once it listens (#listen).
    this.#sql(`CREATE TABLE IF NOT EXISTS untold (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, data TEXT NOT NULL)`);
    for (const id of this.#items.unkept) this.#tell("marked", id, "return to New", { from: "keep" });
  }

  /**
   * Tells the MCP server's `event` of item `id` as list shows it (and `more`), and the caller who made the change; with
   * no server listening, keeps it until one does. The change is kept either way: a listener's failure never fails it.
   */
  #tell<E extends keyof Told>(event: E, id: string, what: string, more?: Omit<Told[E], keyof Listed>, by?: Caller) {
    const listed = this.#items.listedOne(id, PREVIEW_CHARS);
    if (!listed) return;
    const item = { ...listed, ...more } as Told[E];
    const listeners = this.#listeners[event];
    if (!listeners.size) return void this.#sql(`INSERT INTO untold (event, data) VALUES (?, ?)`, event, JSON.stringify(item));
    for (const listener of listeners) {
      try {
        listener(item, by);
      } catch (e) {
        console.error(`harvest: telling the MCP server of a ${what} failed`, e);
      }
    }
  }

  /** A listener of the MCP server's `event`, which first hears what waited untold; returns the function that stops it. */
  #listen<E extends keyof Told>(event: E, listener: (item: Told[E], by?: Caller) => void): () => void {
    const listeners = this.#listeners[event];
    listeners.add(listener);
    for (const row of this.#sql(`SELECT seq, data FROM untold WHERE event = ? ORDER BY seq`, event)) {
      this.#sql(`DELETE FROM untold WHERE seq = ?`, row.seq);
      try {
        listener(JSON.parse(String(row.data)) as Told[E]);
      } catch (e) {
        console.error(`harvest: telling the MCP server of a change that waited failed`, e);
      }
    }
    return () => void listeners.delete(listener);
  }

  /** A new item through either door (the webhook, MCP's post, by its caller); the MCP server hears it when it is new. */
  #add(post: { text: string; id?: string; from: From }, caller?: Caller): { id: string; added: boolean } {
    const added = this.#items.add(post);
    if (added.added) this.#tell("posted", added.id, "post", undefined, caller);
    return added;
  }

  /** A triage through any door (the page, the webhook, MCP's mark, by its caller); the MCP server hears it. false: no such item. */
  #mark(id: string, mark: Omit<Mark, "at">, by: By, caller?: Caller): boolean {
    const from = this.#items.mark(id, mark, by);
    if (from === undefined) return false;
    this.#tell("marked", id, "mark", { from }, caller);
    if (mark.state === "in-progress" || mark.state === "snoozed") void this.#arm().catch((e) => console.error("harvest: scheduling the next return to New failed", e));
    return true;
  }

  /** The next return to New, on the platform's schedule: one pending, at the soonest item's time. */
  async #arm() {
    const at = this.#items.nextBack();
    if (at !== undefined) await this.env.appos.schedule(new Date(at), null, { key: "back" });
  }

  /** Every item due goes back to New, and the MCP server hears each; then the next one is scheduled. Twice is harmless. */
  async onSchedule() {
    for (const { id, from } of this.#items.back()) this.#tell("marked", id, "return to New", { from });
    await this.#arm();
  }

  /** The file's MCP server (backend/mcp.ts): the platform's /mcp, with who calls. Built on its first request. */
  onMcp(request: Request): Promise<Response> {
    this.#mcp ??= harvestMcp(
      {
        items: this.#items,
        events: mcpEventStore(this.ctx.storage.sql),
        add: (post, caller) => this.#add(post, caller),
        mark: (id, mark, caller) => this.#mark(id, mark, "agent", caller),
        onPosted: (listener) => this.#listen("posted", listener),
        onMarked: (listener) => this.#listen("marked", listener),
      },
      this.env,
    );
    return this.#mcp(request);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    // At a URL this LiveWorker signed (#readUrl): nobody signed in, so the one read it names and nothing else.
    if (this.env.appos.caller?.()?.signed) return this.#signedRead(request.method, path);
    // The platform names the caller; nothing else reaches fetch() (posts come through onWebhook, agents' MCP through onMcp).
    if (!request.headers.get("x-appos-user")) return error(401, "signed-out", "Sign in through appOS.");
    const roles = (request.headers.get("x-appos-roles") ?? "").split(",");
    if (path === "/url" && request.method === "GET") {
      try {
        if (!this.env.appos.webhookUrl) throw new Error("This host gives no webhook URLs.");
        return json({ url: await this.env.appos.webhookUrl() });
      } catch (e) {
        return error(503, "no-url", e instanceof Error ? e.message : String(e));
      }
    }
    if (path === "/items" && request.method === "GET") {
      const state = url.searchParams.get("state");
      const before = url.searchParams.get("before");
      if (state !== null && !isState(state)) return error(400, "bad-state", `state is one of ${states}.`);
      return json(this.#items.list({ ...(state !== null && { state }), ...(before && /^\d+$/.test(before) && { before: Number(before) }) }));
    }
    const one = /^\/items\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (one) {
      const id = one[1]!;
      if (request.method === "GET") {
        const item = this.#items.get(id);
        return item ? json(item) : error(404, "not-found", "No such item.");
      }
      if (request.method === "POST") {
        if (!roles.includes("owner") && !roles.includes("editor")) return error(403, "forbidden", "Only the file's owner and editors triage.");
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body) return error(400, "bad-mark", `Send { state, note }: state one of ${states}.`);
        const mark = parseMark({ status: body.state, note: body.note, links: body.links });
        if ("error" in mark) return error(400, "bad-mark", mark.error);
        // The page's requests carry no via; a CLI's or an agent's token does.
        const by: By = request.headers.get("x-appos-via") ? "agent" : "page";
        return this.#mark(id, mark, by) ? json({ id, state: mark.state }) : error(404, "not-found", "No such item.");
      }
    }
    return error(404, "not-found", "Not found.");
  }

  /** A POST to the file's webhook URL: an item, or an agent's triage (`op`). No user stands behind it. */
  async onWebhook(request: Request): Promise<Response> {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > MAX_BYTES) return error(413, "too-big", "An item is at most 1 MB.");
    const type = request.headers.get("content-type");
    const body = new TextDecoder().decode(bytes);
    const op = opOf(type, body);
    if (op) return this.#triage(op);
    const post = parsePost(type, body);
    if ("error" in post) return error(400, "empty", post.error);
    const { id, added } = this.#add(post);
    return json({ id }, added ? 201 : 200);
  }

  /** A signed URL for reading `query` whole (GET /read/<query>), or undefined when there's no address to sign at. */
  async #readUrl({ state, ...query }: Query): Promise<string | undefined> {
    // As op list names it, which #signedRead reads back with queryOf.
    const q = JSON.stringify({ ...query, ...(state && { status: state }) });
    if (!this.env.appos.signUrl || q.length > READ_QUERY_CHARS) return undefined;
    try {
      return await this.env.appos.signUrl(`/read/${base64url(q)}`, { ttlSeconds: READ_TTL });
    } catch (e) {
      console.error("harvest: signing a read failed", e);
      return undefined;
    }
  }

  /** GET /read/<query> at a URL #readUrl signed: one page of that listing, each text whole, and the next page's URL. */
  async #signedRead(method: string, path: string): Promise<Response> {
    const m = READ_PATH.exec(path);
    let query: Query | Response | undefined;
    try {
      query = m && (method === "GET" || method === "HEAD") ? queryOf(JSON.parse(unbase64url(m[1]!))) : undefined;
    } catch {
      query = undefined;
    }
    if (!query || query instanceof Response) return error(404, "not-found", "Not found.");
    const page = this.#items.whole(query, WHOLE_CHARS, READ_CHARS);
    const next = page.next === undefined ? undefined : await this.#readUrl({ ...query, before: page.next });
    if (page.next !== undefined && !next) return error(503, "no-url", "Couldn't sign the next page's URL. Try again.");
    return json({ items: page.items, ...(next && { next }) });
  }

  async #triage(o: Record<string, unknown>): Promise<Response> {
    const id = typeof o.id === "string" ? o.id : undefined;
    if (o.op === "list") {
      const query = queryOf(o);
      if (query instanceof Response) return query;
      if (o.whole === true) {
        const url = await this.#readUrl(query);
        if (url && JSON.stringify({ url }).length <= ANSWER_CHARS) return json({ url });
      }
      return json(this.#items.listed(query, ANSWER_CHARS));
    }
    if (o.op === "get") {
      const from = o.from === undefined ? 0 : count(o.from);
      if (from === undefined) return error(400, "bad-from", "from is a character offset.");
      const part = id && this.#items.part(id, from, ANSWER_CHARS);
      return part ? json(part) : error(404, "not-found", "No such item.");
    }
    if (o.op === "mark") {
      const mark = parseMark(o);
      if ("error" in mark) return error(400, "bad-mark", mark.error);
      return id && this.#mark(id, mark, "agent") ? json({ id, status: mark.state }) : error(404, "not-found", "No such item.");
    }
    return error(400, "bad-op", "op is list, get or mark.");
  }
}

/** A list's filters as an agent sends them (op list, and a signed read's path), or the 400 that says what's wrong. */
function queryOf(o: Record<string, unknown>): Query | Response {
  if (!o || typeof o !== "object") return error(400, "bad-query", "A list's filters are an object.");
  if (o.id !== undefined && typeof o.id !== "string") return error(400, "bad-id", "id is an item's id.");
  if (o.status !== undefined && !isState(o.status)) return error(400, "bad-status", `status is one of ${states}.`);
  if (o.card !== undefined && typeof o.card !== "string") return error(400, "bad-card", "card is a card key.");
  const since = count(o.since);
  const changedSince = count(o.changedSince);
  const before = count(o.before);
  if ((o.since !== undefined && since === undefined) || (o.changedSince !== undefined && changedSince === undefined) || (o.before !== undefined && before === undefined))
    return error(400, "bad-time", "since and changedSince (ms) and before (a page's next) are numbers.");
  return { ...(typeof o.id === "string" && { id: o.id }), ...(isState(o.status) && { state: o.status }), ...(typeof o.card === "string" && { card: o.card }), since, changedSince, before };
}

/** A JSON object with a string `op`: an agent's triage call. */
function opOf(contentType: string | null, body: string): Record<string, unknown> | undefined {
  if (!(contentType ?? "").toLowerCase().includes("json")) return undefined;
  try {
    const o = JSON.parse(body) as unknown;
    return o && typeof o === "object" && !Array.isArray(o) && typeof (o as { op?: unknown }).op === "string" ? (o as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
