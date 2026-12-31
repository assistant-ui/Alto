// The Draw backend: one LiveWorker per board. Its finished strokes live in the LiveWorker's own SQLite (Strokes), and
// one Statewire host per board, @alto-os/sdk/statewire's statewireFile, serves both doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the board's state over Statewire, and its commands
//   Through Alto, signed in, for agents: the board's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp(). `alto attach <link>`, then `alto draw <tool>`, reaches the same.
//
//   Tools   list_strokes { from? }             anyone on the board: a page of its finished strokes, oldest first
//           add_stroke { points, color?, size? }   owner, editor: one finished stroke, as the page commits one
//           undo {}                            owner, editor: removes the newest stroke of the person the agent acts for
//
// There is no clear tool: Clear can't be undone. Strokes in progress live only in the host's state: they don't outlive
// a restart.
//
// A board made before Draw kept its strokes in SQLite has them in @statewire/cloudflare's snapshot (the storage key
// statewire:snapshot). The first start of this code copies them into the table once (Strokes.migrate) and leaves the
// snapshot where it was, untouched, as the board's backup.
//
// Built to dist/backend.js and declared in the manifest's alto.actors.
import { DurableObject } from "cloudflare:workers";
import { resource } from "@assistant-ui/tap";
import { useEffect, useRef } from "react";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { canWrite, statewireFile } from "@alto-os/sdk/statewire";
import { tool, useMcpServer } from "statewire/mcp";
import { clear, COLORS, commit, EDGE, MAX_POINTS, SIZES, strokeOf, undo, type BoardState, type Stroke } from "../shared/board";
import type { Atomic } from "../../shared/statewire-app";
import { wholeCommands } from "../../shared/whole-commands";

/** Where @statewire/cloudflare kept a board's state before. */
const OLD_SNAPSHOT = "statewire:snapshot";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The board's finished strokes, oldest first, in its SQLite. */
class Strokes {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS strokes (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, by TEXT, stroke TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS draw_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  }

  /** Copies an old board's strokes from its snapshot, once; the snapshot itself is left as it was. A board without one keeps no note of it: a blank board has nothing in it. */
  migrate(snapshot: unknown) {
    if (snapshot === undefined) return;
    if (this.#sql(`SELECT 1 FROM draw_meta WHERE key = 'migrated'`).length) return;
    const old = (snapshot as Partial<BoardState> | undefined)?.strokes;
    if (Array.isArray(old))
      for (const s of old as (Stroke | undefined)[]) {
        const kept = strokeOf(s);
        if (kept) this.add({ ...kept, ...(typeof s?.by === "string" ? { by: s.by } : {}) });
      }
    this.#sql(`INSERT INTO draw_meta (key, value) VALUES ('migrated', ?)`, String(Date.now()));
  }

  all(): Stroke[] {
    // Each as its checked fields and who drew it: a stroke stored before strokeOf kept its sender's extra fields in its
    // row, which stays as it is; they go no further than here. One that isn't a stroke at all is left out.
    return this.#sql(`SELECT stroke FROM strokes ORDER BY seq`).flatMap((r) => {
      const stored = JSON.parse(String(r.stroke)) as Stroke;
      const kept = strokeOf(stored);
      return kept ? [{ ...kept, ...(typeof stored.by === "string" ? { by: stored.by } : {}) }] : [];
    });
  }

  add(stroke: Stroke) {
    this.#sql(`INSERT OR IGNORE INTO strokes (id, by, stroke) VALUES (?, ?, ?)`, stroke.id, stroke.by ?? null, JSON.stringify(stroke));
  }

  remove(ids: string[]) {
    for (const id of ids) this.#sql(`DELETE FROM strokes WHERE id = ?`, id);
  }

  /** Strokes from the `from`th on, about PAGE_BYTES of them, and where the next page starts, if there is more. */
  page(from: number): { strokes: Stroke[]; next?: number } {
    const all = this.all();
    const strokes: Stroke[] = [];
    let bytes = 0;
    let at = Math.max(0, Math.floor(from) || 0);
    for (; at < all.length; at++) {
      bytes += JSON.stringify(all[at]).length;
      if (strokes.length && bytes > PAGE_BYTES) break;
      strokes.push(all[at]!);
    }
    return { strokes, ...(at < all.length ? { next: at } : {}) };
  }
}

/** About the most bytes of strokes one answer carries. */
const PAGE_BYTES = 256 * 1024;

/**
 * The caller's user id, when they are the board's owner or an editor: only they draw, undo and clear; a viewer
 * watches. Every attach is authorized (statewireFile's checks), so the id and roles are always there.
 */
const writer = (ctx: StatewireHost.Ctx) => {
  if (!canWrite(ctx)) throw new StatewireReject("Only the board's owner and editors draw on it.", { code: "forbidden" });
  return ctx.caller.auth!;
};
/** What strokeOf refuses, said so an agent can fix its stroke. */
const notAStroke = () => new StatewireReject(`Not a stroke: 2 to ${MAX_POINTS} numbers [x0, y0, x1, y1, ...], each from ${EDGE.min} to ${EDGE.max} board widths, in one of the page's colors and sizes.`, { code: "invalid" });
/** A stroke in progress whose author sent nothing for this long is dropped (their page closed or lost its connection). */
const LIVE_MS = 10_000;

const BoardHost = resource((file: { store: Strokes; atomic: Atomic }) => {
  const { store } = file;
  const [state, ctl] = useStatewireState<BoardState>(() => ({ strokes: store.all(), live: {} }));
  // A live stroke quiet for LIVE_MS goes when its time is up, whether or not anyone draws after it: the page paints
  // every live stroke it gets. One timer, set by a draw, for the next stroke to expire.
  const expire = useRef<() => void>(undefined);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sweep = () => {
      timer = undefined;
      const now = Date.now();
      let next = Infinity;
      for (const [by, s] of Object.entries(state.live)) {
        const left = (s.at ?? 0) + LIVE_MS - now;
        if (left <= 0) delete state.live[by];
        else next = Math.min(next, left);
      }
      if (next !== Infinity) timer = setTimeout(sweep, next);
    };
    expire.current = () => void (timer ??= setTimeout(sweep, LIVE_MS));
    return () => clearTimeout(timer);
  }, [state]);
  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    me() {
      return this.caller.auth!;
    },
    draw(sent: Stroke) {
      const me = writer(this);
      const stroke = strokeOf(sent);
      if (!stroke) throw notAStroke();
      // A draw that lands after its own commit would show the stroke live again until it expires.
      if (state.strokes.some((s) => s.id === stroke.id)) return;
      // One stroke in progress per person: a new one replaces the last.
      state.live[me] = { ...stroke, by: me, at: Date.now() };
      expire.current?.();
    },
    commit(sent: Stroke) {
      const me = writer(this);
      const stroke = strokeOf(sent);
      if (!stroke) throw notAStroke();
      const done = { ...stroke, by: me };
      const did = commit(state, done);
      if (did === "full") throw new StatewireReject("This board is full. Clear it to keep drawing.");
      if (did === "done") store.add(done);
    },
    /**
     * The owner's only: strokes of the board Draw kept for this file before Alto moved the file to a host.
     * Those the board doesn't have go in, as the owner's, up to what a board holds.
     */
    takeIn(sent: Stroke[]) {
      const me = writer(this);
      if (!(this.caller.claims as { roles: readonly string[] }).roles.includes("owner")) throw new StatewireReject("Only the board's owner moves a board into it.", { code: "forbidden" });
      if (!Array.isArray(sent)) throw new StatewireReject("Not strokes.");
      for (const s of sent) {
        const stroke = strokeOf(s);
        if (!stroke) continue;
        const done = { ...stroke, by: me };
        const did = commit(state, done);
        if (did === "full") throw new StatewireReject("This board is full.");
        if (did === "done") store.add(done);
      }
    },
    undo(seen?: string[]) {
      const me = writer(this);
      const id = undo(state, seen, (s) => s.by === me);
      if (id) store.remove([id]);
      return { removed: id ?? null };
    },
    clear(seen?: string[]) {
      writer(this);
      store.remove(clear(state, seen));
    },
  }));

  const mcp = useMcpServer({
    name: "draw",
    instructions: `A shared whiteboard of freehand strokes. A stroke's points are flat [x0, y0, x1, y1, ...], in board widths from the board's top left: x 0 is the left edge and 1 the right, and y grows down in the same unit. The page zooms out to show every stroke. Each point is from ${EDGE.min} to ${EDGE.max}. Colors are ${COLORS.join(", ")}; sizes, the line's width in board widths, ${SIZES.join(", ")}. Strokes draw in order, newest on top. undo removes the newest stroke of the person you act for, theirs from the page too.`,
    tools: {
      list_strokes: tool({
        description: "The board's finished strokes, oldest first, each with its id, color, size, points and who drew it (by). A page holds about 256 KB; pass next as from for the rest.",
        parameters: { type: "object", properties: { from: { type: "integer" } } },
        annotations: { readOnlyHint: true },
        execute: ({ from }) => store.page(from ?? 0),
      }),
      add_stroke: tool({
        description: `Draws one finished stroke: points [x0, y0, x1, y1, ...] (2 to ${MAX_POINTS} numbers; two make a dot), color (default ${COLORS[0]}) and size (default ${SIZES[1]}). Answers its id.`,
        parameters: {
          type: "object",
          properties: { points: { type: "array", items: { type: "number" } }, color: { type: "string", enum: COLORS }, size: { type: "number", enum: SIZES } },
          required: ["points"],
          additionalProperties: false,
        },
        execute: async ({ points, color, size }, { caller }) => {
          const id = crypto.randomUUID().slice(0, 18);
          await commands.as(caller).commit({ id, color: color ?? COLORS[0]!, size: size ?? SIZES[1]!, points });
          return { id };
        },
      }),
      undo: tool({
        description: "Removes the newest stroke of the person you act for. Answers its id, or null when they have none.",
        parameters: { type: "object", properties: {}, additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: (_, { caller }) => commands.as(caller).undo(),
      }),
    },
  });
  return { state, commands, mcp };
});

export class Board extends DurableObject {
  #strokes = new Strokes((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  constructor(...args: ConstructorParameters<typeof DurableObject>) {
    super(...args);
    // The synchronous kv reads what @statewire/cloudflare wrote with storage.put (one key store in workerd).
    // statewire:snapshot is the board's backup from before this move: nothing writes or deletes it, and it stays until
    // Simon decides otherwise.
    this.#strokes.migrate(this.ctx.storage.kv.get(OLD_SNAPSHOT));
  }

  /** A page of the board's finished strokes, for anyone on it: how a board Draw kept for a file moves into the file's. */
  strokes(from = 0) {
    return this.#strokes.page(from);
  }

  /** The board's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= statewireFile(() => BoardHost({ store: this.#strokes, atomic: (work) => this.ctx.storage.transactionSync(work) }), this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** The board's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  /** The page's door: /sw, the board's state and commands (any other path is 404). */
  fetch(request: Request): Promise<Response> {
    return this.#serve(request);
  }
}
