import { CloudError } from "./cloud-error.ts";
import { fromShell, PERSON_MS, ask } from "./shell-ask.ts";

// Agent sessions for the file this frame runs (alto.agents, the "agents" entry of alto.apis): the person's sessions on
// their hosts, as the shell answers for them. Alto's own sheet picks the host, the agent and the folder.

/** One of the person's agent sessions that has this frame's file open. */
export interface AgentSession {
  id: string;
  /** Its name when started here. Otherwise the agent and start day, e.g. "Codex, Dec 15" or "Session, Dec 15". */
  name: string;
  /** The host its agent runs on and the agent, as people call them ("Mac mini", "Claude Code", "Codex"); "" for neither. */
  host: string;
  provider: string;
  /**
   * "offline": Alto hasn't reached its host for half a minute or more, where the agent may go on. What it does comes back
   * with the host. Also one that none of the person's hosts lists, with `host` and `provider` "": nothing is known of its
   * agent ("starting" in its first minute).
   */
  state: "starting" | "working" | "idle" | "offline" | "ended" | "error";
  /** Experimental. The agent waits for the person on its host. */
  waits?: true;
  /** This app started it, from this file: the only kind it may end. */
  startedHere: boolean;
  /** Highly experimental: it may change or go without notice. This file may read its conversation and, if the host supports it, stop its turn. The app started it here and the person agreed. */
  conversation?: true;
  /** Highly experimental: it may change or go without notice. This file may also write to its agent (send). */
  writes?: true;
  /**
   * Experimental: it may change or go without notice. Why its agent doesn't answer now, where its host says: "limit",
   * its usage limit is used up until `until`; "asks", its start waits for the person's yes on its host; "stopped", it was
   * stopped there. None: nothing is known to hold it.
   */
  why?: "limit" | "asks" | "stopped";
  /** Experimental. With "limit": when the limit ends, ISO 8601. */
  until?: string;
}

/** Highly experimental: it may change or go without notice. One message of a session's conversation, oldest first. */
export interface AgentMessage {
  /** `app`: this app wrote it (alto.agents.send). */
  role: "user" | "app" | "assistant";
  text: string;
  /** What the agent called, with the text of the answer. It can hold private data from the person's other files and their host. */
  tools?: { name: string; arguments?: Record<string, unknown>; output?: string; failed?: true }[];
}

/**
 * Highly experimental: it may change or go without notice. The conversation of a session with `conversation`: fn gets all
 * of it, empty before the first message, and again each time it grows, while Alto is visible. Returns the unsubscribe.
 * onError ends the watch: this file can't read it any more ("no-session": it ended, or the file is no longer open in it or
 * is in Trash; "denied": the person took the permission back). A lost connection is no error: it goes on by itself.
 * After a reload, find the session in list() and watch again.
 */
export function watchConversation(id: string, fn: (messages: AgentMessage[]) => void, onError: (error: CloudError) => void): () => void {
  const watch = crypto.randomUUID();
  let stopped = false;
  const stop = () => {
    stopped = true;
    removeEventListener("message", hear);
  };
  const fail = (error: CloudError) => {
    if (stopped) return;
    stop();
    onError(error);
  };
  const hear = (e: MessageEvent) => {
    const d = e.data;
    if (!fromShell(e) || d?.type !== "alto:agent-conversation" || d.watch !== watch) return;
    if (d.error) fail(new CloudError(d.error, d.message));
    else fn(d.messages);
  };
  addEventListener("message", hear);
  const ready = ask("alto:agents-conversation", { op: "watch", session: id, watch }, PERSON_MS);
  void ready.catch(fail);
  return () => {
    if (stopped) return;
    stop();
    void ready.then(() => ask("alto:agents-conversation", { op: "unwatch", watch })).catch(() => {});
  };
}

/** The LiveWorkers this page opened (liveWorkers.open): alto.agents names the one, in a frame that runs no file. */
export const opened = new Set<string>();
/**
 * The file an alto.agents call is for, as the page names it: the one LiveWorker it opened. The shell takes it only in
 * a frame that runs no file (alto dev's), and only when it is this app's; a frame on a file always means that file.
 */
export const pageFile = (): { file?: string } => (opened.size === 1 ? { file: [...opened][0]! } : {});

/** alto.agents.watch's listeners, and the sessions they heard last, by id. */
export const agentWatchers = new Set<(s: AgentSession) => void>();
export let watchedAgents = new Map<string, AgentSession>();

/** The sessions as they are now: each listener hears each one that differs from the last heard, and each gone as ended. */
function heardAgents(sessions: AgentSession[]) {
  const now = new Map(sessions.map((s) => [s.id, s]));
  const changed = [
    ...sessions.filter((s) => JSON.stringify(watchedAgents.get(s.id)) !== JSON.stringify(s)),
    ...[...watchedAgents.values()].filter((s) => !now.has(s.id)).map(({ waits: _, ...s }) => ({ ...s, state: "ended" as const })),
  ];
  watchedAgents = now;
  for (const s of changed) for (const fn of [...agentWatchers]) fn(s);
}

function onAgentsMessage(e: MessageEvent) {
  const d = e.data as { type?: unknown; sessions?: unknown } | null;
  if (fromShell(e) && d?.type === "alto:agents" && Array.isArray(d.sessions)) heardAgents(d.sessions as AgentSession[]);
}

/** The pauses before the watch is asked for again after Alto couldn't answer it, the last one from then on. */
const WATCH_AGAIN_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000];
/**
 * What asking again won't change: the person said no, there is no Alto or no file to watch here, the app's manifest
 * doesn't name "agents", or the page is one Alto lets do no such thing (a file shown inside another app, a picture of one).
 */
const WATCH_OVER = new Set(["denied", "no-file", "unsupported", "no-shell", "not-declared", "read-only", "unavailable"]);
/** The watch asked for now: one that was stopped since, or replaced, counts for nothing when its answer comes. */
let watching = 0;
let watchAgain: ReturnType<typeof setTimeout> | undefined;

function askToWatch(mine: number, tries: number) {
  ask("alto:agents-watch", pageFile(), PERSON_MS).then(
    ({ sessions }) => mine === watching && heardAgents(sessions),
    (e: unknown) => {
      console.warn("alto.agents.watch:", e);
      // Alto was away, or couldn't read the sessions: nothing watches until it is asked again.
      if (mine !== watching || WATCH_OVER.has((e as { code?: string } | null)?.code ?? "")) return;
      watchAgain = setTimeout(() => askToWatch(mine, tries + 1), WATCH_AGAIN_MS[Math.min(tries, WATCH_AGAIN_MS.length - 1)]);
    },
  );
}

/**
 * The shell's watch, for the first listener: its answer is the sessions now (it may wait on the person's Allow), then it
 * posts them as they change. Where Alto couldn't answer, it is asked again by itself, with growing pauses, while anything
 * listens.
 */
export function startWatchingAgents() {
  addEventListener("message", onAgentsMessage);
  askToWatch(++watching, 0);
}

export function stopWatchingAgents() {
  removeEventListener("message", onAgentsMessage);
  watching++;
  clearTimeout(watchAgain);
  watchedAgents = new Map();
  void ask("alto:agents-unwatch", pageFile()).catch(() => {});
}

/** A line a draft logged (alto.drafts.logs): `level` "system" is Alto's own word, such as that it started again. */
export type DraftLog = { seq: number; level: "log" | "info" | "warn" | "error" | "debug" | "system"; text: string };
