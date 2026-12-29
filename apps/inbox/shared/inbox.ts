// What an inbox is, for its host (../backend/src/host.ts) and its page (../src/main.tsx) alike. Plain, so the page takes it without
// the host's code.

/**
 * The agent session a thread talks to (alto.agents on the page): its id and how the page names it. `by` and `at`: who
 * bound it (their user id; none before Dec 21, 2026) and when, as the file's host kept them (settle). Threads bound
 * before then may also carry `owned`, which nothing reads.
 */
export type ThreadSession = { id: string; name: string; host: string; provider: string; by?: string; at?: number };
/**
 * A conversation between the person and one agent session. `lastAt`: its newest message, or when it was made.
 * `archived`: when the person archived it (it has no session then, and takes no words until it is unarchived).
 * `endedSession`: the session it had, which ended, until it gets another or is archived (the page says so).
 */
export type Thread = { id: string; title: string; at: number; lastAt: number; session?: ThreadSession; archived?: number; endedSession?: ThreadSession };
/** One message: the person's (say) or the agent's (reply), with the agent's name (`by`: "Claude Code", else its session's). */
export type Message = { id: string; thread: string; at: number; from: "person" | "agent"; by?: string; text: string; replyTo?: string };
/**
 * Threads as they were made, newest first; messages oldest first. `ending`: sessions whose thread was deleted or archived,
 * which nothing uses any more. A page of whoever bound one ends it, or lets go of one Inbox didn't start, and then says so
 * (ended); until that is done it stands here, for the next page that opens.
 */
export type State = { threads: Thread[]; messages: Message[]; ending: ThreadSession[] };

/** How many of a thread's newest messages a page names: with fewer, it named them all. */
const NAMED = 20;
/** What a page saw of a thread, for a delete or an archive (alto-ui/as-seen): the ids of its newest messages, oldest first. */
export const seenIn = (state: Pick<State, "messages">, thread: string): string[] => state.messages.filter((m) => m.thread === thread).slice(-NAMED).map((m) => m.id);

/**
 * Whether somebody who saw it as `saw` saw all of a thread. Every message from the first of those on is one of them, or
 * every one where they named them all: not only the newest, since their own words, sent with the press, can land after an
 * answer they didn't see.
 */
export function allSeen(state: Pick<State, "messages">, thread: string, saw: unknown): boolean {
  if (!Array.isArray(saw)) return true;
  const ids = state.messages.filter((m) => m.thread === thread).map((m) => m.id);
  return ids.slice(saw.length < NAMED ? 0 : Math.max(0, ids.indexOf(saw[0]))).every((id) => saw.includes(id));
}

/** The most threads and messages a file keeps (the page holds them all), and the longest message and title. */
export const MAX_THREADS = 200;
export const MAX_MESSAGES = 5000;
export const MAX_CHARS = 8000;
export const MAX_TITLE = 80;

/** A thread's or message's id, which whoever writes it makes: letters, digits, dashes and underscores. */
export const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** A thread's title from its first words, as an untitled Board session names itself: up to 60 characters, at a word. */
export function titleFrom(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  let title = "";
  for (const w of words) {
    const next = title ? `${title} ${w}` : w;
    if (next.length > 60) break;
    title = next;
  }
  return title || text.trim().slice(0, 60);
}
