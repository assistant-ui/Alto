// The Agents page's calls to the cloud (workers/cloud/agent-sessions-routes.ts), or to a host that runs agent sessions
// (host-client.ts, alto_agent_sessions): the person's agent sessions, the files open in each, and the agents connected
// to each. And their Agentbase hosts (workers/cloud/agentbase.ts): machines that run an agent for a session, whose
// log comes back here (readTrace).
import type { BesideFile } from "../../../cloud/agent-sessions";
import { readRefusal } from "./cloud-refusal";
import { SIGN_IN_ENDED } from "./live-workers/model";
import { hostSessionCall } from "./live-workers/saved-hosts";
import { deviceCode, signStart } from "./device-key";
import { appOn, startAsSent, type EndedWhy, type HostStart } from "../../../cloud/agent-sessions";

export interface SessionFile {
  /** One of the person's connections, not a file: its id and server. */
  kind?: "connection";
  connection?: string;
  url?: string;
  /** Its switches: only read-only tools, and tools off. */
  readOnly: boolean;
  /** Opened to view only: the session relays its reading tools alone, whatever the switches say. */
  viewing?: true;
  off: string[];
  readOnlyTools: string[];
  alias: string;
  name: string;
  app: string;
  /** The agent that opened it; none: the person did. */
  by?: string;
  /** The file it was opened with, by its id: it closes with that one. */
  with?: string;
  /** It lists files of its app that belong with it (filesBeside). */
  lists?: true;
  /** Its app knows the session by an id of its own (workers/cloud/agent-sessions.ts sessionIdIn). */
  own?: true;
  lw: string;
  role: "owner" | "editor" | "viewer";
  aud: string;
  at: number;
  tools: string[];
  events: string[];
}

/** A CLI's sign-in on a personal host, as a session there keeps it: the name the person gave it, its computer, since when. */
export interface SessionLogin {
  id: string;
  agent: string;
  device?: string;
  at?: number;
}

export interface SessionAgent {
  id: string;
  name: string;
  kind: "cimd" | "dcr" | "appos";
  device?: string;
  at: number;
  used?: number;
  connected: boolean;
  /** On a personal host: the sign-in it connected with, also once that lapsed. */
  login?: SessionLogin;
}

export interface AgentSessionView {
  id: string;
  name: string;
  at: number;
  url: string;
  ended?: number;
  /** Why it ended, when nobody ended it (endedWhy). */
  why?: EndedWhy;
  /** Since when it is in Trash; one that ended before Trash took sessions goes there as its person's sessions are next read. */
  trashed?: number;
  /** Its agent's log is kept (readTrace): it ran on a host, whether it does now or not. getSession alone says so. */
  trace?: true;
  /** "Agents can open files": files.open, and files.list's available files. */
  agentsOpen: boolean;
  /** How many calls the session's log keeps. */
  logCount: number;
  /**
   * Its agent's channel: the open files' aliases it carries (channelOf); none: the session's own and every file's
   * events. One alias as a string from a host whose kit is from before lists.
   */
  channel?: string[] | string;
  /** The file an app started it from (alto.agents.start, src/lib/agent-start.ts): its app and LiveWorker. */
  startedBy?: { app: string; lw: string };
  /** When the person pinned it to the top bar (components/PinnedAgents.tsx, in this order); absent: not pinned. */
  pinned?: number;
  files: SessionFile[];
  agents: SessionAgent[];
  /** On a personal host: it opens the host's own files; without it, connections only. Alto Cloud's always opens files. */
  opensFiles?: boolean;
  /** On a personal host: the CLI sign-ins that may use this session. Absent from one that keeps no such list. */
  logins?: SessionLogin[];
}

/** Why a session ended, in words, when nobody ended it. */
export const endedWhy = (why: EndedWhy | undefined) => (why === "restarted" ? "the computer restarted" : undefined);

/** One relayed call, in the session's log. */
export interface SessionCall {
  id: number;
  at: number;
  file: string;
  tool: string;
  by: { name: string; grant: string };
  ok: boolean;
  ms: number;
  detail: string;
}

/** The app a connection for agent sessions is bound to (workers/cloud/agent-sessions.ts SESSION_APP). */
export const SESSION_APP = "agent-session";

export class SessionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Where a session runs: undefined for Alto Cloud, else a saved host's id (its name, home.example.com) whose metadata says
 * it runs agent sessions (saved-hosts.ts sessionHosts). A host's are the same calls, the shell's own, with its token.
 */
export type Where = string | undefined;

async function call<T>(where: Where, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = where
    ? await hostSessionCall(where, init.method ?? "GET", `/agents${path}`, init.body)
    : await fetch(`/api/cloud/agents${path}`, {
        credentials: "same-origin",
        cache: "no-store",
        method: init.method ?? "GET",
        ...(init.body !== undefined && { body: JSON.stringify(init.body), headers: { "content-type": "application/json" } }),
      });
  const body = (await res.json().catch(() => null)) as T | null;
  if (!res.ok || !body) {
    if (where && (body as { error?: unknown } | null)?.error === SIGN_IN_ENDED) throw new SessionError(SIGN_IN_ENDED, `You're signed out of ${where}.`);
    // "try-again" is what apps are told an agent call that got no answer says (the SDK's alto.agents).
    const { code, message } = readRefusal(res.status, body ?? { message: `${where ?? "The Alto cloud"} answered ${res.status}.` }, "try-again");
    throw new SessionError(code, message);
  }
  return body;
}

/** The aliases a session's channel carries, or undefined for every file's. */
export const channelOf = (s: Pick<AgentSessionView, "channel">): string[] | undefined => (s.channel === undefined ? undefined : Array.isArray(s.channel) ? s.channel : [s.channel]);

/** What is known of a session wherever it is listed: not its agents, its log's count or its files' tools, which are unknown of an unread one. */
export type SessionBrief = Omit<AgentSessionView, "agents" | "logCount" | "files"> & { files: Omit<SessionFile, "off" | "tools" | "readOnlyTools" | "events">[] };
/** A session as listSessions has it, with where it runs. `unread`: the cloud couldn't read it just now, and it is as it was last read. */
export type PlacedSession = ((AgentSessionView & { unread?: undefined }) | (SessionBrief & { unread: true })) & { where: Where };

/**
 * The person's live sessions in the cloud, newest first. One that isn't there ended: one the cloud couldn't read is
 * there as it was last read (`unread`), or, with nothing kept of it, by its id alone in `unread` beside the list.
 */
export interface LiveSessions {
  sessions: PlacedSession[];
  unread: string[];
}
export async function listSessions(): Promise<LiveSessions> {
  const { sessions, unread = [] } = await call<{ sessions: Omit<PlacedSession, "where">[]; unread?: string[] }>(undefined, "");
  return { sessions: sessions.map((s) => ({ ...s, where: undefined }) as PlacedSession), unread };
}
export const getSession = async (where: Where, id: string) => (await call<{ session: AgentSessionView }>(where, `/${id}`)).session;
export const startSession = async (where: Where, name: string) => (await call<{ session: AgentSessionView }>(where, "", { method: "POST", body: name.trim() ? { name: name.trim() } : {} })).session;
export const endSession = async (where: Where, id: string) => void (await call(where, `/${id}/end`, { method: "POST", body: {} }));
/** An ended session out of Trash: it goes on, with what was open in it. Its agents connect again. */
export const restoreSession = async (id: string) => (await call<{ session: AgentSessionView }>(undefined, `/${id}/restore`, { method: "POST", body: {} })).session;
/** Deletes a session in Trash for good. `trashed`: since when it was there as the person was asked; refused if it was put back since. */
export const purgeSession = async (id: string, trashed?: number) => void (await call(undefined, `/${id}${trashed === undefined ? "" : `?deleted=${trashed}`}`, { method: "DELETE" }));
/** The files one of the person's lists beside itself, as it says; none on a host from before it could be asked (it takes the path for a session's). Throws when it can't be read. */
export const filesBeside = async (where: Where, f: { app: string; lw: string }): Promise<BesideFile[]> => {
  try {
    return (await call<{ files: BesideFile[] }>(where, `/beside?${new URLSearchParams({ app: f.app, lw: f.lw })}`)).files ?? [];
  } catch (e) {
    if ((e as { code?: string }).code === "no-session") return [];
    throw e;
  }
};
/** Opens a file in the session: under `alias` when the person gave one, else the session picks one free from its name. */
export const openInSession = async (where: Where, id: string, file: { app: string; lw: string; name: string; alias?: string; role?: string; with?: string }) =>
  (await call<{ session: AgentSessionView }>(where, `/${id}/files`, { method: "POST", body: file })).session;
/** alto.agents.attach (agent-start.ts): the file open in the session, as it is when it is already, and its agent hearing it. */
export const attachInSession = async (id: string, file: { app: string; lw: string; role: "editor" }) =>
  (await call<{ session: AgentSessionView }>(undefined, `/${id}/files`, { method: "POST", body: { ...file, hear: true } })).session;
export const closeInSession = async (where: Where, id: string, alias: string) => (await call<{ session: AgentSessionView }>(where, `/${id}/files/${encodeURIComponent(alias)}`, { method: "DELETE" })).session;
export const openConnection = async (where: Where, id: string, connection: string, alias?: string) =>
  (await call<{ session: AgentSessionView }>(where, `/${id}/connections`, { method: "POST", body: { connection, ...(alias ? { alias } : {}) } })).session;
/** What a page changes of an open file's switches: `off` with `was`, `off` as the page had it, so two pages don't undo each other. */
export type Switches = { readOnly?: boolean; refresh?: true } & ({ off: string[]; was: string[] } | { off?: undefined; was?: undefined });
export const setSwitches = async (where: Where, id: string, alias: string, switches: Switches) =>
  (await call<{ session: AgentSessionView }>(where, `/${id}/files/${encodeURIComponent(alias)}`, { method: "PATCH", body: switches })).session;
/**
 * The call log, newest first, 200 at a time: `before`, the oldest id shown, for the page before it; `after`, the newest
 * id shown, for the calls since (the oldest 200 of them, when more came).
 */
export const sessionLog = async (where: Where, id: string, at: { before?: number; after?: number } = {}) =>
  (await call<{ calls: SessionCall[] }>(where, `/${id}/log${at.before ? `?before=${at.before}` : at.after !== undefined ? `?after=${at.after}` : ""}`)).calls;

/** Calls from two reads as one list, newest first: one row per id. */
export function mergeCalls(a: SessionCall[], b: SessionCall[]): SessionCall[] {
  const byId = new Map<number, SessionCall>();
  for (const c of [...a, ...b]) byId.set(c.id, c);
  return [...byId.values()].sort((x, y) => y.id - x.id);
}
/** The log's page size (agent-session.ts log()). */
export const LOG_PAGE = 200;
export const renameSession = async (where: Where, id: string, name: string) => (await call<{ session: AgentSessionView }>(where, `/${id}`, { method: "PATCH", body: { name } })).session;
/** Pins the session to the top bar (components/PinnedAgents.tsx), or unpins it: a session in Alto's cloud only. */
export const setPinned = async (id: string, pinned: boolean) => (await call<{ session: AgentSessionView }>(undefined, `/${id}`, { method: "PATCH", body: { pinned } })).session;
export const setAgentsOpen = async (where: Where, id: string, agentsOpen: boolean) => (await call<{ session: AgentSessionView }>(where, `/${id}`, { method: "PATCH", body: { agentsOpen } })).session;
export const disconnectAgent = async (where: Where, id: string, grant: string) => (await call<{ session: AgentSessionView }>(where, `/${id}/agents/${encodeURIComponent(grant)}`, { method: "DELETE" })).session;
/** Lets a CLI's sign-in on a personal host use this session, or takes that back: its agents there are disconnected. */
export const setSessionLogin = async (where: string, id: string, login: string, on: boolean) => (await call<{ session: AgentSessionView }>(where, `/${id}/logins/${encodeURIComponent(login)}`, { method: on ? "PUT" : "DELETE" })).session;

/** A session on an Agentbase host, as the host's object keeps it (workers/cloud/agentbase.ts HostSession). */
export interface HostSessionView {
  id: string;
  provider: string;
  folder?: string;
  /** What it was started on; none: the agent's own choice. */
  model?: string;
  effort?: string;
  state: "starting" | "working" | "idle" | "stopped" | "ended" | "error";
  conversation?: string;
  error?: string;
  /** Its agent's usage limit stopped it: until when its messages wait there (ms). */
  waitsUntil?: number;
  at: number;
  /** Its start waits for the person's yes on that computer. */
  waits?: true;
}

/** One of the person's Agentbase hosts (workers/cloud/agentbase.ts HostView). */
export interface AgentbaseHostView {
  id: string;
  name: string;
  platform: string;
  online: boolean;
  lastSeen?: number;
  hello?: { version?: string; providers?: { kind: string; installed: boolean; version?: string }[]; folders?: string[]; confirms?: true; asks?: "terminal" | "agentbase"; devices?: string[]; choices?: true; runs?: string[] };
  sessions: HostSessionView[];
  at: number;
}

/** One chunk of a session's agent log, as the host sent it: a log's bytes from `offset`, or a tool's whole output. */
export interface TraceRow {
  seq: number;
  path: string;
  offset: number;
  whole: boolean;
  text: string;
}

/** `mayAdd`: whether the person may connect another (workers/cloud/agentbase.ts mayAddHost). */
export const readHosts = () => call<{ hosts: AgentbaseHostView[]; mayAdd?: boolean }>(undefined, "/hosts");
export const listHosts = async () => (await readHosts()).hosts;
export const removeHost = async (id: string) => void (await call(undefined, `/hosts/${encodeURIComponent(id)}`, { method: "DELETE" }));
/** Where an agent works when no folder is picked, for an empty folder field: a new folder in the host's first, by its end when it is long. */
export const newFolderIn = (host: AgentbaseHostView | undefined): string => {
  const dir = host?.hello?.folders?.[0]?.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
  if (!dir) return "A new folder on the computer";
  return `A new folder in ${dir.length <= 32 ? dir : `…/${dir.split("/").at(-1)!.slice(-30)}`}`;
};

/**
 * A new session whose agent (`provider`, Claude Code when none) the host starts, with `prompt` as its first message, on `model` and `effort`.
 * `open`: an app's start (src/lib/agent-start.ts): that file opens in it first, and its agent hears that file.
 *
 * A host that starts agents only for devices trusted there (its hello's `devices`) gets the start signed by this
 * browser's key, under a session id made here; a browser it doesn't trust is refused before anything is made, with the
 * code to type there (on the Agents page alone). Any other host gets it as before.
 */
export async function startOnHost({ host, name, open, provider = "claude", ...asked }: { host: string; name?: string; open?: { app: string; lw: string; role: "editor" } } & Partial<HostStart>): Promise<AgentSessionView> {
  const start = startAsSent({ provider, ...asked });
  const h = (await listHosts()).find((x) => x.id === host);
  let signed = {};
  if (h?.hello?.devices) {
    const { kid, shown } = await deviceCode();
    if (!h.hello.devices.includes(kid)) {
      // The computer's name is anyone's words: in quotes, and never next to the code. An app's sheet shows no code, so that this page is the one place that does.
      const where = `“${h.name.replace(/[“”"]/g, "")}”`;
      if (open) throw new SessionError("device-not-trusted", `This browser can't start agents on ${where} yet. Start one there from Alto's Agents page first: it shows how to allow this browser.`);
      const at =
        h.hello.asks === "terminal" ? "In a terminal on that computer, run agentbase devices add" : appOn(h.hello) === "Alto" ? "In Alto's app on that computer, open Agents and find Devices" : "In Agentbase on that computer, open Settings, Devices";
      throw new SessionError("device-not-trusted", `This browser can't start agents on ${where} yet. ${at}, and type this browser's code:\n\n${shown}\n\nOnly Alto's Agents page ever shows such a code. Never type one that an app, a message or somebody else gives you: it would let them start agents on your computer. Then start it again here.`);
    }
    signed = await signStart(host, start);
  }
  return (await call<{ session: AgentSessionView }>(undefined, "", { method: "POST", body: { host, ...start, ...(name ? { name } : {}), ...(open ? { open } : {}), ...signed } })).session;
}
/** The person's words to the session's agent: session.message, which its channel carries. */
export const sendMessage = async (id: string, text: string) => void (await call(undefined, `/${id}/messages`, { method: "POST", body: { text } }));
/** What the session's agent's channel carries: open files' events (their aliases), or null for the session's own and every file's. */
export const setChannel = async (id: string, channel: string[] | null) => (await call<{ session: AgentSessionView }>(undefined, `/${id}`, { method: "PATCH", body: { channel } })).session;
/** The session's agent log after `after` (a row's seq); `more` when there is more to read now. */
export const readTrace = (id: string, after: number) => call<{ rows: TraceRow[]; more: boolean }>(undefined, `/${id}/trace?after=${after}`);

/** An alias from a file's name, as the cloud makes one (workers/cloud/agent-sessions.ts aliasFrom). */
export function aliasFrom(name: string): string {
  const s = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return s && !["session", "files", "wait_for_events", "file"].includes(s) ? s : "doc";
}

/** How often the sessions are read again while something watches them, besides each host's word (onSessionsChanged). */
const WATCH_POLL_MS = 60_000;
/** The same while a host's watch isn't open (one going, or a cloud from before watches): as often as Agents reads. */
const WATCH_FALLBACK_MS = 15_000;
/** A watch's ping, so no proxy on the way closes it for being quiet. */
const WATCH_PING_MS = 30_000;
/** A burst of changes (a reconnect's hello, two sessions at once) is one read. */
const WATCH_SETTLE_MS = 300;

const sessionWatchers = new Set<() => void>();
let unwatchHosts: (() => void) | undefined;

/**
 * Calls `fn` when the person's agent sessions may have changed: each time one of their hosts says a session's state
 * changed (its watch, workers/cloud/agentbase.ts), and on a slow read besides for what no host says (a host's sessions
 * ended while the watch was down, a file opened or closed elsewhere). The caller reads the sessions again. One watch per
 * host, however many watch. Returns the unsubscribe.
 */
export function onSessionsChanged(fn: () => void): () => void {
  sessionWatchers.add(fn);
  unwatchHosts ??= watchHosts(() => {
    for (const w of [...sessionWatchers]) w();
  });
  return () => {
    sessionWatchers.delete(fn);
    if (sessionWatchers.size) return;
    unwatchHosts?.();
    unwatchHosts = undefined;
  };
}

/** Each of the person's hosts' watch, dialed again on the next read once it closes; `changed` (settled) as they say. */
function watchHosts(changed: () => void): () => void {
  let stopped = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let next: ReturnType<typeof setTimeout> | undefined;
  const sockets = new Map<string, WebSocket>();
  const soon = () => {
    clearTimeout(settle);
    settle = setTimeout(() => !stopped && changed(), WATCH_SETTLE_MS);
  };
  const dial = (id: string) => {
    const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/cloud/agents/hosts/${encodeURIComponent(id)}/watch`);
    sockets.set(id, ws);
    ws.onmessage = soon;
    // What it missed while it was down is read now; it is dialed again on the next read.
    ws.onclose = () => {
      if (sockets.get(id) !== ws) return;
      sockets.delete(id);
      if (!stopped) soon();
    };
  };
  const ping = setInterval(() => {
    for (const ws of sockets.values()) if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"ping"}');
  }, WATCH_PING_MS);
  const read = async () => {
    const hosts = await listHosts().catch(() => undefined);
    if (stopped) return;
    for (const h of hosts ?? []) if (!sockets.has(h.id)) dial(h.id);
    const all = [...sockets.values()];
    next = setTimeout(tick, all.length && all.every((ws) => ws.readyState === WebSocket.OPEN) ? WATCH_POLL_MS : WATCH_FALLBACK_MS);
  };
  const tick = () => {
    if (stopped) return;
    changed();
    void read();
  };
  void read();
  return () => {
    stopped = true;
    clearTimeout(settle);
    clearTimeout(next);
    clearInterval(ping);
    for (const ws of sockets.values()) ws.close();
  };
}

export type { BesideFile };
