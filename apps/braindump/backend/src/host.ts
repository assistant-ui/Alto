// Brain Dump's Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @assistant-ui/appos/statewire's statewireFile (brainDumpHost). The data lives in the file's SQLite (Store).
//
//   State   { text, outputs: [{ id, kind, title, items, at }] }   the dump as typed or spoken, and what was made of
//                                                                 it, newest first
//   Tools   read {}                              anyone on the file: the dump and its outputs
//           write { text }                       owner, editor: replaces the dump
//           add { kind, title?, items }          owner, editor: keeps a formatted version; answers its id. The
//                                                page's Format removes every version but the one it makes
//           remove { id }                        owner, editor; one already gone answers as removed
//           wait_for_events { names?, cursor? }  statewire's: waits for `changed`
//   Events  changed   the dump or its outputs changed, from the page or an agent
//
// An output's kind says how the page draws it: `stickies` (items are notes, each with its type in front: "[want] …"),
// `bullets` (items are bullets), `writeup` (a title, and items are its paragraphs) or `evaluate` (a title, and items
// are its parts in order, each with what it is in front: "[summary] …", "[thought] …" then its "[take] …",
// "[option] …", "[question] …" then its "[guess] …"). The page makes them with appOS's AI; the host only keeps them.
// The dump is saved whole and the last save wins. Hooks come from "react", which this package's build
// (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim, so a hook inside the resource below
// runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@assistant-ui/appos/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";

export const KINDS = ["stickies", "bullets", "writeup", "evaluate"] as const;
export type Kind = (typeof KINDS)[number];
export type Output = { id: number; kind: Kind; title: string; items: string[]; at: number };
export type State = { text: string; outputs: Output[] };
export type Commands = {
  write(text: string): { saved: true };
  add(kind: Kind, title: string, items: string[]): { id: number };
  remove(id: number): { removed: number };
};

/** The longest dump, the most outputs a file keeps, and the most and longest items in one. */
export const MAX_CHARS = 100_000;
export const MAX_OUTPUTS = 50;
export const MAX_ITEMS = 40;
export const MAX_ITEM_CHARS = 4000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's dump and outputs, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS dump (id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS outputs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL, items TEXT NOT NULL, at INTEGER NOT NULL)`);
  }

  read(): State {
    const [row] = this.#sql(`SELECT text FROM dump WHERE id = 1`);
    const outputs = this.#sql(`SELECT id, kind, title, items, at FROM outputs ORDER BY id DESC`).map((r) => ({
      id: Number(r.id),
      kind: String(r.kind) as Kind,
      title: String(r.title),
      items: JSON.parse(String(r.items)) as string[],
      at: Number(r.at),
    }));
    return { text: row ? String(row.text) : "", outputs };
  }

  write(text: string) {
    this.#sql(`INSERT INTO dump (id, text) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text`, text);
  }

  add(kind: Kind, title: string, items: string[], now = Date.now()): Output {
    const [row] = this.#sql(`INSERT INTO outputs (kind, title, items, at) VALUES (?, ?, ?, ?) RETURNING id`, kind, title, JSON.stringify(items), now);
    return { id: Number(row!.id), kind, title, items, at: now };
  }

  remove(id: number): boolean {
    return this.#sql(`DELETE FROM outputs WHERE id = ? RETURNING id`, id).length > 0;
  }
}

/** The file as the host reads and writes it. BrainDump (index.ts) gives it. */
export interface BrainDumpFile {
  store: Store;
  /** The file's events (@assistant-ui/appos/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
}

const CHANGED = { type: "object", properties: { what: { type: "string", enum: ["text", "outputs"] } }, required: ["what"] } as const;

const BrainDumpHost = resource((file: BrainDumpFile) => {
  const [state] = useStatewireState<State>(() => file.store.read());
  const changed = useMcpEvent({ description: "The dump or its outputs changed, on the page or by an agent.", payload: CHANGED });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  const commands = useStatewireCommands({
    write(text: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors change the dump.", { code: "forbidden" });
      if (typeof text !== "string") throw new StatewireReject("Send the dump's text.", { code: "empty" });
      if (text.length > MAX_CHARS) throw new StatewireReject(`A dump can hold up to ${MAX_CHARS.toLocaleString("en-US")} characters. Shorten it to save.`, { code: "too-long" });
      file.store.write(text);
      state.text = text;
      file.events.emit("changed", { what: "text" }, this.caller);
      return { saved: true as const };
    },
    add(kind: Kind, title: string, items: string[]) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors add to it.", { code: "forbidden" });
      if (!KINDS.includes(kind)) throw new StatewireReject(`A kind is one of ${KINDS.join(", ")}.`, { code: "bad-kind" });
      if (typeof title !== "string" || title.length > 200) throw new StatewireReject("A title is up to 200 characters.", { code: "bad-title" });
      if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS || items.some((i) => typeof i !== "string" || !i.trim() || i.length > MAX_ITEM_CHARS)) {
        throw new StatewireReject(`Send 1 to ${MAX_ITEMS} items of text, each up to ${MAX_ITEM_CHARS} characters.`, { code: "bad-items" });
      }
      if (state.outputs.length >= MAX_OUTPUTS) throw new StatewireReject(`A file keeps at most ${MAX_OUTPUTS} formatted versions. Remove some first.`, { code: "full" });
      const output = file.store.add(kind, title.trim(), items.map((i) => i.trim()));
      state.outputs.unshift(output);
      file.events.emit("changed", { what: "outputs" }, this.caller);
      return { id: output.id };
    },
    remove(id: number) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors remove from it.", { code: "forbidden" });
      if (!Number.isSafeInteger(id)) throw new StatewireReject("No such formatted version.", { code: "not-found" });
      // One already gone answers as removed: the tool is idempotent, so a retry after a lost answer isn't an error.
      if (!file.store.remove(id)) return { removed: id };
      state.outputs = state.outputs.filter((o) => o.id !== id);
      file.events.emit("changed", { what: "outputs" }, this.caller);
      return { removed: id };
    },
  });

  const mcp = useMcpServer({
    name: "braindump",
    instructions:
      "A brain dump: raw text someone said or typed, and formatted versions made of it (stickies, bullets, a write-up or an evaluation). read reads both, write replaces the dump's text, add keeps a formatted version, remove removes one by its id. The page shows the newest version, and its next Format replaces every version, yours too. wait_for_events waits for changed.",
    tools: {
      read: tool({
        description: "The dump's text and its formatted versions, newest first.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ text: state.text, outputs: state.outputs }),
      }),
      write: tool({
        description: `Replaces the dump's text, up to ${MAX_CHARS} characters.`,
        parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
        annotations: { destructiveHint: true },
        execute: ({ text }, { caller }) => commands.as(caller).write(text),
      }),
      add: tool({
        description:
          'Keeps a formatted version of the dump: stickies (items are short notes, each with its type in front: "[want] …", "[concern] …", "[question] …", "[todo] …" or "[idea] …"), bullets (items are bullets), writeup (a title, and items are its paragraphs) or evaluate (a title, and items are its parts in order, each with what it is in front: "[summary] …", "[thought] …" then its "[take] …", "[option] …", "[question] …" then its "[guess] …"). Answers its id. The next Format on the page replaces every version, this one too.',
        parameters: {
          type: "object",
          properties: { kind: { type: "string", enum: [...KINDS] }, title: { type: "string" }, items: { type: "array", items: { type: "string" } } },
          required: ["kind", "items"],
        },
        execute: ({ kind, title, items }, { caller }) => commands.as(caller).add(kind as Kind, title ?? "", items),
      }),
      remove: tool({
        description: "Removes a formatted version by its id.",
        parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: ({ id }, { caller }) => commands.as(caller).remove(id),
      }),
    },
    events: { changed },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@assistant-ui/appos/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const brainDumpHost = (file: BrainDumpFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => BrainDumpHost(file), env, sql);
