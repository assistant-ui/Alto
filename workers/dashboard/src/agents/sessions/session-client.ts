// The Agents page's calls to the cloud (workers/cloud/agents/sessions/routes.ts), or to a host that runs agent sessions
// (host-client.ts, alto_agent_sessions): the person's agent sessions, the files open in each, and the agents connected
// to each. And their Agentbase hosts (workers/cloud/agents/sessions/agentbase.ts): machines that run an agent for a session, whose
// log comes back here (readTrace).
import type { BesideFile, ToolAccess } from "../../../../cloud/agents/sessions/protocol";
import type { SessionPair, SessionStarter } from "../../../../cloud/agents/sessions/session-core";
import { PartError } from "../../platform/browser/stale-chunks";
import { brokeOff, neverSent, noAnswer as cloudSilent, readRefusal } from "../../platform/cloud/refusal";
import { CLOUD, SIGN_IN_ENDED, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { limited, type Asked } from "../../platform/cloud/answer-limit";
import { hostSessionCall } from "../../runtime/live-workers/saved-hosts";
import { noteStart, sendCommand, shownNameOf, nameRefused, outcomeOf, refusedOpens, type Sent } from "./agent-commands";
import { HOST_ID } from "../../../../cloud/agents/sessions/protocol";
import { isConversation } from "../../../../cloud/agents/sessions/hidden";
import { signHide, signResume, signStart, thisDevice, type ThisDevice } from "../../account/identity/device-key";
import type { HostSessionView, HostView as AgentbaseHostView } from "../../../../cloud/agents/sessions/agentbase";
import { resumeAsSent, startAsSent, type EndedWhy, type HostResume, type HostStart } from "../../../../cloud/agents/sessions/protocol";
import { ShellError } from "../../platform/telemetry/shell-error";
import { personNow } from "../../account/session";
import { quotedName } from "../../../../../packages/protocol/src/shown-name";

export interface SessionFile {
  /** One of the person's connections, not a file: its id and server. */
  kind?: "connection";
  connection?: string;
  url?: string;
  /** Only the names selected, including none. Absent on older servers and in the other modes. */
  selected?: string[];
  readOnly: boolean;
  /** Opened to view only: the session relays its reading tools alone, whatever the switches say. */
  viewing?: true;
  off: string[];
  /** Its server lists more tools than a session takes: `tools` are the first of them. */
  moreTools?: true;
  /** What is wrong with its tools as its server describes them, a line a tool, for its developer. Absent on older servers. */
  toolFaults?: string[];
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
  /** Its app knows the session by an id of its own (workers/cloud/agents/sessions/protocol.ts sessionIdIn). */
  own?: true;
  lw: string;
  role: "owner" | "editor" | "viewer";
  aud: string;
  at: number;
  tools: string[];
  events: string[];
  /** The events of it the session hears, as <alias>.<event>. Absent on a host from before subscriptions: all of them. */
  subscriptions?: { event: string; /** Its app's own choice, as it was opened. */ onOpen?: true }[];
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
  /** Its agent's computer couldn't be told to stop it: Alto tries again by itself, or gave up. */
  stop?: "trying" | "failed";
  /** Its agent's log is kept (readTrace): it ran on a host, whether it does now or not. getSession alone says so. */
  trace?: true;
  /** "Agents can open files": files.open, and files.list's available files. */
  agentsOpen: boolean;
  /** Older servers would ignore access when opening a file or connection. */
  toolAccess?: true;
  /** How many calls the session's log keeps. */
  logCount: number;
  /** The file an app started it from (alto.agents.start, src/agents/sessions/agent-start.ts): its app and LiveWorker. */
  startedBy?: SessionStarter;
  /** The session on another server that goes with this one, as this one says: it counts when that one says the same (session-pair.ts). */
  pair?: SessionPair;
  /** When the person pinned it to the top bar (agents/sessions/pinned-agents.tsx, in this order); absent: not pinned. */
  pinned?: number;
  files: SessionFile[];
  agents: SessionAgent[];
  /** On a personal host: it opens the host's own files; without it, connections only. Alto Cloud's always opens files. */
  opensFiles?: boolean;
  /** On a personal host: the CLI sign-ins that may use this session. Absent from one that keeps no such list. */
  logins?: SessionLogin[];
}

/** Why a session ended, in words, when nobody ended it. */
export const endedWhy = (why: EndedWhy | undefined) => (why === "restarted" ? "the host restarted" : undefined);

/** The file whose app may read the session's conversation, while it is open there. */
export const readerOf = ({ startedBy: by, files, ended }: Pick<SessionBrief, "startedBy" | "files" | "ended">): SessionBrief["files"][number] | undefined => (by?.conversation && ended === undefined ? files.find((f) => !f.kind && f.app === by.app && f.lw === by.lw) : undefined);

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

/** The app a connection for agent sessions is bound to (workers/cloud/agents/sessions/protocol.ts SESSION_APP). */
export const SESSION_APP = "agent-session";

export class SessionError extends ShellError {
  constructor(
    readonly code: string,
    message: string,
    /** No answer said what became of a change (lostAnswer). */
    readonly lost = false,
  ) {
    super(message);
  }
}

/** A session in an answer. A server lists only files of its own: one by another's id could have that file closed (session-pair.ts closeFile), so it is left out wherever a session is read. */
type Listing = { files?: { lw: string; kind?: string }[] };
/**
 * Where a session runs: undefined for Alto Cloud, else a saved host's id (its name, home.example.com) whose metadata says
 * it runs agent sessions (saved-hosts.ts sessionHosts). A host's are the same calls, the shell's own, with its token.
 */
export type Where = string | undefined;

type Init = { method?: string; body?: unknown; as?: string; asked?: Asked };
/** What a server that didn't answer, or whose answer broke off, is said to have done. What is added by a POST may be there all the same, and twice if sent again. */
const noAnswer = (where: Where, { method, asked }: Init) =>
  new SessionError("try-again", `${where ?? "The Alto cloud"} didn't answer. ${method === "POST" && asked !== "closing" ? "It may be done all the same: look before you try again." : "Try again."}`, method !== undefined);
/** Limited as answer-limit.ts has it: a read, or a change, unless it says what else it is (`asked`). */
const call = <T>(where: Where, path: string, init: Init = {}): Promise<T> =>
  limited(init.asked ?? (init.method === undefined ? "read" : "change"), () => noAnswer(where, init), (signal, heard) => ask<T>(where, path, init, signal, heard));
/** An answer's text, `heard` with each piece of it. */
async function textOf(res: Response, heard: () => void): Promise<string> {
  let text = "";
  const decoder = new TextDecoder();
  const reader = res.body?.getReader();
  for (let r = await reader?.read(); r && !r.done; r = await reader!.read()) {
    heard();
    text += decoder.decode(r.value, { stream: true });
  }
  return text + decoder.decode();
}
async function ask<T>(where: Where, path: string, init: Init, signal: AbortSignal, heard: () => void): Promise<T> {
  const sent = where
    ? hostSessionCall(where, init.method ?? "GET", `/agents${path}`, init.body, signal)
    : fetch(`/api/cloud/agents${path}${init.as === undefined ? "" : `?as=${encodeURIComponent(init.as)}`}`, {
        credentials: "same-origin",
        cache: "no-store",
        method: init.method ?? "GET",
        signal,
        ...(init.body !== undefined && { body: JSON.stringify(init.body), headers: { "content-type": "application/json" } }),
      });
  // A device already offline sent the cloud nothing. A host may be on this very computer, in reach all the same.
  const sendable = !!where || navigator.onLine;
  // Out of reach, or the connection was lost: no answer either.
  const res = await sent.catch((e: unknown) => {
    // It never went out (saved-hosts.ts ready): its own words, which never say it may be done.
    if (e instanceof PartError || neverSent(e)) throw new SessionError("try-again", (e as Error).message);
    throw sendable ? noAnswer(where, init) : new SessionError("try-again", cloudSilent());
  });
  heard();
  const text = await textOf(res, heard).catch(() => {
    throw noAnswer(where, init);
  });
  let body: T | null = null;
  try {
    body = JSON.parse(text) as T | null;
  } catch {
    // Not one of ours: its status is said.
  }
  if (!res.ok || !body) {
    if (where && (body as { error?: unknown } | null)?.error === SIGN_IN_ENDED) throw new SessionError(SIGN_IN_ENDED, `You're signed out of ${where}.`);
    // "try-again" is what apps are told an agent call that got no answer says (the SDK's alto.agents).
    const { code, message } = readRefusal(res.status, body ?? { message: `${where ?? "The Alto cloud"} answered ${res.status}.` }, "try-again");
    throw new SessionError(code, message, init.method !== undefined && brokeOff(res.status, body as { error?: unknown } | null));
  }
  const { session, sessions } = body as { session?: Listing; sessions?: Listing[] };
  for (const l of [...(session ? [session] : []), ...(sessions ?? [])]) if (l.files) l.files = l.files.filter((f) => f.kind || parseLiveWorkerId(f.lw)?.host === (where ?? CLOUD));
  return body;
}

/** What is known of a session wherever it is listed: not its agents, its log's count or its files' tools, which are unknown of an unread one. */
export type SessionBrief = Omit<AgentSessionView, "agents" | "logCount" | "files"> & { files: Omit<SessionFile, "off" | "selected" | "tools" | "readOnlyTools" | "events" | "subscriptions">[] };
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
/** `as`, here and below: the Alto account it is meant for, which the cloud refuses for any other (session-pair.ts); a call without a query of its own. */
export const getSession = async (where: Where, id: string, as?: string) => (await call<{ session: AgentSessionView }>(where, `/${id}`, { as })).session;
export const startSession = async (where: Where, name: string, as?: string) => (await call<{ session: AgentSessionView }>(where, "", { as, method: "POST", body: name.trim() ? { name: name.trim() } : {} })).session;
export const endSession = async (where: Where, id: string, as?: string) => void (await call(where, `/${id}/end`, { as, method: "POST", body: {}, asked: "closing" }));
/** An ended session out of Trash: it goes on, with what was open in it. Its agents connect again. */
export const restoreSession = async (id: string) => (await call<{ session: AgentSessionView }>(undefined, `/${id}/restore`, { method: "POST", body: {} })).session;
/** Deletes a session in Trash for good. `trashed`: since when it was there as the person was asked; refused if it was put back since. */
export const purgeSession = async (id: string, trashed?: number, { pressed }: { pressed?: true } = {}) => {
  // Its conversation leaves the person's chat app with it: on the computer too, where that takes their word for it. They
  // sign it only as they press for it themselves (`pressed`). Without that, Alto alone leaves it out.
  const its = pressed && (await call<{ host?: string; conversation?: string; hides?: boolean }>(undefined, `/${id}/conversation`).catch(() => undefined));
  const hide = its && its.hides && its.host && HOST_ID.test(its.host) && isConversation(its.conversation) ? await signHide(its.host, its.conversation).catch(() => undefined) : undefined;
  await call(undefined, `/${id}${trashed === undefined ? "" : `?deleted=${trashed}`}`, { method: "DELETE", ...(hide !== undefined && { body: { hide } }) });
};
/**
 * Takes an ended conversation out of the person's chat app, at their press. "taken": the computer did too. "waits": it hears
 * of it once it is there. "alto": Alto alone leaves it out. Else why the computer didn't (workers/cloud/agents/sessions/hidden.ts).
 */
export async function hideConversation(host: AgentbaseHostView, conversation: string): Promise<string> {
  const signature = host.hello?.hides ? await signHide(host.id, conversation).catch(() => undefined) : undefined;
  return (await call<{ there: string }>(undefined, `/hosts/${encodeURIComponent(host.id)}/hide`, { method: "POST", body: { conversation, ...(signature !== undefined && { signature }) } })).there;
}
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
export const openInSession = async (where: Where, id: string, file: { app: string; lw: string; name: string; alias?: string; role?: string; with?: string; access?: ToolAccess }, as?: string) =>
  (await call<{ session: AgentSessionView }>(where, `/${id}/files`, { as, method: "POST", body: file })).session;
/** alto.agents.attach (agent-start.ts): the file's session hears all its events. One that isn't open there opens only as the person `picked` it (attachPicked). */
export const attachInSession = async (id: string, file: { app: string; lw: string; name?: string; role: "editor" }, picked = false) =>
  (await call<{ session: AgentSessionView }>(undefined, `/${id}/files`, { method: "POST", body: { ...file, hear: true, ...(picked && { picked }) } })).session;
/** Closes a file on its own server alone: session-pair.ts's closeFile is the whole close, and the only caller. */
export const closeInSession = async (where: Where, id: string, alias: string, as?: string) => (await call<{ session: AgentSessionView }>(where, `/${id}/files/${encodeURIComponent(alias)}`, { as, method: "DELETE", asked: "closing" })).session;
export const openConnection = async (where: Where, id: string, connection: string, alias?: string, access?: ToolAccess) =>
  (await call<{ session: AgentSessionView }>(where, `/${id}/connections`, { method: "POST", body: { connection, access, ...(alias ? { alias } : {}) } })).session;
/** Access comes with what the page saw, so two pages don't undo each other's choices. */
export type Switches =
  | { refresh: true }
  | { access: ToolAccess; was: Pick<SessionFile, "at" | "readOnly" | "off" | "selected"> }
  | { readOnly: boolean }
  | { off: string[]; was: string[] };
export const setSwitches = async (where: Where, id: string, alias: string, switches: Switches, as?: string) =>
  (await call<{ session: AgentSessionView }>(where, `/${id}/files/${encodeURIComponent(alias)}`, { as, method: "PATCH", body: switches })).session;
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
/** The session on another server that goes with this one, or none any more (session-pair.ts). */
export const setPair = async (where: Where, id: string, pair: SessionPair | null, as?: string) => (await call<{ session: AgentSessionView }>(where, `/${id}`, { as, method: "PATCH", body: { pair } })).session;
/** Pins the session to the top bar (agents/sessions/pinned-agents.tsx), or unpins it: a session in Alto's cloud only. */
export const setPinned = async (id: string, pinned: boolean) => (await call<{ session: AgentSessionView }>(undefined, `/${id}`, { method: "PATCH", body: { pinned } })).session;
export const setAgentsOpen = async (where: Where, id: string, agentsOpen: boolean) => (await call<{ session: AgentSessionView }>(where, `/${id}`, { method: "PATCH", body: { agentsOpen }, asked: "closing" })).session;
export const disconnectAgent = async (where: Where, id: string, grant: string) => (await call<{ session: AgentSessionView }>(where, `/${id}/agents/${encodeURIComponent(grant)}`, { method: "DELETE", asked: "closing" })).session;
/** Lets a CLI's sign-in on a personal host use this session, or takes that back: its agents there are disconnected. */
export const setSessionLogin = async (where: string, id: string, login: string, on: boolean) => (await call<{ session: AgentSessionView }>(where, `/${id}/logins/${encodeURIComponent(login)}`, { method: on ? "PUT" : "DELETE", asked: "closing" })).session;

export type { AgentbaseHostView, HostSessionView };

/** One chunk of a session's agent log, as the host sent it: a log's bytes from `offset`, or a tool's whole output. */
export interface TraceRow {
  seq: number;
  path: string;
  offset: number;
  whole: boolean;
  text: string;
}

/** `mayAdd`: whether the person may connect another (workers/cloud/agents/sessions/agentbase.ts mayAddHost). */
export const readHosts = () => call<{ hosts: AgentbaseHostView[]; mayAdd?: boolean }>(undefined, "/hosts");
/** The person's hosts as they were read last, and by which read: one that was overtaken changes nothing. */
let known: { user: string; read: number; hosts: AgentbaseHostView[] } | undefined;
let hostReads = 0;
export const listHosts = async () => {
  const [user, read] = [personNow(), ++hostReads];
  const { hosts } = await readHosts();
  if (user && user === personNow() && (known?.user !== user || known.read < read)) known = { user, read, hosts };
  return hosts;
};
/**
 * The same with no request, for what mustn't wait: as this page read them last, which it does at every change while
 * something watches them (onSessionsChanged). What isn't so any more by now, the cloud and the host itself refuse.
 */
export const knownHosts = (): AgentbaseHostView[] => (known && known.user === personNow() ? known.hosts : []);
export const removeHost = async (id: string) => void (await call(undefined, `/hosts/${encodeURIComponent(id)}`, { method: "DELETE", asked: "closing" }));
/** Where an agent works when no folder is picked, for an empty folder field: a new folder in the host's first, by its end when it is long. */
export const newFolderIn = (host: AgentbaseHostView | undefined): string => {
  const dir = host?.hello?.folders?.[0]?.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
  if (!dir) return "A new folder on the host";
  return `A new folder in ${dir.length <= 32 ? dir : `…/${dir.split("/").at(-1)!.slice(-30)}`}`;
};

/** By a file's or connection's id, the name the person saw. */
export type Picked = Readonly<Record<string, string>>;
/**
 * Tells the agent's computer, signed, of the files and connections the person just opened (`picked`: each one's id and the
 * name they saw as they picked it; never what Alto lists as open, nor what it calls them). `on`: the session and its computer.
 */
export async function signOpened(on: { id: string; host: string }, v: AgentSessionView, picked: Picked): Promise<Sent[]> {
  const sent: Sent[] = [];
  for (const f of v.files) {
    const id = f.connection ?? f.lw;
    if (Object.hasOwn(picked, id)) sent.push(await sendCommand(on.id, on.host, { event: "open", file: { id, alias: f.alias, name: shownNameOf(picked[id]!), role: f.role } }));
  }
  return sent;
}
/** signOpened away from the session's page, which shows what became of it: here the person is told when the computer refuses. */
const signOpenedAway = async (on: { id: string; host: string }, v: AgentSessionView, picked: Picked): Promise<void> => {
  const sent = await signOpened(on, v, picked);
  void outcomeOf(on.id, on.host, sent).then((now) => {
    for (const s of refusedOpens(now ?? []))
      window.alert(`${s.own.file.name} is open for the agent. ${nameRefused(s, "its host")} The session's page (in Settings, under Agents) shows how to send it again.`);
  }, () => {});
};
/** The computer a session's agent runs on, which what the person sends there is signed for. */
const signsOn = async (id: string): Promise<{ id: string; host: string } | undefined> => {
  const h = (await listHosts()).find((x) => x.sessions.some((s) => s.id === id));
  return h && { id, host: h.id };
};
/** What a session's computer is still being told, by session. */
const telling = new Map<string, Promise<void>>();
/**
 * Tells a cloud session's computer, signed, what the person just opened or closed in it: names, never access, which the
 * session has already given or taken. So nobody waits for it and it fails nothing: it goes in the background, one after
 * another. A computer that isn't told (its list never came, nothing can be kept here to sign with) hears of an open file
 * without its name, or keeps a closed one's.
 */
function tell(session: string, send: () => Promise<unknown>): void {
  const next: Promise<void> = (telling.get(session) ?? Promise.resolve())
    .then(send)
    .then(() => {}, () => {})
    .finally(() => telling.get(session) === next && telling.delete(session));
  telling.set(session, next);
}
/** Once it has been told all so far. */
export const told = (session: string): Promise<void> => telling.get(session) ?? Promise.resolve();
/** `on`: its computer, when the caller knows it. A file closed again by then isn't told of. */
export const tellOpened = (session: string, picked: Picked, on?: { id: string; host: string }): void =>
  tell(session, async () => {
    const to = on ?? (await signsOn(session));
    if (to) await signOpenedAway(to, await getSession(undefined, session), picked);
  });
export const tellClosed = (session: string, files: readonly string[]): void =>
  tell(session, async () => {
    const on = files.length ? await signsOn(session) : undefined;
    if (on) for (const file of files) await sendCommand(on.id, on.host, { event: "close", file });
  });
/**
 * attachInSession after the person picked the session for this file (a sheet or menu of Alto's), and its computer told so.
 * `conversation`: the file started it, so its app reads the whole conversation again. `told`: what the place they pressed
 * said of that (agent-start.ts readsAgain); without it, nothing opens.
 */
export async function attachPicked({ id, conversation }: { id: string; conversation?: true }, file: { app: string; lw: string; name?: string; role: "editor" }, told: string | undefined): Promise<AgentSessionView> {
  if (conversation && !told) throw new Error("Open this file from the session's page in Agents.");
  const v = await attachInSession(id, file, true);
  tellOpened(id, { [file.lw]: file.name ?? "" });
  return v;
}

/**
 * What this browser's starts do on a computer that knows confirmations: "ready" when they run once confirmed here, or with
 * none by the person's choice there. Each asks there while it is "listed", by the code this browser has now (typing that
 * again only makes the choice anew), or "new", when that code isn't on the list. undefined for an older computer.
 */
export const startsOf = (hello: AgentbaseHostView["hello"], own: ThisDevice): "ready" | "listed" | "new" | undefined => {
  if (!hello?.added) return undefined;
  const entry = hello.added.find(({ kid }) => kid === own.kid);
  if (entry?.starts === "alone" || confirmsOn(hello, own)) return "ready";
  return entry && entry.code === own.code ? "listed" : "new";
};
/** Whether that computer takes a confirmation by the passkey this browser has now. One made anew counts only once its code is typed there. */
const confirmsOn = (hello: AgentbaseHostView["hello"], { kid, code }: ThisDevice): boolean =>
  code !== undefined && !!hello?.added?.some((one) => one.kid === kid && one.starts === "confirmed" && one.code === code);

/** The whole line that puts a browser on the list of a computer without a window, or makes its choice anew: `shown` is that browser's code, as its own page has it. */
export const addLine = (hello: AgentbaseHostView["hello"], shown: string): string | undefined => (hello?.asks === "terminal" ? `alto-agent-host devices add ${shown}` : undefined);

/** Where on a computer with a window the person types a browser's code, as the start of a sentence. */
export const WHERE_TO_ADD = "In Alto's app on that host, open Agents from Settings and find Devices";

/**
 * A new session whose agent (`provider`, Claude Code when none) the host starts, with `prompt` as its first message, on `model` and `effort`.
 * `open`: an app's start (src/agents/sessions/agent-start.ts): that file opens in it first, and its agent hears that file.
 *
 * A host that starts agents only for devices trusted there (its hello's `devices`) gets the start signed by this
 * browser's key, under a session id made here. One that asks the person about a browser it doesn't know (`asksNew`) gets
 * that one's start too, from the Agents page: the session's page shows the code to compare with the one it asks with. At
 * any other, and from an app, such a browser is refused before anything is made, with the code to type there (on the
 * Agents page alone).
 *
 * One whose list says that this browser's starts are `confirmed` has the person confirm it here, unless it is to ask
 * there (`asksThere`). `known`: the host as the page has it, since Safari asks for Face ID only right after the press.
 */
export async function startOnHost({ host, name, open, known, asksThere, provider = "claude", ...asked }: { host: string; name?: string; open?: SessionStarter & { name?: string; role: "editor" }; known?: AgentbaseHostView; asksThere?: boolean } & Partial<HostStart>): Promise<AgentSessionView> {
  const start = startAsSent({ provider, ...asked });
  const h = known ?? (await listHosts()).find((x) => x.id === host);
  let signed = {};
  if (h?.hello?.devices) {
    const own = await thisDevice();
    const { kid, shown } = own;
    if (!h.hello.devices.includes(kid) && (open || !h.hello.asksNew)) {
      // The computer's name is anyone's words: in quotes it can't end, and never next to the code. An app's sheet shows no code, so that this page is the one place that does.
      const where = quotedName(h.name);
      if (open) throw new SessionError("device-not-trusted", `This browser can't start agents on ${where} yet. Start one there from Alto's Agents page (in Settings) first: ${h.hello.asksNew ? "while it waits, that page" : "it"} shows how to add this browser.`);
      throw new SessionError("device-not-trusted", `This browser can't start agents on ${where} yet. ${WHERE_TO_ADD}, and type this browser's code:\n\n${shown}\n\nOnly Alto's Agents page ever shows such a code. Never type one that an app, a message or somebody else gives you: it would let them start agents on your host. Then start it again here.`);
    }
    signed = await signStart(host, start, !asksThere && confirmsOn(h.hello, own));
  }
  const { id, signature } = signed as { id?: string; signature?: unknown };
  // The start is number 0 of what this browser signs for its agent: kept first, as every command is.
  if (id && signature) await noteStart(id, signature);
  const made = (await call<{ session: AgentSessionView }>(undefined, "", { method: "POST", body: { host, ...start, ...(name ? { name } : { tz: Intl.DateTimeFormat().resolvedOptions().timeZone }), ...(open ? { open } : {}), ...signed } })).session;
  startedHere.add(made.id);
  // The file the person started it from is opened next.
  if (signature && open) tellOpened(made.id, { [open.lw]: open.name ?? "" }, { id: made.id, host });
  try {
    localStorage.setItem(STARTED_KEY, JSON.stringify([...startedBefore(), made.id].slice(-STARTED_KEPT)));
  } catch {
    // Storage off: until the page is loaded again.
  }
  return made;
}
/** What Alto noted of the session that last ended in `conversation` on `host`; undefined: it knows none an agent may go on in. */
export const endedOn = async (host: string, conversation: string): Promise<{ session: string; provider: string; folder?: string } | undefined> => {
  try {
    return await call<{ session: string; provider: string; folder?: string }>(undefined, `/hosts/${encodeURIComponent(host)}/ended/${encodeURIComponent(conversation)}`);
  } catch (e) {
    if (e instanceof SessionError && e.code === "no-conversation") return undefined;
    throw e;
  }
};
/**
 * An agent goes on in a conversation that ended on `known`, a host whose list this browser is on, with `prompt` as its next
 * message: in `from`, the session that ended in it (endedOn), or in a new one where the host can't yet. Signed here, at the
 * person's press, and confirmed as a start is (startOnHost).
 */
export async function resumeOnHost({ known: h, from, name, asksThere, ...asked }: { known: AgentbaseHostView; from: string; name?: string; asksThere?: boolean } & HostResume): Promise<AgentSessionView> {
  const resume = resumeAsSent(asked);
  const signed = await signResume(h.id, resume, !asksThere && confirmsOn(h.hello, await thisDevice()), h.hello?.sameId ? from : undefined);
  // In the same session this browser's numbers go on.
  if (signed.id !== from) await noteStart(signed.id, signed.signature);
  const { conversation, ended, ...words } = resume;
  const made = (await call<{ session: AgentSessionView }>(undefined, "", { method: "POST", body: { host: h.id, resume: { conversation, ended }, ...words, ...(name ? { name } : {}), ...signed } })).session;
  startedHere.add(made.id);
  return made;
}
/** The last sessions this browser started, so that a start's page can say whose code its computer asks with. */
const STARTED_KEY = "alto-agent-started";
const STARTED_KEPT = 50;
const startedHere = new Set<string>();
const startedBefore = (): unknown[] => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(STARTED_KEY) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
};
export const isStartedHere = (id: string): boolean => startedHere.has(id) || startedBefore().includes(id);
/** Whether a yes to this session's start lets this browser write to its agent: on a server, the one that asked for it, and no other. */
export const yesLetsWrite = (hello: AgentbaseHostView["hello"], id: string): boolean => hello?.approvers !== undefined && isStartedHere(id);
/** The session no longer hears that event of an open file (<alias>.<event>). */
export const unsubscribe = async (where: Where, id: string, event: string, as?: string) =>
  (await call<{ session: AgentSessionView }>(where, `/${id}/subscriptions/${encodeURIComponent(event)}`, { as, method: "DELETE" })).session;
/**
 * The session's agent log after `after` (a row's seq); `more` when there is more to read now. `file`: as the file that
 * started the session may read it, opened by the person `as`: the cloud refuses any other.
 */
export const readTrace = (id: string, after: number, file?: { app: string; lw: string; as: string }) =>
  call<{ rows: TraceRow[]; more: boolean }>(undefined, `/${id}/trace?${new URLSearchParams({ after: String(after), ...file })}`, { asked: "log" });

/** An alias from a file's name, as the cloud makes one (workers/cloud/agents/sessions/protocol.ts aliasFrom). */
export function aliasFrom(name: string): string {
  const s = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return s && !["session", "files", "wait_for_events", "file", "events"].includes(s) ? s : "doc";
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
 * changed (its watch, workers/cloud/agents/sessions/agentbase.ts), and on a slow read besides for what no host says (a host's sessions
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
    settle = setTimeout(() => {
      if (stopped) return;
      changed();
      // What a message goes by (knownHosts) is read again too: nobody who watches may read this list.
      void listHosts().catch(() => {});
    }, WATCH_SETTLE_MS);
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
