// alto.agents, as the shell answers it for an app's frame (runtime/sandbox/messages/sdk-handler.ts cloudRequest, the "agents" entry of alto.apis):
// the person's agent sessions that have the frame's file open, and new ones started from it. The app never sees a
// host's id, a folder or a token: only each session's id, where it runs, how it is doing, and its name if this file
// started it (any other is named by its agent and start day: asApp).
//   watchConversation, interrupt, send   the file that started the session alone, as allowed at start (agent-conversation.ts).
//
//   start   Alto's own sheet (PermissionPrompts' AgentStartDialog): the person picks the agent (the app's `provider`
//           first, Claude Code when none), one of their online hosts, a folder there, and the model and effort (the app's
//           first), and sees the session's name and its brief, the agent's first words. A provider no host runs yet (not in PROVIDER_NAMES) is refused before the
//           sheet ("unsupported"), so the app can do without. Start is POST /agents
//           with the file to open (workers/cloud/agents/sessions/routes.ts): it opens as editor at most, the agent hears
//           that file (its channel), and the session is the file's (startedBy). Cancel answers null.
//   canStart  whether the sheet has anything for this person: a host of theirs, online or not, or the right to connect one.
//           Yes or no alone, never which hosts. It asks for no grant: without one it says neither (sdk-handler.ts).
//   attach  the file open in one of the person's live sessions (as editor at most), its agent hearing that file as well
//           as what it heard (its channel, a list). A session that has the file open already joins at once; any other
//           only through Alto's picker (AgentAttachDialog), which lists all the person's live sessions to the person
//           alone: the app learns only the one they pick (with an id, that one is picked first). Cancel answers null.
//   list    the person's live sessions with the file open, each with its agent's state on its host.
//   detach  the file closed in that session, and the files opened with it, on either of the person's servers (a session
//           without it open: nothing to do).
//   end     only a session started from this file (startedBy), which goes to Trash: "no-session" for one that
//           isn't among list's (it ended, or isn't the person's), "forbidden" for one of list's it didn't start.
//   watch   list's sessions as they change: the frame hears `alto:agents` with them all each time they differ, while it
//           watches (watchAgents): as a host says a session's state changed (sessions/session-client.ts onSessionsChanged).
//   show    one of list's sessions, on its page in Agents (OPEN_AGENT_SESSION), from the person's click in the app.
//
// Each call needs the "agents" grant first (messages/sdk-handler.ts asks it once per app). The sheet remembers the last host and
// folder picked, on this device, to offer them first.
//
// The file is the one the frame runs, or in a frame that runs none (alto dev's), the one the page names (`file`: the
// LiveWorker it opened). Only a file of this app counts, and the cloud opens one only where the person has a role on it
// in this app's store (workers/cloud/agents/sessions/open-file.ts fileToOpen).
import { movedFromOf, type InstalledApp } from "../../apps/records/model";
import { authorLine } from "../../apps/catalog/publisher";
import { type Account, isUnread, loadAccount, signOutUnderWay } from "../../account/session";
import { CloudError } from "../../platform/cloud/request";
import { agentProblem } from "./agent-status";
import { attachInSession, attachPicked, endSession, listHosts, listSessions, onSessionsChanged, readerOf, readHosts, SessionError, startOnHost, type AgentbaseHostView, type SessionBrief, type HostSessionView } from "./session-client";
import { findLiveWorkerLiveFile } from "../../files/livefile/records";
import { liveFileTitle } from "../../files/livefile/names";
import { promptQueue } from "../../runtime/permissions/prompt-queue";
import { firstPartyDids } from "../../../app-moves";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import type { Asker } from "../../files/trash/delete-question";
import { isChoice, PROVIDER_NAMES, sessionIdIn, sessionLabel } from "../../../../cloud/agents/sessions/protocol";
import { OPEN_AGENT_SESSION, type SheetGate } from "../../shell/shell-actions";

/** The session fields shared by Alto's menus and app replies (@alto-os/sdk's AgentSession). */
export interface AppAgentSession {
  id: string;
  name: string;
  host: string;
  provider: string;
  state: "starting" | "working" | "idle" | "offline" | "ended" | "error";
  startedHere: boolean;
  /** Started from this file, whose app may read the conversation while the file is open in it: closing the file ends nothing for good. */
  conversation?: true;
  /** And write to its agent, as itself. */
  writes?: true;
  /** Experimental. Why its agent doesn't answer now, where its host says: one of these words, never the host's own text. */
  why?: "limit" | "asks" | "stopped";
  /** Experimental. With "limit": when its agent's usage limit ends, ISO 8601. */
  until?: string;
  /** Its agent waits for the person on its host. */
  waits?: true;
  /** Only in Alto's own menus. Removed by asApp. */
  problem?: string;
}

/** Why a session's agent doesn't answer, as its host said last; nothing while the host is away, where that is only a guess. */
const whyOf = (h: AgentbaseHostView, hs: HostSessionView): Pick<AppAgentSession, "why" | "until" | "waits" | "problem"> => {
  if (!h.online || hs.state === "ended") return {};
  if (hs.waits === true) return { why: "asks" };
  const problem = agentProblem(h.name, hs);
  if (problem) return { problem, ...(hs.waits && { waits: true as const }) };
  if (hs.waitsUntil !== undefined && hs.waitsUntil > Date.now()) return { why: "limit", until: new Date(hs.waitsUntil).toISOString() };
  return hs.state === "stopped" ? { why: "stopped" } : {};
};

/** A host session's state, in the app's words: a stopped agent can't answer either, so it reads as an error. */
const STATE: Record<HostSessionView["state"], AppAgentSession["state"]> = { starting: "starting", working: "working", idle: "idle", stopped: "error", ended: "ended", error: "error" };

/** The longest name and brief an app may hand the sheet (the name is cut to 80 where it is kept). */
const NAME_MAX = 80;
const BRIEF_MAX = 4000;
/** The agents alto.agents.start may name (alto.agents.start's provider); PROVIDER_NAMES has those a host runs now. */
const AGENT_PROVIDERS = ["claude", "codex", "antigravity"] as const;

/** The sheet on screen for an app's alto.agents.start (PermissionPrompts shows it). */
export interface AgentStartPrompt extends Asker {
  id: number;
  name: string;
  brief?: string;
  /** The agent the app asked for (a key of PROVIDER_NAMES), offered first. */
  provider: string;
  /** The model and effort the app asked for, for its agent: the person may change or clear them. */
  model?: string;
  effort?: string;
  /** Starts the session with what was picked; throws what went wrong, which the sheet shows. */
  start: (pick: { host: AgentbaseHostView; provider: string; folder?: string; model?: string; effort?: string; asksThere?: boolean }) => Promise<AppAgentSession>;
  /** The sheet's answer: the session it started, or null when the person cancelled. */
  answer: (session: AppAgentSession | null) => void;
}

const prompts = promptQueue<AgentStartPrompt>();
export const currentAgentStartPrompt = prompts.current;
export const onAgentStartPrompts = prompts.on;
export const answerAgentStartPrompt = prompts.answer;

/** Alto's picker on screen for an app's alto.agents.attach (PermissionPrompts' AgentAttachDialog). */
export interface AgentAttachPrompt extends Asker {
  id: number;
  /** The person's live sessions, as they see them (never shown to the app), newest first. */
  sessions: (AppAgentSession & { /** The name of the file whose app reads its conversation (readerOf). */ reader?: string })[];
  /** The one the app named, picked first. */
  picked?: string;
  /** Opens the file in the session picked; throws what went wrong, which the picker shows. */
  attach: (session: string) => Promise<AppAgentSession>;
  /** The picker's answer: the session joined, or null when the person cancelled. */
  answer: (session: AppAgentSession | null) => void;
}

const attachPrompts = promptQueue<AgentAttachPrompt>();
export const currentAgentAttachPrompt = attachPrompts.current;
export const onAgentAttachPrompts = attachPrompts.on;
export const answerAgentAttachPrompt = attachPrompts.answer;

/** The last host and folder picked in the sheet, on this device. */
const LAST_KEY = "alto-agent-start";
export function lastPick(): { host?: string; folder?: string } {
  try {
    const kept = JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as { host?: unknown; folder?: unknown };
    return { ...(typeof kept.host === "string" ? { host: kept.host } : {}), ...(typeof kept.folder === "string" ? { folder: kept.folder } : {}) };
  } catch {
    return {};
  }
}
export const keepPick = (pick: { host: string; folder?: string }) => {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(pick));
  } catch {
    // Storage off: the sheet offers the first host next time.
  }
};

/** A host session's state as the app hears it. While its computer is away, what it said last is only a guess: offline. A start that failed there stays so. */
const stateOf = (h: AgentbaseHostView, hs: HostSessionView): AppAgentSession["state"] => {
  const state = STATE[hs.state];
  return h.online || state === "ended" || state === "error" ? state : "offline";
};

/** How long a session no host lists yet counts as starting. */
const STARTING_MS = 60_000;
/** The state of a session none of the person's hosts lists: nothing is known of its agent, which a new one is about to say. Never "idle": that is an agent's own word. */
const unlisted = (s: SessionBrief): AppAgentSession["state"] => (Date.now() - s.at < STARTING_MS ? "starting" : "offline");

/** What the person is told where they open the file that started session `s` in it again; nothing of any other. attachPicked takes it. */
export const readsAgain = (s: Pick<AppAgentSession, "conversation" | "writes">, app: string): string | undefined =>
  s.conversation ? `${app} can read the whole conversation again, also what was said since, ${s.writes ? "write to the agent and stop it" : "and stop the agent"}` : undefined;

/** A session as the person sees it in Alto, with its agent's state from their hosts. */
export function seen(s: SessionBrief, hosts: AgentbaseHostView[], file: AgentsFile): AppAgentSession {
  const on = hosts.flatMap((h) => h.sessions.map((hs) => ({ h, hs }))).find((p) => p.hs.id === s.id);
  const startedHere = s.startedBy?.lw === file.lw && (!file.app || file.app.includes(s.startedBy.app));
  return {
    id: s.id,
    name: s.name,
    host: on?.h.name ?? "",
    provider: on ? (PROVIDER_NAMES[on.hs.provider] ?? on.hs.provider) : "",
    state: on ? stateOf(on.h, on.hs) : unlisted(s),
    startedHere,
    ...(startedHere && s.startedBy?.conversation && { conversation: true as const }),
    ...(startedHere && s.startedBy?.writes && { writes: true as const }),
    ...(on && whyOf(on.h, on.hs)),
  };
}

/**
 * The file an alto.agents call is for: its LiveWorker and the app's DIDs (appDids).
 * Alto's own menus can look up a file by its LiveWorker alone.
 */
export interface AgentsFile {
  lw: string;
  app?: string[];
  /** The account the frame opened the file under, when known. */
  of?: string;
}

/**
 * Every DID a session may keep `app`'s files under: a session names a file's app by the DID its data is kept under
 * (workers/cloud/identity/did/did-alias.ts storageDid), which for an app that moved is the one it moved from first. So its own, each
 * it ran as before (a committed move it followed: movedFrom), and for a first-party app all it has had
 * (app-moves.ts firstPartyDids).
 */
export function appDids(app: Pick<InstalledApp, "bundleId" | "movedFrom" | "formerOrigins">): string[] {
  return [...new Set([app.bundleId, ...movedFromOf(app), ...firstPartyDids(app.bundleId)])];
}

/** `file` as a session opens it: by the name the person sees on its tab, when it has one here. */
async function asOpened(app: InstalledApp, file: AgentsFile) {
  const tab = await findLiveWorkerLiveFile(app.id, file.lw);
  return { app: app.bundleId, lw: file.lw, ...(tab ? { name: liveFileTitle(tab, app) } : {}), role: "editor" as const };
}

/** Whether a session's file is `file`. */
export const isFile = (f: SessionBrief["files"][number], file: AgentsFile) => !f.kind && f.lw === file.lw && (!file.app || file.app.includes(f.app));

/** The app's id for the session, and its name only for the file that started it. */
async function asApp(view: SessionBrief, { problem: _, ...s }: AppAgentSession, file: AgentsFile): Promise<AppAgentSession> {
  const f = view.files.find((x) => isFile(x, file));
  const name = s.startedHere ? s.name : sessionLabel(view.at, s.provider, Intl.DateTimeFormat().resolvedOptions().timeZone);
  return { ...s, name, id: f?.own ? await sessionIdIn(f.app, view.id) : s.id };
}

/**
 * The person's live sessions with `file` open, newest first, and each one's view. One the cloud can't read now is as it
 * was last read. `unknown`: the ids of those nothing is known of, which may have the file open too.
 */
async function sessionsWith(file: AgentsFile): Promise<{ sessions: { view: SessionBrief; seen: AppAgentSession }[]; unknown: string[] }> {
  const [live, hosts] = await Promise.all([listSessions(), listHosts()]);
  const sessions = await Promise.all(live.sessions.filter((s) => s.files.some((f) => isFile(f, file))).map(async (s) => ({ view: s, seen: await asApp(s, seen(s, hosts, file), file) })));
  return { sessions, unknown: live.unread };
}
/** What a watch tells. One nothing is known of isn't in it: it was never told, so the app takes it for no end. */
const sessionsOf = async (file: AgentsFile) => (await sessionsWith(file)).sessions.map((s) => s.seen);

const unreadNow = () => new CloudError("try-again", "Alto can't read this agent session right now. Try again in a moment.");

/** The ids an app may know session `sid` by: its own under any of its DIDs, or the session's. */
const idsOf = async (app: InstalledApp, sid: string) => [sid, ...(await Promise.all(appDids(app).map((did) => sessionIdIn(did, sid))))];

/** The one of the person's sessions with `file` that the app calls `id`. Undefined: none, and none of the unread ones either; one of those throws "try-again". */
async function sessionCalled(app: InstalledApp, file: AgentsFile, id: string) {
  const { sessions, unknown } = await sessionsWith(file);
  const found = sessions.find((s) => s.seen.id === id);
  if (!found) for (const u of unknown) if ((await idsOf(app, u)).includes(id)) throw unreadNow();
  return found;
}

/**
 * The file in session `id`, its agent hearing it: at once where it is open already, else only once the person picks a
 * session in Alto's picker (`id` picked first). The session joined, or null when they cancel.
 */
async function attach(app: InstalledApp, file: AgentsFile, id: string | undefined, gate: SheetGate): Promise<AppAgentSession | null> {
  /** `picked`: the person chose it just now. A session Alto says has the file open is joined, and nothing is signed for it. */
  const join = async (s: Pick<AppAgentSession, "id" | "conversation" | "writes">, picked = false) => {
    const opened = await asOpened(app, file);
    const view = await (picked ? attachPicked(s, opened, readsAgain(s, shownName(app.name, app.bundleId))) : attachInSession(s.id, opened));
    return asApp(view, seen(view, await listHosts().catch(() => []), file), file);
  };
  const open = id !== undefined && (await sessionCalled(app, file, id));
  if (open) return join({ id: open.view.id });
  // From here it asks the person, or says there is nothing to ask about.
  await gate.seen();
  gate.count();
  const [{ sessions }, hosts] = await Promise.all([listSessions(), listHosts()]);
  const all = sessions.map((s) => ({ ...seen(s, hosts, file), reader: readerOf(s)?.name }));
  // The session the app names may have closed the file since: by the id any of its DIDs knew it by.
  const known = id === undefined ? [] : await Promise.all(sessions.map(async (s) => ((await idsOf(app, s.id)).includes(id) ? s.id : undefined)));
  const picked = known.find((s) => s !== undefined);
  // An id that isn't one of theirs answers as one they ended: the app learns nothing of other people's sessions.
  if (id !== undefined && !picked) throw new CloudError("no-session", "No such session, or it ended.");
  const [session] = await attachPrompts.ask({ appName: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key, publisher: authorLine(app), sessions: all, ...(picked ? { picked } : {}), attach: (sid) => join(all.find((s) => s.id === sid) ?? { id: sid }, true) });
  return session;
}

/** Alto's sheet for a new session from `file`: the session the person started there, or null. */
async function askToStart(app: InstalledApp, file: AgentsFile, name: string, brief: string | undefined, wants: Pick<AgentStartPrompt, "provider" | "model" | "effort">): Promise<AppAgentSession | null> {
  const start: AgentStartPrompt["start"] = async ({ host: known, folder, ...agent }) => {
    const host = known.id;
    const made = await startOnHost({ host, known, ...agent, prompt: brief ?? "", name, ...(folder ? { folder } : {}), open: { ...(await asOpened(app, file)), conversation: true, writes: true } });
    keepPick({ host, ...(folder ? { folder } : {}) });
    // Its host and state as the person's hosts say them now: just asked to start, it is starting.
    return asApp(made, seen(made, await listHosts().catch(() => []), file), file);
  };
  const [session] = await prompts.ask({ appName: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key, publisher: authorLine(app), name, ...(brief ? { brief } : {}), ...wants, start });
  return session;
}

/**
 * The frame's watch of `file`'s sessions: `tell` hears them all each time they differ from the last told (`first`, what
 * the watch's answer gave). Returns the stop.
 */
export function watchAgents(file: AgentsFile, first: AppAgentSession[], tell: (sessions: AppAgentSession[]) => void): () => void {
  let last = JSON.stringify(first);
  let reading = false;
  let again = false;
  const read = async () => {
    if (reading) return void (again = true);
    reading = true;
    try {
      const now = await sessionsOf(file);
      const key = JSON.stringify(now);
      if (key !== last) {
        last = key;
        tell(now);
      }
    } catch {
      // Unread now: the next change or the slow read tells it.
    } finally {
      reading = false;
      if (again) {
        again = false;
        void read();
      }
    }
  };
  return onSessionsChanged(() => void read());
}

/** What a frame's alto.agents.watch starts and stops (messages/watches.ts): it posts to that frame alone. */
export interface AgentsWatch {
  signal: AbortSignal;
  conversations: Map<string, () => void>;
  post(message: Record<string, unknown>): void;
  watch(file: AgentsFile, first: AppAgentSession[]): void;
  unwatch(): void;
}

/** Who is signed in, for a page opened by `of` (when known). "try-again" while that can't be read: it is no sign-out. */
export function personIn(account: Account, of?: string): string {
  if (account.status === "loading" || isUnread(account)) throw new CloudError("try-again", "Alto can't read your sign-in right now. Try again in a moment.");
  if (account.status !== "signed-in" || signOutUnderWay()) throw new CloudError("signed-out", "Sign in to Alto first.");
  if (of !== undefined && of !== account.user.id) throw new CloudError("other-user", "This file was opened under another account.");
  return account.user.id;
}

/** Why a call to Alto's agent sessions failed, as the app's CloudError. */
const asCloudError = (e: unknown) => (e instanceof SessionError ? new CloudError(e.code, e.message) : e);

/** One alto.agents call from the frame of `app` on `file` (a LiveWorker in the Alto cloud), granted "agents". */
export async function agentsCall(app: InstalledApp, file: AgentsFile, msg: Record<string, unknown>, frame: AgentsWatch | undefined, gate: SheetGate): Promise<Record<string, unknown>> {
  try {
    if (msg.type === "alto:agents-conversation") {
      if (!frame) throw new CloudError("unavailable", "This frame can't use agent conversations.");
      if (msg.op === "unwatch" && typeof msg.watch === "string") {
        frame.conversations.get(msg.watch)?.();
        return {};
      }
      const find = async () => {
        const user = personIn(await loadAccount(), file.of);
        const session = await sessionCalled(app, file, typeof msg.session === "string" ? msg.session : "");
        if (!session || session.view.ended !== undefined) throw new CloudError("no-session", "No live session with this file open.");
        if (!session.seen.conversation) throw new CloudError("forbidden", "This file doesn't have access to the conversation.");
        return { user, id: session.view.id, writes: !!session.seen.writes };
      };
      const { conversationCall } = await import("./agent-conversation");
      if (frame.signal.aborted) return {};
      return await conversationCall({ app: app.bundleId, name: shownName(app.name, app.bundleId), lw: file.lw, find }, msg, frame);
    }
    if (msg.type === "alto:agents-list") {
      // Apps take one that isn't in it for ended, and let go of it: never said while one that may be the file's is unknown.
      const { sessions, unknown } = await sessionsWith(file);
      if (unknown.length) throw new CloudError("try-again", "Alto can't read all your agent sessions right now. Try again in a moment.");
      return { sessions: sessions.map((s) => s.seen) };
    }
    if (msg.type === "alto:agents-can-start") {
      const { hosts, mayAdd } = await readHosts();
      return { can: hosts.length > 0 || mayAdd === true };
    }
    if (msg.type === "alto:agents-watch") {
      const sessions = await sessionsOf(file);
      frame?.watch(file, sessions);
      return { sessions };
    }
    if (msg.type === "alto:agents-unwatch") {
      frame?.unwatch();
      return {};
    }
    if (msg.type === "alto:agents-show") {
      const id = typeof msg.session === "string" ? msg.session : "";
      const session = await sessionCalled(app, file, id);
      if (!session) throw new CloudError("no-session", "No such session with this file open, or it ended.");
      window.dispatchEvent(new CustomEvent(OPEN_AGENT_SESSION, { detail: session.view.id }));
      return {};
    }
    // The session a call names (`session`; the message's `id` names the request).
    if (msg.type === "alto:agents-end") {
      const id = typeof msg.session === "string" ? msg.session : "";
      // Not one of the person's sessions with this file (ended, or never theirs): no-session; theirs, not started here: forbidden.
      const session = await sessionCalled(app, file, id);
      if (!session) throw new CloudError("no-session", "No such session with this file open, or it ended.");
      if (!session.seen.startedHere) throw new CloudError("forbidden", `${shownName(app.name, app.bundleId)} can end only the sessions it started from this file.`);
      await endSession(undefined, session.view.id);
      return {};
    }
    if (msg.type === "alto:agents-attach") {
      if (msg.session !== undefined && typeof msg.session !== "string") throw new CloudError("bad-request", "alto.agents.attach: id is a session's id, as alto.agents gave it.");
      return { session: await attach(app, file, msg.session, gate) };
    }
    if (msg.type === "alto:agents-detach") {
      const id = typeof msg.session === "string" ? msg.session : "";
      const view = (await sessionCalled(app, file, id))?.view;
      const open = view?.files.find((f) => isFile(f, file));
      // What stays open on the person's other server they are told, and the app isn't. Its answer doesn't wait for them.
      if (view && open) {
        const { closeFile, tellLeft } = await import("./session-pair");
        const { left, no } = await closeFile(undefined, view.id, open);
        setTimeout(() => tellLeft(left));
        if (no) throw no;
      }
      return {};
    }
    const name = typeof msg.name === "string" && msg.name.trim() ? msg.name.trim().slice(0, NAME_MAX) : shownName(app.name, app.bundleId);
    if (msg.brief !== undefined && (typeof msg.brief !== "string" || msg.brief.length > BRIEF_MAX)) throw new CloudError("bad-request", `alto.agents.start: brief is text, at most ${BRIEF_MAX} characters.`);
    const brief = typeof msg.brief === "string" && msg.brief.trim() ? msg.brief : undefined;
    const provider = msg.provider ?? "claude";
    if (typeof provider !== "string" || !(AGENT_PROVIDERS as readonly string[]).includes(provider)) throw new CloudError("bad-request", `alto.agents.start: provider is one of ${AGENT_PROVIDERS.join(", ")}.`);
    if (!(provider in PROVIDER_NAMES)) throw new CloudError("unsupported", `Hosts don't run ${provider} yet, only ${Object.values(PROVIDER_NAMES).join(", ")}.`);
    const choice = (what: "model" | "effort") => {
      const word = msg[what];
      if (word === undefined) return {};
      if (typeof word !== "string" || !isChoice(word)) throw new CloudError("bad-request", `alto.agents.start: ${what} is its name as the agent knows it, such as "${what === "model" ? "opus" : "high"}".`);
      return { [what]: word };
    };
    return { session: await askToStart(app, file, name, brief, { provider, ...choice("model"), ...choice("effort") }) };
  } catch (e) {
    throw asCloudError(e);
  }
}
