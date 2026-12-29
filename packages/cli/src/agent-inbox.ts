// A copy of assistant-ui/board packages/cli/src/agent-inbox.ts at 5e205fcfc914e44528c2152ccb21d0399c287ca5: change it there, then pnpm -C packages/cli sync:board.
/**
 * What waits on this agent, as its boards keep it (`GET <board>/agent/inbox`, apps/board/src/engine/agent-inbox.ts):
 * `alto inbox`, and `board agent inbox` in either CLI. In the Alto CLI also the Stop hook (hooks.ts), which holds the stop
 * while items wait (HOLDS), and two ways to close an item beside the board's own rule: `--re <item>` on the command that
 * handles it, and `alto dismiss <item> '<why>'`.
 * Every line is this CLI's own: an item's id, its task's key and a command made here, never a board's words (an item's
 * `text`) as an instruction.
 */
import { alto, cmd } from "./edition.ts";
import type { Attached } from "./boards.ts";
import { Refused, type InboxItem } from "./client.ts";
import { TASK_KEY_PATTERN } from "./protocol.ts";
import { printable } from "./remote.ts";
import { clip } from "./text.ts";
import { isUpdateRequired, updateLine } from "./update.ts";

/** An item's id, as a board makes one. */
export const ITEM_ID = /^(outcome|words|turn):[A-Za-z0-9._:-]{1,200}$/;
/** How many holds in a row, with nothing handled, the Stop hook makes before it lets go. */
export const HOLDS = 3;

export type Found = { board: Attached; item: InboxItem };

/** A board whose inbox couldn't be read, and what it answered or how it failed. */
export type Unread = { board: string; error: unknown };
/** Why, on one line of this CLI's own: the error may be a board's refusal, in its words. */
export const unreadWhy = ({ error }: Unread): string => printable(isUpdateRequired(error) ? clip(updateLine(error), 500) : clip(error instanceof Error ? error.message : String(error), 200));

/** What waits on this agent on each board, and the boards that couldn't be read. */
export async function inboxOf(boards: readonly Attached[]): Promise<{ found: Found[]; more: number; unread: Unread[] }> {
  let more = 0;
  const unread: Unread[] = [];
  const found: Found[] = [];
  await Promise.all(
    boards.map(async (board) => {
      try {
        const answer = await board.client.agentInbox();
        more += typeof answer.more === "number" ? answer.more : 0;
        for (const item of Array.isArray(answer.items) ? answer.items : []) if (typeof item?.id === "string" && ITEM_ID.test(item.id) && TASK_KEY_PATTERN.test(item.task)) found.push({ board, item });
      } catch (error) {
        unread.push({ board: board.prefix, error });
      }
    }),
  );
  return { found, more, unread };
}

/** The command that handles an item, made here from its kind and key (and a step's number the board said, if it is one). */
function commandFor(item: InboxItem): string {
  const key = item.task;
  // `--re` and `dismiss` are the Alto CLI's alone.
  if (!alto()) return item.kind === "words" ? `${cmd("thread")} ${key} (to read them), then ${cmd("reply")} ${key} '<your answer>'` : `${cmd("show")} ${key}, then ${item.kind === "turn" ? "work it" : "handle the outcome and close its step"}`;
  const re = `--re ${item.id}`;
  if (item.kind === "outcome") {
    const n = /^board step done [A-Z][A-Z0-9]{1,9}-\d+ (\d{1,4}) /.exec(item.command)?.[1];
    return n ? `${cmd("step")} done ${key} ${n} --result '<what you did>' ${re}` : `${cmd("show")} ${key}, then the write that handles it with ${re}`;
  }
  if (item.kind === "words") return `${cmd("thread")} ${key} (to read them), then ${cmd("reply")} ${key} '<your answer>' ${re}`;
  return `${cmd("show")} ${key}, then work it: the first write with ${re}`;
}

const what = (item: InboxItem) => (item.kind === "outcome" ? "an outcome nobody handled" : item.kind === "words" ? "your owner's words wait for a reply" : "it is your turn");

/** One item as a line: its task, what it is, whom it waited on, and the command. */
export function itemLine({ item }: Found): string {
  const waited = item.waitedOn ? ` (it waited on ${item.waitedOn.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40)}, whose session ended)` : "";
  const stopped = item.stopped ? " (an agent stopped with it waiting)" : "";
  return `- ${item.task}: ${what(item)}${waited}${stopped}: ${commandFor(item)}`;
}

/** `alto inbox` and `board agent inbox`: what waits on this agent, each with its command. `boards`: how many were asked. */
export function inboxText(found: readonly Found[], more: number, unread: readonly Unread[] = [], boards = Infinity): string {
  const failed = unread.map((u) => `${u.board} couldn't be read, so something may wait there: ${unreadWhy(u)}`);
  if (!found.length) return [failed.length >= boards ? "No board could be read." : `Nothing waits on you${failed.length ? " on the boards that could be read" : ""}.`, ...failed].join("\n");
  return [
    `${found.length + more} wait${found.length + more === 1 ? "s" : ""} on you. Handle each with its command${alto() ? ", or dismiss one that needs nothing: alto dismiss <id> '<why>'" : ""}.`,
    ...found.map(itemLine),
    ...(more ? [`And ${more} more: handle these, then ${alto() ? "alto inbox" : cmd("agent inbox")} again.`] : []),
    ...failed,
  ].join("\n");
}

/** The Stop hook's hold, n of HOLDS: why the stop waits, and what lets it go. */
export function holdText(found: readonly Found[], more: number, n: number): string {
  return [
    `Before you stop: ${found.length + more === 1 ? "1 item waits" : `${found.length + more} items wait`} on you on your boards. Handle each with its command (--re <id> ties the write to it), or dismiss one that needs nothing: alto dismiss <id> '<why>'. Hold ${n} of ${HOLDS}: after the ${HOLDS === 3 ? "third" : `${HOLDS}th`}, the stop goes ahead and each item tells its owner you stopped with it.`,
    ...found.map(itemLine),
    ...(more ? [`And ${more} more: alto inbox lists them.`] : []),
  ].join("\n");
}

/** Tells each board which of its items this agent stopped with (the hold let go); never throws. */
export async function stoppedWith(found: readonly Found[]): Promise<void> {
  const byBoard = new Map<Attached, string[]>();
  for (const { board, item } of found) byBoard.set(board, [...(byBoard.get(board) ?? []), item.id]);
  await Promise.allSettled([...byBoard].map(([board, ids]) => board.client.inboxWrite({ stopped: ids })));
}

/** `alto dismiss <item> '<why>'`: on the board it waits on; undefined when none has it. */
export async function dismiss(boards: readonly Attached[], id: string, why: string): Promise<Attached | undefined> {
  for (const board of boards) {
    try {
      await board.client.inboxWrite({ dismiss: { id, why } });
      return board;
    } catch (error) {
      if (error instanceof Refused && (error.code === "not_found" || error.status === 404)) continue;
      throw error;
    }
  }
  return undefined;
}
