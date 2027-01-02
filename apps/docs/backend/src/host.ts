// Docs' Statewire host: the file's document for the page, its one command, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (docsHost). The document lives in the file's SQLite (Store), a
// row per block; the state is what the page shows, read from there when the host is built and kept in step by each edit.
//
//   State   { title, blocks: { [id]: block }, order: [id] }
//   Tools   below: each says itself what it does and takes
//   Events  changed   the document changed, on the page or by an agent
//
// The page sends an edit per keystroke, so `changed` is raised for those once a second at most. Its events live in the
// file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts or upgrades. Hooks
// come from "react", which this package's build and `pnpm app:stub` read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { missingIn, revsAfter, strayField, unreadBlocks } from "alto-ui/agent-blocks";
import { notDone } from "alto-ui/as-seen";
import { oneLine } from "alto-ui/one-line";
import { apply, BLOCKS, MARKS, MAX, readEdit, revOf, TYPES, withIds, withoutIds, type Block, type Doc, type Edit } from "../../shared/doc";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

export type State = Doc;
export type Commands = {
  edit(edit: Edit): { blocks: number; skipped?: true };
};

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's document, in its SQLite: a row per block, and one row for the title and the blocks' order. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS doc (id INTEGER PRIMARY KEY CHECK (id = 1), title TEXT NOT NULL, ids TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS blocks (id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
  }

  /** On one line, also where an older version kept it on two: every edit that leaves it as it is would be refused. */
  title(): string {
    return oneLine(String(this.#sql(`SELECT title FROM doc`)[0]?.title ?? ""));
  }

  read(): Doc {
    const [row] = this.#sql(`SELECT ids FROM doc`);
    const blocks = Object.fromEntries(this.#sql(`SELECT id, data FROM blocks`).map((r) => [String(r.id), withIds(JSON.parse(String(r.data)) as Block)]));
    return { title: this.title(), blocks, order: (JSON.parse(String(row?.ids ?? "[]")) as string[]).filter((id) => blocks[id]) };
  }

  /** Keeps what an edit changed: `doc` is the document after it, `touched` the blocks it changed or took away (apply). */
  write(doc: Doc, touched: Set<string>): void {
    for (const id of touched) {
      if (doc.blocks[id]) this.#sql(`INSERT OR REPLACE INTO blocks (id, data) VALUES (?, ?)`, id, JSON.stringify(doc.blocks[id]));
      else this.#sql(`DELETE FROM blocks WHERE id = ?`, id);
    }
    // As it is already, it isn't written: typing in a block writes that block alone.
    this.#sql(`INSERT INTO doc (id, title, ids) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET title = excluded.title, ids = excluded.ids WHERE (title, ids) IS NOT (excluded.title, excluded.ids)`, doc.title, JSON.stringify(doc.order));
  }
}

/** The file as the host reads and writes it. Docs gives it. */
interface DocsFile {
  doc: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents). */
  events: FileEvents;
  /** Tells agents the document changed (`changed`), `by` whoever changed it. */
  changed(doc: Doc, by: StatewireHost.Caller): void;
  atomic: Atomic;
}

const BLOCK = {
  type: "object",
  properties: {
    id: { type: "string", description: "1 to 64 letters, digits, - or _. Make one up for a new block." },
    rev: { type: "string", description: "Of the block that is there under this id, as read or edit answered it. None for a new one." },
    type: { type: "string", enum: [...TYPES] },
    text: { type: "string", description: "Plain text. A divider and a table have none." },
    checked: { type: "boolean", description: "A ticked to-do (type check)." },
    rows: { type: "array", items: { type: "array", items: { type: "string" } }, description: "A table's cells, row by row; the first row is its head." },
    marks: { type: "array", items: { type: "string", enum: [...MARKS] }, description: "Marks on the whole block." },
  },
  required: ["id", "type"],
  // strayField refuses another name, in words of its own.
  additionalProperties: true,
} as const;
/** What edit takes. */
const FIELDS = {
  title: { type: "string" },
  put: { type: "array", items: BLOCK },
  place: { type: "array", items: { type: "object", properties: { id: { type: "string" }, after: { type: ["string", "null"] } }, required: ["id", "after"], additionalProperties: false } },
  remove: { type: "array", items: { type: "string" } },
  revs: { type: "object", additionalProperties: { type: "string" }, description: "The rev of each block in remove, by its id." },
};

const DocsHost = resource((file: DocsFile) => {
  const [state, ctl] = useStatewireState<State>(() => file.doc.read());
  const changed = useMcpEvent({
    description: "The document changed, on the page or by an agent. Read it again.",
    payload: { type: "object", properties: { title: { type: "string" }, blocks: { type: "integer", description: "How many blocks it has now." } }, required: ["title", "blocks"] },
  });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    edit(input: Edit) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors change the document.", { code: "forbidden" });
      let edit: Edit;
      try {
        edit = readEdit(input, state);
      } catch (e) {
        throw new StatewireReject((e as Error).message, { code: "invalid" });
      }
      const touched = apply(state, edit);
      const { skipped } = touched;
      file.doc.write(state, touched);
      file.changed(state, this.caller);
      return { blocks: state.order.length, ...(skipped && { skipped }) };
    },
  }));

  /** An agent's edit goes only over the blocks it read (alto-ui/agent-blocks). Answers what is made of it; undefined where it is no edit, which the command says. */
  const asRead = (sent: unknown): Edit | undefined => {
    let edit: Edit;
    try {
      edit = readEdit(sent, state);
    } catch {
      return undefined;
    }
    const mark = (sent as Edit).put?.flatMap((b) => b.marks ?? []).find((m) => !MARKS.includes(m));
    if (mark !== undefined) throw new StatewireReject(`There is no mark ${JSON.stringify(mark)}. Nothing of the edit was done. The marks are ${MARKS.join(", ")}.`, { code: "invalid" });
    const stray = strayField(sent as Edit, edit, FIELDS);
    if (stray) throw new StatewireReject(stray, { code: "invalid" });
    const unread = unreadBlocks(state.blocks, edit, sent as Edit, { revOf, says: BLOCKS.says, shown: withoutIds });
    if (unread.length) throw new StatewireReject(notDone(...unread), { code: "stale" });
    return edit;
  };
  const mcp = useMcpServer({
    name: "docs",
    instructions:
      "A document: a title and blocks in order. read gives them. edit changes them by block id: put adds or replaces whole blocks, place moves them, remove deletes them. People write here too, so a block with words is replaced or deleted only by its rev, as read gave it. wait_for_events waits for changed, an edit from the page or another agent.",
    tools: {
      read: tool({
        description: "The document's title and its blocks, in order, each with its rev, which edit asks for.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ title: state.title, blocks: state.order.map((id) => ({ ...withoutIds(state.blocks[id]!), rev: revOf(state.blocks[id]!) })) }),
      }),
      edit: tool({
        description: `Changes the document. put: blocks that are new or changed, whole (a new one goes last unless place names it). place: where blocks go, one after another, each after another block's id or first (null). remove: ids. A block that has words is replaced or removed only as you read it: with its rev in put, and in revs, by id, for those of remove. Where somebody has changed one since, nothing of the edit is done, and the refusal has what it says now, with its rev. A rev with a block that somebody has deleted since is refused too. A document holds at most ${MAX.blocks} blocks of ${MAX.text} characters, ${MAX.chars} in all. Answers how many blocks it has, and by id the new revs of those it put. missing: ids in remove and place, after too, that are no block of it; the rest is done.`,
        parameters: {
          type: "object",
          properties: FIELDS,
          additionalProperties: false,
        },
        execute: async (sent, { caller }) => {
          const edit = asRead(sent);
          const missing = edit && missingIn(state.blocks, edit);
          const done = commands.as(caller).edit(sent as Edit);
          // Before anything is waited for: another call may change them.
          const revs = edit && revsAfter(state.blocks, edit, revOf);
          return { ...(await done), ...missing, ...(revs && Object.keys(revs).length && { revs }) };
        },
      }),
    },
    events: { changed },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const docsHost = (file: DocsFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => DocsHost(file), env, sql);
