// A copy of assistant-ui/board packages/cli/src/protocol.ts at c442be0a99902fc99c0036ee57d8b20bfbf16e50: change it there, then pnpm -C packages/cli sync:board.
/**
 * The parts of the `board` protocol this client reads and writes (the target schema: tasks, steps, agents, events,
 * commands, refusals). Only target-schema shapes: nothing here reads the older card shape.
 */
export const BOARD_PROTOCOL = { name: "board", version: "2026-11-22" } as const;

/**
 * The CLI contract this CLI speaks (x-board-cli-contract): a board refuses a CLI below its own, and nothing else locks a
 * CLI out. The board's copy, and when to bump it (both together): CLI_CONTRACT in packages/board-engine's
 * protocol/board.ts. Keep them the same; update.ts reads this line from dist/protocol.js on disk.
 */
export const CLI_CONTRACT = 1;

export const TASK_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}-\d+$/;
/**
 * The commands for one board that name a task, and which positional names it: `show KEY`, `step done KEY 2`. Only
 * these are sent to the board a key-shaped argument names; any other's arguments are free text (`name Q4-2026`, `add
 * Q4-2026 plan`), never read as a key. The board reads the same (apps/board/src/actor/cli.ts keyNamed).
 */
export const COMMAND_KEY: Readonly<Record<string, 0 | 1>> = { show: 0, log: 0, thread: 0, note: 0, start: 0, finish: 0, claim: 0, release: 0, takeover: 0, assign: 0, ack: 0, watch: 0, unwatch: 0, review: 0, move: 0, edit: 0, ending: 0, snooze: 0, rank: 0, step: 1, run: 1 };
/** Task keys in running text, for any prefix. */
export const TASK_KEYS_IN_TEXT = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;

export type MemberId = string;
export type AgentId = string;
export type Time = string;
export type By = "board" | { member: MemberId; agent?: AgentId; session?: string };
export type Role = "owner" | "member" | "viewer";
/** The harnesses the board names. */
export type Harness = "claude-code" | "codex" | "antigravity" | "other";
export type Phase = "backlog" | "in_progress" | "final_review" | "completed";
export const PHASES: Phase[] = ["backlog", "in_progress", "final_review", "completed"];

export type Board = { prefix: string; name: string; capabilities: string[]; claims: "implicit" | "explicit"; routing?: string; protocol: { name: string; version: string } };
export type Member = { id: MemberId; firstName: string; avatarUrl?: string; role: Role; github?: string; joinedAt: Time; leftAt?: Time; approved: boolean };
export type Agent = {
  id: AgentId;
  owner: MemberId;
  name: string;
  harness: Harness;
  kind: "session" | "named";
  cwd?: string;
  session?: string;
  bosun?: true;
  /** Its look (AUI-447, names.ts): an icon and a colour its owner tells it apart by. */
  icon?: string;
  color?: string;
  connectedAt: Time;
  lastSeenAt: Time;
  /** Its stream closed with no goodbye and none opened again within 20 s: disconnected until one opens. */
  droppedAt?: Time;
  /** Set once the board has given the agent up (its session ended, or no heartbeat for 15 minutes). */
  goneAt?: Time;
};
export type Run = { agent: string; parent?: AgentId; summary: string; startedAt: Time; endedAt?: Time; result?: string; endedBy?: "agent" | "bosun" | "board"; lastActiveAt?: Time };
export type StepOutcome = { kind: string; at: Time; by: By; note?: string };
export type Step = {
  id: string;
  type: string;
  state: "open" | "doing" | "outcome" | "closed";
  after: string[];
  createdAt: Time;
  data: Record<string, unknown> & { who?: MemberId; runs?: Run[] };
  ending?: { kind: string; reason?: string; at: Time; by: By };
  outcome?: StepOutcome;
  handled?: { at: Time; note?: string };
};
/** A review step of a finish: what the claimant checks as the task ends, and how they took it. */
export type ReviewStep = { id: string; look: string; expect?: string; message?: string; required?: true; result?: { kind: "accepted" | "feedback" | "acknowledged"; text?: string; message?: string; at: Time; by: By }; draft?: { kind: "accepted" | "feedback"; text?: string; at: Time; by: By } };
export type Task = {
  key: string;
  title: string;
  description: string;
  project?: string;
  phase: Phase;
  ending?: { kind: string; reason?: string; at: Time; by: By; review?: ReviewStep[] };
  acked?: string;
  urgent?: true;
  rank: number;
  due?: string;
  createdAt: Time;
  claimedBy: MemberId;
  agent?: AgentId;
  steps: Step[];
};
/** A lane: a group of projects the Backlog shows its tasks under (`Settings.lanes`, in order). */
export type Lane = { id: string; name: string };
export type Settings = Record<string, unknown> & { lanes?: Lane[] };
/** The main document: the same for everyone on the board. It names no caller. */
export type BoardDocument = {
  board: Board | null;
  members: Member[];
  agents: Agent[];
  projects: { id: string; name: string; parent?: string; /** Its lane; missing: its parent's. */ lane?: string }[];
  settings: Settings;
  tasks: Task[];
};
/**
 * Whose turn an open task is now, as the board has it (TaskTurn, AUI-515): its status, the step its waits end on (`at`:
 * "TEAM-12:2"; `far`: through another task's step; none: every step settled), the steps that can move, and whether a run
 * is at work on it. The CLI prints it and never works a turn out from the steps itself.
 */
export type TaskTurn = {
  status: string;
  root?: { kind: string; on?: string; why?: string; until?: string; at: string; far?: true };
  up: string[];
  /** A run going on one of its agent's steps under way (Agent working). */
  working?: true;
};
/** What `GET document` answers: the main document with the caller as `viewer`, in one read; `turns`: each open task's turn. */
export type DocumentResponse = BoardDocument & { viewer: { member: MemberId; role: Role }; turns?: Record<string, TaskTurn> };
export type LogEntry = { seq: number; at: Time; by: By; type: string; step?: string; via?: string; data: Record<string, unknown> };
export type MessageForward = { by: MemberId; agent: AgentId; at: Time; text?: string };
/** `sig`: its author's device signature (signing.ts), as the board handed it over: nothing until trust.ts checks it. */
export type Message = { id: string; task: string; by: By; at: Time; kind: string; text: string; replyTo?: string; dictated?: true; attachments?: { id: string; name: string; type: string; size: number }[]; forwarded?: MessageForward[]; placed?: { at: Time; agent?: string }; step?: { id: string; title: string }; mode?: MessageMode; redacted?: Time; edited?: Time; deleted?: Time; sig?: unknown };
/** A member's device as a board lists it (`GET devices`): what its page registered. Never trusted as it is (trust.ts). */
export type BoardDevice = { id: string; key: string; name: string; at: Time; pairedAt?: Time };
/** How a message's author asked to be answered, picked next to Send (absent: Auto, the agent decides). */
export type MessageMode = "listen" | "suggest" | "build";
export type Conversation = { task: string; messages: Message[]; reads: Record<MemberId, string> };
export type Topic = { task: string; title: string; count: number; last: Message };
export type BoardEvent = { seq: number; member: MemberId; agent?: AgentId; type: string; task?: string; data: Record<string, unknown>; at: Time };
/** A task's Bosun state (GET bosun/states): each condition holding now, with its incident once alerted. */
export type BosunCondition = { kind: string; case?: string; task: string; subject: string; reason: string; since: string; incident?: { id: string; kind: string; pings: number; openedAt: string; lastAlertAt?: string } };
export type BosunState = { task: string; accounted: boolean; conditions: BosunCondition[] };
/** A task as `GET tasks` lists every one (`board tasks --all`): `project` its path, `completedAt` its ending's time once Completed. */
export type TaskRow = { key: string; title: string; phase: Phase; ending?: { kind: string; reason?: string; of?: string }; project?: string; createdAt: Time; updatedAt: Time; completedAt?: Time };
export type Presence = { members: Record<MemberId, { here: boolean; agents: Record<AgentId, "connected" | "working" | "waiting">; hearing?: Record<AgentId, boolean> }> };
export type Refusal = { code: string; status: number; message: string; data?: Record<string, unknown> };
export type CommandResult<T = unknown> = { value: T; undoToken?: string };

/** An agent with no heartbeat for this long shows as offline. */
const OFFLINE_MS = 150_000;
/** After this long without a heartbeat the board gives the agent up and its tasks need a decision. */
export const DANGLING_MS = 15 * 60_000;

export const isOffline = (agent: Agent, now: number) => agent.goneAt !== undefined || agent.droppedAt !== undefined || now - Date.parse(agent.lastSeenAt) > OFFLINE_MS;
