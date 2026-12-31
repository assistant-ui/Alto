// Brain Dump's Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (brainDumpHost). The data lives in the file's SQLite (Store).
//
//   State   { text, rev, outputs: [{ id, kind, title, items, at }] }   the dump as typed or spoken, the revision of its
//                                                                      text, and what was made of it, newest first
//   Tools   read {}                              anyone on the file: the dump and its outputs
//           write { text, rev }                  owner, editor: replaces the dump, over the revision read answered
//           add { kind, title?, items }          owner, editor: keeps a formatted version; answers its id. The
//                                                page's Format removes every version but the one it makes
//           remove { id }                        owner, editor; one already gone answers as removed
//           wait_for_events { names?, cursor? }  statewire's: waits for `changed`
//   Events  changed   the dump or its outputs changed, from the page or an agent
//
// An output's kind says how the page draws it: `stickies` (items are notes, each with its type in front: "[want] …"),
// `bullets` (items are bullets), `writeup` (a title, and items are its paragraphs) or `evaluate` (a title, and items
// are its parts in order, each with what it is in front: "[summary] …", "[thought] …" then its "[take] …",
// "[option] …", "[question] …" then its "[guess] …"). The page makes them with Alto's AI; the host only keeps them.
// The dump is saved whole, over a revision (Commands.write), so nobody's save takes out what another wrote. Hooks come from "react", which this package's build
// and `pnpm app:stub` read as tap's react-shim, so a hook inside the resource below
// runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { leftOf, thoseSeen } from "alto-ui/as-seen";
import { ONCE_MS, type Once } from "alto-ui/once-host";
import { LastWrites } from "alto-ui/last-words-host";
import { useEffect, useState } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { elsewhere } from "../../../shared/mcp";

import { below } from "alto-ui/lay";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

const KINDS = ["stickies", "bullets", "writeup", "evaluate"] as const;
export type Kind = (typeof KINDS)[number];
export type Output = { id: number; kind: Kind; title: string; items: string[]; at: number };
/** `rev`: the text's revision, one more with each change; none in a dump kept in a browser before it had one. */
export type State = { text: string; rev?: number; outputs: Output[] };
/** A save's answer: the revision now, and with it the text when this save didn't go in, as somebody else's came first. */
export type Wrote = { rev: number; text?: string };
export type Commands = {
  /**
   * Replaces the text. `base`: the revision it was written over (State.rev). When the text changed since, nothing is
   * saved, and the page lays what it has over the answer and saves that (alto-ui/lay). Without one (a page from
   * before revisions, still open) it wins, as it did then. `page` and `n`: the page's id, and which of its saves this is.
   * It sends one at a time, and one whose answer never came again as it was: one that went in is answered as it was then.
   * As it leaves, it sends its last words right behind the one on its way: `after`, that one's number, over which it is, if
   * nothing came since.
   */
  write(text: string, base?: number, page?: string, n?: number, after?: number): Wrote;
  /** What a browser kept of a dump made signed out: its text below the file's, its versions (oldest first) below the file's too. All of it, or none; what the file has already isn't added again. */
  takeIn(text: string, outputs: Pick<Output, "kind" | "title" | "items">[]): { rev: number };
  /**
   * `alone`: in place of every version there is, as the page's Format adds its own. `once` and `n`, here and in clear:
   * the page's id for its Formats and Clears, and which of them this is (alto-ui/once). The last one pressed wins.
   */
  add(kind: Kind, title: string, items: string[], alone?: boolean, once?: string, n?: number, saw?: number[]): { id: number };
  remove(id: number): { removed: number };
  /** Removes every version, as the page's Clear does; with `saw`, here and in add's `alone`, only the ones with these ids. */
  clear(once?: string, n?: number, saw?: number[]): Record<string, never>;
};

/** The longest dump, the most outputs a file keeps, and the most and longest items in one. */
const MAX_CHARS = 100_000;
const MAX_OUTPUTS = 50;
const MAX_ITEMS = 40;
const MAX_ITEM_CHARS = 4000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's dump and outputs, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS dump (id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS revision (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL)`);
    // For some hours on December 27, 2026 it kept its earlier texts too, by revision: the number goes on, the texts go.
    if (sql(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'texts'`).length) {
      sql(`INSERT INTO revision (id, rev) SELECT 1, COALESCE(MAX(rev), 0) FROM texts WHERE true ON CONFLICT (id) DO NOTHING`);
      sql(`DROP TABLE texts`);
    }
    // Each page's last save that went in: its number, and the revision it made.
    sql(`CREATE TABLE IF NOT EXISTS saves (page TEXT PRIMARY KEY, n INTEGER NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL)`);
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
    const [now] = this.#sql(`SELECT rev FROM revision WHERE id = 1`);
    return { text: row ? String(row.text) : "", rev: Number(now?.rev ?? 0), outputs };
  }

  write(text: string, rev: number) {
    this.#sql(`INSERT INTO dump (id, text) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text`, text);
    this.#sql(`INSERT INTO revision (id, rev) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET rev = excluded.rev`, rev);
  }

  /** The revision that save `n` of `page` made; undefined when it didn't go in. */
  saved(page: string, n: number): number | undefined {
    const [row] = this.#sql(`SELECT rev FROM saves WHERE page = ? AND n = ?`, page, n);
    return row && Number(row.rev);
  }

  /** Remembers that it went in, for as long as a page may ask (ONCE_MS). */
  keepSaved(page: string, n: number, rev: number, now = Date.now()) {
    this.#sql(`DELETE FROM saves WHERE at < ?`, now - ONCE_MS);
    this.#sql(`INSERT INTO saves (page, n, rev, at) VALUES (?, ?, ?, ?) ON CONFLICT (page) DO UPDATE SET n = excluded.n, rev = excluded.rev, at = excluded.at`, page, n, rev, now);
  }

  /** `id`: its place among them, the highest first; the newest unless given. */
  add(kind: Kind, title: string, items: string[], id?: number, now = Date.now()): Output {
    const [row] = this.#sql(`INSERT INTO outputs (id, kind, title, items, at) VALUES (?, ?, ?, ?, ?) RETURNING id`, id ?? null, kind, title, JSON.stringify(items), now);
    return { id: Number(row!.id), kind, title, items, at: now };
  }

  remove(id: number): boolean {
    return this.#sql(`DELETE FROM outputs WHERE id = ? RETURNING id`, id).length > 0;
  }
}

/** The file as the host reads and writes it. BrainDump gives it. */
export interface BrainDumpFile {
  store: Store;
  once: Once;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  atomic: Atomic;
}

const CHANGED = { type: "object", properties: { what: { type: "string", enum: ["text", "outputs"] } }, required: ["what"] } as const;

const BrainDumpHost = resource((file: BrainDumpFile) => {
  const [state, ctl] = useStatewireState<State>(() => file.store.read());
  const changed = useMcpEvent({ description: "The dump or its outputs changed, on the page or by an agent.", payload: CHANGED });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  const inOrder = (once?: string, n?: number) => {
    if (!file.once.newest(once, n)) throw new StatewireReject("What was pressed later came first.", { code: "overtaken" });
  };
  const save = (text: string) => {
    state.rev = (state.rev ?? 0) + 1;
    file.store.write(text, state.rev);
    state.text = text;
  };
  const fits = (text: string) => {
    if (text.length > MAX_CHARS) throw new StatewireReject(`A dump can hold up to ${MAX_CHARS.toLocaleString("en-US")} characters. Shorten it to save.`, { code: "too-long" });
  };
  const output = (kind: Kind, title: string, items: string[]) => {
    if (!KINDS.includes(kind)) throw new StatewireReject(`A kind is one of ${KINDS.join(", ")}.`, { code: "bad-kind" });
    if (typeof title !== "string" || title.length > 200) throw new StatewireReject("A title is up to 200 characters.", { code: "bad-title" });
    if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS || items.some((i) => typeof i !== "string" || !i.trim() || i.length > MAX_ITEM_CHARS)) {
      throw new StatewireReject(`Send 1 to ${MAX_ITEMS} items of text, each up to ${MAX_ITEM_CHARS} characters.`, { code: "bad-items" });
    }
    return { kind, title: title.trim(), items: items.map((i) => i.trim()) };
  };
  /** Removes every version, or the ones somebody saw: one made since stays, as a press can arrive long after it (alto-ui/as-seen). */
  const removeAll = (once?: string, saw?: number[]) => {
    const seen = Array.isArray(saw) ? [...saw, ...file.once.made<number>(once)] : undefined;
    for (const { id } of thoseSeen(state.outputs, seen)) file.store.remove(id);
    state.outputs = leftOf(state.outputs, seen);
  };

  const [writes] = useState(() => new LastWrites<number>());

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    write(text: string, base?: number, page?: string, n?: number, after?: number) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors change the dump.", { code: "forbidden" });
      if (typeof text !== "string") throw new StatewireReject("Send the dump's text.", { code: "empty" });
      fits(text);
      const asked = typeof page === "string" && page.length <= 64 && Number.isSafeInteger(n) ? { page, n: n! } : undefined;
      const did = asked && file.store.saved(asked.page, asked.n);
      if (did !== undefined) return { rev: did };
      const rev = state.rev ?? 0;
      if (typeof base === "number" && base !== rev && !writes.isBehind(page, after, rev)) return { rev, text: state.text };
      if (text !== state.text) {
        save(text);
        file.events.emit("changed", { what: "text" }, this.caller);
      }
      if (asked) {
        file.store.keepSaved(asked.page, asked.n, state.rev ?? 0);
        writes.left(asked.page, asked.n, state.rev ?? 0);
      }
      return { rev: state.rev ?? 0 };
    },
    takeIn(text: string, outputs: Pick<Output, "kind" | "title" | "items">[]) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors add to it.", { code: "forbidden" });
      if (typeof text !== "string" || !Array.isArray(outputs)) throw new StatewireReject("Send the dump's text and its versions.", { code: "empty" });
      const joined = below(state.text, text);
      fits(joined);
      const same = (o: Pick<Output, "kind" | "title" | "items">) => JSON.stringify([o.kind, o.title, o.items]);
      const has = new Set(state.outputs.map(same));
      const fresh = outputs.map((o) => output(o?.kind, o?.title, o?.items)).filter((o) => !has.has(same(o)) && has.add(same(o)));
      if (state.outputs.length + fresh.length > MAX_OUTPUTS) throw new StatewireReject(`A file keeps at most ${MAX_OUTPUTS} formatted versions. Remove some first.`, { code: "full" });
      if (joined !== state.text) {
        save(joined);
        file.events.emit("changed", { what: "text" }, this.caller);
      }
      // Below the file's own, the newest of them first.
      for (const o of fresh.reverse()) {
        const last = state.outputs.at(-1)?.id;
        state.outputs.push(file.store.add(o.kind, o.title, o.items, last === undefined ? undefined : last - 1));
      }
      if (fresh.length) file.events.emit("changed", { what: "outputs" }, this.caller);
      return { rev: state.rev ?? 0 };
    },
    add(kind: Kind, title: string, items: string[], alone = false, once?: string, n?: number, saw?: number[]) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors add to it.", { code: "forbidden" });
      const made = output(kind, title, items);
      inOrder(once, n);
      if (alone === true) removeAll(once, saw);
      if (state.outputs.length >= MAX_OUTPUTS) throw new StatewireReject(`A file keeps at most ${MAX_OUTPUTS} formatted versions. Remove some first.`, { code: "full" });
      const added = file.store.add(made.kind, made.title, made.items);
      file.once.makes(once, added.id);
      state.outputs.unshift(added);
      file.events.emit("changed", { what: "outputs" }, this.caller);
      return { id: added.id };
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
    clear(once?: string, n?: number, saw?: number[]) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors remove from it.", { code: "forbidden" });
      inOrder(once, n);
      if (!state.outputs.length) return {};
      removeAll(once, saw);
      file.events.emit("changed", { what: "outputs" }, this.caller);
      return {};
    },
  }));

  const mcp = useMcpServer({
    name: "braindump",
    instructions:
      "A brain dump: raw text someone said or typed, and formatted versions made of it (stickies, bullets, a write-up or an evaluation). read reads both, write replaces the dump's text over the revision you read, add keeps a formatted version, remove removes one by its id. The page shows the newest version, and its next Format replaces every version, yours too. wait_for_events waits for changed.",
    tools: {
      read: tool({
        description: "The dump's text, its revision (rev), and its formatted versions, newest first.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ text: state.text, rev: state.rev ?? 0, outputs: state.outputs }),
      }),
      write: elsewhere({ outputs: "add keeps a formatted version, and remove removes one." }, tool({
        description: `Replaces the dump's text, up to ${MAX_CHARS} characters. rev is the revision read answered: once somebody changed the text since, the write is refused (conflict), so read again. Answers the new revision.`,
        parameters: { type: "object", properties: { text: { type: "string" }, rev: { type: "integer" } }, required: ["text", "rev"], additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: async ({ text, rev }, { caller }) => {
          if (typeof rev !== "number") throw new StatewireReject("Read the dump first, then write with the rev it answers: somebody may have changed it.", { code: "conflict" });
          const wrote = await commands.as(caller).write(text, rev);
          if (wrote.text !== undefined) throw new StatewireReject(`The dump isn't at revision ${rev} any more: somebody has changed it since. Read it again, then write with the rev it answers.`, { code: "conflict" });
          return wrote;
        },
      })),
      add: elsewhere({ id: "add always makes a new version. To change one, add it as it should be, then remove the old one." }, tool({
        description:
          'Keeps a formatted version of the dump: stickies (items are short notes, each with its type in front: "[want] …", "[concern] …", "[question] …", "[todo] …" or "[idea] …"), bullets (items are bullets), writeup (a title, and items are its paragraphs) or evaluate (a title, and items are its parts in order, each with what it is in front: "[summary] …", "[thought] …" then its "[take] …", "[option] …", "[question] …" then its "[guess] …"). Answers its id. The next Format on the page replaces every version, this one too.',
        parameters: {
          type: "object",
          properties: { kind: { type: "string", enum: [...KINDS] }, title: { type: "string" }, items: { type: "array", items: { type: "string" } } },
          required: ["kind", "items"],
          additionalProperties: false,
        },
        execute: ({ kind, title, items }, { caller }) => commands.as(caller).add(kind as Kind, title ?? "", items),
      })),
      remove: elsewhere({ items: "remove takes out the whole version. To change its items, add it as it should be, then remove this one." }, tool({
        description: "Removes a formatted version by its id.",
        parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"], additionalProperties: false },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: ({ id }, { caller }) => commands.as(caller).remove(id),
      })),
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
export const brainDumpHost = (file: BrainDumpFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => BrainDumpHost(file), env, sql);
