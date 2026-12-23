// IDE's Statewire host: the project's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (ideHost). The project's files live in the Alto file's
// SQLite (Store); the state is what the page shows, read from there when the host is built and kept in step by each
// command.
//
//   State   { files: [{ id, path, text, version }] }
//   Tools   list {}                    anyone on the project: each file's path and length
//           read { path }              anyone on the project: one file's text and its version
//           write { path, text, version? }   owner, editor: makes the file, or replaces the text it had at `version`
//           rename { from, to }        owner, editor; one already at `to` answers as renamed
//           remove { path }            owner, editor; one already gone answers as removed
//           wait_for_events { names?, cursor? }   statewire's: waits for `changed`
//   Events  changed   a file written, renamed or removed, from the page or an agent
//
// A write says which version of the text it changed. When that isn't the file's any more, nothing is replaced unseen: an
// agent's is merged with what changed since, line by line (alto-ui/merge-lines), or refused with the text there is now
// when both changed the same lines. The page's is refused as `stale` with that text, and the page merges: it has the text
// it began from, which would double what it sends.
//
// The page names a file by its id, which it makes, so a file added twice is added once and a rename keeps its tab. An
// agent names one by its path. Its events live in the file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a
// cursor resumes after the LiveWorker restarts or upgrades. A command names its caller (`by`), so the MCP session that
// wrote a file doesn't hear it back. Hooks come from "react", which this package's build (apps/static-app.vite.ts) and
// scripts/app-stub.mjs read as tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { mergeLines } from "alto-ui/merge-lines";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";

/** `version`: names this text of the file, and no other text of any file. */
type File = { id: string; path: string; text: string; version: string };
export type State = { files: File[] };
export type Commands = {
  create(id: string, path: string, text?: string): { id: string; path: string; version: string };
  /** `version`: the one `text` was changed from. Refused as `stale`, with a Stale, when the file has another. */
  write(id: string, text: string, version: string): { id: string; path: string; version: string };
  rename(id: string, path: string): { id: string; path: string };
  remove(id: string): { removed: string };
};
/** A `stale` refusal's payload: the file as it is. */
export type Stale = { text: string; version: string };

/** The most files a project keeps, the longest one and the longest path, in characters, and the most text in all: the page holds every file. */
const MAX_FILES = 500;
const MAX_CHARS = 200_000;
const MAX_PATH = 200;
const MAX_TOTAL = 2_000_000;
/** How many of the texts agents were given last are kept, to merge what they write from one. */
const MAX_GIVEN = 20;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The project's files, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, text TEXT NOT NULL, version TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS given (n INTEGER PRIMARY KEY AUTOINCREMENT, version TEXT NOT NULL UNIQUE, text TEXT NOT NULL)`);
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

  /** Keeps a text an agent has now, by its version. */
  give({ version, text }: Stale) {
    this.#sql(`INSERT OR REPLACE INTO given (version, text) VALUES (?, ?)`, version, text);
    this.#sql(`DELETE FROM given WHERE n <= (SELECT MAX(n) FROM given) - ?`, MAX_GIVEN);
  }

  /** The text an agent was given as `version`; undefined once it is too long ago. */
  given(version: string): string | undefined {
    const [row] = this.#sql(`SELECT text FROM given WHERE version = ?`, version);
    return row && String(row.text);
  }

  rename(id: string, path: string) {
    this.#sql(`UPDATE files SET path = ? WHERE id = ?`, path, id);
  }

  remove(id: string) {
    this.#sql(`DELETE FROM files WHERE id = ?`, id);
  }
}

/** The project as the host reads and writes it. IDE (index.ts) gives it. */
interface Project {
  files: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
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
  const [state] = useStatewireState<State>(() => ({ files: project.files.all() }));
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

  const commands = useStatewireCommands({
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
      file.version = crypto.randomUUID();
      file.text = text;
      project.files.write(id, text, file.version);
      project.events.emit("changed", { path: file.path, change: "written" }, this.caller);
      return { id, path: file.path, version: file.version };
    },
    rename(id: string, path: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the project's owner and editors rename files.", { code: "forbidden" });
      const file = byId(id);
      if (!file) throw new StatewireReject("No such file.", { code: "not-found" });
      const to = pathOf(path);
      if (file.path === to) return { id, path: to };
      if (state.files.some((f) => f.path === to)) throw new StatewireReject(`${to} is here already.`, { code: "taken" });
      const from = file.path;
      project.files.rename(id, to);
      file.path = to;
      project.events.emit("changed", { path: to, change: "renamed", from }, this.caller);
      return { id, path: to };
    },
    remove(id: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the project's owner and editors remove files.", { code: "forbidden" });
      // A file already gone answers as removed: the tool is idempotent, so a retry after a lost answer isn't an error.
      const file = byId(id);
      if (!file) return { removed: String(id) };
      // Read first: once the file is out of the state, `file` reads whatever sits where it was.
      const { id: removed, path } = file;
      project.files.remove(removed);
      state.files = state.files.filter((f) => f.id !== removed);
      project.events.emit("changed", { path, change: "removed" }, this.caller);
      return { removed };
    },
  });

  const at = (path: unknown) => {
    const clean = pathOf(path);
    return state.files.find((f) => f.path === clean);
  };
  const none = (path: unknown) => new StatewireReject(`No file at ${pathOf(path)}. list answers the paths there are.`, { code: "not-found" });

  const mcp = useMcpServer({
    name: "ide",
    instructions:
      "A project of text files, each at a path such as src/main.ts. list answers the paths, read one file's text and its version, write makes a file or replaces its whole text, rename moves one and remove removes one. A folder is only the part of a path before a slash: writing src/main.ts makes src. People and other agents write here too, so a write to a file that is there names the version its text was changed from: changes to other lines are merged in, and one to the same lines is refused with the text there is now. wait_for_events waits for changed, a file written, renamed or removed on the page or by another agent.",
    tools: {
      list: tool({
        description: "The project's files by path, A to Z, each with its length in characters.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ files: state.files.map((f) => ({ path: f.path, chars: f.text.length })).sort((a, b) => (a.path < b.path ? -1 : 1)) }),
      }),
      read: tool({
        description: "One file's text, by its path, and its version, which write asks for.",
        parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
        annotations: { readOnlyHint: true },
        execute: ({ path }) => {
          const file = at(path);
          if (!file) throw none(path);
          project.files.give(file);
          return { path: file.path, text: file.text, version: file.version };
        },
      }),
      write: tool({
        description: `Makes the file at a path, or replaces the whole text of the one there. \`version\`: the one read or write answered for the text you changed; a new file has none. Lines changed since then by someone else are kept, and the answer is then \`merged\`, with the \`text\` the file has now. Refused, with the file's text and version, when they changed the same lines as you: make your change in that text and write again. Up to ${MAX_CHARS} characters, ${MAX_FILES} files. Answers its path and new version.`,
        parameters: { type: "object", properties: { path: { type: "string" }, text: { type: "string" }, version: { type: "string" } }, required: ["path", "text"] },
        annotations: { idempotentHint: true },
        execute: async ({ path, text, version }, { caller }) => {
          const file = at(path);
          if (!file) {
            // The file it changed was renamed or removed: made here, it would be a second one, or one somebody removed.
            if (version !== undefined) throw new StatewireReject(`No file at ${pathOf(path)} any more: it was renamed or removed. list answers the paths there are. To make it again, write without a version.`, { code: "not-found" });
            const made = await commands.as(caller).create(crypto.randomUUID(), path, text);
            project.files.give({ version: made.version, text });
            return { path: made.path, version: made.version };
          }
          /** Refuses the write, with the text to make it in: in the words, as not every agent sees more of an error. */
          const refuse = (why: string) => {
            project.files.give(file);
            return new StatewireReject(`${why} Nothing was written. Make your change in the text below and write it with version ${file.version}.\n\n${file.text}`, { code: "stale", payload: { version: file.version } });
          };
          let next = text;
          if (typeof text === "string" && text !== file.text && version !== file.version) {
            if (version === undefined) throw refuse(`${file.path} is here already, and this write doesn't say which version of it was changed.`);
            const base = project.files.given(version);
            if (base === undefined) throw refuse(`${file.path} has changed, and version ${version} isn't one kept here.`);
            const both = mergeLines(base, text, file.text);
            if (both.clash) throw refuse(`Someone else changed the same lines of ${file.path} since version ${version}.`);
            next = both.text;
          }
          const written = await commands.as(caller).write(file.id, next, file.version);
          project.files.give({ version: written.version, text: next });
          return { path: written.path, version: written.version, ...(next !== text && { merged: true, text: next }) };
        },
      }),
      rename: tool({
        description: "Moves the file at `from` to the path `to`, where no file is. Answers its new path.",
        parameters: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"] },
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
        description: "Removes the file at a path, for everyone on the project.",
        parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: async ({ path }, { caller }) => {
          const file = at(path);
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
