// Artifacts' Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (artifactsHost). A file is one artifact: something made
// for a person, an HTML document, kept in the file's SQLite (Store) with its title and its kind. The state is what the
// page lists it by, read from there when the host is built and kept in step by each command. Its HTML is not in it:
// the page asks for it (index.ts's `page`). A new file holds nothing until it is made.
//
//   State   { artifact: { title, kind, at, version } | null }
//   Tools   read {}                           anyone on the file: its title, kind, HTML and version
//           make { title, kind, html }        owner, editor: what an empty file holds from now on
//           write { html, version? }          owner, editor: its whole HTML, changed from `version`
//           edit { old_text, new_text }       owner, editor: one piece of its HTML as it is now
//           rename { title }                  owner, editor
//           wait_for_events { names?, cursor? }   statewire's: waits for `changed`
//   Events  changed   the artifact made, written or renamed, on the page or by an agent
//
// A write says which version of the HTML it changed. When that isn't the artifact's any more, nothing is replaced
// unseen: it is merged with what changed since, line by line (alto-ui/given-texts), or refused with the HTML there is
// now when both changed the same lines. An edit names the text it replaces, so it needs no version.
//
// Its events live in the file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the
// LiveWorker restarts or upgrades. A command names its caller (`by`), so the MCP session that made a change doesn't
// hear it back. Hooks come from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs
// read as tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { GivenTexts } from "alto-ui/given-texts";
import type { Once } from "alto-ui/once-host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { cleanTitle, htmlProblem, KINDS, MAX_CHARS, MAX_TITLE, titleProblem, type Kind, type Problem } from "../../shared/kinds";

/** The artifact as the page lists it. `at`: when it was last written. `version`: names this text of its HTML, and no other. */
export type Artifact = { title: string; kind: Kind; at: number; version: string };
export type State = { artifact: Artifact | null };
export type Commands = {
  /**
   * What an empty file holds from now on. One already made answers as made. `once` and `n`: the page's id for its Create,
   * and which press of it this is (alto-ui/once). What it made is made again as it was sent last, until it is changed.
   */
  make(title: string, kind: Kind, html: string, once?: string, n?: number): { version: string };
  /** `version`: the one `html` was changed from. Refused as `stale` when the artifact has another. */
  write(html: string, version: string): { version: string };
  rename(title: string): { title: string };
};
/** The artifact's HTML at a version: what the page asks for, and what an agent is given. */
export type Page = { html: string; version: string };

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's artifact, in its SQLite: one row, once it is made. */
export class Store {
  readonly #sql: Sql;
  /** The HTML agents were given last. */
  readonly given: GivenTexts;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS artifact (one INTEGER PRIMARY KEY CHECK (one = 1), title TEXT NOT NULL, kind TEXT NOT NULL, html TEXT NOT NULL, version TEXT NOT NULL, at INTEGER NOT NULL)`);
    this.given = new GivenTexts(sql, "html");
  }

  /** The artifact; undefined while the file holds none. */
  artifact(): Artifact | undefined {
    const [r] = this.#sql(`SELECT title, kind, version, at FROM artifact`);
    return r && { title: String(r.title), kind: String(r.kind) as Kind, at: Number(r.at), version: String(r.version) };
  }

  /** Its HTML at the version it has; undefined while the file holds none. */
  page(): Page | undefined {
    const [row] = this.#sql(`SELECT html, version FROM artifact`);
    return row && { html: String(row.html), version: String(row.version) };
  }

  /** Makes the file's artifact, once: a second one changes nothing. */
  make({ title, kind, at, version }: Artifact, html: string) {
    this.#sql(`INSERT OR IGNORE INTO artifact (one, title, kind, html, version, at) VALUES (1, ?, ?, ?, ?, ?)`, title, kind, html, version, at);
  }

  /** Takes the file's artifact away, to be made again. */
  unmake() {
    this.#sql(`DELETE FROM artifact`);
  }

  write({ at, version }: Artifact, html: string) {
    this.#sql(`UPDATE artifact SET html = ?, version = ?, at = ?`, html, version, at);
  }

  rename(title: string) {
    this.#sql(`UPDATE artifact SET title = ?`, title);
  }
}

/** The file as the host reads and writes it. Artifacts (index.ts) gives it. */
export interface File {
  store: Store;
  once: Once;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  /** Gives the artifact the title its file was named, where every page on it hears: set once the host runs. */
  retitle?: (title: string) => Promise<unknown>;
}

const CHANGED = {
  type: "object",
  properties: {
    title: { type: "string", description: "Its title now." },
    kind: { type: "string", enum: KINDS },
    change: { type: "string", enum: ["made", "written", "renamed"] },
  },
  required: ["title", "kind", "change"],
} as const;

/** How many times `piece` is in `text`, one after another. */
const count = (text: string, piece: string) => text.split(piece).length - 1;

/** Refuses a caller who may not change the file. A tool asks first too, so a viewer hears that and not what else is wrong. */
function writer(who: StatewireHost.Ctx) {
  if (!canWrite(who)) throw new StatewireReject("Only the file's owner and editors change the artifact.", { code: "forbidden" });
}

const refused = ({ code, message }: Problem) => new StatewireReject(message, { code });

/** Refuses what is no artifact's HTML: nothing, or more than the file keeps. */
export function htmlOf(html: unknown): asserts html is string {
  const problem = htmlProblem(html);
  if (problem) throw refused(problem);
}

/** A title as it is kept (cleanTitle), or a refusal. */
export function titleOf(title: unknown): string {
  const problem = titleProblem(title);
  if (problem) throw refused(problem);
  return cleanTitle(title);
}

export function kindOf(kind: unknown): Kind {
  if (!KINDS.includes(kind as Kind)) throw new StatewireReject(`An artifact's kind is one of ${KINDS.join(", ")}.`, { code: "bad-kind" });
  return kind as Kind;
}

const ArtifactsHost = resource((file: File) => {
  const [state] = useStatewireState<State>(() => ({ artifact: file.store.artifact() ?? null }));
  const changed = useMcpEvent({ description: "The artifact made, written or renamed, on the page or by an agent.", payload: CHANGED });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  const told = ({ title, kind }: Artifact, change: (typeof CHANGED.properties.change.enum)[number]) => ({ title, kind, change });
  /** The artifact, for a command that changes it. */
  const made = () => {
    if (!state.artifact) throw new StatewireReject("This file holds no artifact yet. make gives it one.", { code: "empty-file" });
    return state.artifact;
  };

  const commands = useStatewireCommands({
    make(title: string, kind: Kind, html: string, once?: string, n?: number) {
      writer(this);
      if (!file.once.newest(once, n)) throw new StatewireReject("What was sent later came first.", { code: "overtaken" });
      /** `was`: the title it was made with. One it was renamed to since stays. */
      const put = (was?: string) => {
        const sent = titleOf(title);
        const now = state.artifact?.title;
        const artifact: Artifact = { title: now !== undefined && now !== was ? now : sent, kind: kindOf(kind), at: Date.now(), version: crypto.randomUUID() };
        htmlOf(html);
        file.store.unmake();
        file.store.make(artifact, html);
        state.artifact = artifact;
        file.events.emit("changed", told(artifact, "made"), this.caller);
        return { version: artifact.version, title: sent };
      };
      const first = () => {
        if (!state.artifact) return put();
        // An agent's, sent twice, is made once. A person's stays with them, as it isn't what the file holds.
        if (typeof once === "string") throw new StatewireReject(`This file holds ${state.artifact.title} already. Make yours in a new file.`, { code: "taken" });
        return { version: state.artifact.version, title: state.artifact.title };
      };
      const { version } = file.once.do(once, [title, kind, html], first, (made) => (state.artifact?.version === made.version ? put(made.title) : first()));
      return { version };
    },
    write(html: string, version: string) {
      writer(this);
      const artifact = made();
      htmlOf(html);
      // Before the version is looked at: a write sent again after its answer was lost is done already.
      if (file.store.page()!.html === html) return { version: artifact.version };
      if (artifact.version !== version) throw new StatewireReject(`${artifact.title} has changed since.`, { code: "stale" });
      artifact.version = crypto.randomUUID();
      artifact.at = Date.now();
      file.store.write(artifact, html);
      file.events.emit("changed", told(artifact, "written"), this.caller);
      return { version: artifact.version };
    },
    rename(title: string) {
      // The file itself asks for whoever renamed it, once it knows they may (index.ts rename).
      if (this.caller !== commands.self) writer(this);
      const artifact = made();
      const to = titleOf(title);
      if (artifact.title === to) return { title: to };
      file.store.rename(to);
      artifact.title = to;
      file.events.emit("changed", told(artifact, "renamed"), this.caller);
      return { title: to };
    },
  });

  useEffect(() => {
    file.retitle = (title) => commands.as(commands.self).rename(title);
    return () => void (file.retitle = undefined);
  }, [file, commands]);

  /** The artifact and its HTML as it is now, for a tool. */
  const found = () => ({ artifact: made(), page: file.store.page()! });

  const mcp = useMcpServer({
    name: "artifacts",
    instructions:
      'One artifact: something made for a person, an HTML document that runs when a person opens this file. A new file holds none: make gives it its title, its kind and its HTML. read answers what it holds, write replaces its whole HTML, edit replaces one piece of it, rename gives it another title. Its kind says what it is (image: a picture, drawn in SVG or on a canvas; doc: something to read; widget: a small tool; slides: a deck; sheet: a table; data: a chart or a dashboard; site: a page or a site; app: a tool with screens of its own; game: something to play; video: something that plays), and its title is how the person finds it. Write one complete document with its CSS and scripts in it; scripts, styles, fonts and pictures at https addresses load too. It runs in a frame of its own that keeps nothing and reaches nothing: no cookies, localStorage or IndexedDB, no popups or downloads, and nothing of the file or of Alto, so what it needs is in it. It is shown from a phone\'s width up. Its picture among the person\'s artifacts is the top of the page, small and without its scripts, so what should show there belongs in the HTML, CSS or SVG: a page drawn only by scripts, on a canvas for one, gets its kind\'s icon. On a dark screen it is shown on white, unless it says it follows the system (<meta name="color-scheme" content="light dark">). Other agents write here too, so a write names the version the HTML was changed from: changes to other lines are merged in, and one to the same lines is refused with the HTML there is now. wait_for_events waits for changed, the artifact made, written or renamed on the page or by another agent.',
    tools: {
      read: tool({
        description: "The artifact: its title, kind, HTML and version, which write asks for. `empty` and nothing else while the file holds none.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => {
          if (!state.artifact) return { empty: true };
          const { artifact, page } = found();
          file.store.given.give({ version: page.version, text: page.html });
          return { title: artifact.title, kind: artifact.kind, ...page };
        },
      }),
      make: tool({
        description: `Gives an empty file its artifact: its title (up to ${MAX_TITLE} characters), its kind and its HTML, one document of up to ${MAX_CHARS} characters. Answers its version. A file that holds another already keeps that, and says so without its version: read it, then write or edit changes it.`,
        parameters: { type: "object", properties: { title: { type: "string" }, kind: { type: "string", enum: KINDS }, html: { type: "string" } }, required: ["title", "kind", "html"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ title, kind, html }, { caller }) => {
          const answer = await commands.as(caller).make(title, kind as Kind, html);
          const { html: there } = file.store.page()!;
          file.store.given.give({ version: answer.version, text: there });
          // Another's: its version comes with its HTML alone (read), or a write would go over what the agent never saw.
          return there === html ? answer : { kept: true, note: "This file holds another artifact already, and it stays. Read it, then change it with write or edit." };
        },
      }),
      write: tool({
        description: `Replaces the artifact's whole HTML. \`version\`: the one read, make or write answered for the HTML you changed. Lines changed since then by someone else are kept, and the answer is then \`merged\`, with the \`html\` the artifact has now. Refused, with its HTML and version, when they changed the same lines as you: make your change in that HTML and write again. Up to ${MAX_CHARS} characters. Answers the new version.`,
        parameters: { type: "object", properties: { html: { type: "string" }, version: { type: "string" } }, required: ["html"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: async ({ html, version }, { caller }) => {
          writer({ caller } as StatewireHost.Ctx);
          const { artifact, page } = found();
          htmlOf(html);
          const made = file.store.given.merge(html, version, { version: page.version, text: page.html });
          if ("refused" in made) {
            const why = {
              "no-version": `This write doesn't say which version of ${artifact.title} was changed.`,
              unknown: `${artifact.title} has changed, and version ${version} isn't one kept here.`,
              "same-lines": `Someone else changed the same lines of ${artifact.title} since version ${version}.`,
            }[made.refused];
            // With the HTML to make it in: in the words, as not every agent sees more of an error.
            throw new StatewireReject(`${why} Nothing was written. Make your change in the HTML below and write it with version ${page.version}.\n\n${page.html}`, { code: "stale", payload: { version: page.version } });
          }
          const next = made.text;
          const written = await commands.as(caller).write(next, page.version);
          file.store.given.give({ version: written.version, text: next });
          return { ...written, ...(next !== html && { merged: true, html: next }) };
        },
      }),
      edit: tool({
        description: "Replaces one piece of the artifact's HTML as it is now: `old_text`, which is in it exactly once, becomes `new_text`. For a small change, in place of writing the whole of it again; it takes no version, and answers none: read has the one for a write after it.",
        parameters: { type: "object", properties: { old_text: { type: "string" }, new_text: { type: "string" } }, required: ["old_text", "new_text"], additionalProperties: false },
        execute: async ({ old_text, new_text }, { caller }) => {
          writer({ caller } as StatewireHost.Ctx);
          const { artifact, page } = found();
          if (typeof old_text !== "string" || !old_text || typeof new_text !== "string") throw new StatewireReject("Send old_text, the HTML to replace, and new_text, what it becomes.", { code: "empty" });
          const times = count(page.html, old_text);
          if (times !== 1) {
            // Sent again after its answer was lost, the old text is gone and the new one is there: it is done already.
            if (!times && new_text && count(page.html, new_text) === 1) return { edited: true };
            throw new StatewireReject(times ? `old_text is in ${artifact.title} ${times} times. Send more of the HTML around it, so it is there once.` : `old_text isn't in ${artifact.title}. read answers its HTML.`, { code: times ? "ambiguous" : "not-found" });
          }
          const next = page.html.replace(old_text, () => new_text);
          const written = await commands.as(caller).write(next, page.version);
          file.store.given.give({ version: written.version, text: next });
          return { edited: true };
        },
      }),
      rename: tool({
        description: `Gives the artifact another title, up to ${MAX_TITLE} characters.`,
        parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ title }, { caller }) => commands.as(caller).rename(title),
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
export const artifactsHost = (file: File, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => ArtifactsHost(file), env, sql);
