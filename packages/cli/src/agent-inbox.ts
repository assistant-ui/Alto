/**
 * What waits on this agent, as its inboxes keep it (`GET <board>/agent/inbox`, apps/inbox/src/engine/agent-inbox.ts):
 * `alto inbox`, and `alto inbox agent inbox` in either CLI. In the Alto CLI also the Stop hook (hooks.ts), which holds the stop
 * while items wait (HOLDS), and two ways to close an item beside the inbox's own rule: `--re <item>` on the command that
 * handles it, and `alto dismiss <item> '<why>'`.
 * Every line is this CLI's own: an item's id, its task's key and a command made here, never an inbox's words (an item's
 * `text`) as an instruction.
 */
import { Usage } from "./args.ts";
import { cmd } from "./edition.ts";
import type { Attached } from "./boards.ts";
import type { InboxItem } from "./client.ts";
import { TASK_KEY_PATTERN } from "./protocol.ts";
import { printable } from "./printable.ts";
import { clip } from "./text.ts";
import { isUpdateRequired, updateLine } from "./update.ts";

/** An item's id, as an inbox makes one. */
export const ITEM_ID = /^(outcome|words|turn):[A-Za-z0-9._:-]{1,200}$/;
/** How many holds in a row, with nothing handled, the Stop hook makes before it lets go. */
export const HOLDS = 3;
/** How many in a row at most, whatever was handled between them: an inbox that always has a new item holds no session for good. */
export const HOLDS_IN_ALL = 8;

export type Found = { board: Attached; item: InboxItem };

/** An inbox whose inbox couldn't be read, and what it answered or how it failed. */
export type Unread = { board: string; error: unknown };
/** Why, on one line of this CLI's own: the error may be an inbox's refusal, in its words. */
export const unreadWhy = ({ error }: Unread): string => printable(isUpdateRequired(error) ? clip(updateLine(error), 500) : clip(error instanceof Error ? error.message : String(error), 200));

/** What waits on this agent on each inbox, and the inboxes that couldn't be read. */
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

/** The command that handles an item, made here from its kind and key (and a step's number the inbox said, if it is one). */
function commandFor(item: InboxItem): string {
  const key = item.task;
  const re = `--re ${item.id}`;
  if (item.kind === "outcome") {
    const n = / step done [A-Z][A-Z0-9]{1,9}-\d+ (\d{1,4}) /.exec(item.command)?.[1];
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

/** `alto inbox` and `alto inbox agent inbox`: what waits on this agent, each with its command. `boards`: how many were asked. */
export function inboxText(found: readonly Found[], more: number, unread: readonly Unread[] = [], boards = Infinity): string {
  const failed = unread.map((u) => `${u.board} couldn't be read, so something may wait there: ${unreadWhy(u)}`);
  if (!found.length) return [failed.length >= boards ? "No inbox could be read." : `Nothing waits on you${failed.length ? " in the inboxes that could be read" : ""}.`, ...failed].join("\n");
  return [
    `${found.length + more} wait${found.length + more === 1 ? "s" : ""} on you. Handle each with its command, or dismiss one that needs nothing: alto dismiss <id> '<why>'.`,
    ...found.map(itemLine),
    ...(more ? [`And ${more} more: handle these, then alto inbox again.`] : []),
    ...failed,
  ].join("\n");
}

/** The Stop hook's hold, n of HOLDS (`last`: none comes after it): why the stop waits, and what lets it go. */
export function holdText(found: readonly Found[], more: number, n: number, last: boolean): string {
  return [
    `Before you stop: ${found.length + more === 1 ? "1 item waits" : `${found.length + more} items wait`} on you in your inboxes. Handle each with its command (--re <id> ties the write to it), or dismiss one that needs nothing: alto dismiss <id> '<why>'. ${last ? "This is the last hold: after it" : `Hold ${n} of ${HOLDS}: after the ${HOLDS === 3 ? "third" : `${HOLDS}th`}`}, the stop goes ahead and each item tells its owner you stopped with it.`,
    ...found.map(itemLine),
    ...(more ? [`And ${more} more: alto inbox lists them.`] : []),
  ].join("\n");
}

/** Tells each inbox which of its items this agent stopped with (the hold let go); never throws. */
export async function stoppedWith(found: readonly Found[]): Promise<void> {
  const byBoard = new Map<Attached, string[]>();
  for (const { board, item } of found) byBoard.set(board, [...(byBoard.get(board) ?? []), item.id]);
  await Promise.allSettled([...byBoard].map(([board, ids]) => board.client.inboxWrite({ stopped: ids })));
}

/**
 * `alto dismiss <item> '<why>'`: on the inbox that lists it for this agent, asked first, so the why goes to no other;
 * undefined when none does. Two that list it: refused.
 */
export async function dismiss(boards: readonly Attached[], id: string, why: string): Promise<Attached | undefined> {
  const { found, more, unread } = await inboxOf(boards);
  const have = found.filter((f) => f.item.id === id);
  if (have.length > 1) throw new Usage(`${have.map((f) => f.board.prefix).join(" and ")} both list ${id}, so nothing was sent. Handle it on its task instead:\n${have.map(itemLine).join("\n")}`);
  if (!have.length && (unread.length || more)) throw new Error(`${id} isn't among the items your inboxes list, so nothing was sent.${more ? ` ${more} more wait that they don't list yet: handle the listed ones first.` : ""}${unread.map((u) => ` ${u.board} couldn't be read: ${unreadWhy(u)}`).join("")}`);
  await have[0]?.board.client.inboxWrite({ dismiss: { id, why } });
  return have[0]?.board;
}
