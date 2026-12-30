// A copy of assistant-ui/inbox packages/cli/src/stream.ts: change it there, then pnpm -C packages/cli sync:board.
/**
 * `board stream`: the events lane of every attached board as lines an agent follows. The board plugin's monitor runs it
 * for the whole of a Claude Code session (`board codex` for a Codex one); an agent starts one itself only as `board connect` says (its Monitor on `board stream --for 29m`, connect.ts).
 * One JSON array of events per line, batched for 200 ms, each line under 500 characters, and nothing else (no start
 * line). The client owns its position (positions/, per board and agent: a named agent's outlives its sessions): it
 * resumes from where this agent last read, and reconnects silently, whatever the board answered: a lane down for
 * DOWN_MS gets one `down` line and, once it is back, a `back` line. While it runs it also beats for its agent once a
 * minute, so an idle session that listens stays present, and marks itself on this machine as its agent's and its
 * session's stream (listening.ts), so the Codex plugin's Stop hook doesn't hand that session the same news again.
 *
 * `attached`: the agent's own stream (the plugin's monitor, started with the session) follows what is attached here as
 * it changes, read again every WATCH_MS: a board or the workspace attached after it started is followed from then on,
 * one detached is let go, and with nothing attached yet it waits (AUI-436: a session started before `board attach`
 * heard nothing, and the stream its agent then ran in a background shell read its owner's next message for no one).
 * Its connection is its agent's presence (AUI-447, presence.ts): open, the agent is connected; closed 20 s with none
 * open again, the board and the workspace count it gone. After `board leave` it lets every lane go, and so it does while
 * its session is off the board (`joined`: a join by itself whose reason is gone, AUI-767).
 *
 * `open`: the agent's own stream starts with what already waits on it (AUI-451; Simon: "that shouldn't be a thing that
 * the agents have to do manually"). Each lane's first read asks the board for it, and the board says it as the rows the
 * agent would have heard (an outcome nobody handled, its owner's words with no reply, a task that is its turn), but those
 * the read replays; they come as events before the live ones, at most OPEN_MAX in all, then one line counting the rest.
 * Once a session (opened.json): a stream that starts again in the same session goes on from its place with none.
 *
 * `json`: for a program that keeps its own position (a host writing the board's events into its own log). A start line
 * per board (`{ kind: "start", board, seq, head }`), then one line per event, `{ kind: "event", board, seq, event, brief }`: the lane's row whole (a message with all its text) and the
 * line an agent would read. It starts where it is told (`from`, else the head), never reads or saves this agent's
 * position (the agent's own stream keeps its place), and never beats (it is not the agent's session).
 */
import { cmd } from "./edition.ts";
import type { Attached } from "./boards.ts";
import { SignedOut } from "./auth.ts";
import { Refused, type BoardClient, type Identity } from "./client.ts";
import { openedIn, position, saveOpenedIn, savePosition, sessionState } from "./config.ts";
import type { BoardEvent, By, Message, Task } from "./protocol.ts";
import { brief, clip, namesOf, repeated, stepText, type Brief, type Check, type MessageContext, type Names } from "./text.ts";
import { answerOf, approvalReason, byAgent, checkAgentMessage, checkAnswer, checkEcho, checkForward, checkMessage, checkOf, checkSessionMessage, checking, delivered, inPerson, isYes, signedAnswers } from "./trust.ts";
import { isUpdateRequired, updateLine, type UpdateRequiredData } from "./update.ts";
import { INBOX_LANE, InboxClient, inboxBrief, type InboxLaneEvent, type InboxPlacement } from "./inbox.ts";
import { lostPluginClaim, markStream, pluginKey, unmarkStream } from "./listening.ts";
import { ALIVE_MS, MISSED_MAX, alive, logLine, recapLine, startLog, writeRecap } from "./replay.ts";
import { inboxOf, itemLine, unreadWhy } from "./agent-inbox.ts";
import { showPaired } from "./pairing.ts";
import { printable } from "./remote.ts";

const DEBOUNCE_MS = 200;
/** A reader's own ping (`board ping`): proof it hears the lane, never news for an agent. */
const PING = "lane.ping";
/**
 * How long one connection to a lane lives before the stream opens a new one from its last seq (client.ts follow): a
 * stream left on an actor instance an upgrade replaced reaches the running one again within this time.
 */
export const STREAM_MAX_MS = 60_000;
const MAX_LINE = 500;
/**
 * A lane with no connection this long is said to be down, once (`{ kind: "down" }`, an agent's stream only), and its
 * coming back is said too (`back`). It keeps trying all the while: nothing a board answers ends a lane but an update.
 */
const DOWN_MS = 5 * 60_000;
/** The longest wait between two tries on a lane that doesn't answer. */
const RETRY_MAX_MS = 30_000;
/** Under the 150 s after which an agent shows as offline, with room for a missed beat. */
const BEAT_MS = 60_000;
/** How often the agent's stream reads again what is attached here (`attached`): boards.json and the session's own small files. */
export const WATCH_MS = 1000;
/** The most of what already waits on the agent a stream's start brings, across its lanes (`open`); the rest are counted. */
export const OPEN_MAX = 20;

/** What is attached here: the boards, and the person's own workspace (its Inbox and sessions) when it is. */
export type Lanes = { boards: Attached[]; inbox?: InboxClient };

/** One lane as it is followed: a board (or the workspace) at its address, read as one agent. */
const laneKey = (lane: Attached) => JSON.stringify([lane.prefix, lane.entry.url, lane.entry.dev ?? null, lane.client.identity.agent ?? null]);

/**
 * Arrays of events as lines, each under the limit; a single oversized event is clipped, but a message or an unverified
 * answer: it keeps its whole text (a message's up to text.ts MESSAGE_TEXT) on a line of its own.
 */
export function lines(events: Brief[]): string[] {
  const out: string[] = [];
  let batch: Brief[] = [];
  const fits = (candidate: Brief[]) => JSON.stringify(candidate).length <= MAX_LINE;
  for (let event of events) {
    // An unverified answer keeps its whole text too: clipped, its mark and the rule after it would go, and the answer
    // would read as any other (AUI-1071: an approval's long title cut its "unverified" off).
    if (!fits([event]) && (event.type === "message" || event.type === "inbox.entry" || event.type.startsWith("session.") || event.unverified)) {
      if (batch.length) out.push(JSON.stringify(batch));
      batch = [];
      out.push(JSON.stringify([event]));
      continue;
    }
    if (!fits([event])) event = { ...event, text: clip(event.text, Math.max(20, event.text.length - (JSON.stringify([event]).length - MAX_LINE) - 1)) };
    if (batch.length && !fits([...batch, event])) {
      out.push(JSON.stringify(batch));
      batch = [];
    }
    batch.push(event);
  }
  if (batch.length) out.push(JSON.stringify(batch));
  return out;
}

/** The most tasks and conversations one answer reads at a time. */
const READS_AT_ONCE = 8;

type Reads = Pick<BoardClient, "task" | "conversation">;

/**
 * A board's tasks and conversations, READS_AT_ONCE at a time: a lane can bring thousands of events at once (`board
 * events --since 0`, a stream that was down), and a read for each stopped a board (LIFE-4163).
 *
 * `once`: for events that are all here already: each is read once. Else, for a lane that goes on, an event shares a
 * read only until it starts: one under way may have the task as it was before the event.
 */
function readsOf(client: BoardClient, once: boolean): Reads {
  const waiting: (() => void)[] = [];
  let going = 0;
  const shared = <T>(read: (key: string) => Promise<T>) => {
    const made = new Map<string, Promise<T>>();
    const run = async (key: string) => {
      if (going >= READS_AT_ONCE) await new Promise<void>((go) => waiting.push(go));
      else going++;
      if (!once) made.delete(key);
      try {
        return await read(key);
      } finally {
        // Its place goes to the next one waiting, or is free.
        const next = waiting.shift();
        if (next) next();
        else going--;
      }
    };
    return (key: string) => {
      const there = made.get(key);
      if (there) return there;
      // In the map before it runs: it takes itself out as it starts, which can be at once.
      const read = Promise.resolve().then(() => run(key));
      made.set(key, read);
      return read;
    };
  };
  return { task: shared((key) => client.task(key)), conversation: shared((key) => client.conversation(key)) };
}

/**
 * The messages that replies answer, for one board: those the lane brought, else read from the reply's conversation
 * (an agent's own messages never come back on its lane, and the owner's reply is most often to one of them).
 * `reads`: how a task or a conversation is read (readsOf).
 */
function repliesOf(board: Attached, reads: Reads) {
  const known = new Map<string, Pick<Message, "id" | "by" | "text">>();
  const keep = (m: Pick<Message, "id" | "by" | "text">) => {
    if (known.size > 5000) known.clear();
    known.set(m.id, { id: m.id, by: m.by, text: m.text });
  };
  return {
    seen(event: BoardEvent) {
      const m = (event.data as { message?: Message } | undefined)?.message;
      if (event.type === "message" && m?.id && typeof m.text === "string") keep(m);
    },
    /**
     * Every event is checked as heard now, what waited at the stream's start too: its signature must be younger than a day
     * by this machine's clock, and the same words delivered again are said to be a repeat.
     */
    async context(event: BoardEvent): Promise<MessageContext | undefined> {
      // The owner's words, checked against the devices paired here (AUI-465), once anything was ever paired here.
      const checks = checking();
      const now = checks ? Date.now() : undefined;
      const agent = board.client.identity.agent;
      const messages = (key: string) => () => reads.conversation(key).then((c) => c.messages, () => undefined);
      const again = (what: string) => (now !== undefined ? delivered(`${board.prefix}|${what}`) : undefined);
      const data = (event.data ?? {}) as { step?: string; outcome?: { by?: By }; message?: Message; teammate?: unknown; forwarded?: { at?: unknown; text?: unknown; sig?: unknown } };
      // An outcome (an answer, a reply, a merge): which step it came in on, by number, and what that step asked.
      if (event.type === "step.outcome" && event.task) {
        const id = data.step;
        const task = id ? (await reads.task(event.task).catch(() => undefined))?.task : undefined;
        const i = task?.steps.findIndex((s) => s.id === id) ?? -1;
        const s = i >= 0 ? task!.steps[i]! : undefined;
        const answer = (s?.data as { answer?: { text?: unknown } } | undefined)?.answer?.text;
        // One no step of the task has: nothing to tie it to (its brief says only to look at the task).
        if (!s) return checks ? { checking: true } : undefined;
        // A person's answer is checked whatever the board calls its step: a person's step (but an ask its host keeps), or
        // any outcome the board says a person gave in person, on the event or on the step.
        const hostKept = s.type === "user.ask" && typeof (s.data as { ref?: unknown }).ref === "string";
        const person = (s.type.startsWith("user.") && !hostKept) || inPerson(data.outcome?.by) || inPerson(s.outcome?.by);
        const checked = checks && person ? await checkAnswer(s, task!.key, board.prefix, messages(task!.key), now) : undefined;
        const said = checked?.verdict.ok && checked.words !== undefined ? answerSaid(s, checked.words) : undefined;
        const repeat = said ? again(`answer|${task!.key}#${s.id}|${signedAnswers(s.data).length}`) : undefined;
        return {
          step: { n: i + 1, type: s.type, title: stepText(s), ...(typeof answer === "string" && answer && { answer }), ...(hostKept && { hostKept }) },
          ...(checks && { checking: true }),
          ...(checked && { check: checkOf(checked.verdict), ...(s.outcome && { outcome: s.outcome }), ...(said && { answer: said }) }),
          ...(repeat && { repeat }),
        };
      }
      const m = data.message;
      if (event.type !== "message" || !m) return undefined;
      const key = m.task ?? event.task ?? "";
      // The step it quotes (its number on the task now, its type, whether it is still open), and the task, read once.
      let read: Promise<Task | undefined> | undefined;
      const taskOf = () => (read ??= reads.task(key).then((t) => t.task, () => undefined));
      // A teammate's words are information already; the board's lines and an agent's are nobody's to sign. Whatever its kind.
      const own = checks && !data.teammate && inPerson(m.by);
      // The step it quotes, as the task has it: its question is what the signature covers.
      const quoted = own && m.step ? (await taskOf())?.steps.find((s) => s.id === m.step!.id) : undefined;
      const verdict = own
        ? await checkMessage({ ...m, task: key }, board.prefix, {
            ...(now !== undefined && { live: now }),
            ...(quoted && { quoted }),
            answer: async () => {
              const s = answerOf(m, (await taskOf())?.steps);
              return s && checkEcho(m, s, key, board.prefix, messages(key));
            },
          })
        : // One of the owner's agents (nom, to its builders): posted by a board CLI on this machine, else the board's word.
          checks && !data.teammate && byAgent(m.by)
          ? checkAgentMessage({ ...m, task: key }, board.prefix)
          : undefined;
      const check = verdict && checkOf(verdict);
      // A forward: the owner's act and words, signed for this message and this agent.
      const fwd = data.forwarded;
      const forward = checks && fwd ? checkOf(await checkForward(fwd, key, m.id, agent ?? "", board.prefix, now)) : undefined;
      const repeat = verdict?.ok ? again(`message|${m.id}`) : forward?.signed ? again(`forward|${m.id}|${String(fwd?.at)}`) : undefined;
      const extra = { ...(check && { check }), ...(forward && { forward }), ...(repeat && { repeat }) };
      if (!m.replyTo && !m.step) return Object.keys(extra).length ? extra : undefined;
      let step: MessageContext["step"];
      if (m.step) {
        const task = await taskOf();
        const i = task?.steps.findIndex((s) => s.id === m.step!.id) ?? -1;
        const s = i >= 0 ? task!.steps[i]! : undefined;
        if (s) step = { n: i + 1, type: s.type, title: stepText(s), open: s.state === "open" || s.state === "doing" };
      }
      if (m.replyTo && !known.has(m.replyTo)) {
        const conversation = await reads.conversation(key).catch(() => undefined);
        for (const x of conversation?.messages ?? []) keep(x);
      }
      const replied = m.replyTo ? known.get(m.replyTo) : undefined;
      return replied || step || Object.keys(extra).length ? { ...(replied && { replied }), ...(step && { step }), ...extra } : undefined;
    },
  };
}

/** What a checked answer says, as the agent reads it: an approval's yes or no and its words after; a choice by its labels. */
function answerSaid(step: { type: string; outcome?: { note?: string } }, words: string): NonNullable<MessageContext["answer"]> {
  if (step.type === "user.approve") return { said: approvalReason(words), approved: isYes(words) };
  // Its note has at most 4,000 characters of his own words: they are said whole.
  if (step.type === "user.choose") return { said: step.outcome?.note !== undefined && step.outcome.note.length < 3980 ? step.outcome.note : words };
  return { said: words };
}

/** How long a stream keeps the people's names it read: a member added since is named after at most this. */
const NAMES_MS = 10 * 60_000;
/** How long a read of the people's names may take before the briefs go out with ids. */
const NAMES_READ_MS = 10_000;
/**
 * The board's names for its people and agents, or undefined when the document can't be read (ids are printed). Never
 * waits past NAMES_READ_MS or `signal` (the connection's attempt): a read that hangs never holds a brief up.
 */
const peopleOf = (board: Attached, signal?: AbortSignal): Promise<Names | undefined> => {
  const stop = AbortSignal.any([AbortSignal.timeout(NAMES_READ_MS), ...(signal ? [signal] : [])]);
  // The signal cuts the document's fetch; a token renewal before it runs to its end, so this stops waiting for it.
  const ended = new Promise<undefined>((resolve) => stop.addEventListener("abort", () => resolve(undefined), { once: true }));
  return Promise.race([board.client.document(stop).then(namesOf, () => undefined), ended]);
};

const positionKey = (board: Attached) => board.client.identity.agent ?? "member";

/** What a lane row is about, as the board's open names its items (apps/board/src/engine/open.ts idOf). */
const rowId = (e: Pick<BoardEvent, "type" | "task" | "data">): string | undefined => {
  const data = (e.data ?? {}) as { step?: string; message?: { id?: string } };
  if (e.type === "step.outcome") return `${e.task}:${data.step}`;
  if (e.type === "message") return data.message?.id;
  if (e.type === "task.assigned") return e.task;
  return undefined;
};

/**
 * `updated`: on a board's 426 update-required, waits for this CLI on disk to speak the board's contract (update.ts waitForUpdate);
 * true ends the stream with "restart" (the caller starts it again as the new CLI). Without it the board stops.
 */
export async function stream(
  boards: Attached[],
  options: {
    from?: number | "now";
    signal?: AbortSignal;
    write?: (line: string) => void;
    retryMs?: number;
    /**
     * A start line per board as its lane is first followed (`{ kind: "start", board, seq, head }`): a program's stream
     * (`json`) has them unless told otherwise, an agent's never (the plugin's monitor would hand each to the agent as news).
     */
    starts?: boolean;
    beatMs?: number;
    maxAgeMs?: number;
    json?: boolean;
    updated?: (needed: number | undefined, signal: AbortSignal) => Promise<boolean>;
    inbox?: InboxClient;
    downMs?: number;
    hungMs?: number;
    /** What is attached here now (the agent's own stream): followed as it changes, and the stream runs until stopped. */
    attached?: () => Lanes;
    watchMs?: number;
    /** Who reads, for its marks (listening.ts) when no lane is attached yet to say. */
    identity?: Identity;
    /** The agent's own stream: each lane's first read brings what already waits on it, once a session. */
    open?: boolean;
    /** With open: hand over what waits even when this session was handed it before (its channel dropped what it pushed). */
    reopen?: boolean;
    /**
     * Whether the session whose stream this is is on the board still (join.ts joinedOf), asked every WATCH_MS: a session
     * that joined by itself is on it only while its reason holds (AUI-767). Once off, the stream lets every lane go: the
     * agent's own (`attached`) waits quietly until the session joins again, one of given lanes ends.
     */
    joined?: () => boolean;
    /** The board plugin's monitor runs it: marked under the session's plugin key too (listening.ts pluginKey). */
    plugin?: boolean;
    /**
     * A copy (`hears=0`, BOARD_HEARS=off): a program that keeps a record of the lane while something else hands it to the
     * agent (nomOS's feed while nom hears the board through its own channel). The board never counts it as the agent hearing.
     */
    copy?: boolean;
    /**
     * The session whose own stream this is, for its restarts (the Alto CLI's, replay.ts, assistant-ui/alto packages/cli
     * README, "Restarts"): it keeps the lines it prints; one that starts again after another ran in the session prints the old
     * one's last lines first ([replay]), then what came while it was down (missed, or a recap past MISSED_MAX), then
     * what waits, every start.
     */
    replay?: string;
  },
): Promise<void | "restart"> {
  // The person's own Inbox (inbox.ts) is one more lane, under its own name: its new entries, whole, for their agent.
  const lanesOf = ({ boards, inbox }: Lanes): Attached[] => [...boards, ...(inbox ? [{ prefix: INBOX_LANE, entry: inbox.entry, client: inbox }] : [])];
  const given = lanesOf({ boards, ...(options.inbox && { inbox: options.inbox }) });
  const print = options.write ?? ((line: string) => void process.stdout.write(`${process.stdout.isTTY ? printable(line) : line}\n`));
  // A session's own stream keeps what it prints (replay.ts); one that ran before in the session is a restart.
  const replaying = options.json ? undefined : options.replay;
  const restarted = replaying ? startLog(replaying) : undefined;
  if (restarted) for (const line of restarted.block) print(line);
  const write = replaying ? (line: string) => (print(line), logLine(replaying, line)) : print;
  const living = replaying ? setInterval(() => alive(replaying), ALIVE_MS) : undefined;
  living?.unref?.();
  // Briefs in lane order; one may wait for the message it replies to. Lines go out in order, one flush after another.
  let pending: Promise<Brief | undefined>[] = [];
  const placements = inboxPlacements();
  let out: Promise<void> = Promise.resolve();
  // The output, in order. A step that fails is said on stderr and the next one still runs: one brief that throws never
  // stops every later line (its positions aren't saved, so its events come again at the next start).
  const queue = (step: () => Promise<void>) => {
    out = out.then(step).catch((error: unknown) => void process.stderr.write(`${cmd("stream")}: a brief failed: ${printable(error instanceof Error ? error.message : String(error))}\n`));
  };
  let timer: NodeJS.Timeout | undefined;
  // How far each lane's lines went out, and under which agent its position is kept.
  const reached = new Map<string, { seq: number; key: string }>();
  // What already waits on the agent (`open`): how many more of it this stream may still bring, and the lanes whose
  // first read brought theirs, marked for this session once their lines are out.
  let budget = OPEN_MAX;
  let opened: (() => void)[] = [];
  // Ends every board's follow: the caller's signal, or a restart as the updated CLI.
  const stop = new AbortController();
  options.signal?.addEventListener("abort", () => stop.abort(), { once: true });
  let restart = false;
  const flush = () => {
    timer = undefined;
    const batch = pending;
    pending = [];
    const upTo = new Map(reached);
    const marks = opened;
    opened = [];
    queue(async () => {
      for (const line of lines((await Promise.all(batch)).filter((b): b is Brief => !!b))) write(line);
      for (const [prefix, { seq, key }] of upTo) savePosition(prefix, key, seq);
      for (const mark of marks) mark();
    });
  };
  const follow = async (board: Attached, signal: AbortSignal) => {
    const key = positionKey(board);
    let from: number | "now" = options.from ?? (options.json ? undefined : position(board.prefix, key)) ?? "now";
    let announced = false;
    let wait = options.retryMs ?? 1000;
    const replies = repliesOf(board, readsOf(board.client, false));
    const inbox = board.client instanceof InboxClient;
    // People's names, for message events only (an Inbox has only its owner): read at the first message, kept NAMES_MS.
    // A connection lasts about a minute, so reading them per connection was a whole document every minute.
    let people: { at: number; names: Promise<Names | undefined> } | undefined;
    // A read that failed, timed out or was cut off with its attempt is dropped, so the next message reads again.
    const namesFor = (row: BoardEvent, signal: AbortSignal): Promise<Names | undefined> => {
      if (inbox || row.type !== "message") return Promise.resolve(undefined);
      if (!people || Date.now() - people.at > NAMES_MS) {
        const names = peopleOf(board, signal);
        const read = { at: Date.now(), names };
        people = read;
        void names.then((n) => void (!n && people === read && (people = undefined)));
      }
      return people.names;
    };
    // What already waits on the agent, asked until a read starts: once a session (none named: each stream).
    const { agent, session } = board.client.identity;
    // A session's own stream that keeps its restarts (replay) hands over what waits at every start (assistant-ui/alto packages/cli).
    let ask = !!options.open && !options.json && !!agent && (!!options.reopen || !!replaying || !(session && openedIn(board.prefix, key, session)));
    // A restart: what came after the position while the stream was down is read first, before anything else.
    let catchUp = !!restarted && typeof from === "number" && !inbox;
    // What it said as missed that still waits isn't handed over again below it (the board's open leaves out only
    // what its own read replays).
    const saidMissed = new Set<string>();
    // Down: when the lane last had a connection, the last thing that kept it from one, and whether that was said.
    const downMs = options.downMs ?? DOWN_MS;
    const maxAgeMs = options.maxAgeMs ?? STREAM_MAX_MS;
    const hungMs = options.hungMs ?? (maxAgeMs ? maxAgeMs + 60_000 : 0);
    let upAt = Date.now();
    let lastError = "";
    let saidDown = false;
    let connected = false;
    const sayDown = () => {
      if (connected || saidDown || options.json || Date.now() - upAt < downMs) return;
      saidDown = true;
      const minutes = Math.round((Date.now() - upAt) / 60_000);
      write(JSON.stringify({ kind: "down", board: board.prefix, since: new Date(upAt).toISOString(), text: `${board.prefix}: no connection to this board's events for ${minutes} min${lastError ? ` (${lastError})` : ""}; still trying.` }));
    };
    const down = options.json ? undefined : setInterval(sayDown, Math.min(downMs, 30_000));
    try {
      while (!signal.aborted) {
        // One try: ended by the stream's stop, or given up when it hangs well past a connection's age (a read or a
        // sign-in that never answers), so the lane always tries again.
        const attempt = new AbortController();
        const end = () => attempt.abort();
        signal.addEventListener("abort", end, { once: true });
        // (A connection with no age, maxAgeMs 0, may rightly last for hours: no such limit then.)
        const hung = hungMs
          ? setTimeout(() => {
              lastError = "no answer";
              attempt.abort();
            }, hungMs)
          : undefined;
        const given = new Promise<void>((resolve) => attempt.signal.addEventListener("abort", () => resolve(), { once: true }));
        try {
          if (attempt.signal.aborted) throw new Error(lastError || "stopped");
          if (catchUp && typeof from === "number") {
            catchUp = false;
            const got = await board.client.events(from, 0, attempt.signal);
            const rows = (got.events as BoardEvent[]).filter((e) => e.type !== PING);
            for (const row of rows) {
              replies.seen(row);
              const id = rowId(row);
              if (id) saidMissed.add(id);
            }
            const briefs = (await Promise.all(rows.map(async (row) => brief(row, board.prefix, await namesFor(row, attempt.signal), await replies.context(row))))).filter((b): b is Brief => !!b);
            if (briefs.length > MISSED_MAX) {
              // Past MISSED_MAX: a recap file in their place, one line, and the position at the newest.
              const { found, unread } = await inboxOf([board]);
              const downMs = Date.now() - restarted!.stoppedAt;
              const path = writeRecap(replaying!, { downMs, waiting: unread[0] ? [`${board.prefix} couldn't be asked, so something may wait: ${unreadWhy(unread[0])} (alto inbox asks again.)`] : found.map(itemLine), board: board.prefix, missed: briefs.flatMap((b) => lines([b])) });
              pending.push(Promise.resolve({ seq: got.seq, board: board.prefix, type: "missed.recap", text: recapLine(downMs, briefs.length, path), next: `read ${path}` }));
            } else for (const b of briefs) pending.push(Promise.resolve({ ...b, missed: true } as Brief));
            if (got.started) {
              from = got.seq;
              reached.set(board.prefix, { seq: got.seq, key });
              timer ??= setTimeout(flush, DEBOUNCE_MS);
            }
          }
          const following = board.client.follow(
            from,
            {
              onStart: (start) => {
                wait = options.retryMs ?? 1000;
                upAt = Date.now();
                connected = true;
                lastError = "";
                if (saidDown) {
                  saidDown = false;
                  write(JSON.stringify({ kind: "back", board: board.prefix, text: `${board.prefix}: connected to this board's events again.` }));
                }
                // A first watch starts at the head: kept as its position at once, so the next one resumes there even
                // when nothing came in this one (a quiet lane saved nothing, and the next began at its own head).
                if (from === "now") {
                  from = start.seq;
                  if (!options.json) {
                    reached.set(board.prefix, { seq: start.seq, key });
                    timer ??= setTimeout(flush, DEBOUNCE_MS);
                  }
                }
                // Each board's page shows whether its device is paired here (pairing.ts showPaired; throttled per machine).
                if (!inbox) void showPaired(board);
                if (!announced && (options.starts ?? options.json)) write(JSON.stringify({ kind: "start", board: board.prefix, seq: start.seq, head: start.head }));
                announced = true;
                if (ask) {
                  ask = false;
                  // Each as the lane's row would be briefed, ahead of what this read replays; the rest counted in one line.
                  // Checked as an event heard now (AUI-465): its signature within a day by this machine's clock, and the
                  // same words handed over before (an earlier session's) said to be a repeat.
                  const waiting = (start.open ?? []).filter((row) => inbox || !saidMissed.has(rowId(row as BoardEvent) ?? ""));
                  const rows = waiting.slice(0, budget);
                  budget -= rows.length;
                  for (const given of rows) {
                    if (inbox) pending.push(placements.briefOf(given as InboxLaneEvent, board.client as InboxClient) as Promise<Brief | undefined>);
                    else {
                      const row = given as BoardEvent;
                      replies.seen(row);
                      pending.push(Promise.all([namesFor(row, attempt.signal), replies.context(row)]).then(([names, context]) => brief(row, board.prefix, names, context)));
                    }
                  }
                  const more = waiting.length - rows.length + (start.more ?? 0);
                  if (more) pending.push(Promise.resolve({ seq: start.seq, board: board.prefix, type: "open.more", text: `${more} more waiting on you on ${board.prefix}.`, next: `${cmd("tasks")}` }));
                  if (session) opened.push(() => saveOpenedIn(board.prefix, key, session));
                  timer ??= setTimeout(flush, DEBOUNCE_MS);
                }
              },
              onPlace: (place) => {
                from = typeof from === "number" ? Math.max(from, place) : place;
                if (options.json) return;
                reached.set(board.prefix, { seq: from, key });
                timer ??= setTimeout(flush, DEBOUNCE_MS);
              },
              onEvent: (row, place = row.seq) => {
                // The highest seq heard: a row that came late (below one heard already) never moves the position back.
                const seq = typeof from === "number" ? Math.max(from, place) : place;
                from = seq;
                // A ping (board ping) is for the reader that keeps its own position (--json): an agent's lines leave it out.
                if (!options.json && row.type === PING) {
                  reached.set(board.prefix, { seq, key });
                  timer ??= setTimeout(flush, DEBOUNCE_MS);
                  return;
                }
                if (inbox) {
                  const lane = row as InboxLaneEvent;
                  placements.saw(lane);
                  // A follow-up of an entry placed before this stream started: where that one went is read once.
                  const said = placements.briefOf(lane, board.client as InboxClient);
                  if (options.json) {
                    queue(async () => {
                      const brief = await said;
                      if (brief) write(JSON.stringify({ kind: "event", board: board.prefix, seq: lane.seq, event: lane, brief }));
                    });
                    return;
                  }
                  pending.push(said as Promise<Brief | undefined>);
                  reached.set(board.prefix, { seq, key });
                  timer ??= setTimeout(flush, DEBOUNCE_MS);
                  return;
                }
                const event = row as BoardEvent;
                replies.seen(event);
                const made = Promise.all([namesFor(event, attempt.signal), replies.context(event)]).then(([names, context]) => brief(event, board.prefix, names, context));
                if (options.json) {
                  queue(async () => write(JSON.stringify({ kind: "event", board: board.prefix, seq: event.seq, event, brief: await made })));
                  return;
                }
                pending.push(made);
                reached.set(board.prefix, { seq, key });
                timer ??= setTimeout(flush, DEBOUNCE_MS);
              },
            },
            attempt.signal,
            maxAgeMs,
            { open: ask, ...(options.copy && { copy: true }) },
          );
          following.catch(() => {}); // Given up on (it hung): what it does later is no one's concern.
          await Promise.race([following, given]);
        } catch (error) {
          // This CLI speaks an older contract than the board: say so once (one line, with the command that updates it), then wait for the
          // CLI on disk to be updated and start again as it; with no way to wait, stop following this board.
          if (isUpdateRequired(error)) {
            write(JSON.stringify({ kind: "update-required", board: board.prefix, text: updateLine(error) }));
            if (options.updated && (await options.updated(((error.data ?? {}) as UpdateRequiredData).board?.contract, signal))) {
              restart = true;
              stop.abort();
            }
            return;
          }
          // Anything else, a refusal too (signed out, not allowed, the board's file full, its host restarting): try
          // again later, with the other boards' lanes still followed; after DOWN_MS without a connection, say so.
          if (!signal.aborted) lastError = failureText(error);
        } finally {
          if (connected) upAt = Date.now();
          connected = false;
          clearTimeout(hung);
          signal.removeEventListener("abort", end);
        }
        if (signal.aborted) break;
        sayDown();
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(t);
            signal.removeEventListener("abort", done);
            resolve();
          };
          const t = setTimeout(done, wait);
          signal.addEventListener("abort", done, { once: true });
        });
        wait = Math.min(wait * 2, RETRY_MAX_MS);
      }
    } finally {
      clearInterval(down);
    }
  };
  // A session that holds its stream is alive, whether or not it is using tools: the stream is its heartbeat while
  // it sits idle. It keeps what the hooks last said about waiting on its owner.
  // Its marks (listening.ts): under its agent and its session, or the member's when it reads as no agent.
  const { agent: me, session: mine } = options.identity ?? given[0]?.client.identity ?? {};
  const marks = me || mine ? [me, mine, ...(options.plugin && mine ? [pluginKey(mine)] : [])] : ["member"];
  // The lanes followed now, by laneKey; each ends with its own signal (let go) or the stream's stop.
  const following = new Map<string, { lane: Attached; stop: AbortController }>();
  const ended: Promise<void>[] = [];
  // A lane's follow catches every board and network failure and tries again, so this holds only an unexpected throw
  // (a write that failed, a bug), which ends the stream with its error.
  let failed: { error: unknown } | undefined;
  const beatBoard = (board: Attached) => {
    const { agent, session } = board.client.identity;
    if (!agent || board.prefix === INBOX_LANE) return;
    const state = session ? sessionState(session) : undefined;
    // It said goodbye (`board leave`): no beat brings it back.
    if (state?.leftAt) return;
    const waiting = state?.waiting === true;
    void board.client.command("agent.beat", { agent, ...(waiting && { waiting }) }).catch(() => {});
  };
  const beat = () => {
    // The plugin's monitor whose claim another took (it slept past the claim's age): it stops, so one follows the board.
    if (options.plugin && mine && lostPluginClaim(mine)) return stop.abort();
    markStream(marks);
    for (const { lane } of following.values()) beatBoard(lane);
  };
  // What is attached now (always the given lanes, without `attached`): a new lane is followed, one gone is let go.
  let started = false;
  const sync = () => {
    let now: Attached[];
    try {
      // A session that said goodbye (`board leave`, AUI-447) lets every lane go: it hears and beats no more, until it
      // registers again.
      const left = !!mine && !!sessionState(mine)?.leftAt;
      now = options.joined && !options.joined() ? [] : options.attached ? (left ? [] : lanesOf(options.attached())) : given;
    } catch {
      return; // A file being written: read again at the next look.
    }
    const keys = new Set(now.map(laneKey));
    for (const [key, f] of following) {
      if (keys.has(key)) continue;
      following.delete(key);
      f.stop.abort();
    }
    for (const lane of now) {
      const key = laneKey(lane);
      if (following.has(key) || stop.signal.aborted) continue;
      const own = new AbortController();
      stop.signal.addEventListener("abort", () => own.abort(), { once: true });
      following.set(key, { lane, stop: own });
      ended.push(
        follow(lane, own.signal).catch((error: unknown) => {
          failed ??= { error };
          stop.abort();
        }),
      );
      // A board attached while it runs: its agent is there from now on, not at the next minute's beat.
      if (started && !options.json) beatBoard(lane);
    }
    started = true;
  };
  sync();
  const watch = options.attached || options.joined ? setInterval(sync, options.watchMs ?? WATCH_MS) : undefined;
  const beats = options.json ? undefined : setInterval(beat, options.beatMs ?? BEAT_MS);
  if (!options.json) beat();
  try {
    // Given lanes: until each has ended. What is attached: until the stream is stopped (none attached yet: it waits).
    if (options.attached) await new Promise<void>((resolve) => (stop.signal.aborted ? resolve() : stop.signal.addEventListener("abort", () => resolve(), { once: true })));
    await Promise.all(ended);
    if (failed) throw failed.error;
  } finally {
    clearInterval(watch);
    clearInterval(beats);
    clearInterval(living);
    if (!options.json) unmarkStream(marks);
  }
  if (timer) {
    clearTimeout(timer);
    flush();
  }
  await out;
  if (restart) return "restart";
}

/**
 * What is new for this agent on the given boards, waiting up to `waitMs` for the first event. Moves the stored position.
 * `inbox`: its owner's workspace lane too (their Inbox's entries, their session's messages), read from its own position
 * as `board stream` reads it (`since` is a seq of a board's lane, never of this one). `later`: the position moves are
 * put there instead, for a caller that hands the events on first (the Stop hook) and then moves them.
 * `failed`: each lane that couldn't be read (refused, signed out, unreachable), with why; the others' events still come.
 */
export async function newEvents(boards: Attached[], options: { since?: number; waitMs: number; keep?: boolean; inbox?: InboxClient; later?: (() => void)[] }): Promise<{ events: Brief[]; failed: LaneFailure[] }> {
  const failed: LaneFailure[] = [];
  const fail = (board: string, error: unknown): Brief[] => {
    failed.push({ board, error: failureText(error) });
    return [];
  };
  // A long poll ends at the first news. A snapshot lets each lane return its pending events.
  const found = options.waitMs > 0 ? new AbortController() : undefined;
  const move = (lane: Attached, got: { started: boolean; events: unknown[]; seq: number }, from: number | "now") => {
    if (options.keep || !got.started || (!got.events.length && from !== "now")) return;
    const save = () => savePosition(lane.prefix, positionKey(lane), got.seq);
    if (options.later) options.later.push(save);
    else save();
  };
  const results = await Promise.all([
    ...(options.inbox ? [inboxNews(options.inbox, options.waitMs, found, move).catch((error: unknown) => fail(INBOX_LANE, error))] : []),
    ...boards.map(async (board) => {
      const from = options.since ?? position(board.prefix, positionKey(board)) ?? "now";
      try {
        const got = await board.client.events(from, options.waitMs, found?.signal);
        // Never started, and not because another lane's news ended the wait: the board didn't answer in time.
        if (!got.started && !found?.signal.aborted) return fail(board.prefix, new Error("no answer"));
        const shown = (got.events as BoardEvent[]).filter((e) => e.type !== PING);
        if (shown.length) found?.abort();
        move(board, got, from);
        const names = shown.some((e) => e.type === "message") ? await peopleOf(board) : undefined;
        const replies = repliesOf(board, readsOf(board.client, true));
        for (const event of shown) replies.seen(event);
        return Promise.all(shown.map(async (event) => brief(event, board.prefix, names, await replies.context(event))));
      } catch (error) {
        return fail(board.prefix, error);
      }
    }),
  ]);
  return { events: results.flat(), failed };
}

/** A lane newEvents couldn't read: its board's prefix (or the workspace lane's), and why. */
type LaneFailure = { board: string; error: string };

/** Why a lane couldn't be read, in one line: the board's refusal with its status, a sign-out, or the error. */
const failureText = (error: unknown): string => (error instanceof Refused ? `${error.status}: ${error.message}` : error instanceof SignedOut ? error.message : error instanceof Error ? error.message : String(error));

/** The workspace lane's news for newEvents: each new Inbox entry and session event, as `board stream` briefs it. */
async function inboxNews(
  inbox: InboxClient,
  waitMs: number,
  found: AbortController | undefined,
  move: (lane: Attached, got: { started: boolean; events: unknown[]; seq: number }, from: number | "now") => void,
): Promise<Brief[]> {
  const lane: Attached = { prefix: INBOX_LANE, entry: inbox.entry, client: inbox };
  const from = position(lane.prefix, positionKey(lane)) ?? "now";
  const got = await inbox.events(from, waitMs, found?.signal);
  if (!got.started && !found?.signal.aborted) throw new Error("no answer");
  move(lane, got, from);
  const placements = inboxPlacements();
  const out: Brief[] = [];
  for (const event of got.events as InboxLaneEvent[]) {
    placements.saw(event);
    const said = await placements.briefOf(event, inbox);
    if (said) out.push(said as Brief);
  }
  if (out.length) found?.abort();
  return out;
}

/**
 * Where the Inbox's entries went, as its lane says (placed, unplaced, removed), so a follow-up's brief names the task its
 * message went to. One placed before the stream started is read from the Inbox once, when a follow-up first asks.
 */
function inboxPlacements() {
  const placed = new Map<string, Pick<InboxPlacement, "board" | "task">>();
  let read: Promise<void> | undefined;
  const saw = (e: InboxLaneEvent) => {
    if (!("entry" in e) || !e.entry) return;
    if (e.type === "inbox.placed" && "placement" in e.entry && e.entry.placement) placed.set(e.entry.id, e.entry.placement);
    else if (e.type === "inbox.unplaced" || e.type === "inbox.removed") placed.delete(e.entry.id);
  };
  /**
   * The owner's words on this lane, checked (AUI-465) once anything was ever paired here: a session message of his
   * against the devices paired here; an Inbox entry, which nothing signs yet, unverified.
   */
  const laneCheck = (e: InboxLaneEvent): Promise<{ check: Check; repeat?: string }> | undefined => {
    if (!checking()) return undefined;
    if ((e.type === "session.message" || e.type === "session.taken") && !e.message.by)
      return checkSessionMessage({ ...e.message, session: e.session }, Date.now()).then((v) => {
        // Heard as it comes a second time: said, so it isn't acted on twice.
        const repeat = v.ok ? delivered(`workspace|session|${e.message.id}`) : undefined;
        return { check: checkOf(v), ...(repeat && { repeat }) };
      });
    if (e.type === "inbox.posted") return Promise.resolve({ check: checkOf({ ok: false, why: "unsigned" }) });
    return undefined;
  };
  const briefWith = (e: InboxLaneEvent, client: InboxClient, c?: { check: Check; repeat?: string }) => {
    const b = inboxBrief(e, (id) => placed.get(id), client.identity.agent, c?.check);
    return b && c?.repeat ? (repeated(b as Brief, c.repeat) as typeof b) : b;
  };
  /** The brief (possibly none), checked as heard now. */
  const briefOf = (e: InboxLaneEvent, client: InboxClient): Promise<ReturnType<typeof inboxBrief>> => {
    const replyTo = e.type === "inbox.posted" ? e.entry.replyTo : undefined;
    const check = laneCheck(e);
    if (!replyTo || placed.has(replyTo)) {
      if (check) return check.then((c) => briefWith(e, client, c));
      return Promise.resolve(inboxBrief(e, (id) => placed.get(id), client.identity.agent));
    }
    read ??= client
      .entries(true)
      .then((all) => all.forEach((x) => x.placement && !placed.has(x.id) && placed.set(x.id, x.placement)))
      .catch(() => {});
    return read.then(async () => briefWith(e, client, await check));
  };
  return { saw, briefOf };
}
