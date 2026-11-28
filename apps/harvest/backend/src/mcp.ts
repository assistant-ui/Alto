// Harvest's MCP server for agents, at the file's address + /mcp, on statewire's MCP host (statewire/mcp):
//
//   claude mcp add --transport http harvest https://appos.assistant-ui.workers.dev/<handle>/<folders>/<name>/mcp
//
// The manifest declares it (appos.mcp) and the platform serves it: the agent signs in to this one file through
// appOS's OAuth (docs/oauth.md), as any MCP client does, the platform checks its token, caps the body and hands the
// request to the LiveWorker's onMcp() with who calls (env.appos.caller()), and this code never sees a token. A call
// acts as the person the agent acts for, with their role here.
//
//   Tools   post { text, card? }                       owner, editor: a new item, as `harvest "<text>" --card` posts one
//           list { status?, card?, since?, changedSince?, before? }
//                                                      anyone on the file: newest first, each text whole; a page holds
//                                                      what fits in LIST_CHARS, and `next` passed as `before` goes on
//           mark { id, status, note?, links? }         owner, editor: triage one, as `harvest mark` (a note unless keep)
//           wait_for_events { names?, cursor? }        statewire's: waits for `posted` or `marked`
//   Events  posted   a new item, through either door (the webhook URL or post): the item as list shows it, with its
//                    text's first PREVIEW_CHARS (list has the rest)
//           marked   a triage, through any door (the page, the webhook URL, mark): the item as list shows it, with
//                    its new status, changed and changedBy ("page" or "agent")
//
// One statewire host serves it (`statewire({ hosts })`): one instance, the file, whose commands post and mark as the
// caller. Its state is empty: the items live in the file's SQLite (items.ts) and the page reads them over REST.
// Events live in memory, so after the LiveWorker restarts an older cursor answers `truncated` (list with `since`
// and `changedSince` covers the gap).
//
// Hooks come from "react", which aui-build (this package's build) and the tests (vitest.config.ts) read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { useEffect } from "react";
import { StatewireReject, statewire, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useMcpEvent, useMcpServer, waitForEvents } from "statewire/mcp";
import { tool } from "toolport";
import { MAX_BYTES, PREVIEW_CHARS, STATES, parseMark, type From, type Items, type Listed, type Mark } from "./items";

/** Who calls, as the platform stamped the request. */
export interface Caller {
  user: string;
  roles: string[];
  /** How an agent's token reaches the file: "mcp", "cli" or "git". None from the page. */
  via?: string;
}

/** The file as the MCP server reads and writes it. Harvest (index.ts) gives it. */
export interface HarvestFile {
  items: Items;
  /** Adds an item, and tells onPosted's listeners when it is new. */
  add(post: { text: string; from: From }): { id: string; added: boolean };
  /** Each new item, through either door; returns the function that stops it. */
  onPosted(listener: (item: Listed) => void): () => void;
  /** An agent's triage (items.ts Items.mark), and tells onMarked's listeners. false when there is no such item. */
  mark(id: string, mark: Omit<Mark, "at">): boolean;
  /** Each triage, through any door; returns the function that stops it. */
  onMarked(listener: (item: Listed) => void): () => void;
}

/** A page of `list` holds whole items while its JSON fits in this, which an agent reads into its context. An item longer than that comes alone and cut (`size` says how long it is). */
export const LIST_CHARS = 80_000;
/** The longest card key a post keeps (the CLI's --card: AUI-420). */
export const CARD_CHARS = 100;
/** Where the file's one statewire instance is served: onMcp's request is passed on to PREFIX/INSTANCE/mcp. */
const PREFIX = "/harvest";
const INSTANCE = "file";

const SINCE = /^(\d+)([mhdw])$/;
const UNIT = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 } as const;

/** `since` as list takes it (the CLI's --since): 30m, 2h, 3d, 1w, or a date or time Date.parse reads. Undefined when it is neither. */
export function sinceOf(when: string, now = Date.now()): number | undefined {
  const rel = SINCE.exec(when.trim());
  if (rel) return now - Number(rel[1]) * UNIT[rel[2] as keyof typeof UNIT];
  const at = Date.parse(when);
  return Number.isNaN(at) ? undefined : at;
}

const canTriage = (caller: Caller) => caller.roles.includes("owner") || caller.roles.includes("editor");
const callerOf = (ctx: StatewireHost.Ctx) => ctx.caller.auth as Caller;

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
    changedBy: { type: "string", enum: ["page", "agent"], description: "Who last changed its status: a person on the page, or an agent." },
  },
  required: ["id", "created", "status", "text", "size"],
} as const;

/** The file's statewire host: its commands, and its MCP server. */
const HarvestHost = resource((file: HarvestFile) => {
  const [state] = useStatewireState(() => ({}));
  const posted = useMcpEvent({
    description: `A new item arrived, posted here or through the file's webhook URL: the item as list shows it, with its text's first ${PREVIEW_CHARS} characters (list has the rest).`,
    payload: ITEM,
  });
  const { emit } = posted;
  useEffect(() => file.onPosted(emit), [file, emit]);
  const marked = useMcpEvent({
    description: `An item's status was set, on the page, through the file's webhook URL or with mark: the item as list shows it (its status, changed and changedBy, its note and links), with its text's first ${PREVIEW_CHARS} characters.`,
    payload: ITEM,
  });
  const { emit: emitMarked } = marked;
  useEffect(() => file.onMarked(emitMarked), [file, emitMarked]);

  const commands = useStatewireCommands({
    /** A new item, its card the caller's word. Answers its id. */
    post(text: string, card?: string) {
      if (!canTriage(callerOf(this))) throw new StatewireReject("Only the file's owner and editors post here.", { code: "forbidden" });
      if (typeof text !== "string" || !text.trim()) throw new StatewireReject("Send some text.", { code: "empty" });
      if (new TextEncoder().encode(text).byteLength > MAX_BYTES) throw new StatewireReject("An item is at most 1 MB.", { code: "too-big" });
      const key = typeof card === "string" ? card.trim() : card;
      if (key !== undefined && (typeof key !== "string" || !key || key.length > CARD_CHARS))
        throw new StatewireReject(`card is a card's key (AUI-420), up to ${CARD_CHARS} characters.`, { code: "bad-card" });
      return { id: file.add({ text, from: key ? { card: key } : {} }).id };
    },
    /** An agent's triage: the status, why, and where it happened (items.ts parseMark). */
    mark(id: string, status: string, note?: string, links?: string[]) {
      if (!canTriage(callerOf(this))) throw new StatewireReject("Only the file's owner and editors triage.", { code: "forbidden" });
      const mark = parseMark({ status, note, ...(links !== undefined && { links }) });
      if ("error" in mark) throw new StatewireReject(mark.error, { code: "bad-mark" });
      if (typeof id !== "string" || !file.mark(id, mark)) throw new StatewireReject("No such item.", { code: "not-found" });
      return { id, status: mark.state };
    },
  });

  const mcp = useMcpServer(
    { state, commands },
    {
      name: "harvest",
      instructions:
        "Harvest: friction, ideas and things worth deleting that coding agents post while they work, and their triage. post adds one: say it plainly, with the card it came up in. list reads them newest first, each with its whole text; filter by status, card, since or changedSince (status changes), and pass next as before for the next page. mark triages one: keep, park, kill, fixed (with a link to the PR, commit or card), invalid or needs-owner, with a note saying why (every status but keep needs one). wait_for_events waits for posted, a new item, and marked, a status set on the page or by an agent.",
      tools: {
        post: tool({
          description: "Posts an item: friction, an idea, or something worth deleting, in plain words. Answers its id.",
          parameters: {
            type: "object",
            properties: {
              text: { type: "string", description: "What happened or what you'd change, up to 1 MB." },
              card: { type: "string", description: "The card it came up in, by its key (AUI-420)." },
            },
            required: ["text"],
          },
          execute: ({ text, card }, { commands }) => commands.post(text, card),
        }),
        list: tool({
          description: `Items, newest first, each with its whole text, its status (changed and changedBy: when and by whom it was last set), and its last mark's note and links. A page holds what fits in about ${LIST_CHARS.toLocaleString("en-US")} characters; pass its next as before for the next one. An item longer than that comes alone, cut (size is its whole length).`,
          parameters: {
            type: "object",
            properties: {
              status: { type: "string", enum: STATES, description: "Only items in this status." },
              card: { type: "string", description: "Only items posted with this card." },
              since: { type: "string", description: "Only items that arrived since: 30m, 2h, 3d, 1w, or a date or time (2026-11-20)." },
              changedSince: { type: "string", description: "Only items whose status changed since (on the page or by an agent), in the same words as since." },
              before: { type: "integer", description: "A page's next: the items older than it." },
            },
          },
          annotations: { readOnlyHint: true },
          execute: ({ status, card, since, changedSince, before }) => {
            const when = (name: string, v: string | undefined) => {
              const at = v === undefined ? undefined : sinceOf(v);
              if (v !== undefined && at === undefined) throw new Error(`${name} is 30m, 2h, 3d, 1w or a date (2026-11-20), not ${v.slice(0, 40)}.`);
              return at;
            };
            const from = when("since", since);
            const changed = when("changedSince", changedSince);
            if (before !== undefined && !(Number.isSafeInteger(before) && before >= 0)) throw new Error("before is a page's next.");
            return file.items.listed({ ...(status !== undefined && { state: status }), ...(card !== undefined && { card }), since: from, changedSince: changed, before }, LIST_CHARS);
          },
        }),
        mark: tool({
          description: "Triages an item: its status, a note saying why (every status but keep needs one), and up to 3 links (a URL, a card key such as AUI-1, or owner/repo#n). fixed needs a link: the PR, commit or card. Answers { id, status }.",
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "The item's id (h_…)." },
              status: { type: "string", enum: STATES },
              note: { type: "string", description: "Why, in a sentence or two (up to 500 characters). Needed for every status but keep." },
              links: { type: "array", items: { type: "string" }, description: "Where it happened: a PR, a commit, a card." },
            },
            required: ["id", "status"],
          },
          annotations: { idempotentHint: true },
          execute: ({ id, status, note, links }, { commands }) => commands.mark(id, status, note, links),
        }),
        wait_for_events: waitForEvents(),
      },
      events: { posted, marked },
    },
  );
  return { state, commands, mcp };
});

/** The part of env.appos the MCP server reads. */
export interface Appos {
  /** Who calls, as the platform verified them; onMcp runs only with one. */
  caller(): Caller | undefined;
  /** The shell origins whose pages reach this file: a browser's request must come from one. */
  origins?: readonly string[];
}

/**
 * The file's MCP server as a fetch handler, for onMcp's request (the file's address + /mcp, or /mcp on the page's
 * or a CLI's backend path). Anyone with a role on the file gets in, as the platform names them.
 */
export function harvestMcp(file: HarvestFile, appos: Appos): (request: Request) => Promise<Response> {
  const handler = statewire({
    hosts: { [PREFIX]: () => HarvestHost(file) },
    authorize: (): Caller => {
      const caller = appos.caller();
      if (!caller?.user) throw Response.json({ error: "signed-out", message: "Sign in through appOS." }, { status: 401 });
      return { user: caller.user, roles: caller.roles, ...(caller.via && { via: caller.via }) };
    },
    allowedOrigins: (origin) => appos.origins === undefined || appos.origins.includes(origin),
  });
  return (request) => {
    const url = new URL(request.url);
    return handler(new Request(new URL(`${PREFIX}/${INSTANCE}/mcp${url.search}`, url), request));
  };
}
