// Stickies' Statewire host: the board's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (stickiesHost). The stickies live in the file's SQLite
// (Store); the state is what the page shows, read from there when the host is built and kept in step by each command.
//
//   State   { notes: [{ id, text, color, x, y, at }] }   oldest first (board.ts)
//   Tools   below: each says itself what it does and takes
//   Events  added   a new sticky, from the page or an agent
//
// The page makes a new sticky's id, so adding it again (a retry after a lost answer, or this browser's own stickies
// moving in twice) adds nothing. Its events live in the file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a
// cursor resumes after the LiveWorker restarts or upgrades. A command names its caller (`by`), so the MCP session that
// made a sticky doesn't hear it back. Hooks come from "react", which this package's build (apps/static-app.vite.ts)
// and scripts/app-stub.mjs read as tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { elsewhere } from "../../../shared/mcp";

import { markOf, mayGo, notDone } from "alto-ui/as-seen";
import { COLORS, FAR, MAX_CHARS, MAX_NOTES, TOP, changed, freeSpot, place, written, type Paper, type Position, type Color, type Note, type State } from "../../shared/board";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

export type { State };
export type Commands = {
  add(id: string, color: Color, x: number, y: number, text?: string): { id: string };
  /** `below`: the first words of whoever wrote them, with somebody else's above them by now (alto-ui/shared-draft). */
  write(id: string, text: string, from?: string): { id: string; below?: true };
  paint(id: string, color: Color, from?: Color): { id: string };
  move(id: string, x: number, y: number, from?: Position): { id: string };
  remove(id: string, saw?: string, paper?: Paper): { removed: string };
};

/** A sticky's id, which the page makes: letters, digits, dashes and underscores. */
const ID = /^[A-Za-z0-9_-]{1,40}$/;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The board's stickies, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS stickies (id TEXT PRIMARY KEY, text TEXT NOT NULL, color TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, at INTEGER NOT NULL)`);
  }

  all(): Note[] {
    return this.#sql(`SELECT id, text, color, x, y, at FROM stickies ORDER BY at, rowid`).map((r) => ({ id: String(r.id), text: String(r.text), color: r.color as Color, x: Number(r.x), y: Number(r.y), at: Number(r.at) }));
  }

  add(note: Note): void {
    this.#sql(`INSERT INTO stickies (id, text, color, x, y, at) VALUES (?, ?, ?, ?, ?, ?)`, note.id, note.text, note.color, note.x, note.y, note.at);
  }

  write(id: string, text: string): void {
    this.#sql(`UPDATE stickies SET text = ? WHERE id = ?`, text, id);
  }

  paint(id: string, color: Color): void {
    this.#sql(`UPDATE stickies SET color = ? WHERE id = ?`, color, id);
  }

  move(id: string, x: number, y: number): void {
    this.#sql(`UPDATE stickies SET x = ?, y = ? WHERE id = ?`, x, y, id);
  }

  remove(id: string): void {
    this.#sql(`DELETE FROM stickies WHERE id = ?`, id);
  }
}

/** The file as the host reads and writes it. Stickies (index.ts) gives it. */
interface StickiesFile {
  notes: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  atomic: Atomic;
}

const NOTE = {
  type: "object",
  properties: {
    id: { type: "string" },
    text: { type: "string" },
    color: { type: "string", enum: COLORS },
    x: { type: "integer", description: "Its left edge, in pixels from the board's." },
    y: { type: "integer", description: "Its top edge, in pixels from the board's." },
    at: { type: "integer", description: "When it was added (ms)." },
  },
  required: ["id", "text", "color", "x", "y", "at"],
} as const;

const isColor = (color: unknown): color is Color => COLORS.includes(color as Color);

const StickiesHost = resource((file: StickiesFile) => {
  const [state, ctl] = useStatewireState<State>(() => ({ notes: file.notes.all() }));
  const added = useMcpEvent({ description: "A new sticky, added on the page or by an agent.", payload: NOTE });
  const { emit } = added;
  useEffect(() => file.events.attach({ added: emit }), [file, emit]);

  /** The sticky a command names, or its refusal. */
  const find = (id: unknown): Note => {
    const note = typeof id === "string" ? state.notes.find((n) => n.id === id) : undefined;
    if (!note) throw new StatewireReject("No such sticky. list answers the ones there are.", { code: "not-found" });
    return note;
  };
  /** A sticky's words as they are kept, or their refusal. */
  const words = (text: unknown): string => {
    if (typeof text !== "string") throw new StatewireReject("Send the sticky's text.", { code: "no-text" });
    if ([...text].length > MAX_CHARS) throw new StatewireReject(`A sticky is at most ${MAX_CHARS} characters.`, { code: "too-long" });
    return text;
  };
  /** A place on the board as it is kept, or its refusal. */
  const spot = (x: unknown, y: unknown) => {
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) throw new StatewireReject(`Send where it goes: x from 0 and y from ${TOP}, in pixels, up to ${FAR}.`, { code: "no-place" });
    return place(x, y);
  };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    add(id: string, color: Color, x: number, y: number, text = "") {
      if (!canWrite(this)) throw new StatewireReject("Only the board's owner and editors add stickies.", { code: "forbidden" });
      if (typeof id !== "string" || !ID.test(id)) throw new StatewireReject("A sticky's id is 1 to 40 letters, digits, dashes or underscores.", { code: "bad-id" });
      if (!isColor(color)) throw new StatewireReject(`A sticky is ${COLORS.join(", ")}.`, { code: "bad-color" });
      const kept = words(text);
      const at = spot(x, y);
      // One already there answers as added: a retry, or this browser's own stickies moving in again, adds nothing.
      if (state.notes.some((n) => n.id === id)) return { id };
      if (state.notes.length >= MAX_NOTES) throw new StatewireReject(`A board keeps at most ${MAX_NOTES} stickies. Remove some first.`, { code: "full" });
      const note: Note = { id, text: kept, color, ...at, at: Date.now() };
      file.notes.add(note);
      state.notes.push(note);
      file.events.emit("added", note, this.caller);
      return { id };
    },
    write(id: string, text: string, from?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the board's owner and editors write on stickies.", { code: "forbidden" });
      const note = find(id);
      const kept = written(note, words(text), from);
      if (kept === undefined) throw new StatewireReject("There is no room on that sticky for what each of you wrote.", { code: "no-room" });
      if (kept.text === note.text) return { id };
      file.notes.write(id, kept.text);
      note.text = kept.text;
      return { id, ...(kept.below && { below: true }) };
    },
    paint(id: string, color: Color, from?: Color) {
      if (!canWrite(this)) throw new StatewireReject("Only the board's owner and editors color stickies.", { code: "forbidden" });
      const note = find(id);
      if (!isColor(color)) throw new StatewireReject(`A sticky is ${COLORS.join(", ")}.`, { code: "bad-color" });
      if (color === note.color) return { id };
      const why = changed(note, { color: from });
      if (why) throw new StatewireReject(why, { code: "changed" });
      file.notes.paint(id, color);
      note.color = color;
      return { id };
    },
    move(id: string, x: number, y: number, from?: Position) {
      if (!canWrite(this)) throw new StatewireReject("Only the board's owner and editors move stickies.", { code: "forbidden" });
      const note = find(id);
      const at = spot(x, y);
      if (at.x === note.x && at.y === note.y) return { id };
      const why = changed(note, from);
      if (why) throw new StatewireReject(why, { code: "changed" });
      file.notes.move(id, at.x, at.y);
      Object.assign(note, at);
      return { id };
    },
    remove(id: string, saw?: string, paper?: Paper) {
      if (!canWrite(this)) throw new StatewireReject("Only the board's owner and editors remove stickies.", { code: "forbidden" });
      // A sticky already gone answers as removed: the tool is idempotent, so a retry after a lost answer isn't an error.
      const note = typeof id === "string" ? state.notes.find((n) => n.id === id) : undefined;
      if (!note) return { removed: String(id) };
      const why = changed(note, paper, saw);
      if (why) throw new StatewireReject(why, { code: "changed" });
      file.notes.remove(id);
      state.notes = state.notes.filter((n) => n.id !== id);
      return { removed: id };
    },
  }));

  /** An agent's change of a sticky's words, or its removal: only over the words it read (`rev`). `to`: what it writes; words that are there already are its own call, sent again. */
  const asRead = (id: string, rev: string | undefined, to?: string) => {
    const text = state.notes.find((n) => n.id === id)?.text;
    if (text && !mayGo({ text, rev: markOf(text) }, rev, to === undefined ? undefined : words(to))) throw new StatewireReject(notDone({ what: "That sticky", named: rev, now: markOf(text), text }), { code: "stale" });
  };
  const mcp = useMcpServer({
    name: "stickies",
    instructions:
      "A board of sticky notes, each at a place of its own. list reads them, add puts one up, write changes one's words, paint its color, move its place, remove takes one down, each by its id. wait_for_events waits for added, a new sticky from the page or another agent.",
    tools: {
      list: tool({
        description: "The board's stickies, oldest first: each with its id, text, its rev (which write and remove ask for), color, where it is (x, y: its top left corner, in pixels from the board's) and when it was added.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ notes: state.notes.map((n) => ({ ...n, rev: markOf(n.text) })) }),
      }),
      add: elsewhere({ id: "add always puts up a new sticky. write changes one's words, paint its color, move its place." }, tool({
        description: `Puts up a sticky, with up to ${MAX_CHARS} characters of text (none for a blank one), a color (yellow unless given) and a place (x and y together; the first free one unless given). Answers its id, and its rev, which write and remove ask for.`,
        parameters: { type: "object", properties: { text: { type: "string" }, color: { type: "string", enum: COLORS }, x: { type: "integer" }, y: { type: "integer" } }, additionalProperties: false },
        execute: async ({ text, color, x, y }, { caller }) => {
          const at = typeof x === "number" && typeof y === "number" ? { x, y } : freeSpot(state.notes);
          return { ...(await commands.as(caller).add(crypto.randomUUID(), (color as Color | undefined) ?? "yellow", at.x, at.y, text ?? "")), rev: markOf(text ?? "") };
        },
      })),
      write: elsewhere({ color: "paint changes a sticky's color.", x: "move changes its place.", y: "move changes its place." }, tool({
        description: `Replaces a sticky's text, by its id, with up to ${MAX_CHARS} characters. rev: the one list, add or write answered for the text you change; a blank one needs none. Refused where somebody has written on it since, with what it says now. Answers its id and new rev.`,
        parameters: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, rev: { type: "string" } }, required: ["id", "text"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ id, text, rev }, { caller }) => {
          asRead(id, rev, text);
          const done = commands.as(caller).write(id, text);
          // Before anything is waited for: another call may write on it.
          const now = state.notes.find((n) => n.id === id);
          return { ...(await done), ...(now?.text === text && { rev: markOf(text) }) };
        },
      })),
      paint: tool({
        description: "Changes a sticky's color, by its id. Answers its id.",
        parameters: { type: "object", properties: { id: { type: "string" }, color: { type: "string", enum: COLORS } }, required: ["id", "color"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ id, color }, { caller }) => commands.as(caller).paint(id, color as Color),
      }),
      move: tool({
        description: `Moves a sticky, by its id, so its top left corner is x and y pixels from the board's (a sticky is 208 wide; y is ${TOP} at least). Answers its id.`,
        parameters: { type: "object", properties: { id: { type: "string" }, x: { type: "integer" }, y: { type: "integer" } }, required: ["id", "x", "y"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ id, x, y }, { caller }) => commands.as(caller).move(id, x, y),
      }),
      remove: tool({
        description: "Takes a sticky down, by its id. It is gone for everyone on the board. rev: the one list, add or write answered for it; a blank one needs none. Refused where somebody has written on it since, with what it says now.",
        parameters: { type: "object", properties: { id: { type: "string" }, rev: { type: "string" } }, required: ["id"], additionalProperties: false },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: ({ id, rev }, { caller }) => {
          asRead(id, rev);
          return commands.as(caller).remove(id);
        },
      }),
    },
    events: { added },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const stickiesHost = (file: StickiesFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => StickiesHost(file), env, sql);
