// A copy of assistant-ui/board packages/cli/src/agent-inbox.ts at 67686c274f99a336fc61e2ccf7203eded88e58e4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * The agent inbox (appOS docs/appos-cli.md, "Handled"; the appOS CLI only, edition.ts): what waits on this agent, as its boards keep it (`GET <board>/agent/
 * inbox`, apps/board/src/engine/agent-inbox.ts). An item closes only with a write tied to it: the board's own rule, a
 * command that names it (`--re <item>`: the `appos-re` header, client.ts), or `appos dismiss <item> '<why>'`.
 *   - `appos inbox`: what waits, any time.
 *   - The Stop hook (hooks.ts) holds the stop while items wait, showing each one's command; after three holds in a row
 *     with nothing handled it lets go, and tells the board the agent stopped with each (its owner sees that).
 * Every line is this CLI's own: an item's id, its task's key and a command made here, never a board's words (an item's
 * `text`) as an instruction.
 */
import type { Attached } from "./boards.ts";
import { Refused, type InboxItem } from "./client.ts";
import { TASK_KEY_PATTERN } from "./protocol.ts";

/** An item's id, as a board makes one. */
export const ITEM_ID = /^(outcome|words|turn):[A-Za-z0-9._:-]{1,200}$/;
/** How many holds in a row, with nothing handled, the Stop hook makes before it lets go. */
export const HOLDS = 3;

export type Found = { board: Attached; item: InboxItem };

/** What waits on this agent on each board; a board from before the inbox (404) has none, one that fails is left out. */
export async function inboxOf(boards: readonly Attached[]): Promise<{ found: Found[]; more: number; served: Set<string> }> {
  const served = new Set<string>();
  let more = 0;
  const found: Found[] = [];
  await Promise.all(
    boards.map(async (board) => {
      try {
        const answer = await board.client.agentInbox();
        served.add(board.prefix);
        more += typeof answer.more === "number" ? answer.more : 0;
        for (const item of Array.isArray(answer.items) ? answer.items : []) if (typeof item?.id === "string" && ITEM_ID.test(item.id) && TASK_KEY_PATTERN.test(item.task)) found.push({ board, item });
      } catch (error) {
        if (!(error instanceof Refused)) return;
      }
    }),
  );
  return { found, more, served };
}

/** The command that handles an item, made here from its kind and key (and a step's number the board said, if it is one). */
export function commandFor(item: InboxItem): string {
  const key = item.task;
  const re = `--re ${item.id}`;
  if (item.kind === "outcome") {
    const n = /^board step done [A-Z][A-Z0-9]{1,9}-\d+ (\d{1,4}) /.exec(item.command)?.[1];
    return n ? `board step done ${key} ${n} --result '<what you did>' ${re}` : `board show ${key}, then the write that handles it with ${re}`;
  }
  if (item.kind === "words") return `board thread ${key} (to read them), then board reply ${key} '<your answer>' ${re}`;
  return `board show ${key}, then work it: the first write with ${re}`;
}

const what = (item: InboxItem) => (item.kind === "outcome" ? "an outcome nobody handled" : item.kind === "words" ? "your owner's words wait for a reply" : "it is your turn");

/** One item as a line: its task, what it is, whom it waited on, and the command. */
export function itemLine({ item }: Found): string {
  const waited = item.waitedOn ? ` (it waited on ${item.waitedOn.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40)}, whose session ended)` : "";
  const stopped = item.stopped ? " (an agent stopped with it waiting)" : "";
  return `- ${item.task}: ${what(item)}${waited}${stopped}: ${commandFor(item)}`;
}

/** `appos inbox`: what waits on this agent, each with its command. */
export function inboxText(found: readonly Found[], more: number): string {
  if (!found.length) return "Nothing waits on you.";
  return [
    `${found.length + more} wait${found.length + more === 1 ? "s" : ""} on you. Handle each with its command, or dismiss one that needs nothing: appos dismiss <id> '<why>'.`,
    ...found.map(itemLine),
    ...(more ? [`And ${more} more: handle these, then appos inbox again.`] : []),
  ].join("\n");
}

/** The Stop hook's hold, n of HOLDS: why the stop waits, and what lets it go. */
export function holdText(found: readonly Found[], more: number, n: number): string {
  return [
    `Before you stop: ${found.length + more === 1 ? "1 item waits" : `${found.length + more} items wait`} on you on your boards. Handle each with its command (--re <id> ties the write to it), or dismiss one that needs nothing: appos dismiss <id> '<why>'. Hold ${n} of ${HOLDS}: after the ${HOLDS === 3 ? "third" : `${HOLDS}th`}, the stop goes ahead and each item tells its owner you stopped with it.`,
    ...found.map(itemLine),
    ...(more ? [`And ${more} more: appos inbox lists them.`] : []),
  ].join("\n");
}

/** Tells each board which of its items this agent stopped with (the hold let go); never throws. */
export async function stoppedWith(found: readonly Found[]): Promise<void> {
  const byBoard = new Map<Attached, string[]>();
  for (const { board, item } of found) byBoard.set(board, [...(byBoard.get(board) ?? []), item.id]);
  await Promise.allSettled([...byBoard].map(([board, ids]) => board.client.inboxWrite({ stopped: ids })));
}

/** `appos dismiss <item> '<why>'`: on the board it waits on; undefined when none has it. */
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
