// Artifacts' Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (artifactsHost). The file is a person's library: every
// artifact an agent made for them, each one an HTML document, kept in the file's SQLite (Store). The state is the list
// the page shows, read from there when the host is built and kept in step by each command. An artifact's HTML is not in
// it: the page asks for the one it shows (index.ts's `page`).
//
//   State   { artifacts: [{ id, title, kind, at, version }] }
//   Tools   list {}                           anyone on the file: every artifact, newest first, without its HTML
//           read { id }                       anyone on the file: one artifact's HTML and its version
//           create { title, kind, html }      owner, editor: a new artifact; answers its id
//           write { id, html, version? }      owner, editor: its whole HTML, changed from `version`
//           edit { id, old_text, new_text }   owner, editor: one piece of its HTML as it is now
//           rename { id, title }              owner, editor
//           remove { id }                     owner, editor; one already gone answers as removed
//           wait_for_events { names?, cursor? }   statewire's: waits for `changed`
//   Events  changed   an artifact made, written, renamed or removed, on the page or by an agent
//
// A write says which version of the HTML it changed. When that isn't the artifact's any more, nothing is replaced
// unseen: it is merged with what changed since, line by line (alto-ui/merge-lines), or refused with the HTML there is
// now when both changed the same lines. An edit names the text it replaces, so it needs no version.
//
// The page makes a new artifact's id, so one added twice is added once. Its events live in the file's SQLite too
// (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts or upgrades. A command names
// its caller (`by`), so the MCP session that made a change doesn't hear it back. Hooks come from "react", which this
// package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim, so a hook inside the
// resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { mergeLines } from "alto-ui/merge-lines";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { KINDS, type Kind } from "./kinds";

/** One artifact as the page lists it. `at`: when it was last written. `version`: names this text of its HTML, and no other. */
export type Artifact = { id: string; title: string; kind: Kind; at: number; version: string };
export type State = { artifacts: Artifact[] };
export type Commands = {
  create(id: string, title: string, kind: Kind, html: string): { id: string; version: string };
  /** `version`: the one `html` was changed from. Refused as `stale` when the artifact has another. */
  write(id: string, html: string, version: string): { id: string; version: string };
  rename(id: string, title: string): { id: string; title: string };
  remove(id: string): { removed: string };
};
/** An artifact's HTML at a version: what the page asks for, and what an agent is given. */
export type Page = { html: string; version: string };

/** The most artifacts a library keeps, the longest one's HTML and the longest title, in characters: a request is at most 1 MB. */
const MAX_ARTIFACTS = 500;
const MAX_CHARS = 500_000;
const MAX_TITLE = 120;
/** How many of the texts agents were given last are kept, to merge what they write from one. */
const MAX_GIVEN = 20;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The library's artifacts, in its SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS artifacts (id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, html TEXT NOT NULL, version TEXT NOT NULL, at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS given (n INTEGER PRIMARY KEY AUTOINCREMENT, version TEXT NOT NULL UNIQUE, html TEXT NOT NULL)`);
  }

  all(): Artifact[] {
    return this.#sql(`SELECT id, title, kind, version, at FROM artifacts ORDER BY at, id`).map((r) => ({ id: String(r.id), title: String(r.title), kind: String(r.kind) as Kind, at: Number(r.at), version: String(r.version) }));
  }

  /** One artifact's HTML at the version it has; undefined when there is none. */
  page(id: string): Page | undefined {
    const [row] = this.#sql(`SELECT html, version FROM artifacts WHERE id = ?`, id);
    return row && { html: String(row.html), version: String(row.version) };
  }

  add({ id, title, kind, at, version }: Artifact, html: string) {
    this.#sql(`INSERT INTO artifacts (id, title, kind, html, version, at) VALUES (?, ?, ?, ?, ?, ?)`, id, title, kind, html, version, at);
  }

  write({ id, at, version }: Artifact, html: string) {
    this.#sql(`UPDATE artifacts SET html = ?, version = ?, at = ? WHERE id = ?`, html, version, at, id);
  }

  rename(id: string, title: string) {
    this.#sql(`UPDATE artifacts SET title = ? WHERE id = ?`, title, id);
  }

  remove(id: string) {
    this.#sql(`DELETE FROM artifacts WHERE id = ?`, id);
  }

  /** Keeps a text an agent has now, by its version. */
  give({ html, version }: Page) {
    this.#sql(`INSERT OR REPLACE INTO given (version, html) VALUES (?, ?)`, version, html);
    this.#sql(`DELETE FROM given WHERE n <= (SELECT MAX(n) FROM given) - ?`, MAX_GIVEN);
  }

  /** The text an agent was given as `version`; undefined once it is too long ago. */
  given(version: string): string | undefined {
    const [row] = this.#sql(`SELECT html FROM given WHERE version = ?`, version);
    return row && String(row.html);
  }
}

/** The file as the host reads and writes it. Artifacts (index.ts) gives it. */
interface Library {
  store: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
}

const CHANGED = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string", description: "Its title now, or when it was removed." },
    kind: { type: "string", enum: KINDS },
    change: { type: "string", enum: ["created", "written", "renamed", "removed"] },
  },
  required: ["id", "title", "kind", "change"],
} as const;

/** How many times `piece` is in `text`, one after another. */
const count = (text: string, piece: string) => text.split(piece).length - 1;

/** Refuses a caller who may not change the file. A tool asks first too, so a viewer hears that and not what else is wrong. */
function writer(who: StatewireHost.Ctx) {
  if (!canWrite(who)) throw new StatewireReject("Only the file's owner and editors change the library.", { code: "forbidden" });
}

/** Refuses what is no artifact's HTML: nothing, or more than one keeps. */
function htmlOf(html: unknown): asserts html is string {
  if (typeof html !== "string" || !html.trim()) throw new StatewireReject("Send the artifact's HTML.", { code: "empty" });
  if (html.length > MAX_CHARS) throw new StatewireReject(`An artifact's HTML is at most ${MAX_CHARS} characters.`, { code: "too-long" });
}

/** A title as it is kept: on one line, with no space at its ends. */
function titleOf(title: unknown): string {
  const clean = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  if (!clean) throw new StatewireReject("Give the artifact a title.", { code: "empty" });
  if ([...clean].length > MAX_TITLE) throw new StatewireReject(`A title is at most ${MAX_TITLE} characters.`, { code: "too-long" });
  return clean;
}

function kindOf(kind: unknown): Kind {
  if (!KINDS.includes(kind as Kind)) throw new StatewireReject(`An artifact's kind is one of ${KINDS.join(", ")}.`, { code: "bad-kind" });
  return kind as Kind;
}

const ArtifactsHost = resource((file: Library) => {
  const [state] = useStatewireState<State>(() => ({ artifacts: file.store.all() }));
  const changed = useMcpEvent({ description: "An artifact made, written, renamed or removed, on the page or by an agent.", payload: CHANGED });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  const byId = (id: unknown) => (typeof id === "string" ? state.artifacts.find((a) => a.id === id) : undefined);
  const told = ({ id, title, kind }: Artifact, change: (typeof CHANGED.properties.change.enum)[number]) => ({ id, title, kind, change });

  const commands = useStatewireCommands({
    create(id: string, title: string, kind: Kind, html: string) {
      writer(this);
      if (typeof id !== "string" || !ID.test(id)) throw new StatewireReject("An artifact's id is 1 to 64 letters, digits, - or _.", { code: "bad-id" });
      // One already made answers as made: sent twice, it is added once.
      const made = byId(id);
      if (made) return { id, version: made.version };
      const artifact: Artifact = { id, title: titleOf(title), kind: kindOf(kind), at: Date.now(), version: crypto.randomUUID() };
      htmlOf(html);
      if (state.artifacts.length >= MAX_ARTIFACTS) throw new StatewireReject(`A library keeps at most ${MAX_ARTIFACTS} artifacts. Remove some first.`, { code: "full" });
      file.store.add(artifact, html);
      state.artifacts.push(artifact);
      file.events.emit("changed", told(artifact, "created"), this.caller);
      return { id, version: artifact.version };
    },
    write(id: string, html: string, version: string) {
      writer(this);
      const artifact = byId(id);
      if (!artifact) throw new StatewireReject("No such artifact.", { code: "not-found" });
      htmlOf(html);
      // Before the version is looked at: a write sent again after its answer was lost is done already.
      if (file.store.page(artifact.id)!.html === html) return { id, version: artifact.version };
      if (artifact.version !== version) throw new StatewireReject(`${artifact.title} has changed since.`, { code: "stale" });
      artifact.version = crypto.randomUUID();
      artifact.at = Date.now();
      file.store.write(artifact, html);
      file.events.emit("changed", told(artifact, "written"), this.caller);
      return { id, version: artifact.version };
    },
    rename(id: string, title: string) {
      writer(this);
      const artifact = byId(id);
      if (!artifact) throw new StatewireReject("No such artifact.", { code: "not-found" });
      const to = titleOf(title);
      if (artifact.title === to) return { id, title: to };
      file.store.rename(artifact.id, to);
      artifact.title = to;
      file.events.emit("changed", told(artifact, "renamed"), this.caller);
      return { id, title: to };
    },
    remove(id: string) {
      writer(this);
      // One already gone answers as removed: the tool is idempotent, so a retry after a lost answer isn't an error.
      const artifact = byId(id);
      if (!artifact) return { removed: String(id) };
      // Read before it goes: once it is out of the state, the state's copy of it can't be read.
      const gone = told(artifact, "removed");
      file.store.remove(gone.id);
      state.artifacts = state.artifacts.filter((a) => a.id !== gone.id);
      file.events.emit("changed", gone, this.caller);
      return { removed: gone.id };
    },
  });

  /** The artifact a tool names, and its HTML as it is now. */
  const found = (id: unknown) => {
    const artifact = byId(id);
    if (!artifact) throw new StatewireReject("No artifact has that id. list answers the ones there are.", { code: "not-found" });
    return { artifact, page: file.store.page(artifact.id)! };
  };

  const mcp = useMcpServer({
    name: "artifacts",
    instructions:
      'A person\'s library of artifacts: the things made for them, each one an HTML document that the library shows running. list answers what is there, read one artifact\'s HTML, create makes a new one, write replaces one\'s whole HTML, edit replaces one piece of it, rename and remove do as they say. Make an artifact whenever the person asks for something to look at or use: its kind says what it is (image: a picture, drawn in SVG or on a canvas; doc: something to read; widget: a small tool; slides: a deck; sheet: a table; data: a chart or a dashboard; site: a page or a site), and its title is how they find it. Write one complete document with its CSS and scripts in it; scripts, styles, fonts and pictures at https addresses load too. It runs in a frame of its own that keeps nothing and reaches nothing: no cookies, localStorage or IndexedDB, no popups or downloads, and nothing of the library or of Alto, so what it needs is in it. It is shown from a phone\'s width up, and small, as its picture in the library. On a dark screen it is shown on white, unless it says it follows the system (<meta name="color-scheme" content="light dark">). Other agents write here too, so a write names the version the HTML was changed from: changes to other lines are merged in, and one to the same lines is refused with the HTML there is now. wait_for_events waits for changed, an artifact made, written, renamed or removed on the page or by another agent.',
    tools: {
      list: tool({
        description: "The library's artifacts, newest first: each one's id, title, kind and when it was last written (ms). Not their HTML: read answers one's.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ artifacts: state.artifacts.map(({ id, title, kind, at }) => ({ id, title, kind, at })).sort((a, b) => b.at - a.at) }),
      }),
      read: tool({
        description: "One artifact, by its id: its title, kind, HTML and version, which write asks for.",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        annotations: { readOnlyHint: true },
        execute: ({ id }) => {
          const { artifact, page } = found(id);
          file.store.give(page);
          return { id: artifact.id, title: artifact.title, kind: artifact.kind, ...page };
        },
      }),
      create: tool({
        description: `Makes a new artifact: its title (up to ${MAX_TITLE} characters), its kind and its HTML, one document of up to ${MAX_CHARS} characters. Answers its id and version. Called twice, it makes two: to change one, write or edit it.`,
        parameters: { type: "object", properties: { title: { type: "string" }, kind: { type: "string", enum: KINDS }, html: { type: "string" } }, required: ["title", "kind", "html"] },
        execute: async ({ title, kind, html }, { caller }) => {
          const made = await commands.as(caller).create(crypto.randomUUID(), title, kind as Kind, html);
          file.store.give({ html, version: made.version });
          return made;
        },
      }),
      write: tool({
        description: `Replaces an artifact's whole HTML. \`version\`: the one read, create, write or edit answered for the HTML you changed. Lines changed since then by someone else are kept, and the answer is then \`merged\`, with the \`html\` the artifact has now. Refused, with its HTML and version, when they changed the same lines as you: make your change in that HTML and write again. Up to ${MAX_CHARS} characters. Answers the new version.`,
        parameters: { type: "object", properties: { id: { type: "string" }, html: { type: "string" }, version: { type: "string" } }, required: ["id", "html"] },
        annotations: { idempotentHint: true },
        execute: async ({ id, html, version }, { caller }) => {
          writer({ caller } as StatewireHost.Ctx);
          const { artifact, page } = found(id);
          htmlOf(html);
          /** Refuses the write, with the HTML to make it in: in the words, as not every agent sees more of an error. */
          const refuse = (why: string) => {
            file.store.give(page);
            return new StatewireReject(`${why} Nothing was written. Make your change in the HTML below and write it with version ${page.version}.\n\n${page.html}`, { code: "stale", payload: { version: page.version } });
          };
          let next = html;
          if (html !== page.html && version !== page.version) {
            if (!version) throw refuse(`This write doesn't say which version of ${artifact.title} was changed.`);
            const base = file.store.given(version);
            if (base === undefined) throw refuse(`${artifact.title} has changed, and version ${version} isn't one kept here.`);
            const both = mergeLines(base, html, page.html);
            if (both.clash) throw refuse(`Someone else changed the same lines of ${artifact.title} since version ${version}.`);
            next = both.text;
          }
          const written = await commands.as(caller).write(artifact.id, next, page.version);
          file.store.give({ html: next, version: written.version });
          return { ...written, ...(next !== html && { merged: true, html: next }) };
        },
      }),
      edit: tool({
        description: "Replaces one piece of an artifact's HTML as it is now: `old_text`, which is in it exactly once, becomes `new_text`. For a small change, in place of writing the whole of it again; it takes no version. Answers the new version.",
        parameters: { type: "object", properties: { id: { type: "string" }, old_text: { type: "string" }, new_text: { type: "string" } }, required: ["id", "old_text", "new_text"] },
        execute: async ({ id, old_text, new_text }, { caller }) => {
          writer({ caller } as StatewireHost.Ctx);
          const { artifact, page } = found(id);
          if (typeof old_text !== "string" || !old_text || typeof new_text !== "string") throw new StatewireReject("Send old_text, the HTML to replace, and new_text, what it becomes.", { code: "empty" });
          const times = count(page.html, old_text);
          if (times !== 1) {
            // Sent again after its answer was lost, the old text is gone and the new one is there: it is done already.
            if (!times && new_text && count(page.html, new_text) === 1) return { id: artifact.id, version: page.version };
            throw new StatewireReject(times ? `old_text is in ${artifact.title} ${times} times. Send more of the HTML around it, so it is there once.` : `old_text isn't in ${artifact.title}. read answers its HTML.`, { code: times ? "ambiguous" : "not-found" });
          }
          const next = page.html.replace(old_text, () => new_text);
          const written = await commands.as(caller).write(artifact.id, next, page.version);
          file.store.give({ html: next, version: written.version });
          return written;
        },
      }),
      rename: tool({
        description: `Gives an artifact another title, up to ${MAX_TITLE} characters.`,
        parameters: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } }, required: ["id", "title"] },
        annotations: { idempotentHint: true },
        execute: ({ id, title }, { caller }) => {
          writer({ caller } as StatewireHost.Ctx);
          return commands.as(caller).rename(found(id).artifact.id, title);
        },
      }),
      remove: tool({
        description: "Removes an artifact by its id, for everyone on the library.",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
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
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const artifactsHost = (file: Library, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => ArtifactsHost(file), env, sql);
