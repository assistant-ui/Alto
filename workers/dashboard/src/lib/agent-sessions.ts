// The Agents tab's calls to the cloud (workers/cloud/agent-sessions-routes.ts): the person's agent sessions, the files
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
  lines: { claude: string; codex: string; launcher: string; headless: string };
  files: SessionFile[];
  agents: SessionAgent[];
  /** Agents' asks for a connection (session.request_connection). */
  asks: { id: string; name: string; url: string; by: string; at: number }[];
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
export const sessionLog = async (id: string) => (await call<{ calls: SessionCall[] }>(`/${id}/log`)).calls;
export const dismissAsk = async (id: string, ask: string) => (await call<{ session: AgentSessionView }>(`/${id}/asks/${encodeURIComponent(ask)}`, { method: "DELETE" })).session;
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
  return s && !["session", "wait_for_events", "file"].includes(s) ? s : "file";
}
