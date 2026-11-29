// Harvest's LiveWorker (appos.actors.Harvest): one file of feedback that
// agents post to and a person triages. Its items live in this LiveWorker's
// own SQLite (items.ts). Every door needs a sign-in: the file has no webhook
// URL and no URL it signs, so nobody who isn't on the file posts, reads or
// triages (AUI-540).
//
//   Through appOS, signed in (the page):
//     GET  /items?state=<state>&before=<n>   newest first
//     GET  /items/<id>                       one, its whole text
//     POST /items/<id> { state, note?, links? }   triage (owner, editor)
//     /sw/stream, /sw/frames                 the file's state ({ head }, mcp.ts) over Statewire: it moves with every
//                                            change, and the page reads again when it does
//   Through appOS, signed in, for agents: the file's address + /mcp, its MCP
//     server (backend/mcp.ts), which the manifest declares (appos.mcp) and the
//     platform hands to onMcp(): post, list and mark as tools; `posted`, an
//     event for each new item, and `marked`, one for each status change
//     through any door (the page too, and the returns to New). The `harvest`
//     CLI (apps/harvest/cli) calls these tools with its sign-in.
//   The page's state and the MCP server are one Statewire host, served as the baseline app serves its host
//     (apps/baseline, appos-statewire's statewireFile).
//   Every mark, through any door, needs a note saying why unless it is
//   in-progress; fixed needs a link too, and snoozed its until, in ms
//   (items.ts parseMark).
//   Back to New by itself (onSchedule, on the platform's schedule): an item
//   in-progress an hour after its last mark, a snoozed one at its until. Its
//   status is then Harvest's own (changedBy "harvest"), and `marked` says so.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { Items, PREVIEW_CHARS, STATES, isState, parseMark, type By, type From, type Listed, type Mark, type Told } from "./items";
import { mcpEventStore, statewireFile } from "appos-statewire/server";
import type { StatewireHost } from "statewire/host";
import { HarvestHost } from "./mcp";

/** Who ran the MCP command that made a change: its session doesn't hear the change back (mcp.ts). */
type Caller = StatewireHost.Caller;

interface Env {
  appos: {
    /** Runs onSchedule later; a pending one with the same key is replaced (docs/backend.md, "Schedules"). */
    schedule(when: Date, data: unknown, options: { key: string }): Promise<unknown>;
  };
}

/** The most changes kept while no MCP server listens: what it keeps of an event (statewire's last 1,000). */
const UNTOLD = 1000;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const error = (status: number, code: string, message: string) => json({ error: code, message }, status);
const states = STATES.join(", ");

export class Harvest extends DurableObject<Env> {
  #items: Items;
  readonly #sql: (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
  /** Who hears each change: the Statewire host, which moves the page's head and tells it as `posted` or `marked`, with the caller of the command that made it. */
  #listeners = new Set<(told: Told, by?: Caller) => void>();
  #host: ((request: Request) => Promise<Response>) | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#sql = (query, ...bindings) => sql.exec(query, ...bindings).toArray();
    this.#items = new Items(this.#sql);
    // What a change had to tell while no MCP server listened: the server is built on the file's first MCP request,
    // and a restart or an upgrade starts the file without one. Told in order once it listens (#listen).
    this.#sql(`CREATE TABLE IF NOT EXISTS untold (seq INTEGER PRIMARY KEY AUTOINCREMENT, told TEXT NOT NULL)`);
    for (const id of this.#items.unkept) this.#tell("marked", id, "return to New", { from: "keep" });
  }

  /**
   * Tells the MCP server of item `id` as list shows it (and `more`) under `event`, and the caller who made the change;
   * with no server listening, keeps it until one does: the newest UNTOLD, as the server keeps the last 1,000 of each
   * event. The change is kept either way: a listener's failure never fails it.
   */
  #tell<E extends Told["event"]>(event: E, id: string, what: string, more?: Omit<Extract<Told, { event: E }>["item"], keyof Listed>, by?: Caller) {
    const listed = this.#items.listedOne(id, PREVIEW_CHARS);
    if (!listed) return;
    const told = { event, item: { ...listed, ...more } } as Told;
    if (!this.#listeners.size) {
      this.#sql(`INSERT INTO untold (told) VALUES (?)`, JSON.stringify(told));
      return void this.#sql(`DELETE FROM untold WHERE seq <= (SELECT max(seq) FROM untold) - ?`, UNTOLD);
    }
    for (const listener of this.#listeners) {
      try {
        listener(told, by);
      } catch (e) {
        console.error(`harvest: telling the MCP server of a ${what} failed`, e);
      }
    }
  }

  /** A listener of every change, which first hears, in order, what waited untold; returns the function that stops it. */
  #listen(listener: (told: Told, by?: Caller) => void): () => void {
    this.#listeners.add(listener);
    for (const row of this.#sql(`SELECT seq, told FROM untold ORDER BY seq`)) {
      this.#sql(`DELETE FROM untold WHERE seq = ?`, row.seq);
      try {
        listener(JSON.parse(String(row.told)) as Told);
      } catch (e) {
        console.error("harvest: telling the MCP server of a change that waited failed", e);
      }
    }
    return () => void this.#listeners.delete(listener);
  }

  /** A new item (MCP's post, by its caller); the MCP server hears it. */
  #add(post: { text: string; from: From }, caller?: Caller): { id: string; added: boolean } {
    const added = this.#items.add(post);
    if (added.added) this.#tell("posted", added.id, "post", undefined, caller);
    return added;
  }

  /** A triage through any door (the page, MCP's mark, by its caller); the MCP server hears it. false: no such item. */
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

  /** The file's Statewire host (backend/mcp.ts): its MCP server for the platform's /mcp, and the page's state at /sw. Built on its first request. */
  #serve(request: Request): Promise<Response> {
    this.#host ??= statewireFile(
      () =>
        HarvestHost({
          items: this.#items,
          events: mcpEventStore(this.ctx.storage.sql),
          add: (post, caller) => this.#add(post, caller),
          mark: (id, mark, caller) => this.#mark(id, mark, "agent", caller),
          onTold: (listener) => this.#listen(listener),
        }),
      this.env,
    );
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    // The platform names the caller; nothing else reaches fetch() (agents' MCP comes through onMcp).
    if (!request.headers.get("x-appos-user")) return error(401, "signed-out", "Sign in through appOS.");
    if (path.startsWith("/sw/")) return this.#serve(request);
    const roles = (request.headers.get("x-appos-roles") ?? "").split(",");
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
}
