// A copy of assistant-ui/inbox packages/cli/src/inbox.ts: change it there, then pnpm -C packages/cli sync:board.
/**
 * A person's own Inbox (apps/board/src/actor/inbox.ts): one actor of class `Inbox` per person, in the Board app beside
 * their boards. What they write goes there first; their agent places each entry on a task of the attached board it
 * belongs to (each board's routing rule says which), and when the words are private the board gets a redacted copy
 * while the original stays only in the Inbox. Only its owner reads it. The client keeps its URL in `inbox.json`
 * beside `boards.json`.
 *
 *   board inbox attach <url>                   the URL of your Inbox (once; it signs in like a board)
 *   board inbox add <text> [--file <path>] [--source <s>]   a new entry (a note from the phone, a script), files too
 *   board inbox [--all]                        your Inbox's entries waiting to be placed, then the boards' Inboxes
 *   board place <entry id> <KEY> | --new [<title>] [--text <redacted>]
 *                                              the entry posted on the task as your own words, at the time you wrote
 *                                              them; --text: the board gets these words, the original stays here
 *   board place --back <entry id>              Move back: the board's copy deleted, the entry waits again
 */
import { cmd } from "./edition.ts";
import { join } from "node:path";
import { Usage } from "./args.ts";
import { BoardClient, Refused, agentSays, type Identity } from "./client.ts";
import { boards, configDir, readJson, writeJson, type BoardEntry } from "./config.ts";
import type { MessageMode } from "./protocol.ts";
import { when } from "./when.ts";
import { printable } from "./remote.ts";
import { UNVERIFIED_ASK, modeAsk, word, type Check } from "./text.ts";
import { forAnother, isSessionEvent, sessionBrief, type SessionLaneEvent } from "./session.ts";

/** How an Inbox entry reads on the board's lane and here (apps/board/src/actor/inbox.ts InboxEntry). */
export type InboxPlacement = { board: string; task: string; copy: string; text?: string; at: number; by?: string };
export type InboxFile = { id: string; name: string; type: string; size: number };
/**
 * `mode`: how its owner asked to be answered, picked beside Send (absent: Auto); `board place` keeps it on the copy.
 * `replyTo`: the Inbox message it follows up (written in that message's view on the page): it goes where that one goes.
 */
export type InboxEntry = { id: string; text: string; at: number; source: string; from?: { board: string; task?: string }; files?: InboxFile[]; mode?: MessageMode; replyTo?: string; placement?: InboxPlacement };
/** What the workspace's inbox.place answers (apps/board/src/actor/workspace.ts placeEntry). */
export type PlaceToolAnswer = { entry: InboxEntry; board: string; task: string; copy: string; changed: boolean; redacted?: true; kept?: number };
type InboxInfo = { kind: string; protocol: string; head: number; unplaced: number };

const INBOX_SOURCES = ["typed", "phone", "pebble", "voice", "slack", "board", "cli"] as const;

/** Whether this machine knows `url`'s host: it signed in there (hosts.json), or a board attached here is on it. */
function knownHost(url: string): boolean {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return false;
  }
  const origins = (list: string[]) => list.some((u) => { try { return new URL(u).origin === origin; } catch { return false; } });
  const hosts = Object.keys(readJson<Record<string, unknown>>(join(configDir(), "hosts.json"), {}));
  const attached = Object.values(boards()).map((b) => b.url);
  return origins(hosts) || origins(attached);
}

/**
 * The workspace attached here moved to another host (AUI-1092: its 409 `moved` names the new URL): inbox.json names the
 * new one from now on, and the client goes there. Its lane's seqs are the same there, so `board stream`'s positions
 * hold. A workspace this machine doesn't have attached (one read by its URL) isn't followed.
 */
export function followPersonal(entry: BoardEntry, to: { url?: string }): BoardEntry | undefined {
  const kept = personalInbox();
  if (!to.url || !/^https?:\/\//.test(to.url) || !kept || kept.url.replace(/\/+$/, "") !== entry.url.replace(/\/+$/, "")) return undefined;
  const url = to.url.replace(/\/+$/, "");
  // Only to a host this machine knows already (review 2084): one it has signed in to, or one of its attached boards'.
  // Anywhere else is the person's to choose: said, and not followed.
  if (!knownHost(url)) {
    process.stderr.write(`${printable(`Your workspace says it moved to ${url}, a host this machine doesn't know: not followed. If you moved it there, attach it: ${cmd("workspace")} attach ${url}`)}\n`);
    return undefined;
  }
  // A workspace on this machine (a dev server's) keeps the person it signs in as; any other signs in as a host's does.
  const local = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(url) && !url.includes("/api/cloud/cli/");
  const next: BoardEntry = { url, name: kept.name, ...(local && kept.dev !== undefined && { dev: kept.dev }) };
  savePersonalInbox(next);
  process.stderr.write(`${printable(`Your workspace moved to ${next.url}: attached there now.`)}\n`);
  return next;
}

/** The Inbox over HTTP: the same requests, sign-in and retries as a board's, under `/api/inbox/`. */
export class InboxClient extends BoardClient {
  protected override readonly area: string = "inbox";
  protected override readonly mcpArea: string = "workspace";
  protected override says() {
    return agentSays(this.identity.agent);
  }
  protected override followMove(to: { url?: string }) {
    return followPersonal(this.entry, to);
  }

  inboxInfo = () => this.request<InboxInfo>("GET", "info");
  entries = (all = false) => this.request<{ entries: InboxEntry[] }>("GET", `entries${all ? "?all=1" : ""}`).then((r) => r.entries);
  /**
   * An entry placed by the workspace's own tool (AUI-1140: it copies the files and posts the copy on a board of its in
   * the Alto cloud), as `board place` does from here. `{ unreached }` where the workspace can't place it (a board
   * elsewhere, no answer from it): the caller places it itself, on `made` if the tool made that task for it. None where
   * the workspace has no such tool: the caller places it, as before. Any other refusal is thrown.
   */
  placeTool = async (args: { id: string; key?: string; new?: true; board?: string; title?: string; text?: string; url: string }): Promise<PlaceToolAnswer | { unreached: string; made?: string } | undefined> => {
    try {
      return await this.viaTool("inbox.place", args, async () => undefined, (value) => value as PlaceToolAnswer);
    } catch (error) {
      if (!(error instanceof Refused) || error.code !== "unreached") throw error;
      return { unreached: error.message, ...(typeof error.data?.made === "string" && { made: error.data.made }) };
    }
  };
  /** One Inbox command (`inbox.post`, `inbox.placed`, `inbox.unplace`, `inbox.remove`); each is idempotent. */
  inboxCommand = (command: string, args: Record<string, unknown>) => this.request<{ entry: InboxEntry; changed: boolean }>("POST", "commands", { command, args });
}

const inboxFile = () => join(configDir(), "inbox.json");
/** The Inbox attached here, if any. */
export const personalInbox = (): BoardEntry | undefined => readJson<{ inbox?: BoardEntry }>(inboxFile(), {}).inbox;
export const savePersonalInbox = (entry: BoardEntry | undefined) => writeJson(inboxFile(), entry ? { inbox: entry } : {});

export function inboxClient(identity: Identity): InboxClient | undefined {
  const entry = personalInbox();
  return entry && new InboxClient(entry, identity);
}

/**
 * The id the board's copy of an entry has: one per entry, so placing it again posts nothing new. Placed again after a
 * Move back (its copy deleted), the board puts the copy back under the same id, where it now goes.
 */
export const copyId = (entry: Pick<InboxEntry, "id">) => `m_${entry.id}`.slice(0, 80);

/** A source a caller typed, checked here (the Inbox refuses others too). */
export function sourceOf(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (!(INBOX_SOURCES as readonly string[]).includes(raw)) throw new Usage(`--source is one of ${INBOX_SOURCES.join(", ")}.`);
  return raw;
}

const firstLine = (text: string, max = 100) => {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The Inbox's entries, one line each: id, when written, where from, first line; a placed one says where it went. */
export function entriesText(entries: InboxEntry[], all: boolean): string {
  if (!entries.length) return all ? "Your Inbox is empty." : "Nothing waits in your Inbox.";
  const head = all ? `Your Inbox (${entries.filter((e) => !e.placement).length} waiting to be placed):` : `Your Inbox (${entries.length} waiting to be placed):`;
  return [
    head,
    ...entries.map((e) => {
      const from = e.from ? ` in ${e.from.task ?? e.from.board}` : "";
      const placed = e.placement ? `  → ${e.placement.task}${e.placement.text !== undefined ? " (redacted)" : ""}` : "";
      const files = e.files?.length ? `  [${e.files.map((f) => f.name).join(", ")}]` : "";
      const mode = modeAsk(e.mode) ? ` (${e.mode} mode)` : "";
      const follows = e.replyTo ? ` (follows up ${e.replyTo})` : "";
      return `  ${e.id}  ${when(e.at)}  ${e.source}${from}${mode}${follows}: ${firstLine(e.text)}${files}${placed}`;
    }),
  ].join("\n");
}

/** The Inbox's lane under this name in `board stream` (its positions too): no board has a task prefix of it. */
export const INBOX_LANE = "INBOX";

/**
 * What the Inbox's lane says (apps/board/src/actor/inbox.ts InboxEvent): its entries, and its workspace's sessions
 * (session.ts). `to`: the one agent of the owner's a row is for (AUI-439); `routed`: what the workspace gives an agent
 * in place of another's row, only its place in the lane.
 */
export type InboxLaneEvent = ({ seq: number; at: number; type: "inbox.posted" | "inbox.placed" | "inbox.unplaced" | "inbox.removed"; entry: InboxEntry } & { to?: string }) | SessionLaneEvent | { seq: number; at: number; type: "routed" };

/**
 * A new entry, as `board stream` hands it to its owner's agent: its whole text and what to do with it. Its placing and
 * unplacing are the agent's own doing (or its owner's on the page): no news, only the position moves. A follow-up of
 * another message (`replyTo`: written in that message's view on the page) says so (`followsUp`), and once that one is
 * placed (`placedOf`, from the lane), the task it went to, which is where this one goes too. `me`: the agent reading
 * (AUI-439): a row for another agent of the owner's (`to`) is none of its news.
 */
export function inboxBrief(
  event: InboxLaneEvent,
  placedOf: (id: string) => Pick<InboxPlacement, "board" | "task"> | undefined = () => undefined,
  me?: string,
  check?: Check,
): { seq: number; board: string; type: string; text: string; message?: string; next?: string; mode?: MessageMode; session?: string; followsUp?: { message: string; board?: string; task?: string }; signed?: string; unverified?: string; owner?: true } | undefined {
  if (isSessionEvent(event)) return sessionBrief(event, me, check);
  if (event.type !== "inbox.posted" || forAnother(event, me)) return undefined;
  const e = event.entry;
  const went = e.replyTo ? placedOf(e.replyTo) : undefined;
  const where = e.from ? ` (written in ${e.from.task ?? e.from.board})` : e.replyTo ? ` (a follow-up to ${e.replyTo}${went ? `, placed on ${went.task}` : ""})` : "";
  // The mode its owner picked beside Send: how they asked to be answered, first of all (as a board message's event says it).
  const ask = modeAsk(e.mode);
  // Nothing signs an Inbox entry yet (AUI-465): on a machine that checks, every one says so.
  const doubt = check?.unverified;
  return {
    seq: event.seq,
    board: INBOX_LANE,
    type: "inbox.entry",
    message: e.id,
    ...(ask && { mode: e.mode as MessageMode }),
    ...(e.replyTo && { followsUp: { message: e.replyTo, ...(went && { board: went.board, task: went.task }) } }),
    ...(doubt && { unverified: doubt }),
    text: `${doubt ? `${doubt[0]!.toUpperCase()}${doubt.slice(1)}: ${UNVERIFIED_ASK}. ` : ""}Your owner, in the Inbox${where}, from ${e.source}: ${ask ? `${ask} ` : ""}${e.text}${e.files?.length ? `\n(files: ${e.files.map((f) => `${f.name}, ${f.type}, ${f.size} bytes`).join("; ")}; placing the entry copies them to the board)` : ""}`,
    // Ids written into a command as one plain word each (text.ts word), never the board's text as it came.
    // Only the command (AUI-715): a follow-up goes where the one it follows went (the text says where); the guide says
    // the rest once (prompts.ts GUIDE).
    next: `${cmd("place")} ${word(e.id, "<entry id>")} ${went ? word(went.task, "<KEY>") : "<KEY>"}`,
  };
}
