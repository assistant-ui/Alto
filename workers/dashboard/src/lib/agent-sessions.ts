// The Agents page's calls to the cloud (workers/cloud/agent-sessions-routes.ts): the person's agent sessions, the files
// open in each, and the agents connected to each.

export interface SessionFile {
  /** One of the person's connections, not a file: its id and server. */
  kind?: "connection";
  connection?: string;
  url?: string;
  /** Its switches: only read-only tools, and tools off. */
  readOnly: boolean;
  off: string[];
  readOnlyTools: string[];
  alias: string;
  name: string;
  app: string;
  /** The agent that opened it; none: the person did. */
  by?: string;
  lw: string;
  role: "owner" | "editor" | "viewer";
  aud: string;
  at: number;
  tools: string[];
  events: string[];
}

export interface SessionAgent {
  id: string;
  name: string;
  kind: "cimd" | "dcr" | "appos";
  device?: string;
  at: number;
  used?: number;
  connected: boolean;
}

export interface AgentSessionView {
  id: string;
  name: string;
  at: number;
  url: string;
  ended?: number;
  /** "Agents can open files": files.open, and files.list's available files. */
  agentsOpen: boolean;
  /** How many calls the session's log keeps. */
  logCount: number;
  files: SessionFile[];
  agents: SessionAgent[];
}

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

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/cloud/agents${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers: init.body ? { "content-type": "application/json" } : undefined,
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok || !body) throw new SessionError(body?.error ?? "error", body?.message ?? `The appOS cloud answered ${res.status}.`);
  return body;
}

export const listSessions = async () => (await call<{ sessions: AgentSessionView[] }>("")).sessions;
export const getSession = async (id: string) => (await call<{ session: AgentSessionView }>(`/${id}`)).session;
export const startSession = async (name: string) => (await call<{ session: AgentSessionView }>("", { method: "POST", body: JSON.stringify(name.trim() ? { name: name.trim() } : {}) })).session;
export const endSession = async (id: string) => void (await call(`/${id}/end`, { method: "POST", body: "{}" }));
export const openInSession = async (id: string, file: { app: string; lw: string; name: string; alias: string; role?: string }) =>
  (await call<{ session: AgentSessionView }>(`/${id}/files`, { method: "POST", body: JSON.stringify(file) })).session;
export const closeInSession = async (id: string, alias: string) => (await call<{ session: AgentSessionView }>(`/${id}/files/${encodeURIComponent(alias)}`, { method: "DELETE" })).session;
export const openConnection = async (id: string, connection: string, alias?: string) =>
  (await call<{ session: AgentSessionView }>(`/${id}/connections`, { method: "POST", body: JSON.stringify({ connection, ...(alias ? { alias } : {}) }) })).session;
export const setSwitches = async (id: string, alias: string, switches: { readOnly?: boolean; off?: string[] }) =>
  (await call<{ session: AgentSessionView }>(`/${id}/files/${encodeURIComponent(alias)}`, { method: "PATCH", body: JSON.stringify(switches) })).session;
/**
 * The call log, newest first, 200 at a time: `before`, the oldest id shown, for the page before it; `after`, the newest
 * id shown, for the calls since (the oldest 200 of them, when more came).
 */
export const sessionLog = async (id: string, at: { before?: number; after?: number } = {}) =>
  (await call<{ calls: SessionCall[] }>(`/${id}/log${at.before ? `?before=${at.before}` : at.after !== undefined ? `?after=${at.after}` : ""}`)).calls;

/** Calls from two reads as one list, newest first: one row per id. */
export function mergeCalls(a: SessionCall[], b: SessionCall[]): SessionCall[] {
  const byId = new Map<number, SessionCall>();
  for (const c of [...a, ...b]) byId.set(c.id, c);
  return [...byId.values()].sort((x, y) => y.id - x.id);
}
/** The log's page size (agent-session.ts log()). */
export const LOG_PAGE = 200;
export const renameSession = async (id: string, name: string) => (await call<{ session: AgentSessionView }>(`/${id}`, { method: "PATCH", body: JSON.stringify({ name }) })).session;
export const setAgentsOpen = async (id: string, agentsOpen: boolean) => (await call<{ session: AgentSessionView }>(`/${id}`, { method: "PATCH", body: JSON.stringify({ agentsOpen }) })).session;
export const disconnectAgent = async (id: string, grant: string) => (await call<{ session: AgentSessionView }>(`/${id}/agents/${encodeURIComponent(grant)}`, { method: "DELETE" })).session;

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
  return s && !["session", "files", "wait_for_events", "file"].includes(s) ? s : "file";
}
