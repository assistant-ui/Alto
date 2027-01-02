// Baseline's Statewire host: the file's state for the page, its commands, and its MCP server for agents, all
// one instance, served by @alto-os/sdk/statewire's statewireFile (baselineHost). The notes live in the file's SQLite (Store); the
// state is what the page shows, read from there when the host is built and kept in step by each command.
//
//   State   { notes: [{ id, text, at, by?, picture?, moved? }], here }   from the foot of the wall up, so a new one is last (order.ts); picture: when it was put on, and `look` has it. by: who added it, themselves or their agent. here: who has the file open (alto-ui/here-host)
//   Tools   below: each says itself what it does and takes
//   Events  added   a new note, from the page or an agent
//
// Its events live in the file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker
// restarts or upgrades. Every change raises its event through file.events, whatever door it came through, so a change
// made before the host is built (a route of the class's own, a schedule) is kept for the server too. A command names
// its caller (`by`), so the MCP session that made a note doesn't hear it back. Hooks come from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as
// tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { Here, type OpenIn } from "alto-ui/here-host";
import { BACKGROUNDS } from "alto-ui/kit/bg-colors";
import { lay } from "alto-ui/lay";
import type { Once } from "alto-ui/once-host";
import { useEffect, useState } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { mayGo, moveCovered, notDone, sawLastMove, type Moved } from "alto-ui/as-seen";
import { revOf, sameNote, samePicture, type Saw } from "../../shared/saw";
import { MAX_CHARS } from "../../shared/limits";
import { above, place, type Move } from "../../shared/order";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

/**
 * `by`: the person who added it, and whether an agent of theirs did it for them; a note from before this was kept has none.
 * `picture`: when the picture on it was put there, so that a page knows a new one.
 */
type Note = Moved & { id: number; text: string; at: number; by?: { user: string; agent: boolean }; picture?: number };
export type State = { notes: Note[]; here: OpenIn[] };
export type Commands = {
  /** `once`: the page's id for this note, the same when it is sent again (alto-ui/once). `agent`: an agent adds it for the person: Alto's assistant, or one with the tools below. */
  add(text: string, once?: string | null, picture?: string | null, agent?: boolean): { id: number };
  /** `from`: the words this change began with. What somebody else changed in the note since then stays. */
  /** `below`: the first words of whoever wrote them, with somebody else's above them by now (alto-ui/shared-draft). `was`, `now`: what the note said right before this change and says right after it, somebody else's words in both. */
  change(id: number, text: string, from?: string): { id: number; was: string; now: string; below?: true };
  /** Puts a picture on a note, a data: address or a wallpaper's name (alto-ui/kit/bg-colors), or with null takes it off. */
  picture(id: number, data: string | null, saw?: Partial<Saw>): { id: number; picture?: number | null };
  /** The picture on a note. */
  look(id: number): { data: string };
  /** Moves a note right after another on the wall, or with null to its top. The mark covers the last confirmed move and this page’s pending moves. Leave the old page's third argument empty for older files. */
  move(id: number, under: number | null, _legacy?: unknown, mark?: Move): { id: number };
  /** `saw`, here and in picture: the note as it was on the page; what somebody else changed since stays. */
  remove(id: number, saw?: Partial<Saw>): { removed: number };
};

/** The most notes a file keeps: the page holds them all. */
const MAX_NOTES = 500;
/** The longest picture, as a data: address: the page makes it small first. */
const MAX_PICTURE = 200_000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's notes, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS pictures (note INTEGER PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS authors (note INTEGER PRIMARY KEY, user TEXT NOT NULL, agent INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS moves (note INTEGER PRIMARY KEY, moved TEXT NOT NULL)`);
    // The notes' ids in the order somebody gave them, as JSON. One that isn't in it is newer, so it comes after.
    sql(`CREATE TABLE IF NOT EXISTS wall (id INTEGER PRIMARY KEY CHECK (id = 1), notes TEXT NOT NULL)`);
  }

  all(): Note[] {
    const [wall] = this.#sql(`SELECT notes FROM wall`);
    const places = new Map((wall ? (JSON.parse(String(wall.notes)) as number[]) : []).map((id, i) => [id, i]));
    const at = (note: Note) => places.get(note.id) ?? places.size;
    const notes = this.#sql(`SELECT id, moved, text, notes.at, user, agent, pictures.at AS picture FROM notes LEFT JOIN authors ON authors.note = id LEFT JOIN pictures ON pictures.note = id LEFT JOIN moves ON moves.note = id ORDER BY id`).map((r) => ({
      id: Number(r.id),
      text: String(r.text),
      ...(r.moved !== null && { moved: String(r.moved) }),
      at: Number(r.at),
      ...(r.user !== null && { by: { user: String(r.user), agent: !!r.agent } }),
      ...(r.picture !== null && { picture: Number(r.picture) }),
    }));
    return notes.sort((a, b) => at(a) - at(b));
  }

  add(text: string, by: { user: string; agent: boolean }): Note {
    const now = Date.now();
    const [row] = this.#sql(`INSERT INTO notes (text, at) VALUES (?, ?) RETURNING id`, text, now);
    const id = Number(row!.id);
    this.#sql(`INSERT INTO authors (note, user, agent) VALUES (?, ?, ?)`, id, by.user, Number(by.agent));
    return { id, text, at: now, by };
  }

  change(id: number, text: string) {
    this.#sql(`UPDATE notes SET text = ? WHERE id = ?`, text, id);
  }

  arrange(ids: number[], id: number, moved: string) {
    this.#sql(`INSERT OR REPLACE INTO moves (note, moved) VALUES (?, ?)`, id, moved);
    this.#sql(`INSERT INTO wall (id, notes) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET notes = excluded.notes`, JSON.stringify(ids));
  }

  /** Answers when it was put there. */
  draw(id: number, data: string): number {
    const now = Date.now();
    this.#sql(`INSERT INTO pictures (note, data, at) VALUES (?, ?, ?) ON CONFLICT (note) DO UPDATE SET data = excluded.data, at = excluded.at`, id, data, now);
    return now;
  }

  wipe(id: number) {
    this.#sql(`DELETE FROM pictures WHERE note = ?`, id);
  }

  look(id: number): string | undefined {
    return this.#sql(`SELECT data FROM pictures WHERE note = ?`, id)[0]?.data as string | undefined;
  }

  remove(id: number): boolean {
    this.wipe(id);
    this.#sql(`DELETE FROM moves WHERE note = ?`, id);
    this.#sql(`DELETE FROM authors WHERE note = ?`, id);
    return this.#sql(`DELETE FROM notes WHERE id = ? RETURNING id`, id).length > 0;
  }
}

/** The file as the host reads and writes it. Baseline (index.ts) gives it. */
interface BaselineFile {
  notes: Store;
  once: Once;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  atomic: Atomic;
}

const NOTE = {
  type: "object",
  properties: { id: { type: "integer" }, text: { type: "string" }, at: { type: "integer", description: "When it was added (ms)." }, by: { type: "object", description: "Who added it: the person's id, and whether an agent of theirs did.", properties: { user: { type: "string" }, agent: { type: "boolean" } } }, picture: { type: "integer", description: "Only on a note with a picture: when that was put on (ms)." } },
  required: ["id", "text", "at"],
} as const;

/** What a note is to say, checked. One with a picture may say nothing. */
function words(text: string, pictured = false): string {
  if (typeof text !== "string" || (!text.trim() && !pictured)) throw new StatewireReject("Send some text.", { code: "empty" });
  if ([...text].length > MAX_CHARS) throw new StatewireReject(`A note is at most ${MAX_CHARS} characters.`, { code: "too-long" });
  return text.trim();
}

function picture(data: string): string {
  if (typeof data === "string" && Object.hasOwn(BACKGROUNDS, data)) return data;
  if (typeof data !== "string" || !/^data:image\/(png|jpeg|gif|webp);base64,[\w+/]+=*$/.test(data)) throw new StatewireReject("Send a picture: a PNG, a JPEG, a GIF or a WebP.", { code: "invalid" });
  if (data.length > MAX_PICTURE) throw new StatewireReject("This picture is too big.", { code: "too-long" });
  return data;
}

const BaselineHost = resource((file: BaselineFile) => {
  const [state, ctl] = useStatewireState<State>(() => ({ notes: file.notes.all(), here: [] }));
  const [here] = useState(() => new Here((now) => void (state.here = now)));
  const added = useMcpEvent({ description: "A new note, added on the page or by an agent.", payload: NOTE });
  const { emit } = added;
  useEffect(() => file.events.attach({ added: emit }), [file, emit]);

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    add(sent: string, once?: string | null, drawn?: string | null, assistant?: boolean) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors add notes.", { code: "forbidden" });
      const data = drawn == null ? undefined : picture(drawn);
      const text = words(sent, !!data);
      const { session, client } = this.caller.claims as AltoClaims;
      const by = { user: this.caller.auth ?? "", agent: assistant === true || !!(session ?? client) };
      const make = () => {
        if (state.notes.length >= MAX_NOTES) throw new StatewireReject(`A file keeps at most ${MAX_NOTES} notes. Remove some first.`, { code: "full" });
        const note = file.notes.add(text, by);
        if (data) note.picture = file.notes.draw(note.id, data);
        state.notes.push(note);
        file.events.emit("added", note, this.caller);
        return { id: note.id };
      };
      return file.once.do(once, data ? [text, data] : text, make, () => {
        throw new StatewireReject("Your note was added after all, as you wrote it first. Add this one again to have both.", { code: "already" });
      });
    },
    change(id: number, sent: string, from?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors change notes.", { code: "forbidden" });
      const note = state.notes.find((n) => n.id === id);
      if (!note) throw new StatewireReject("This note was removed.", { code: "not-found" });
      const both = typeof from === "string" ? lay(from, words(sent, !!note.picture), note.text) : { text: sent, below: undefined };
      const text = words(both.text, !!note.picture);
      const was = note.text;
      file.notes.change(id, text);
      note.text = text;
      return { id, was, now: text, ...(both.below && { below: true }) };
    },
    picture(id: number, data: string | null, saw?: Partial<Saw>) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors change notes.", { code: "forbidden" });
      const note = state.notes.find((n) => n.id === id);
      if (!note) throw new StatewireReject("This note was removed.", { code: "not-found" });
      if (!samePicture(note, saw)) throw new StatewireReject("Someone has changed the picture on that note since, so it stays.", { code: "changed" });
      if (data !== null) note.picture = file.notes.draw(id, picture(data));
      else if (!note.text) throw new StatewireReject("There would be nothing left on this note. Remove it instead.", { code: "empty" });
      else {
        file.notes.wipe(id);
        delete note.picture;
      }
      return { id, picture: note.picture ?? null };
    },
    look(id: number) {
      const data = Number.isSafeInteger(id) ? file.notes.look(id) : undefined;
      if (!data) throw new StatewireReject("This note has no picture.", { code: "not-found" });
      return { data };
    },
    move(id: number, under: number | null, _legacy?: unknown, mark?: Move) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors move notes.", { code: "forbidden" });
      const note = state.notes.find((n) => n.id === id);
      if (!note) throw new StatewireReject("This note was removed.", { code: "not-found" });
      if (id === under) throw new StatewireReject("A note can't go under itself.", { code: "invalid" });
      if (mark && (typeof mark.move !== "string" || !mark.move || mark.move.length > 64)) throw new StatewireReject("Invalid move id.", { code: "invalid" });
      if (mark && moveCovered(note.moved, mark.move)) return { id };
      if (under !== null && !state.notes.some((n) => n.id === under)) throw new StatewireReject("This note was removed.", { code: "not-found" });
      if (mark && !sawLastMove(note, mark)) {
        if (above(state.notes, id) === under) return { id };
        throw new StatewireReject("Someone has moved that note since, so it stays.", { code: "changed" });
      }
      if (!mark && above(state.notes, id) === under) return { id };
      const ids = place(state.notes.map((n) => ({ id: n.id })), id, under).map((n) => n.id);
      const moved = mark?.move ?? crypto.randomUUID();
      file.notes.arrange(ids, id, moved);
      note.moved = moved;
      state.notes = ids.map((one) => state.notes.find((n) => n.id === one)!);
      return { id };
    },
    remove(id: number, saw?: Partial<Saw>) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors remove notes.", { code: "forbidden" });
      if (!Number.isSafeInteger(id)) throw new StatewireReject("No such note.", { code: "not-found" });
      const note = state.notes.find((n) => n.id === id);
      if (note && !sameNote(note, saw)) throw new StatewireReject("Someone has changed that note since, so it stays.", { code: "changed" });
      // A note already gone answers as removed: the tool is idempotent, so a retry after a lost answer isn't an error.
      if (!file.notes.remove(id)) return { removed: id };
      state.notes = state.notes.filter((n) => n.id !== id);
      return { removed: id };
    },
  }));

  /** An agent's change of a note's words, or its removal: only over the note it read (`rev`). `to`: what it writes; words that are there already are its own call, sent again. */
  const asRead = (id: number, rev: string, to?: string) => {
    const there = state.notes.find((n) => n.id === id);
    if (!there) return;
    const more = there.picture !== undefined;
    if (!mayGo({ text: there.text, rev: revOf(there), more }, rev, to === undefined ? undefined : words(to, more))) throw new StatewireReject(notDone({ what: "That note", named: rev, now: revOf(there), text: more ? JSON.stringify({ text: there.text, picture: there.picture }) : there.text }), { code: "stale" });
  };
  const mcp = useMcpServer({
    name: "baseline",
    instructions: "A file of notes. list reads them, add adds one, change changes what one says, move moves one on the wall and remove removes one, each by its id. wait_for_events waits for added, a new note from the page or another agent.",
    tools: {
      list: tool({
        description: "The file's notes, from the foot of the wall up: the last is at its top, where a new one goes. Each with its rev, which change and remove ask for.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ notes: state.notes.map(({ moved: _, ...n }) => ({ ...n, rev: revOf(n) })) }),
      }),
      add: tool({
        description: `Adds a note, up to ${MAX_CHARS} characters. Answers its id, and its rev, which change and remove ask for.`,
        parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
        execute: async ({ text }, { caller }) => ({ ...(await commands.as(caller).add(text, null, null, true)), rev: revOf({ text: words(text) }) }),
      }),
      change: tool({
        description: `Changes what a note says, by its id. Send all of its new text, up to ${MAX_CHARS} characters, and the rev list, add or change answered for it. Refused where somebody has changed it since, with what it says now. Answers its id and new rev.`,
        parameters: { type: "object", properties: { id: { type: "integer" }, text: { type: "string" }, rev: { type: "string" } }, required: ["id", "text", "rev"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ id, text, rev }, { caller }) => {
          asRead(id, rev, text);
          const was = state.notes.find((n) => n.id === id);
          // The rev is of its picture too. With an old one, words that were there already say nothing of that.
          const read = !!was && (rev === revOf(was) || was.picture === undefined);
          const done = commands.as(caller).change(id, text);
          // Before anything is waited for: another call may change it.
          const now = state.notes.find((n) => n.id === id);
          const { below } = await done;
          return { id, ...(below && { below }), ...(read && now && { rev: revOf(now) }) };
        },
      }),
      move: tool({
        description: "Moves a note on the wall by its id: right after the note `under`, or to the top without it.",
        parameters: { type: "object", properties: { id: { type: "integer" }, under: { type: "integer" } }, required: ["id"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ id, under }, { caller }) => commands.as(caller).move(id, under ?? null),
      }),
      remove: tool({
        description: "Removes a note by its id. rev: the one list, add or change answered for it. Refused where somebody has changed it since, with what it says now.",
        parameters: { type: "object", properties: { id: { type: "integer" }, rev: { type: "string" } }, required: ["id", "rev"], additionalProperties: false },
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
  return {
    state,
    commands,
    mcp,
    contextChanged: (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) => here.came(said, attach, canWrite((attach.caller.claims as AltoClaims).roles)),
    detached: (attach: StatewireHost.Attach) => here.left(attach),
  };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const baselineHost = (file: BaselineFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => BaselineHost(file), env, sql);
