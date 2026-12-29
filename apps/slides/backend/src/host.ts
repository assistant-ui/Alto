// Slides' Statewire host: the file's deck for the page, its commands, and its MCP server for agents, all one instance,
// served by @alto-os/sdk/statewire's statewireFile (slidesHost). The deck is one Markdown text in the file's SQLite (Store),
// slides split by `---` (deck.ts); the state is what the page shows, read from there when the host is built and kept in
// step by each command.
//
//   State   { text, rev, at, saves?, replaced?, beforeAgents? }   the deck's Markdown, its revision (1 up per change), when
//                                              it changed, the last save it took of each page, the last
//                                              version a page's typing replaced, and the deck from
//                                              before agents' latest run of changes (below)
//   Tools   below: each says itself what it does and takes
//   Events  changed   the deck changed, on the page or by an agent
//
// The page writes the whole deck as the person types, with the revision it is based on: each change it hears is merged
// into the person's typing first (main.tsx, rebase), and a save over a stale revision is refused here, so the page
// merges the newer deck and saves again. An agent's change to another part of the deck stays; where both changed the
// same stretch, the person's typing wins and the agent hears `changed`. A save that wins that way says so (write's
// `replacing`: the revisions whose lines it replaced, and its text on just those lines): the version it replaced is
// kept (the last one only) with those lines as the save wrote them (`won`), and the state names those revisions, so a
// page that wrote one tells its person and can put back just their lines (where `won` differs from the replaced
// version) into the deck as it is then, and an agent reads it whole. That is why the one-slide commands change only
// their slide's part of the deck. Its events live in the file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the
// LiveWorker restarts or upgrades. A command names its caller (`by`), so the MCP session that made a change doesn't
// hear it back. Agents' changes (the tools) keep the deck from before them apart from that (`beforeAgents`), so they
// never take a person's kept typing: a run of them in a row keeps the one from before the first, which the page offers
// to restore.
// Hooks come from "react", which this package's build
// (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { readFilter, StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { mayGo, notDone } from "alto-ui/as-seen";
import { leftOpen, lf, SEPARATOR, slideRevs, split, titleOf, trimLeadingBlankLines } from "../../shared/deck";
import { Saves } from "alto-ui/saves-host";

/**
 * The last version a save replaced (a page's typing won over a change made meanwhile): its revision, the one over it,
 * and the revisions whose lines it replaced (`revs`). One kept before those were named has the revision the typing was
 * laid over (`from`) instead: the changes after it, up to `rev`, may be the ones replaced. `from` stays for pages from
 * before `revs`.
 */
export type Replaced = { rev: number; over: number; from: number; revs?: number[]; at: number };
/**
 * What a replacing save replaced: the revisions that wrote the lines its typing won over, and its text on just those
 * lines, each a stretch of the deck it was saved over (`from` to `to`, in order, apart) and what the save has there.
 */
export type Replacing = { revs: number[]; hunks: { from: number; to: number; text: string }[] };
/** The deck from before agents' latest run of changes (the tools'): its revision, and the last revision of the run. */
export type BeforeAgents = { rev: number; over: number; at: number };
/**
 * `saves`: of each page that saved lately, by the name it gave itself (random, one per opening), the number of its last save
 * the deck took: a page whose save was never answered finds out here whether it arrived. Only for who may write (filterOf).
 */
export type State = { text: string; rev: number; at: number; saves?: Record<string, number>; replaced?: Replaced; beforeAgents?: BeforeAgents };
export type Commands = {
  /**
   * `replacing`: the page's typing overrode others' lines (main.tsx, rebase), so the deck's version is kept (Replacing).
   * From pages before that: a number, changes made since that revision; `true`, the last revision's change only.
   * `page` and `n`: the page's name and the number of this save (State's `saves`).
   */
  write(text: string, rev?: number, replacing?: Replacing | number | boolean, page?: string, n?: number): { rev: number };
  /**
   * The version the last replacing save replaced, whole, and that version with the replacing save's text on just the
   * lines it replaced (`won`; on one kept before, the whole deck that save wrote, or none).
   */
  replaced(): { rev: number; text: string; won?: string };
  /** The deck from before agents' latest run of changes, whole. */
  beforeAgents(): { rev: number; text: string };
  setSlide(slide: number, markdown: string): { rev: number };
  addSlide(markdown: string, after?: number): { rev: number; slide: number };
  removeSlide(slide: number): { rev: number };
};

/** The longest deck, in characters: the page holds it all, and sends it all on each save. */
const MAX_CHARS = 200_000;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The file's deck, in its SQLite: one row. Its lines end in \n (lf); those of one kept before that are made so as it is read. */
export class Store {
  /** Which saves of each page the deck took (State's `saves`). */
  readonly saves: Saves;
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS deck (id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS replaced (id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL, rev INTEGER NOT NULL, over INTEGER NOT NULL, at INTEGER NOT NULL)`);
    // Files from before a replaced version kept where the typing began and the deck that won, then the revisions it replaced.
    try {
      sql(`SELECT won FROM replaced LIMIT 0`);
    } catch {
      sql(`ALTER TABLE replaced ADD COLUMN won TEXT`);
      sql(`ALTER TABLE replaced ADD COLUMN from_rev INTEGER`);
    }
    try {
      sql(`SELECT revs FROM replaced LIMIT 0`);
    } catch {
      sql(`ALTER TABLE replaced ADD COLUMN revs TEXT`);
    }
    this.saves = new Saves(sql);
    sql(`CREATE TABLE IF NOT EXISTS before_agents (id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL, rev INTEGER NOT NULL, over INTEGER NOT NULL, at INTEGER NOT NULL)`);
  }

  get(): State {
    const [row] = this.#sql(`SELECT text, rev, at FROM deck WHERE id = 1`);
    const state: State = row ? { text: lf(String(row.text)), rev: Number(row.rev), at: Number(row.at) } : { text: "", rev: 0, at: 0 };
    state.saves = this.saves.all();
    const [r] = this.#sql(`SELECT rev, over, from_rev, revs, at FROM replaced WHERE id = 1`);
    if (r) {
      state.replaced = { rev: Number(r.rev), over: Number(r.over), from: r.from_rev == null ? Number(r.rev) - 1 : Number(r.from_rev), at: Number(r.at) };
      if (r.revs != null) state.replaced.revs = JSON.parse(String(r.revs)) as number[];
    }
    const [g] = this.#sql(`SELECT rev, over, at FROM before_agents WHERE id = 1`);
    if (g) state.beforeAgents = { rev: Number(g.rev), over: Number(g.over), at: Number(g.at) };
    return state;
  }

  /** The deck from before agents' latest run of changes, whole. */
  beforeAgents(): { rev: number; over: number; text: string } | undefined {
    const [g] = this.#sql(`SELECT text, rev, over FROM before_agents WHERE id = 1`);
    return g && { text: lf(String(g.text)), rev: Number(g.rev), over: Number(g.over) };
  }

  /** Keeps `text`, revision `rev`, as the deck agents' changes replaced, up to revision `over`: the last run only. */
  keepBeforeAgents(text: string, rev: number, over: number, now = Date.now()): BeforeAgents {
    this.#sql(
      `INSERT INTO before_agents (id, text, rev, over, at) VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text, rev = excluded.rev, over = excluded.over, at = excluded.at`,
      text,
      rev,
      over,
      now,
    );
    return { rev, over, at: now };
  }

  /** The version replaced last, whole. */
  replaced(): { rev: number; over: number; text: string; won?: string } | undefined {
    const [r] = this.#sql(`SELECT text, rev, over, won FROM replaced WHERE id = 1`);
    return r ? { text: lf(String(r.text)), rev: Number(r.rev), over: Number(r.over), ...(r.won != null && { won: lf(String(r.won)) }) } : undefined;
  }

  /**
   * Keeps `text`, revision `rev`, as the version a save (revision `over`) replaced, `won` the lines it replaced as that
   * save has them: the last one only. `revs` wrote the lines replaced; none, any revision after `from`.
   */
  keepReplaced(text: string, rev: number, over: number, won: string, from: number, revs?: number[], now = Date.now()): Replaced {
    this.#sql(
      `INSERT INTO replaced (id, text, rev, over, won, from_rev, revs, at) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text, rev = excluded.rev, over = excluded.over, won = excluded.won, from_rev = excluded.from_rev, revs = excluded.revs, at = excluded.at`,
      text,
      rev,
      over,
      won,
      from,
      revs ? JSON.stringify(revs) : null,
      now,
    );
    return { rev, over, from, ...(revs && { revs }), at: now };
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
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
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
  const parts = split(lf(markdown as string));
  if (parts.length > 1) reject("A slide can't hold a `---` line after a blank line: that starts another slide. Add each slide on its own, or write the whole deck.", "several-slides");
  const text = parts[0]?.text ?? "";
  if (leftOpen(text)) reject("A code block in the slide isn't closed, so what follows it may read as code. Close each with its ``` (or ~~~); in a list, indent that line, and the code, as the item's text is.", "open-fence");
  return text;
}

/** `deck` with its characters from `from` to `to` replaced by `text`. */
function splice(deck: string, from: number, to: number, text: string) {
  return deck.slice(0, from) + text + deck.slice(to);
}

/**
 * A replacing save's word on what it replaced (Replacing), checked against `was`, the deck it was saved over: the
 * revisions (up to `was`'s), and `was` with the save's text on just those lines. Undefined when it doesn't fit `was`.
 */
export function replacedLines(replacing: unknown, was: { text: string; rev: number }): { revs: number[]; won: string } | undefined {
  const r = replacing as Partial<Replacing> | null;
  if (typeof r !== "object" || !r || !Array.isArray(r.revs) || !Array.isArray(r.hunks) || !r.hunks.length) return undefined;
  const revs = [...new Set(r.revs)].filter((v): v is number => Number.isSafeInteger(v) && v >= 1 && v <= was.rev).sort((a, b) => a - b);
  let won = "";
  let at = 0;
  for (const h of r.hunks) {
    if (typeof h !== "object" || !h || typeof h.text !== "string" || !Number.isSafeInteger(h.from) || !Number.isSafeInteger(h.to)) return undefined;
    if (h.from < at || h.to < h.from || h.to > was.text.length) return undefined;
    won += was.text.slice(at, h.from) + h.text;
    at = h.to;
  }
  return revs.length ? { revs, won: won + was.text.slice(at) } : undefined;
}

/** The index of slide number `slide` (1 is the first) in a deck of `count`. */
function indexOf(slide: unknown, count: number): number {
  if (!Number.isSafeInteger(slide) || (slide as number) < 1 || (slide as number) > count) {
    reject(count ? `There is no slide ${String(slide)}: the deck has ${count}, numbered from 1.` : "The deck has no slides yet.", "not-found");
  }
  return (slide as number) - 1;
}

/**
 * `next`, once it reads back as `slides` (their texts): a one-slide command answers a slide number, and changes no other
 * slide. A code block left open elsewhere in the deck would take the change into it.
 */
function readsAs(next: string, slides: string[]): string {
  const got = split(next);
  if (got.length === slides.length && got.every(({ text }, i) => text === slides[i])) return next;
  if (!got.length) reject("A deck's first slide needs something on it.", "invalid");
  return reject("A code block in the deck isn't closed (``` or ~~~), so it would take in this change. Close it first (set_slide on its slide), then try again.", "open-fence");
}

/**
 * The callers of MCP requests, which the tools add before they run a command: a change one makes keeps the deck it
 * replaced (save). Only the tools reach this, so a page can't pass for an agent.
 */
const agents = new WeakSet<StatewireHost.Caller>();
const asAgent = (caller: StatewireHost.Caller) => (agents.add(caller), caller);

/** What of the state goes to somebody who may only read: all but which page saved when. */
const READS = readFilter([{ path: ["saves"], rule: () => null }]);
const filterOf: StatewireHost.FilterDecider = (_protocol, _key, attach) => (canWrite((attach.caller.claims as AltoClaims).roles) ? null : READS);

const SlidesHost = resource((file: SlidesFile) => {
  const [state] = useStatewireState<State>(() => file.deck.get());
  const changed = useMcpEvent({
    description: "The deck changed, on the page or by an agent.",
    // Not the new revision: write would take it for having read the deck (alto-ui/as-seen).
    payload: { type: "object", properties: { slides: { type: "integer" }, replaced: { type: "integer" } }, required: ["slides"] },
  });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  /** Every change goes through here, as `ctx`'s caller: checked, kept, shown and announced. */
  function save(ctx: StatewireHost.Ctx, text: string, rev?: number, replacing?: Replacing | number | boolean): { rev: number } {
    mustWrite(ctx);
    if (typeof text !== "string") reject("Send the deck's Markdown as `text`.", "invalid");
    text = lf(text);
    if (text.length > MAX_CHARS) reject(`A deck is at most ${MAX_CHARS} characters. Split it into two files.`, "too-long");
    // First: an agent's write sent again after its answer was lost is done, whatever revision it names.
    if (text === state.text) return { rev: state.rev };
    if (rev !== undefined && rev !== state.rev) reject(`The deck isn't at revision ${rev} any more: somebody has changed it since. Read it again, then write.`, "conflict");
    const was = { text: state.text, rev: state.rev };
    const saved = file.deck.put(text);
    state.text = saved.text;
    state.rev = saved.rev;
    state.at = saved.at;
    // Its lines are offsets in the deck it was saved over, so they hold only with `rev`.
    const lines = rev !== undefined ? replacedLines(replacing, was) : undefined;
    const from = lines
      ? lines.revs[0]! - 1
      : typeof replacing === "number" && Number.isFinite(replacing)
        ? Math.min(Math.max(0, Math.floor(replacing)), was.rev - 1)
        : replacing === true || (typeof replacing === "object" && replacing)
          ? was.rev - 1
          : undefined;
    const replaced = from !== undefined && was.rev > 0;
    if (replaced) state.replaced = file.deck.keepReplaced(was.text, was.rev, saved.rev, lines?.won ?? saved.text, from, lines?.revs, saved.at);
    // Nothing else can undo an agent's change: the deck from before its run of changes stays, for read and the page's
    // Restore, apart from `replaced`, a person's typing kept for them.
    if (agents.has(ctx.caller) && was.rev > 0) {
      const run = state.beforeAgents?.over === was.rev ? file.deck.beforeAgents()! : was;
      state.beforeAgents = file.deck.keepBeforeAgents(run.text, run.rev, saved.rev, saved.at);
    }
    file.events.emit("changed", { slides: split(text).length, ...(replaced ? { replaced: was.rev } : {}) }, ctx.caller);
    return { rev: saved.rev };
  }

  const commands = useStatewireCommands({
    write(text: string, rev?: number, replacing?: Replacing | number | boolean, page?: string, n?: number) {
      const saved = save(this, text, rev, typeof replacing === "number" || replacing === true || (typeof replacing === "object" && replacing) ? replacing : undefined);
      if (file.deck.saves.took(page, n)) {
        const saves = file.deck.saves.all();
        for (const gone of Object.keys(state.saves!)) if (!(gone in saves)) delete state.saves![gone];
        state.saves![page!] = saves[page!]!;
      }
      return saved;
    },
    replaced() {
      const r = file.deck.replaced();
      if (!r) reject("No version has been replaced.", "not-found");
      return { rev: r!.rev, text: r!.text, ...(r!.won !== undefined && { won: r!.won }) };
    },
    beforeAgents() {
      const g = file.deck.beforeAgents();
      if (!g) reject("No agent has changed the deck.", "not-found");
      return { rev: g!.rev, text: g!.text };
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
      return save(this, readsAs(splice(deck, parts[i]!.from, parts[i]!.to, body), parts.map(({ text }, j) => (j === i ? md : text))));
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
      return { ...save(this, readsAs(next, parts.map(({ text }) => text).toSpliced(at, 0, md))), slide: at + 1 };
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
            ? trimLeadingBlankLines(deck.slice(parts[1]!.from))
            : i === parts.length - 1
              ? `${deck.slice(0, parts[i - 1]!.to).trimEnd()}\n`
              : splice(deck, parts[i - 1]!.to, parts[i]!.to, "");
      return save(this, readsAs(next, parts.map(({ text }) => text).toSpliced(i, 1)));
    },
  });

  /**
   * Refuses an agent's change to slide number `slide` unless it is still the one that read answered `rev` for: the person,
   * or another agent, may have put one before it, or written in it. With what stands there now, in the words, as not every
   * agent sees more of an error.
   */
  const asRead = (slide: number, rev: string, to?: string) => {
    const slides = split(state.text);
    const revs = slideRevs(slides, state.rev);
    const there = slides[slide - 1];
    if (there && mayGo({ text: there.text, rev: revs[slide - 1]!, more: true }, rev, to === undefined ? undefined : split(lf(to))[0]?.text)) return;
    const at = revs.indexOf(rev) + 1;
    const mine = at ? ` The one you read is slide ${at} now.` : "";
    if (!Number.isSafeInteger(slide) || slide < 1 || slide > slides.length) reject(`There is no slide ${slide}: the deck has ${slides.length}, numbered from 1.${mine}`, at ? "stale" : "not-found");
    reject(notDone({ what: `Slide ${slide}`, named: rev, now: revs[slide - 1]!, text: there!.text || "(an empty slide)", ...(at && { why: `Slide ${slide} is another one now.${mine}` }) }), "stale");
  };
  /** A slide's rev as it is now, for the answer to a change of it: taken before anything is waited for, as another call may move it. */
  const revAt = (slide: number) => slideRevs(split(state.text), state.rev)[slide - 1]!;

  const mcp = useMcpServer({
    name: "slides",
    instructions:
      "A slide deck, written in Markdown: a line of --- with a blank line before it starts the next slide. A slide whose only lines are an h1 and up to two short lines is a title slide, centered. read gives the deck and its revision; set_slide, add_slide and remove_slide change one slide, numbered from 1; set_slide and remove_slide also take that slide's own rev from read, and are refused where another slide stands there by now. write replaces the whole deck, over the deck's rev from read, so nothing somebody wrote since you read it is lost. Prefer the one-slide tools: they leave the rest of the deck as it is. The page lays a person's typing over your changes, but where you both change the same part of the deck while they type, their typing wins: changed tells you the deck moved (with replaced, the revision it replaced), and read shows what stayed and, as replaced, the last version replaced that way, whole. Agents' changes keep the deck from before them (read's before_agents), which the page offers to restore. wait_for_events waits for changed.",
    tools: {
      read: tool({
        description: "The deck's Markdown, its revision, each slide's number (1 is the first), its own rev (for set_slide and remove_slide) and first heading, the last version a person's typing replaced (replaced: its revision, the one over it, and its text), and the deck from before agents' latest run of changes (before_agents: the same).",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => {
          const r = file.deck.replaced();
          const replaced = r && { rev: r.rev, over: r.over, text: r.text };
          const g = file.deck.beforeAgents();
          const slides = split(state.text);
          const revs = slideRevs(slides, state.rev);
          return {
            text: state.text,
            rev: state.rev,
            slides: slides.map((s, i) => ({ slide: i + 1, rev: revs[i]!, title: titleOf(s.text) })),
            ...(replaced && { replaced }),
            ...(g && { before_agents: { rev: g.rev, over: g.over, text: g.text } }),
          };
        },
      }),
      write: tool({
        description: `Replaces the whole deck, up to ${MAX_CHARS} characters. rev is the deck's revision, as read answers it (0 for a new one): where it has changed since, the write is refused (conflict), so read again. Answers the new revision.`,
        parameters: { type: "object", properties: { text: { type: "string" }, rev: { type: "integer" } }, required: ["text", "rev"] },
        annotations: { destructiveHint: true },
        execute: ({ text, rev }, { caller }) => commands.as(asAgent(caller)).write(text, rev),
      }),
      set_slide: tool({
        description: "Replaces one slide's Markdown, by its number (1 is the first) and the rev read answered for that slide. Refused where another slide stands there by now, or this one has changed: the refusal has what is there, with its rev. Answers the slide's new rev, as slide_rev.",
        parameters: { type: "object", properties: { slide: { type: "integer" }, rev: { type: "string" }, markdown: { type: "string" } }, required: ["slide", "rev", "markdown"] },
        execute: async ({ slide, rev, markdown }, { caller }) => {
          asRead(slide, rev, markdown);
          const done = commands.as(asAgent(caller)).setSlide(slide, markdown);
          const slide_rev = revAt(slide);
          await done;
          // Not the deck's revision: it would do for write, over slides that others have changed unread.
          return { slide, slide_rev };
        },
      }),
      add_slide: tool({
        description: "Adds a slide after slide `after` (0 puts it first; left out, it goes last). Answers its number, and its rev as slide_rev.",
        parameters: { type: "object", properties: { markdown: { type: "string" }, after: { type: "integer" } }, required: ["markdown"] },
        execute: async ({ markdown, after }, { caller }) => {
          const done = commands.as(asAgent(caller)).addSlide(markdown, after);
          const revs = slideRevs(split(state.text), state.rev);
          const made = await done;
          return { slide: made.slide, slide_rev: revs[made.slide - 1]! };
        },
      }),
      remove_slide: tool({
        description: "Removes a slide, by its number (1 is the first) and the rev read answered for that slide. Refused where another slide stands there by now, or this one has changed: the refusal has what is there, with its rev. The slides after it move up by one; their revs stay, but for slides with the same text.",
        parameters: { type: "object", properties: { slide: { type: "integer" }, rev: { type: "string" } }, required: ["slide", "rev"] },
        annotations: { destructiveHint: true },
        execute: async ({ slide, rev }, { caller }) => {
          asRead(slide, rev);
          await commands.as(asAgent(caller)).removeSlide(slide);
          return { removed: slide };
        },
      }),
    },
    events: { changed },
    eventStore: file.events.store,
  });
  return { state, commands, mcp, filter: filterOf };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const slidesHost = (file: SlidesFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => SlidesHost(file), env, sql);
