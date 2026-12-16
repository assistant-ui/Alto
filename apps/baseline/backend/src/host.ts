// Baseline's Statewire host: the file's state for the page, its commands, and its MCP server for agents, all
// one instance, served by @assistant-ui/appos/statewire's statewireFile (baselineHost). The notes live in the file's SQLite (Store); the
// state is what the page shows, read from there when the host is built and kept in step by each command.
//
//   State   { notes: [{ id, text, at }] }   oldest first
//   Tools   list {}                         anyone on the file: the notes
//           add { text }                    owner, editor: a new note; answers its id
//           remove { id }                   owner, editor; one already gone answers as removed
//           wait_for_events { names?, cursor? }   statewire's: waits for `added`
//   Events  added   a new note, from the page or an agent
//
// Its events live in the file's SQLite too (@assistant-ui/appos/statewire's fileEvents), so a cursor resumes after the LiveWorker
// restarts or upgrades. Every change raises its event through file.events, whatever door it came through, so a change
// made before the host is built (a route of the class's own, a schedule) is kept for the server too. A command names
// its caller (`by`), so the MCP session that made a note doesn't hear it back. Hooks come from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as
// tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@assistant-ui/appos/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";

type Note = { id: number; text: string; at: number };
export type State = { notes: Note[] };
export type Commands = {
  add(text: string): { id: number };
  remove(id: number): { removed: number };
};

/** The longest note, in characters, and the most notes a file keeps: the page holds them all. */
const MAX_CHARS = 2000;
const MAX_NOTES = 500;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's notes, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, at INTEGER NOT NULL)`);
  }

  all(): Note[] {
    return this.#sql(`SELECT id, text, at FROM notes ORDER BY id`).map((r) => ({ id: Number(r.id), text: String(r.text), at: Number(r.at) }));
  }

  add(text: string): Note {
    const now = Date.now();
    const [row] = this.#sql(`INSERT INTO notes (text, at) VALUES (?, ?) RETURNING id`, text, now);
    return { id: Number(row!.id), text, at: now };
  }

  remove(id: number): boolean {
    return this.#sql(`DELETE FROM notes WHERE id = ? RETURNING id`, id).length > 0;
  }
}

/** The file as the host reads and writes it. Baseline (index.ts) gives it. */
interface BaselineFile {
  notes: Store;
  /** The file's events (@assistant-ui/appos/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
}

const NOTE = {
  type: "object",
  properties: { id: { type: "integer" }, text: { type: "string" }, at: { type: "integer", description: "When it was added (ms)." } },
  required: ["id", "text", "at"],
} as const;

const BaselineHost = resource((file: BaselineFile) => {
  const [state] = useStatewireState<State>(() => ({ notes: file.notes.all() }));
  const added = useMcpEvent({ description: "A new note, added on the page or by an agent.", payload: NOTE });
  const { emit } = added;
  useEffect(() => file.events.attach({ added: emit }), [file, emit]);

  const commands = useStatewireCommands({
    add(text: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors add notes.", { code: "forbidden" });
      if (typeof text !== "string" || !text.trim()) throw new StatewireReject("Send some text.", { code: "empty" });
      if ([...text].length > MAX_CHARS) throw new StatewireReject(`A note is at most ${MAX_CHARS} characters.`, { code: "too-long" });
      if (state.notes.length >= MAX_NOTES) throw new StatewireReject(`A file keeps at most ${MAX_NOTES} notes. Remove some first.`, { code: "full" });
      const note = file.notes.add(text.trim());
      state.notes.push(note);
      file.events.emit("added", note, this.caller);
      return { id: note.id };
    },
    remove(id: number) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors remove notes.", { code: "forbidden" });
      if (!Number.isSafeInteger(id)) throw new StatewireReject("No such note.", { code: "not-found" });
      // A note already gone answers as removed: the tool is idempotent, so a retry after a lost answer isn't an error.
      if (!file.notes.remove(id)) return { removed: id };
      state.notes = state.notes.filter((n) => n.id !== id);
      return { removed: id };
    },
  });

  const mcp = useMcpServer({
    name: "baseline",
    instructions: "A file of notes. list reads them, add adds one, remove removes one by its id. wait_for_events waits for added, a new note from the page or another agent.",
    tools: {
      list: tool({
        description: "The file's notes, oldest first.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ notes: state.notes }),
      }),
      add: tool({
        description: `Adds a note, up to ${MAX_CHARS} characters. Answers its id.`,
        parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
        execute: ({ text }, { caller }) => commands.as(caller).add(text),
      }),
      remove: tool({
        description: "Removes a note by its id.",
        parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: ({ id }, { caller }) => commands.as(caller).remove(id),
      }),
    },
    events: { added },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@assistant-ui/appos/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const baselineHost = (file: BaselineFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => BaselineHost(file), env, sql);
