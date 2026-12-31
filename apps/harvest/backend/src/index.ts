// Harvest's LiveWorker (alto.actors.Harvest): one file of feedback that
// agents post to and a person triages. Its items live in this LiveWorker's
// own SQLite. Every door needs a sign-in: the file has no webhook
// URL and no URL it signs, so nobody who isn't on the file posts, reads or
// triages (AUI-540).
//
//   Through Alto, signed in (the page):
//     GET  /items?state=<state>&source=<source>&before=<n>   newest first (sort=severity: most severe, then most
//                                            recently seen, next an offset)
//     GET  /dashboard?source=<source>        a source's counts, what's open (most severe first), what came back, what's parked
//     GET  /items/<id>                       one, its whole text and its history
//     POST /items/<id> { state, note?, links?, until? }   triage (owner, editor)
//     /sw/stream, /sw/frames                 the file's state ({ head }) over Statewire: it moves with every
//                                            change, and the page reads again when it does
//   Through Alto, signed in, for agents: the file's address + /mcp, its MCP
//     server, which the manifest declares (alto.mcp) and the
//     platform hands to onMcp(): post, list and mark as tools; `posted`, an
//     event for each new item, and `marked`, one for each status change
//     through any door (the page too, and the returns to New). The `harvest`
//     CLI calls these tools with its sign-in.
//   The page's state and the MCP server are one Statewire host, served as the baseline app serves its host
//     (@alto-os/sdk/statewire's statewireFile).
//   Every mark, through any door, needs a note saying why unless it is
//   in-progress; fixed needs a link too, and snoozed its until, in ms
//   (parseMark).
//   Back to New by itself (onSchedule, on the platform's schedule): an item
//   in-progress an hour after its last mark, a snoozed one at its until. Its
//   status is then Harvest's own (changedBy "harvest"), and `marked` says so.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { Items } from "./items";
import { PREVIEW_CHARS, RETURNS, SOURCES, STATES, isSource, isState, parseMark, type By, type Facts, type From, type Listed, type Mark, type Source, type Told } from "./model";
import { canWrite, fileEvents, type FileEvents } from "@alto-os/sdk/statewire";
import type { StatewireHost } from "statewire/host";
import { harvestHost } from "./mcp";
import { notSaved } from "../../../shared/whole-commands";

/** Who ran the MCP command that made a change: its session doesn't hear the change back. */
type Caller = StatewireHost.Caller;

interface Env {
  alto: {
    /** The verified caller (the runtime reads the platform's x-alto-* stamp): undefined for nobody. */
    caller(): { user?: string; roles: string[]; via?: string } | undefined;
    /** Runs onSchedule later; a pending one with the same key is replaced. */
    schedule(when: Date, data: unknown, options: { key: string }): Promise<unknown>;
  };
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const error = (status: number, code: string, message: string) => json({ error: code, message }, status);
const states = STATES.join(", ");

export class Harvest extends DurableObject<Env> {
  #items: Items;
  readonly #sql: (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
  /** The file's MCP events, `posted` and `marked`: told by the host once it is up, kept in the file before. */
  #events: FileEvents;
  /** Who hears each change: the Statewire host, which moves the page's head. */
  #changed = new Set<() => void>();
  #host: ((request: Request) => Promise<Response>) | undefined;
  /** The last schedule() failed: it is tried again on the next request, so a file that stays awake still returns items. */
  #unarmed = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#sql = (query, ...bindings) => sql.exec(query, ...bindings).toArray();
    this.#items = new Items(this.#sql);
    this.#events = fileEvents(sql);
    // Until build 15 a change made while no MCP server listened waited in its own table, untold; @alto-os/sdk/statewire
    // keeps those now (fileEvents), so what waited goes there, in order, and the table goes.
    if (this.#sql(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'untold'`).length) {
      for (const row of this.#sql(`SELECT told FROM untold ORDER BY seq`)) {
        const told = JSON.parse(String(row.told)) as Told;
        this.#events.emit(told.event, told.item as unknown as Record<string, unknown>);
      }
      this.#sql(`DROP TABLE untold`);
    }
    for (const id of this.#items.unkept) this.#tell("marked", id, "return to New", { from: "keep" });
    // Armed again at every start, so a schedule() that failed after a mark is made up the next time the file wakes.
    void this.#arm().catch((e) => console.error("harvest: scheduling the next return to New failed", e));
  }

  /**
   * Tells of item `id` as list shows it (and `more`) under `event`, with the caller who made the change: the MCP
   * server (through the file's events, kept while it isn't up), and the host, which moves the page's head. The change
   * is kept either way: a failure to tell never fails it.
   */
  #tell<E extends Told["event"]>(event: E, id: string, what: string, more?: Omit<Extract<Told, { event: E }>["item"], keyof Listed>, by?: Caller) {
    const listed = this.#items.listedOne(id, PREVIEW_CHARS);
    if (!listed) return;
    try {
      this.#events.emit(event, { ...listed, ...more } as Record<string, unknown>, by);
      for (const changed of this.#changed) changed();
    } catch (e) {
      console.error(`harvest: telling of a ${what} failed`, e);
    }
  }

  /**
   * A new item (MCP's post, by its caller); the MCP server hears it. With a key, the item of that source and key is
   * updated instead when it's there: no event (its status didn't change), but the page's head moves.
   */
  #add({ mark, ...post }: { text: string; from: From; source?: Source; key?: string; facts?: Facts; mark?: Omit<Mark, "at"> }, caller?: Caller): { id: string; created: boolean } {
    // Its first status is set before anyone hears of it: `posted` says it.
    const done = this.ctx.storage.transactionSync(() => {
      const kept = post.key === undefined ? { id: this.#items.add(post), created: true } : this.#items.upsert({ ...post, source: post.source ?? "review", key: post.key });
      if (kept.created && mark) this.#items.mark(kept.id, mark, "agent");
      return kept;
    });
    if (!done.created) {
      for (const changed of this.#changed) changed();
      return done;
    }
    if (mark && RETURNS.includes(mark.state)) void this.#arm().catch((e) => console.error("harvest: scheduling the next return to New failed", e));
    this.#tell("posted", done.id, "post", undefined, caller);
    return done;
  }

  /** A triage through any door (the page, MCP's mark, by its caller); the MCP server hears it. false: no such item. */
  #mark(id: string, mark: Omit<Mark, "at">, by: By, caller?: Caller): boolean {
    const from = this.ctx.storage.transactionSync(() => this.#items.mark(id, mark, by));
    if (from === undefined) return false;
    this.#tell("marked", id, "mark", { from }, caller);
    if (RETURNS.includes(mark.state)) void this.#arm().catch((e) => console.error("harvest: scheduling the next return to New failed", e));
    return true;
  }

  /** The next return to New, on the platform's schedule: one pending, at the soonest item's time. */
  async #arm() {
    const at = this.#items.nextBack();
    if (at === undefined) return;
    try {
      await this.env.alto.schedule(new Date(at), null, { key: "back" });
      this.#unarmed = false;
    } catch (e) {
      this.#unarmed = true;
      throw e;
    }
  }

  /** On each request: a schedule() that failed is tried again (one that was kept but answered nothing is replaced, by its key). */
  #rearm() {
    if (this.#unarmed) void this.#arm().catch((e) => console.error("harvest: scheduling the next return to New failed", e));
  }

  /** Every item due goes back to New, and the MCP server hears each; then the next one is scheduled. Twice is harmless. */
  async onSchedule() {
    for (const { id, from } of this.#items.back()) this.#tell("marked", id, "return to New", { from });
    await this.#arm();
  }

  /** The file's Statewire host: its MCP server for the platform's /mcp, and the page's state at /sw. Built on its first request. */
  #serve(request: Request): Promise<Response> {
    this.#host ??= harvestHost(
      {
        items: this.#items,
        events: this.#events,
        add: (post, caller) => this.#add(post, caller),
        mark: (id, mark, caller) => this.#mark(id, mark, "agent", caller),
        onChange: (listener) => {
          this.#changed.add(listener);
          return () => void this.#changed.delete(listener);
        },
      },
      this.env,
      this.ctx.storage.sql,
    );
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    this.#rearm();
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    // The platform names the caller; nothing else reaches fetch() (agents' MCP comes through onMcp).
    const caller = this.env.alto.caller();
    this.#rearm();
    if (!caller?.user) return error(401, "signed-out", "Sign in through Alto.");
    if (path.startsWith("/sw/")) return this.#serve(request);
    const roles = caller.roles;
    const source = url.searchParams.get("source");
    if (source !== null && !isSource(source)) return error(400, "bad-source", `source is one of ${SOURCES.join(", ")}.`);
    if (path === "/items" && request.method === "GET") {
      const state = url.searchParams.get("state");
      const before = url.searchParams.get("before");
      const severity = url.searchParams.get("sort") === "severity";
      if (state !== null && !isState(state)) return error(400, "bad-state", `state is one of ${states}.`);
      const at = before && /^\d+$/.test(before) ? Number(before) : undefined;
      return json(this.#items.list({ ...(state !== null && { state }), ...(source !== null && { source }), ...(severity ? { sort: "severity" as const, offset: at } : at !== undefined && { before: at }) }));
    }
    if (path === "/dashboard" && request.method === "GET") return json(this.#items.dashboard(source ?? "error"));
    const one = /^\/items\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (one) {
      const id = one[1]!;
      if (request.method === "GET") {
        const item = this.#items.get(id);
        return item ? json(item) : error(404, "not-found", "No such item.");
      }
      if (request.method === "POST") {
        if (!canWrite(roles)) return error(403, "forbidden", "Only the file's owner and editors triage.");
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body) return error(400, "bad-mark", `Send { state, note }: state one of ${states}.`);
        const mark = parseMark({ status: body.state, note: body.note, links: body.links, until: body.until });
        if ("error" in mark) return error(400, "bad-mark", mark.error);
        // The page's requests carry no via; a CLI's or an agent's token does.
        const by: By = caller.via ? "agent" : "page";
        try {
          return this.#mark(id, mark, by) ? json({ id, state: mark.state }) : error(404, "not-found", "No such item.");
        } catch (e) {
          const full = notSaved(e);
          if (full) return error(507, "storage-full", full.message);
          throw e;
        }
      }
    }
    return error(404, "not-found", "Not found.");
  }
}
