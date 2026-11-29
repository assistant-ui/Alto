// Harvest's Statewire host: its MCP server for agents, at the file's address + /mcp, on statewire's MCP host
// (statewire/mcp), and its state for the page at /sw:
//
//   claude mcp add --transport http harvest https://appos.assistant-ui.workers.dev/<handle>/<folders>/<name>/mcp
//
// The manifest declares it (appos.mcp) and the platform serves it: the agent signs in to this one file through
// appOS's OAuth (docs/oauth.md), as any MCP client does, the platform checks its token, caps the body and hands the
// request to the LiveWorker's onMcp() with who calls, and this code never sees a token. A call acts as the person
// the agent acts for, with their role here.
//
//   Tools   post { text, card?, repo?, commit?, run?, cwd? }
//                                                      owner, editor: a new item, as `harvest "<text>" --card` posts one,
//                                                      with where it came from as the caller says (the CLI finds it)
//           list { id?, status?, card?, since?, changedSince?, before? }
//                                                      anyone on the file: newest first, each text whole; a page holds
//                                                      what fits in LIST_CHARS, and `next` passed as `before` goes on
//           mark { id, status, note?, links?, until? } owner, editor: triage one, as `harvest mark` (a note unless
//                                                      in-progress; snoozed comes back to New at until)
//           wait_for_events { names?, cursor? }        statewire's: waits for `posted` or `marked`
//   Events  posted   a new item (post): the item as list shows it, with its
//                    text's first PREVIEW_CHARS (list has the rest)
//           marked   a status change, through any door (the page or mark), or Harvest's own return to
//                    New: the item as list shows it, with its new status, changed and changedBy ("page", "agent" or
//                    "harvest"), and `from`, the status before
//
//   State   { head }  when the file last changed (ms; one more than before when two changes share a millisecond): it
//                     moves with every change, and the page reads again over REST when it does (main.tsx)
//
// One statewire host serves both (appos-statewire's statewireFile, as the baseline app's): one instance, the file,
// whose commands post and mark as the caller. The items live in the file's SQLite (items.ts).
// Events live there too (appos-statewire's mcpEventStore), so a cursor resumes after the LiveWorker restarts or
// upgrades. A post or a mark names its caller (`by`), so the MCP session that made it doesn't hear it back.
// A change made while this server isn't built (it is built on the file's first MCP request, and a restart or an
// upgrade starts the file without it), a migration's too, waits in the file's SQLite and goes out once it is (index.ts).
//
// Hooks come from "react", which aui-build (this package's build) and the tests (vitest.config.ts) read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { useEffect } from "react";
import { statewireFile, type AppOSAuth } from "appos-statewire/server";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useMcpEvent, useMcpServer, waitForEvents, type StatewireMcp } from "statewire/mcp";
import { tool } from "toolport";
import { IN_PROGRESS_MS, MAX_BYTES, PREVIEW_CHARS, STATES, originOf, parseMark, type From, type Items, type Listed, type Mark, type Told } from "./items";

/** The file as the MCP server reads and writes it. Harvest (index.ts) gives it. */
export interface HarvestFile {
  items: Items;
  /** Where the events are kept (appos-statewire's mcpEventStore). */
  events: StatewireMcp.EventStore;
  /** Adds an item, and tells onTold's listeners when it is new, with `by`. */
  add(post: { text: string; from: From }, by: StatewireHost.Caller): { id: string; added: boolean };
  /** An agent's triage (items.ts Items.mark), and tells onTold's listeners, with `by`. false when there is no such item. */
  mark(id: string, mark: Omit<Mark, "at">, by: StatewireHost.Caller): boolean;
  /**
   * Each change in the order it happened: a new item, a status change through any door, a return
   * to New, with the caller of the command that made it. A new listener first hears what changed while none listened.
   * Returns the function that stops it.
   */
  onTold(listener: (told: Told, by?: StatewireHost.Caller) => void): () => void;
}

/** A page of `list` holds whole items while its JSON fits in this, which an agent reads into its context. An item longer than that comes alone and cut (`size` says how long it is). */
export const LIST_CHARS = 80_000;
/** The longest card key a post keeps (the CLI's --card: AUI-420). */
export const CARD_CHARS = 100;

const SINCE = /^(\d+)([mhdw])$/;
const UNIT = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 } as const;

/** `since` as list takes it (the CLI's --since): 30m, 2h, 3d, 1w, or a date or time Date.parse reads. Undefined when it is neither. */
export function sinceOf(when: string, now = Date.now()): number | undefined {
  const rel = SINCE.exec(when.trim());
  if (rel) return now - Number(rel[1]) * UNIT[rel[2] as keyof typeof UNIT];
  const at = Date.parse(when);
  return Number.isNaN(at) ? undefined : at;
}

/** `until` as mark takes it (the CLI's --until): 30m, 2h, 3d, 1w from now, or a date or time Date.parse reads. */
export function untilOf(when: string, now = Date.now()): number | undefined {
  const rel = SINCE.exec(when.trim());
  return rel ? now + Number(rel[1]) * UNIT[rel[2] as keyof typeof UNIT] : sinceOf(when, now);
}

const canTriage = (caller: AppOSAuth) => caller.roles.includes("owner") || caller.roles.includes("editor");
const callerOf = (ctx: StatewireHost.Ctx) => ctx.caller.auth as AppOSAuth;

/** An item as list answers it and `posted` carries it (items.ts Listed). */
const ITEM = {
  type: "object",
  properties: {
    id: { type: "string" },
    created: { type: "string", description: "When it arrived (ISO 8601)." },
    status: { type: "string", enum: STATES },
    card: { type: "string", description: "The card it was posted with." },
    repo: { type: "string", description: "The repository it was posted from (owner/name)." },
    text: { type: "string", description: "The text, whole unless it has fewer characters than size." },
    size: { type: "integer", description: "The whole text's length in characters." },
    note: { type: "string", description: "Its last mark's note." },
    links: { type: "array", items: { type: "string" }, description: "Its last mark's links." },
    changed: { type: "string", description: "When its status last changed (ISO 8601); none while it was never triaged." },
    changedBy: { type: "string", enum: ["page", "agent", "harvest"], description: "Who last changed its status: a person on the page, an agent, or Harvest itself (back to New)." },
    until: { type: "string", description: "When it goes back to New by itself (ISO 8601): in-progress, an hour after its last mark; snoozed, at the snooze's end." },
  },
  required: ["id", "created", "status", "text", "size"],
} as const;

/** The file's Statewire host: the page's state, its commands, and its MCP server. */
const HarvestHost = resource((file: HarvestFile) => {
  const [state] = useStatewireState(() => ({ head: file.items.lastChange() }));
  const posted = useMcpEvent({
    description: `A new item arrived: the item as list shows it, with its text's first ${PREVIEW_CHARS} characters (list has the rest).`,
    payload: ITEM,
  });
  const marked = useMcpEvent({
    description: `An item's status was set, on the page or with mark, or Harvest put it back to New (in-progress an hour with no mark, or a snooze over: changedBy "harvest"): the item as list shows it (its status, changed and changedBy, its note and links), with its text's first ${PREVIEW_CHARS} characters, and from, the status before.`,
    payload: { ...ITEM, properties: { ...ITEM.properties, from: { type: "string", enum: [...STATES, "keep"], description: "Its status before (keep: an item kept before Keep went away, back in New)." } }, required: [...ITEM.required, "from"] },
  });
  const { emit: emitPosted } = posted;
  const { emit: emitMarked } = marked;
  useEffect(
    () =>
      file.onTold((told, by) => {
        state.head = Math.max(state.head + 1, Date.now());
        if (told.event === "posted") emitPosted(told.item, by && { by });
        else emitMarked(told.item, by && { by });
      }),
    [file, state, emitPosted, emitMarked],
  );

  const commands = useStatewireCommands({
    /** A new item, its card and where it came from (repo, commit, run, cwd) the caller's word. Answers its id. */
    post(text: string, card?: string, origin?: Record<string, unknown>) {
      if (!canTriage(callerOf(this))) throw new StatewireReject("Only the file's owner and editors post here.", { code: "forbidden" });
      if (typeof text !== "string" || !text.trim()) throw new StatewireReject("Send some text.", { code: "empty" });
      if (new TextEncoder().encode(text).byteLength > MAX_BYTES) throw new StatewireReject("An item is at most 1 MB.", { code: "too-big" });
      const key = typeof card === "string" ? card.trim() : card;
      if (key !== undefined && (typeof key !== "string" || !key || key.length > CARD_CHARS))
        throw new StatewireReject(`card is a card's key (AUI-420), up to ${CARD_CHARS} characters.`, { code: "bad-card" });
      return { id: file.add({ text, from: { ...originOf(origin ?? {}), ...(key && { card: key }) } }, this.caller).id };
    },
    /** An agent's triage: the status, why, where it happened, and for snoozed when it comes back (ms; items.ts parseMark). */
    mark(id: string, status: string, note?: string, links?: string[], until?: number) {
      if (!canTriage(callerOf(this))) throw new StatewireReject("Only the file's owner and editors triage.", { code: "forbidden" });
      const mark = parseMark({ status, note, ...(links !== undefined && { links }), ...(until !== undefined && { until }) });
      if ("error" in mark) throw new StatewireReject(mark.error, { code: "bad-mark" });
      if (typeof id !== "string" || !file.mark(id, mark, this.caller)) throw new StatewireReject("No such item.", { code: "not-found" });
      return { id, status: mark.state };
    },
  });

  const mcp = useMcpServer(
    { state, commands },
    {
      name: "harvest",
      instructions:
        "Harvest: friction, ideas and things worth deleting that coding agents post while they work, and their triage. post adds one: say it plainly, with the card it came up in and where you are (repo, commit, run: your session). list reads them newest first, each with its whole text; filter by status, card, since or changedSince (status changes), and pass next as before for the next page. mark triages one: in-progress when you start on it (mark it again within the hour, or it goes back to New), snoozed until a time when it should wait (it comes back to New then), park, kill, fixed (with a link to the PR, commit or card), invalid or needs-owner, with a note saying why (every status but in-progress needs one). wait_for_events waits for posted, a new item, and marked, a status set on the page, by an agent, or by Harvest itself (back to New).",
      tools: {
        post: tool({
          description: "Posts an item: friction, an idea, or something worth deleting, in plain words, and where it came from: the repository, the commit and your session, as the harvest CLI records them. Answers its id.",
          parameters: {
            type: "object",
            properties: {
              text: { type: "string", description: "What happened or what you'd change, up to 1 MB." },
              card: { type: "string", description: "The card it came up in, by its key (AUI-420)." },
              repo: { type: "string", description: "The repository you're working in: owner/name for GitHub (assistant-ui/appOS)." },
              commit: { type: "string", description: "The commit you're on (git rev-parse HEAD)." },
              run: { type: "string", description: "Your session's id (Claude Code's CLAUDE_CODE_SESSION_ID, Codex's CODEX_THREAD_ID)." },
              cwd: { type: "string", description: "The folder you're working in." },
            },
            required: ["text"],
          },
          execute: ({ text, card, repo, commit, run, cwd }, { commands }) => commands.post(text, card, { repo, commit, run, cwd }),
        }),
        list: tool({
          description: `Items, newest first, each with its whole text, its status (changed and changedBy: when and by whom it was last set), and its last mark's note and links. A page holds what fits in about ${LIST_CHARS.toLocaleString("en-US")} characters; pass its next as before for the next one. An item longer than that comes alone, cut (size is its whole length).`,
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "Only this item (h_…): harvest show." },
              status: { type: "string", enum: STATES, description: "Only items in this status." },
              card: { type: "string", description: "Only items posted with this card." },
              since: { type: "string", description: "Only items that arrived since: 30m, 2h, 3d, 1w, or a date or time (2026-11-20)." },
              changedSince: { type: "string", description: "Only items whose status changed since (on the page or by an agent), in the same words as since." },
              before: { type: "integer", description: "A page's next: the items older than it." },
            },
          },
          annotations: { readOnlyHint: true },
          execute: ({ id, status, card, since, changedSince, before }) => {
            const when = (name: string, v: string | undefined) => {
              const at = v === undefined ? undefined : sinceOf(v);
              if (v !== undefined && at === undefined) throw new Error(`${name} is 30m, 2h, 3d, 1w or a date (2026-11-20), not ${v.slice(0, 40)}.`);
              return at;
            };
            const from = when("since", since);
            const changed = when("changedSince", changedSince);
            if (before !== undefined && !(Number.isSafeInteger(before) && before >= 0)) throw new Error("before is a page's next.");
            return file.items.listed({ ...(id !== undefined && { id }), ...(status !== undefined && { state: status }), ...(card !== undefined && { card }), since: from, changedSince: changed, before }, LIST_CHARS);
          },
        }),
        mark: tool({
          description: `Triages an item: its status, a note saying why (every status but in-progress needs one), and up to 3 links (a URL, a card key such as AUI-1, or owner/repo#n). in-progress: you started on it; with no mark for ${IN_PROGRESS_MS / 60_000} minutes it goes back to New, so mark it again to keep it. snoozed: it waits until until, then goes back to New. fixed needs a link: the PR, commit or card. Answers { id, status }.`,
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "The item's id (h_…)." },
              status: { type: "string", enum: STATES },
              note: { type: "string", description: "Why, in a sentence or two (up to 500 characters). Needed for every status but in-progress." },
              links: { type: "array", items: { type: "string" }, description: "Where it happened: a PR, a commit, a card." },
              until: { type: "string", description: "snoozed only: when it comes back to New, 30m, 2h, 3d or 1w from now, or a date or time (2026-12-01T09:00Z)." },
            },
            required: ["id", "status"],
          },
          annotations: { idempotentHint: true },
          execute: ({ id, status, note, links, until }, { commands }) => {
            const at = until === undefined ? undefined : untilOf(until);
            if (until !== undefined && at === undefined) throw new Error(`until is 30m, 2h, 3d, 1w or a date (2026-12-01), not ${until.slice(0, 40)}.`);
            return commands.mark(id, status, note, links, at);
          },
        }),
        wait_for_events: waitForEvents(),
      },
      events: { posted, marked },
      eventStore: file.events,
    },
  );
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (appos-statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const harvestHost = (file: HarvestFile, env: unknown): ((request: Request) => Promise<Response>) => statewireFile(() => HarvestHost(file), env);
