// Harvest's LiveWorker (appos.actors.Harvest): one file of feedback that
// agents post to and a person triages. Its items live in this LiveWorker's
// own SQLite (items.ts).
//
//   POST <the file's webhook URL>   an item, from anyone who has the URL (no
//       sign-in, for now): a JSON object { text, id?, run?, card?, repo?,
//       cwd?, commit? } or any other body as the text, up to 1 MB. Answers
//       { id }. On a host behind a tailnet the URL is appOS's relay, which
//       answers 202 itself; a client that wants to know the id sends its own.
//   Through appOS, signed in (the page):
//     GET  /items?state=new|keep|park|kill&before=<n>   newest first
//     GET  /items/<id>                                  one, its whole text
//     POST /items/<id> { state }                        triage (owner, editor)
//     GET  /url                                         the webhook URL above
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { Items, MAX_BYTES, isState, parsePost } from "./items";

interface Env {
  appos: { webhookUrl?(): Promise<string> };
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const error = (status: number, code: string, message: string) => json({ error: code, message }, status);

export class Harvest extends DurableObject<Env> {
  #items: Items;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#items = new Items((query, ...bindings) => sql.exec(query, ...bindings).toArray());
  }

  async fetch(request: Request): Promise<Response> {
    // The platform names the caller; nothing else reaches fetch() (posts come through onWebhook).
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
      if (state !== null && !isState(state)) return error(400, "bad-state", "state is new, keep, park or kill.");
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
        const body = (await request.json().catch(() => null)) as { state?: unknown } | null;
        if (!isState(body?.state)) return error(400, "bad-state", "Send { state }: new, keep, park or kill.");
        return this.#items.setState(id, body.state) ? json({ id, state: body.state }) : error(404, "not-found", "No such item.");
      }
    }
    return error(404, "not-found", "Not found.");
  }

  /** A POST to the file's webhook URL: one item. No user stands behind it. */
  async onWebhook(request: Request): Promise<Response> {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > MAX_BYTES) return error(413, "too-big", "An item is at most 1 MB.");
    const post = parsePost(request.headers.get("content-type"), new TextDecoder().decode(bytes));
    if ("error" in post) return error(400, "empty", post.error);
    const { id, added } = this.#items.add(post);
    return json({ id }, added ? 201 : 200);
  }
}
