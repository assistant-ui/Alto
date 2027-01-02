// Harvest's Statewire host: its MCP server for agents, at the file's address + /mcp, on statewire's MCP host
// (statewire/mcp), and its state for the page at /sw:
//
//   claude mcp add --transport http harvest https://appos.assistant-ui.workers.dev/<handle>/<folders>/<name>/mcp
//
// The manifest declares it (alto.mcp) and the platform serves it: the agent signs in to this one file through
// Alto's OAuth, as any MCP client does, the platform checks its token, caps the body and hands the
// request to the LiveWorker's onMcp() with who calls, and this code never sees a token. A call acts as the person
// the agent acts for, with their role here.
//
//   Tools   post { text, card?, repo?, commit?, run?, cwd?, source?, key?, facts? }
//                                                      owner, editor: a new item, as `harvest "<text>" --card` posts one,
//                                                      with where it came from as the caller says (the CLI finds it);
//                                                      with a key (an error or perf case's), the item of that source and
//                                                      key is updated in place instead, if there is one (`upsert`)
//           list { id?, status?, source?, key?, card?, since?, changedSince?, before? }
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
//                     moves with every change, and the page reads again over REST when it does
//
// One statewire host serves both (@alto-os/sdk/statewire's statewireFile, as the baseline app's): one instance, the file,
// whose commands post and mark as the caller. The items live in the file's SQLite.
// Events live there too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts or
// upgrades. A post or a mark names its caller (`by`), so the MCP session that made it doesn't hear it back.
// A change made while this server isn't built (it is built on the file's first request to /sw or /mcp, and a restart
// or an upgrade starts the file without it), a migration's too, goes into the file's SQLite as the server keeps its
// events, and the server has it once it starts (fileEvents).
//
// Hooks come from "react", which this package's build and `pnpm app:stub` read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { useEffect } from "react";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { elsewhere } from "../../../shared/mcp";
import { NOTE_CHARS } from "../../shared/limits.ts";
import type { Items } from "./items";
import { IN_PROGRESS_MS, MAX_BYTES, MAX_TEXT_BYTES, PREVIEW_CHARS, SEVERITIES, SOURCES, STATES, isKey, isSource, cutShort, originOf, parseFacts, parseMark, type Facts, type From, type Mark, type Source } from "./model";
import { notSaved } from "../../../shared/whole-commands";

/** The file as the MCP server reads and writes it. Harvest gives it. */
export interface HarvestFile {
  items: Items;
  /** The file's events, `posted` and `marked` (@alto-os/sdk/statewire's fileEvents): every change through any door raises one. */
  events: FileEvents;
  /**
   * Adds an item and raises `posted` with `by`; with a key, updates the item of that source and key instead, if there
   * is one. `mark`: the status a new one starts in (a known case's park), set before anyone hears of it. Answers its id,
   * and whether it is new.
   */
  add(post: { text: string; from: From; source?: Source; key?: string; facts?: Facts; mark?: Omit<Mark, "at"> }, by: StatewireHost.Caller): { id: string; created: boolean };
  /** An agent's triage (Items.mark), and raises `marked`, with `by`. false when there is no such item. */
  mark(id: string, mark: Omit<Mark, "at">, by: StatewireHost.Caller): boolean;
  /** Each change, through any door: a new item, a status change, a return to New. Returns the function that stops it. */
  onChange(listener: () => void): () => void;
}

/** A page of `list` holds whole items while its JSON fits in this, which an agent reads into its context. An item longer than that comes alone and cut (`size` says how long it is). */
const LIST_CHARS = 80_000;
/** The longest card key a post keeps (the CLI's --card: AUI-420). */
const CARD_CHARS = 100;

const SINCE = /^(\d+)([mhdw])$/;
/** A date, or a time with Z or an offset: Date.parse reads a time with neither as UTC here. */
const WHEN = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/i;
const UNIT = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 } as const;

/** `since` as list takes it (the CLI's --since): 30m, 2h, 3d, 1w, a date (2026-12-01, from midnight UTC) or a time with Z or an offset. Undefined for any other text. */
function sinceOf(when: string): number | undefined {
  const now = Date.now();
  const rel = SINCE.exec(when.trim());
  if (rel) return now - Number(rel[1]) * UNIT[rel[2] as keyof typeof UNIT];
  const at = Date.parse(when);
  return Number.isNaN(at) || !WHEN.test(when.trim()) || !realDate(when) ? undefined : at;
}

/** A date as written is a real one: Date.parse moves 2027-02-29 to March 1 and 2027-04-31 to May 1, which is refused. */
function realDate(when: string): boolean {
  const d = /^\s*(\d{4})-(\d{2})-(\d{2})/.exec(when);
  if (!d) return true;
  const [y, m, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const t = new Date(Date.UTC(y, m - 1, day));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
}

/** An until as mark and post's mark take it: text through untilOf, a number as is; one it can't read is refused, never dropped. */
function untilArg(until: unknown): { at?: number } | { error: string } {
  if (until === undefined || typeof until === "number") return { at: until };
  const at = typeof until === "string" ? untilOf(until) : undefined;
  return at === undefined ? { error: `until is 30m, 2h, 3d, 1w, a date (2026-12-01) or a time with Z or an offset (2026-12-01T09:00Z), not ${String(until).slice(0, 40)}.` } : { at };
}

/** `until` as mark takes it (the CLI's --until): 30m, 2h, 3d, 1w from now, or a date or time as sinceOf reads one. */
function untilOf(when: string): number | undefined {
  const now = Date.now();
  const rel = SINCE.exec(when.trim());
  return rel ? now + Number(rel[1]) * UNIT[rel[2] as keyof typeof UNIT] : sinceOf(when);
}


/** An item as list answers it and `posted` carries it (Listed). */
const ITEM = {
  type: "object",
  properties: {
    id: { type: "string" },
    created: { type: "string", description: "When it arrived (ISO 8601)." },
    status: { type: "string", enum: STATES },
    source: { type: "string", enum: SOURCES, description: "Where it came from: review (a review's finding, and older items with no source), error (an error case) or perf (a slow-frame group)." },
    key: { type: "string", description: "An error or perf item's case (ER-12, PF-3): one item per source and key." },
    facts: { type: "object", description: "An error or perf item's case: severity, count, firstSeen, lastSeen, route, app, show (the command that shows it whole), p95 (ms)." },
    cameBack: { type: "object", description: "How often it came back (put back in New from fixed, park, kill or invalid), and when last (ISO 8601).", properties: { times: { type: "integer" }, last: { type: "string" } } },
    card: { type: "string", description: "The card it was posted with." },
    repo: { type: "string", description: "The repository it was posted from (owner/name)." },
    text: { type: "string", description: "The text, whole unless it has fewer characters than size." },
    size: { type: "integer", description: "The whole text's length in characters." },
    rest: { type: "integer", description: "Only where list cut the text: where the rest of it starts, to pass as from." },
    note: { type: "string", description: "Its last mark's note." },
    links: { type: "array", items: { type: "string" }, description: "Its last mark's links." },
    updated: { type: "string", description: "When it was last posted again (ISO 8601)." },
    changed: { type: "string", description: "When its status last changed (ISO 8601); none while it was never triaged." },
    changedBy: { type: "string", enum: ["page", "agent", "harvest"], description: "Who last changed its status: a person on the page, an agent, or Harvest itself (back to New)." },
    until: { type: "string", description: "When it goes back to New by itself (ISO 8601): in-progress, an hour after its last mark; snoozed, at the snooze's end; park, at its end when it has one." },
  },
  required: ["id", "created", "status", "text", "size"],
} as const;
const ITS_MARK = "A new item's status goes inside mark: { status, note, links, until }.";

/** `work`, a change, with a refusal for want of room in words. */
function said<T>(work: () => T): T {
  try {
    return work();
  } catch (e) {
    throw notSaved(e) ?? e;
  }
}

/** The file's Statewire host: the page's state, its commands, and its MCP server. */
const HarvestHost = resource((file: HarvestFile) => {
  const [state] = useStatewireState(() => ({ head: file.items.lastChange() }));
  const posted = useMcpEvent({
    description: `A new item arrived: the item as list shows it, with its text's first ${PREVIEW_CHARS} characters (list has the rest).`,
    payload: ITEM,
  });
  const marked = useMcpEvent({
    description: `An item's status was set, on the page or with mark, or Harvest put it back to New (in-progress an hour with no mark, or a snooze or park that ended: changedBy "harvest"): the item as list shows it (its status, changed and changedBy, its note and links), with its text's first ${PREVIEW_CHARS} characters, and from, the status before.`,
    payload: { ...ITEM, properties: { ...ITEM.properties, from: { type: "string", enum: [...STATES, "keep"], description: "Its status before (keep: an item kept before Keep went away, back in New)." } }, required: [...ITEM.required, "from"] },
  });
  const { emit: emitPosted } = posted;
  const { emit: emitMarked } = marked;
  useEffect(() => file.events.attach({ posted: emitPosted, marked: emitMarked }), [file, emitPosted, emitMarked]);
  useEffect(() => file.onChange(() => void (state.head = Math.max(state.head + 1, Date.now()))), [file, state]);

  const commands = useStatewireCommands({
    /** A new item, its card and where it came from (repo, commit, run, cwd) the caller's word; with a source's key, that item updated if it is there. Answers its id, and created; and in `note` what was cut short. */
    post(text: string, card?: string, origin?: Record<string, unknown>, kind?: { source?: unknown; key?: unknown; facts?: unknown; mark?: unknown }) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors post here.", { code: "forbidden" });
      if (typeof text !== "string" || !text.trim()) throw new StatewireReject("Send some text.", { code: "empty" });
      if (new TextEncoder().encode(text).byteLength > MAX_BYTES) throw new StatewireReject("An item is at most 1 MB.", { code: "too-big" });
      if (file.items.full()) throw new StatewireReject(`This Harvest is full: it keeps up to ${MAX_TEXT_BYTES / MAX_BYTES} MB of items.`, { code: "full" });
      // SQLite's text ends at a NUL, so an item would read back cut there: refused whole instead.
      if (text.includes("\0")) throw new StatewireReject("An item is text: it has a NUL character (a -z log?), which Harvest can't keep. Send it with newlines instead.", { code: "nul" });
      const key = typeof card === "string" ? card.trim() : card;
      if (key !== undefined && (typeof key !== "string" || !key || key.length > CARD_CHARS))
        throw new StatewireReject(`card is a card's key (AUI-420), up to ${CARD_CHARS} characters.`, { code: "bad-card" });
      const source = kind?.source ?? "review";
      if (!isSource(source)) throw new StatewireReject(`source is one of ${SOURCES.join(", ")}.`, { code: "bad-source" });
      if (kind?.key !== undefined && !isKey(kind.key)) throw new StatewireReject("key is a case's key (ER-12), up to 100 letters, digits, dots, colons, dashes or underscores.", { code: "bad-key" });
      const facts = parseFacts(kind?.facts);
      if ("error" in facts) throw new StatewireReject(facts.error, { code: "bad-facts" });
      const caseKey = kind?.key as string | undefined;
      let start: Omit<Mark, "at"> | undefined;
      if (kind?.mark !== undefined) {
        const m = kind.mark as Record<string, unknown> | null;
        const until = untilArg(m?.until);
        const parsed = !m || typeof m !== "object" ? { error: "mark is { status, note?, links?, until? }." } : "error" in until ? until : parseMark({ ...m, until: until.at });
        if ("error" in parsed) throw new StatewireReject(`mark: ${parsed.error}`, { code: "bad-mark" });
        start = parsed;
      }
      const note = cutShort(kind?.facts, origin ?? {});
      const added = said(() => file.add({ text, from: { ...originOf(origin ?? {}), ...(key && { card: key }) }, source, ...(caseKey && { key: caseKey }), ...(Object.keys(facts).length && { facts }), ...(start && { mark: start }) }, this.caller));
      return { ...added, ...(note && { note }) };
    },
    /** An agent's triage: the status, why, where it happened, and for snoozed when it comes back (ms; parseMark). */
    mark(id: string, status: string, note?: string, links?: string[], until?: number) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors triage.", { code: "forbidden" });
      const mark = parseMark({ status, note, ...(links !== undefined && { links }), ...(until !== undefined && { until }) });
      if ("error" in mark) throw new StatewireReject(mark.error, { code: "bad-mark" });
      if (typeof id !== "string" || !said(() => file.mark(id, mark, this.caller))) throw new StatewireReject("No such item.", { code: "not-found" });
      return { id, status: mark.state };
    },
  });

  const mcp = useMcpServer({
    name: "harvest",
    instructions:
      "Harvest: friction, ideas and things worth deleting that coding agents post while they work, review findings, and error cases and slow-frame groups, and their triage. Each item has a source: review (a finding, and older items with no source), error or perf. post adds one: say it plainly, with the card it came up in and where you are (repo, commit, run: your session); an error or perf case is posted with its source, its key (ER-12) and its facts, and posting that key again updates its item in place. list reads them newest first, each with its whole text; filter by status, source, key, card, since or changedSince (status changes), and pass next as before for the next page. mark triages one: in-progress when you start on it (mark it again within the hour, or it goes back to New), snoozed until a time when it should wait (it comes back to New then), park (optionally until a time, when it comes back), kill, fixed (with a link to the PR, commit or card), invalid or needs-owner, with a note saying why (every status but in-progress needs one). wait_for_events waits for posted, a new item, and marked, a status set on the page, by an agent, or by Harvest itself (back to New).",
    tools: {
      post: elsewhere({ id: "post adds an item. mark triages one that is here, by its id.", status: ITS_MARK, note: ITS_MARK, links: ITS_MARK, until: ITS_MARK }, tool({
        description: "Posts an item: friction, an idea, or something worth deleting, in plain words, and where it came from: the repository, the commit and your session, as the harvest CLI records them. An error case or slow-frame group comes with its source, key and facts: a key already there updates that item's text and facts, never a second item, and leaves its status as it is. Answers its id, and created (false: an update); `note` says what was too long and cut short.",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string", description: "What happened or what you'd change, up to 1 MB as sent (in JSON, a quote, backslash or newline takes two bytes); no NUL characters." },
            card: { type: "string", description: "The card it came up in, by its key (AUI-420)." },
            repo: { type: "string", description: "The repository you're working in: owner/name for GitHub (assistant-ui/alto)." },
            commit: { type: "string", description: "The commit you're on (git rev-parse HEAD)." },
            run: { type: "string", description: "Your session's id (Claude Code's CLAUDE_CODE_SESSION_ID, Codex's CODEX_THREAD_ID)." },
            cwd: { type: "string", description: "The folder you're working in." },
            source: { type: "string", enum: SOURCES, description: "review (the default), error or perf." },
            key: { type: "string", description: "The case it is (ER-12, PF-3): one item per source and key." },
            facts: {
              type: "object",
              description: "The case's facts, shown beside the text and updated with each post of its key.",
              properties: {
                severity: { type: "string", enum: SEVERITIES },
                count: { type: "integer" },
                firstSeen: { type: "string" },
                lastSeen: { type: "string" },
                route: { type: "string" },
                app: { type: "string" },
                show: { type: "string", description: "The command that shows the case whole (nomos errors show ER-12)." },
                p95: { type: "integer", description: "A slow-frame group's 95th percentile, ms." },
              },
              additionalProperties: false,
            },
            mark: {
              type: "object",
              description: "The status a new item starts in, as mark takes it (a known error case's park, with its note and until): set before anyone hears of it. Left out of an update.",
              properties: { status: { type: "string", enum: STATES }, note: { type: "string" }, links: { type: "array", items: { type: "string" } }, until: { type: "string" } },
              required: ["status"],
              additionalProperties: false,
            },
          },
          required: ["text"],
          additionalProperties: false,
        },
        execute: ({ text, card, repo, commit, run, cwd, source, key, facts, mark }, { caller }) => commands.as(caller).post(text, card, { repo, commit, run, cwd }, { source, key, facts, mark }),
      })),
      list: tool({
        description: `Items, newest first, each with its whole text, its status (changed and changedBy: when and by whom it was last set), and its last mark's note and links. A page holds what fits in about ${LIST_CHARS.toLocaleString("en-US")} characters; pass its next as before for the next one. An item longer than that comes alone, cut (size is its whole length): list it again by id, with its rest as from, for the rest.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "string", description: "Only this item (h_…): harvest show. It comes with its history: every post, update, mark and return to New." },
            from: { type: "integer", description: "With id: the item's text from here on, to read the rest of an item that came cut: the rest it came with." },
            status: { type: "string", enum: STATES, description: "Only items in this status." },
            source: { type: "string", enum: SOURCES, description: "Only items of this source (review includes older items with no source)." },
            key: { type: "string", description: "Only the item of this case (ER-12)." },
            card: { type: "string", description: "Only items posted with this card." },
            since: { type: "string", description: "Only items that arrived since: 30m, 2h, 3d, 1w, a date (2026-11-20, from midnight UTC) or a time with Z or an offset (2026-11-20T09:00Z)." },
            changedSince: { type: "string", description: "Only items whose status changed since (on the page or by an agent), in the same words as since." },
            before: { type: "integer", description: "A page's next: the items older than it." },
          },
          additionalProperties: true,
        },
        annotations: { readOnlyHint: true },
        execute: ({ id, from: start, status, source, key, card, since, changedSince, before }) => {
          const when = (name: string, v: string | undefined) => {
            const at = v === undefined ? undefined : sinceOf(v);
            if (v !== undefined && at === undefined) throw new Error(`${name} is 30m, 2h, 3d, 1w, a date (2026-11-20) or a time with Z or an offset (2026-11-20T09:00Z), not ${v.slice(0, 40)}.`);
            return at;
          };
          const from = when("since", since);
          const changed = when("changedSince", changedSince);
          if (before !== undefined && !(Number.isSafeInteger(before) && before >= 0)) throw new Error("before is a page's next.");
          if (start !== undefined && (id === undefined || !(Number.isSafeInteger(start) && start >= 0))) throw new Error("from is a character offset, with id.");
          const page = file.items.listed({ ...(id !== undefined && { id }), ...(start !== undefined && { from: start }), ...(status !== undefined && { state: status }), ...(source !== undefined && { source }), ...(key !== undefined && { key }), ...(card !== undefined && { card }), since: from, changedSince: changed, before }, LIST_CHARS);
          // One item by its id comes with its history (harvest show), when its text started at the top.
          const [one] = page.items;
          if (id === undefined || !one || start) return page;
          const history = (file.items.get(id)?.history ?? []).map((s) => ({ ...s, at: new Date(s.at).toISOString() }));
          return { ...page, items: [{ ...one, history }] };
        },
      }),
      mark: tool({
        description: `Triages an item: its status, a note saying why (every status but in-progress needs one), and up to 3 links (a URL, a card key such as AUI-1, or owner/repo#n). in-progress: you started on it; with no mark for ${IN_PROGRESS_MS / 60_000} minutes it goes back to New, so mark it again to keep it. snoozed: it waits until until, then goes back to New. park may take until too (a known error case's expiry): it comes back to New then. fixed needs a link: the PR, commit or card. Answers { id, status }.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "string", description: "The item's id (h_…)." },
            status: { type: "string", enum: STATES },
            note: { type: "string", description: `Why, in a sentence or two (up to ${NOTE_CHARS} characters). Needed for every status but in-progress.` },
            links: { type: "array", items: { type: "string" }, description: "Where it happened: a PR, a commit, a card." },
            until: { type: "string", description: "snoozed (needed) and park (optional) only: when it comes back to New, 30m, 2h, 3d or 1w from now, a date (2026-12-01, at midnight UTC) or a time with Z or an offset (2026-12-01T09:00Z)." },
          },
          required: ["id", "status"],
          additionalProperties: false,
        },
        annotations: { idempotentHint: true },
        execute: ({ id, status, note, links, until }, { caller }) => {
          const at = untilArg(until);
          if ("error" in at) throw new Error(at.error);
          return commands.as(caller).mark(id, status, note, links, at.at);
        },
      }),
    },
    events: { posted, marked },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const harvestHost = (file: HarvestFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => HarvestHost(file), env, sql);
