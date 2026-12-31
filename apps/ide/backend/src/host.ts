// IDE's Statewire host: the project's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (ideHost). The project's files live in the Alto file's
// SQLite (Store); the state is what the page shows, read from there when the host is built and kept in step by each
// command.
//
//   State   { files: [{ id, path, text, version }] }
//   Tools   below: each says itself what it does and takes
//   Events  changed   a file written, renamed or removed, from the page or an agent
//
// A write says which version of the text it changed. When that isn't the file's any more, nothing is replaced unseen: an
// agent's is merged with what changed since, line by line (alto-ui/given-texts), or refused with the text there is now
// when both changed the same lines. An edit names the text it replaces, so it needs no version. The page's is refused as `stale` with that text, and the page merges: it has the text
// it began from, which would double what it sends.
//
// The page names a file by its id, which it makes, so a file added twice is added once and a rename keeps its tab. An
// agent names one by its path. Its events live in the file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a
// cursor resumes after the LiveWorker restarts or upgrades. A command names its caller (`by`), so the MCP session that
// wrote a file doesn't hear it back. Hooks come from "react", which this package's build and
// `pnpm app:stub` read as tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { asSeen, markOf, notDone } from "alto-ui/as-seen";
import { GivenTexts } from "alto-ui/given-texts";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { PieceEdits, PIECES } from "../../../shared/piece-edits";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

/** `version`: names this text of the file, and no other text of any file. */
type File = { id: string; path: string; text: string; version: string };
export type State = { files: File[] };
export type Commands = {
  create(id: string, path: string, text?: string): { id: string; path: string; version: string };
  /** `version`: the one `text` was changed from. Refused as `stale`, with a Stale, when the file has another. */
  write(id: string, text: string, version: string): { id: string; path: string; version: string };
  /** `saw`: the path it had on the page; a file somebody else has renamed since keeps its name. */
  rename(id: string, path: string, saw?: string): { id: string; path: string };
  /** `saw`: a mark (alto-ui/as-seen) of the text it had on the page; one with another text by then stays. */
  remove(id: string, saw?: string): { removed: string };
};
/** A `stale` refusal's payload: the file as it is. */
export type Stale = { text: string; version: string };

/** The most files a project keeps, the longest one and the longest path, in characters, and the most text in all: the page holds every file. */
const MAX_FILES = 500;
const MAX_CHARS = 200_000;
const MAX_PATH = 200;
const MAX_TOTAL = 2_000_000;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The project's files, in its SQLite. */
export class Store {
  readonly #sql: Sql;
  /** The texts agents were given last. */
  readonly given: GivenTexts;
  /** What agents change of them by piece. */
  readonly edits: PieceEdits;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, text TEXT NOT NULL, version TEXT NOT NULL)`);
    this.given = new GivenTexts(sql);
    this.edits = new PieceEdits(sql);
  }

  all(): File[] {
    return this.#sql(`SELECT id, path, text, version FROM files ORDER BY path`).map((r) => ({ id: String(r.id), path: String(r.path), text: String(r.text), version: String(r.version) }));
  }

  add(file: File) {
    this.#sql(`INSERT INTO files (id, path, text, version) VALUES (?, ?, ?, ?)`, file.id, file.path, file.text, file.version);
  }

  write(id: string, text: string, version: string) {
    this.#sql(`UPDATE files SET text = ?, version = ? WHERE id = ?`, text, version, id);
  }

  rename(id: string, path: string) {
    this.#sql(`UPDATE files SET path = ? WHERE id = ?`, path, id);
  }

  remove(id: string) {
    this.#sql(`DELETE FROM files WHERE id = ?`, id);
  }
}

/** The project as the host reads and writes it. IDE gives it. */
interface Project {
  files: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  atomic: Atomic;
}

/** A path as it is kept: names with a slash between them, no name empty, `.` or `..`. */
function pathOf(path: unknown): string {
  const clean = typeof path === "string" ? path.trim() : "";
  if (!clean) throw new StatewireReject("Name the file.", { code: "empty" });
  if (clean.length > MAX_PATH) throw new StatewireReject(`A path is at most ${MAX_PATH} characters.`, { code: "too-long" });
  if (/[\\\u0000-\u001f\u007f]/.test(clean) || clean.split("/").some((name) => !name || name === "." || name === ".." || name !== name.trim()))
    throw new StatewireReject("A path is names with a slash between them, such as src/main.ts.", { code: "bad-path" });
  return clean;
}

const CHANGED = {
  type: "object",
  properties: {
    path: { type: "string", description: "Where the file is now, or was when it was removed." },
    change: { type: "string", enum: ["written", "renamed", "removed"] },
    from: { type: "string", description: "A renamed file's path before." },
  },
  required: ["path", "change"],
} as const;

const IdeHost = resource((project: Project) => {
  const [state, ctl] = useStatewireState<State>(() => ({ files: project.files.all() }));
  const changed = useMcpEvent({ description: "A file written, renamed or removed, on the page or by an agent.", payload: CHANGED });
  const { emit } = changed;
  useEffect(() => project.events.attach({ changed: emit }), [project, emit]);

  const byId = (id: unknown) => (typeof id === "string" ? state.files.find((f) => f.id === id) : undefined);
  /** Refuses text the project has no room for. `before`: the length of the text it replaces. */
  function fits(text: unknown, before = 0): asserts text is string {
    if (typeof text !== "string") throw new StatewireReject("Send the file's text.", { code: "empty" });
    if (text.length > MAX_CHARS) throw new StatewireReject(`A file is at most ${MAX_CHARS} characters.`, { code: "too-long" });
    if (state.files.reduce((sum, f) => sum + f.text.length, text.length - before) > MAX_TOTAL)
      throw new StatewireReject(`A project keeps at most ${MAX_TOTAL} characters in all. Remove some files first.`, { code: "full" });
  }

  const commands = useStatewireCommands(wholeCommands(project, ctl, {
    create(id: string, path: string, text = "") {
      if (!canWrite(this)) throw new StatewireReject("Only the project's owner and editors add files.", { code: "forbidden" });
      if (typeof id !== "string" || !ID.test(id)) throw new StatewireReject("A file's id is 1 to 64 letters, digits, - or _.", { code: "bad-id" });
      // A file already made answers as made: sent twice, it is added once.
      const made = byId(id);
      if (made) return { id, path: made.path, version: made.version };
      const at = pathOf(path);
      if (state.files.some((f) => f.path === at)) throw new StatewireReject(`${at} is here already.`, { code: "taken" });
      if (state.files.length >= MAX_FILES) throw new StatewireReject(`A project keeps at most ${MAX_FILES} files. Remove some first.`, { code: "full" });
      fits(text);
      const file = { id, path: at, text, version: crypto.randomUUID() };
      project.files.add(file);
      state.files.push(file);
      project.events.emit("changed", { path: at, change: "written" }, this.caller);
      return { id, path: at, version: file.version };
    },
    write(id: string, text: string, version: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the project's owner and editors write files.", { code: "forbidden" });
      const file = byId(id);
      if (!file) throw new StatewireReject("No such file.", { code: "not-found" });
      // Before the version is looked at: a write sent again after its answer was lost is done already.
      if (file.text === text) return { id, path: file.path, version: file.version };
      if (file.version !== version) throw new StatewireReject(`${file.path} has changed since.`, { code: "stale", payload: { text: file.text, version: file.version } satisfies Stale });
      fits(text, file.text.length);
      const next = crypto.randomUUID();
      // Kept, then shown: one refused for want of room would else answer as done when it is sent again.
      project.files.write(id, text, next);
      file.version = next;
      file.text = text;
      project.events.emit("changed", { path: file.path, change: "written" }, this.caller);
      return { id, path: file.path, version: file.version };
    },
    rename(id: string, path: string, saw?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the project's owner and editors rename files.", { code: "forbidden" });
      const file = byId(id);
      if (!file) throw new StatewireReject("No such file.", { code: "not-found" });
      const to = pathOf(path);
      if (file.path === to) return { id, path: to };
      if (!asSeen(file.path, saw)) throw new StatewireReject(`Someone has renamed that file since, so it stays ${file.path}.`, { code: "changed" });
      if (state.files.some((f) => f.path === to)) throw new StatewireReject(`${to} is here already.`, { code: "taken" });
      const from = file.path;
      project.files.rename(id, to);
      file.path = to;
      project.events.emit("changed", { path: to, change: "renamed", from }, this.caller);
      return { id, path: to };
    },
    remove(id: string, saw?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the project's owner and editors remove files.", { code: "forbidden" });
      // A file already gone answers as removed: the tool is idempotent, so a retry after a lost answer isn't an error.
      const file = byId(id);
      if (!file) return { removed: String(id) };
      const { id: removed, path } = file;
      if (!asSeen(markOf(file.text), saw)) throw new StatewireReject(`Someone has changed ${path} since, so it stays.`, { code: "changed" });
      project.files.remove(removed);
      state.files = state.files.filter((f) => f.id !== removed);
      project.events.emit("changed", { path, change: "removed" }, this.caller);
      return { removed };
    },
  }));

  const at = (path: unknown) => {
    const clean = pathOf(path);
    return state.files.find((f) => f.path === clean);
  };
  const none = (path: unknown) => new StatewireReject(`No file at ${pathOf(path)}. list answers the paths there are.`, { code: "not-found" });

  const mcp = useMcpServer({
    name: "ide",
    instructions:
      "A project of text files, each at a path such as src/main.ts. list answers the paths, read one file's text and its version, write makes a file or replaces its whole text, edit changes one piece of it, rename moves one and remove removes one, at the version you know. A folder is only the part of a path before a slash: writing src/main.ts makes src. People and other agents write here too, so a write to a file that is there names the version its text was changed from: changes to other lines are merged in, and one to the same lines is refused with the text there is now. wait_for_events waits for changed, a file written, renamed or removed on the page or by another agent.",
    tools: {
      list: tool({
        description: "The project's files by path, A to Z, each with its length in characters. read answers the version that write and remove ask for.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ files: state.files.map((f) => ({ path: f.path, chars: f.text.length })).sort((a, b) => (a.path < b.path ? -1 : 1)) }),
      }),
      read: tool({
        description: "One file's text, by its path, and its version, which write and remove ask for.",
        parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
        annotations: { readOnlyHint: true },
        execute: ({ path }) => {
          const file = at(path);
          if (!file) throw none(path);
          project.files.given.give(file);
          return { path: file.path, text: file.text, version: file.version };
        },
      }),
      write: tool({
        description: `Makes the file at a path, or replaces the whole text of the one there. \`version\`: the one read or write answered for the text you changed; a new file has none. Lines changed since then by someone else are kept, and the answer is then \`merged\`, with the \`text\` the file has now. Refused, with the file's text and version, when they changed the same lines as you: make your change in that text and write again. Up to ${MAX_CHARS} characters, ${MAX_FILES} files. Answers its path and new version.`,
        parameters: { type: "object", properties: { path: { type: "string" }, text: { type: "string" }, version: { type: "string" } }, required: ["path", "text"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ path, text, version }, { caller }) => {
          const file = at(path);
          if (!file) {
            // The file it changed was renamed or removed: made here, it would be a second one, or one somebody removed.
            if (version !== undefined) throw new StatewireReject(`No file at ${pathOf(path)} any more: it was renamed or removed. list answers the paths there are. To make it again, write without a version.`, { code: "not-found" });
            const made = await commands.as(caller).create(crypto.randomUUID(), path, text);
            project.files.given.give({ version: made.version, text });
            return { path: made.path, version: made.version };
          }
          // What isn't text is the command's to refuse.
          const made = typeof text === "string" ? project.files.given.merge(text, version, file) : { text };
          if ("refused" in made) {
            const why = {
              "no-version": `${file.path} is here already, and this write doesn't say which version of it was changed.`,
              unknown: `${file.path} has changed, and version ${version} isn't one kept here.`,
              "same-lines": `Someone else changed the same lines of ${file.path} since version ${version}.`,
            }[made.refused];
            // With the text to make it in: in the words, as not every agent sees more of an error.
            throw new StatewireReject(`${why} Nothing was written. Make your change in the text below and write it with version ${file.version}.\n\n${file.text}`, { code: "stale", payload: { version: file.version } });
          }
          const next = made.text;
          const written = await commands.as(caller).write(file.id, next, file.version);
          project.files.given.give({ version: written.version, text: next });
          return { path: written.path, version: written.version, ...(next !== text && { merged: true, text: next }) };
        },
      }),
      edit: tool({
        description: "Replaces one piece of a file's text as it is now: `old_text`, which is in it exactly once, becomes `new_text`. For a small change, in place of writing the whole of it again; it takes no version, and answers none: read has the one for a write after it. The same edit sent again right after isn't made twice, and answers `already`.",
        parameters: { type: "object", properties: { path: { type: "string" }, ...PIECES }, required: ["path", "old_text", "new_text"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ path, ...pieces }, { caller }) => {
          const file = at(path);
          if (!file) throw none(path);
          return project.files.edits.edit({ name: file.path, text: file.text, version: file.version }, pieces, caller, async (next) => {
            const { version } = await commands.as(caller).write(file.id, next, file.version);
            project.files.given.give({ version, text: next });
            return version;
          });
        },
      }),
      rename: tool({
        description: "Moves the file at `from` to the path `to`, where no file is. Answers its new path.",
        parameters: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ from, to }, { caller }) => {
          const file = at(from);
          // Already moved answers as renamed: a retry after a lost answer isn't an error.
          if (!file && at(to)) return { path: pathOf(to) };
          if (!file) throw none(from);
          return { path: (await commands.as(caller).rename(file.id, to)).path };
        },
      }),
      remove: tool({
        description: "Removes the file at a path, for everyone on the project. `version`: the one read or write answered for it; only an empty file goes without. Refused where somebody has changed the file since, with the text and version it has now.",
        parameters: { type: "object", properties: { path: { type: "string" }, version: { type: "string" } }, required: ["path"], additionalProperties: false },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: async ({ path, version }, { caller }) => {
          const file = at(path);
          if (file && version !== file.version && (version !== undefined || file.text)) throw new StatewireReject(notDone({ what: file.path, named: version, now: file.version, by: "version", text: file.text || "(nothing: it is empty)" }), { code: "stale" });
          if (file) await commands.as(caller).remove(file.id);
          return { removed: pathOf(path) };
        },
      }),
    },
    events: { changed },
    eventStore: project.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The project's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at
 * /sw, and its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const ideHost = (project: Project, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => IdeHost(project), env, sql);
