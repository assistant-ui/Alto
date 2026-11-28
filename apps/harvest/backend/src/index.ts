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
//       { op: "get", id, from? }   the text from character `from`: { id, from, text, size }
//       { op: "mark", id, status, note?, links? }   triage it: { id, status }
//   Through appOS, signed in (the page):
//     GET  /items?state=<state>&before=<n>   newest first
//     GET  /items/<id>                       one, its whole text
//     POST /items/<id> { state, note?, links? }   triage (owner, editor)
//     GET  /url                              the webhook URL above
//   Every mark, through any door, needs a note saying why unless it is keep;
//   fixed needs a link too (items.ts parseMark).
//   Through appOS, signed in, for agents: the file's address + /mcp, its MCP
//     server (backend/mcp.ts), which the manifest declares (appos.mcp) and the
//     platform hands to onMcp(): post, list and mark as tools; `posted`, an
//     event for each new item through either door, and `marked`, one for each
//     triage through any door (the page too).
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { ANSWER_CHARS, Items, MAX_BYTES, PREVIEW_CHARS, STATES, isState, parseMark, parsePost, type By, type From, type Listed, type Mark } from "./items";
import { harvestMcp, type Appos } from "./mcp";

interface Env {
  appos: Appos & { webhookUrl?(): Promise<string> };
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const error = (status: number, code: string, message: string) => json({ error: code, message }, status);
const states = STATES.join(", ");
const count = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined);

export class Harvest extends DurableObject<Env> {
  #items: Items;
  /** Who hears each new item and each triage: the MCP server's `posted` and `marked`. */
  #posted = new Set<(item: Listed) => void>();
  #marked = new Set<(item: Listed) => void>();
  #mcp: ((request: Request) => Promise<Response>) | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#items = new Items((query, ...bindings) => sql.exec(query, ...bindings).toArray());
  }

  /** Tells `listeners` of item `id` as list shows it. The change is kept either way: a listener's failure never fails it. */
  #tell(listeners: Set<(item: Listed) => void>, id: string, what: string) {
    const item = listeners.size ? this.#items.listedOne(id, PREVIEW_CHARS) : undefined;
    if (item)
      for (const listener of listeners) {
        try {
          listener(item);
        } catch (e) {
          console.error(`harvest: telling the MCP server of a ${what} failed`, e);
        }
      }
  }

  /** A new item through either door (the webhook, MCP's post); the MCP server hears it when it is new. */
  #add(post: { text: string; id?: string; from: From }): { id: string; added: boolean } {
    const added = this.#items.add(post);
    if (added.added) this.#tell(this.#posted, added.id, "post");
    return added;
  }

  /** A triage through any door (the page, the webhook, MCP's mark); the MCP server hears it. false: no such item. */
  #mark(id: string, mark: Omit<Mark, "at">, by: By): boolean {
    if (!this.#items.mark(id, mark, by)) return false;
    this.#tell(this.#marked, id, "mark");
    return true;
  }

  /** The file's MCP server (backend/mcp.ts): the platform's /mcp, with who calls. Built on its first request. */
  onMcp(request: Request): Promise<Response> {
    const listen = (set: Set<(item: Listed) => void>) => (listener: (item: Listed) => void) => {
      set.add(listener);
      return () => void set.delete(listener);
    };
    this.#mcp ??= harvestMcp(
      {
        items: this.#items,
        add: (post) => this.#add(post),
        mark: (id, mark) => this.#mark(id, mark, "agent"),
        onPosted: listen(this.#posted),
        onMarked: listen(this.#marked),
      },
      this.env.appos,
    );
    return this.#mcp(request);
  }

  async fetch(request: Request): Promise<Response> {
    // The platform names the caller; nothing else reaches fetch() (posts come through onWebhook, agents' MCP through onMcp).
    if (!request.headers.get("x-appos-user")) return error(401, "signed-out", "Sign in through appOS.");
    const roles = (request.headers.get("x-appos-roles") ?? "").split(",");
    const url = new URL(request.url);
    const path = url.pathname;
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
        if (!isState(body?.state)) return error(400, "bad-state", `Send { state, note }: state one of ${states}.`);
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

  #triage(o: Record<string, unknown>): Response {
    const id = typeof o.id === "string" ? o.id : undefined;
    if (o.op === "list") {
      if (o.id !== undefined && typeof o.id !== "string") return error(400, "bad-id", "id is an item's id.");
      if (o.status !== undefined && !isState(o.status)) return error(400, "bad-status", `status is one of ${states}.`);
      if (o.card !== undefined && typeof o.card !== "string") return error(400, "bad-card", "card is a card key.");
      const since = count(o.since);
      const changedSince = count(o.changedSince);
      const before = count(o.before);
      if ((o.since !== undefined && since === undefined) || (o.changedSince !== undefined && changedSince === undefined) || (o.before !== undefined && before === undefined))
        return error(400, "bad-time", "since and changedSince (ms) and before (a page's next) are numbers.");
      const query = { ...(typeof o.id === "string" && { id: o.id }), ...(isState(o.status) && { state: o.status }), ...(typeof o.card === "string" && { card: o.card }), since, changedSince, before };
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
