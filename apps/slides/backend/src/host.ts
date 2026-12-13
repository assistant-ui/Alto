// Slides' Statewire host: the file's deck for the page, its commands, and its MCP server for agents, all one instance,
// served by appos-statewire's statewireFile (slidesHost). The deck is one Markdown text in the file's SQLite (Store),
// slides split by `---` (deck.ts); the state is what the page shows, read from there when the host is built and kept in
// step by each command.
//
//   State   { text, rev, at }                  the deck's Markdown, its revision (1 up per change), when it changed
//   Tools   read {}                            anyone on the file: the deck, its revision and its slides' titles
//           write { text, rev? }               owner, editor: the whole deck; with rev, only if it is still that one
//           set_slide { slide, markdown }      owner, editor: one slide, by its number (1 is the first)
//           add_slide { markdown, after? }     owner, editor: a new slide after that one (0: first; default: last)
//           remove_slide { slide }             owner, editor
//           wait_for_events { names?, cursor? }   statewire's: waits for `changed`
//   Events  changed   the deck changed, on the page or by an agent
//
// The page writes the whole deck as the person types, with the revision it is based on: each change it hears is merged
// into the person's typing first (main.tsx, rebase), and a save over a stale revision is refused here, so the page
// merges the newer deck and saves again. An agent's change to another part of the deck stays; where both changed the
// same stretch, the person's typing wins and the agent hears `changed`. That is why the one-slide commands change only their slide's part of the
// deck. Its events live in the file's SQLite too (appos-statewire's fileEvents), so a cursor resumes after the
// LiveWorker restarts or upgrades. A command names its caller (`by`), so the MCP session that made a change doesn't
// hear it back. Hooks come from "react", which this package's build
// (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "appos-statewire/server";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect } from "react";
import { useMcpEvent, useMcpServer, waitForEvents } from "statewire/mcp";
import { tool } from "toolport";
import { SEPARATOR, split, titleOf } from "./deck";

export type State = { text: string; rev: number; at: number };
export type Commands = {
  write(text: string, rev?: number): { rev: number };
  setSlide(slide: number, markdown: string): { rev: number };
  addSlide(markdown: string, after?: number): { rev: number; slide: number };
  removeSlide(slide: number): { rev: number };
};

/** The longest deck, in characters: the page holds it all, and sends it all on each save. */
const MAX_CHARS = 200_000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's deck, in its SQLite: one row. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS deck (id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL)`);
  }

  get(): State {
    const [row] = this.#sql(`SELECT text, rev, at FROM deck WHERE id = 1`);
    return row ? { text: String(row.text), rev: Number(row.rev), at: Number(row.at) } : { text: "", rev: 0, at: 0 };
  }

  put(text: string, now = Date.now()): State {
    const [row] = this.#sql(
      `INSERT INTO deck (id, text, rev, at) VALUES (1, ?, 1, ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text, rev = deck.rev + 1, at = excluded.at RETURNING rev`,
      text,
      now,
    );
    return { text, rev: Number(row!.rev), at: now };
  }
}

/** The file as the host reads and writes it. Slides (index.ts) gives it. */
interface SlidesFile {
  deck: Store;
  /** The file's events (appos-statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
}

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

function mustWrite(ctx: StatewireHost.Ctx) {
  if (!canWrite(ctx)) reject("Only the file's owner and editors change the deck.", "forbidden");
}

/** A slide's Markdown from a command: text that is one slide, not several. */
function oneSlide(markdown: unknown): string {
  if (typeof markdown !== "string") reject("Send the slide's Markdown as `markdown`.", "invalid");
  const parts = split(markdown as string);
  if (parts.length > 1) reject("A slide can't hold a `---` line after a blank line: that starts another slide. Add each slide on its own, or write the whole deck.", "several-slides");
  const text = parts[0]?.text ?? "";
  if (split(`${text}${SEPARATOR}next`).length !== 2) reject("The slide's code block isn't closed: close its ``` (or ~~~), or it takes in every slide after it.", "open-fence");
  return text;
}

/** `deck` with its characters from `from` to `to` replaced by `text`. */
const splice = (deck: string, from: number, to: number, text: string) => deck.slice(0, from) + text + deck.slice(to);

/** The index of slide number `slide` (1 is the first) in a deck of `count`. */
function indexOf(slide: unknown, count: number): number {
  if (!Number.isSafeInteger(slide) || (slide as number) < 1 || (slide as number) > count) {
    reject(count ? `There is no slide ${String(slide)}: the deck has ${count}, numbered from 1.` : "The deck has no slides yet.", "not-found");
  }
  return (slide as number) - 1;
}

/**
 * `next`, once it reads back as `count` slides: a one-slide command answers a slide number, and the deck has to have
 * it. A code block left open elsewhere in the deck would take the change into it.
 */
function counted(next: string, count: number): string {
  const got = split(next).length;
  if (got === count) return next;
  if (!got) reject("A deck's first slide needs something on it.", "invalid");
  return reject("A code block in the deck isn't closed (``` or ~~~), so it would take in this change. Close it first (set_slide on its slide), then try again.", "open-fence");
}

const SlidesHost = resource((file: SlidesFile) => {
  const [state] = useStatewireState<State>(() => file.deck.get());
  const changed = useMcpEvent({
    description: "The deck changed, on the page or by an agent.",
    payload: { type: "object", properties: { rev: { type: "integer" }, slides: { type: "integer" } }, required: ["rev", "slides"] },
  });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  /** Every change goes through here, as `ctx`'s caller: checked, kept, shown and announced. */
  function save(ctx: StatewireHost.Ctx, text: string, rev?: number): { rev: number } {
    mustWrite(ctx);
    if (typeof text !== "string") reject("Send the deck's Markdown as `text`.", "invalid");
    if (text.length > MAX_CHARS) reject(`A deck is at most ${MAX_CHARS} characters. Split it into two files.`, "too-long");
    if (rev !== undefined && rev !== state.rev) reject(`The deck is at revision ${state.rev} now, not ${rev}: read it again, then write.`, "conflict");
    if (text === state.text) return { rev: state.rev };
    const saved = file.deck.put(text);
    state.text = saved.text;
    state.rev = saved.rev;
    state.at = saved.at;
    file.events.emit("changed", { rev: saved.rev, slides: split(text).length }, ctx.caller);
    return { rev: saved.rev };
  }

  const commands = useStatewireCommands({
    write(text: string, rev?: number) {
      return save(this, text, rev);
    },
    // The one-slide commands change only that slide's part of the deck, byte for byte everywhere else, so the page can
    // lay a person's typing elsewhere in the deck over them (main.tsx, rebase).
    setSlide(slide: number, markdown: string) {
      mustWrite(this);
      const deck = state.text;
      const parts = split(deck);
      const i = indexOf(slide, parts.length);
      const md = oneSlide(markdown);
      const body = `${i ? "\n" : ""}${md}${i === parts.length - 1 ? "\n" : "\n\n"}`;
      return save(this, counted(splice(deck, parts[i]!.from, parts[i]!.to, body), parts.length));
    },
    addSlide(markdown: string, after?: number) {
      mustWrite(this);
      const deck = state.text;
      const parts = split(deck);
      const at = after ?? parts.length;
      if (!Number.isSafeInteger(at) || at < 0 || at > parts.length) reject(`\`after\` is a slide number from 0 (first) to ${parts.length} (last).`, "not-found");
      const md = oneSlide(markdown);
      const next = !parts.length
        ? `${md}\n`
        : at === 0
          ? `${md}${SEPARATOR}${deck}`
          : at === parts.length
            ? `${deck.trimEnd()}${SEPARATOR}${md}\n`
            : splice(deck, parts[at]!.from, parts[at]!.from, `\n${md}\n\n---\n`);
      return { ...save(this, counted(next, parts.length + 1)), slide: at + 1 };
    },
    removeSlide(slide: number) {
      mustWrite(this);
      const deck = state.text;
      const parts = split(deck);
      const i = indexOf(slide, parts.length);
      const next =
        parts.length === 1
          ? ""
          : i === 0
            ? deck.slice(parts[1]!.from).replace(/^(?:[ \t]*\r?\n)+/, "")
            : i === parts.length - 1
              ? `${deck.slice(0, parts[i - 1]!.to).trimEnd()}\n`
              : splice(deck, parts[i - 1]!.to, parts[i]!.to, "");
      return save(this, counted(next, parts.length - 1));
    },
  });

  const mcp = useMcpServer(
    { state, commands },
    {
      name: "slides",
      instructions:
        "A slide deck, written in Markdown: a line of --- with a blank line before it starts the next slide. A slide whose only lines are an h1 and up to two short lines is a title slide, centered. read gives the deck and its revision; set_slide, add_slide and remove_slide change one slide, numbered from 1; write replaces the whole deck (pass rev to write only over the revision you read). Prefer the one-slide tools: they leave the rest of the deck as it is. The page lays a person's typing over your changes, but where you both change the same part of the deck while they type, their typing wins: changed tells you the deck moved, and read shows what stayed. wait_for_events waits for changed.",
      tools: {
        read: tool({
          description: "The deck's Markdown, its revision, and each slide's number (1 is the first) and first heading.",
          parameters: { type: "object", properties: {} },
          annotations: { readOnlyHint: true },
          execute: () => ({
            text: state.text,
            rev: state.rev,
            slides: split(state.text).map((s, i) => ({ slide: i + 1, ...(titleOf(s.text) && { title: titleOf(s.text) }) })),
          }),
        }),
        write: tool({
          description: `Replaces the whole deck, up to ${MAX_CHARS} characters. With rev, only if the deck is still at that revision (else a conflict). Answers the new revision.`,
          parameters: { type: "object", properties: { text: { type: "string" }, rev: { type: "integer" } }, required: ["text"] },
          execute: ({ text, rev }, { commands }) => commands.write(text, rev),
        }),
        set_slide: tool({
          description: "Replaces one slide's Markdown, by its number (1 is the first).",
          parameters: { type: "object", properties: { slide: { type: "integer" }, markdown: { type: "string" } }, required: ["slide", "markdown"] },
          execute: ({ slide, markdown }, { commands }) => commands.setSlide(slide, markdown),
        }),
        add_slide: tool({
          description: "Adds a slide after slide `after` (0 puts it first; left out, it goes last). Answers its number.",
          parameters: { type: "object", properties: { markdown: { type: "string" }, after: { type: "integer" } }, required: ["markdown"] },
          execute: ({ markdown, after }, { commands }) => commands.addSlide(markdown, after),
        }),
        remove_slide: tool({
          description: "Removes a slide by its number (1 is the first).",
          parameters: { type: "object", properties: { slide: { type: "integer" } }, required: ["slide"] },
          annotations: { destructiveHint: true },
          execute: ({ slide }, { commands }) => commands.removeSlide(slide),
        }),
        wait_for_events: waitForEvents(),
      },
      events: { changed },
      eventStore: file.events.store,
    },
  );
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (appos-statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const slidesHost = (file: SlidesFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => SlidesHost(file), env, sql);
