// What the person's assistant asks of an agent on one of their computers beside reading it (hosts.ts, which checked who
// asks): start one, write to it, stop its turn. The app hands over the person's words and gets no key:
// this signs, on the chain the Agents page signs on too (agent-commands.ts, one lock for all tabs), and the computer alone checks.
//
// An agent acts on its own there, so each is worth a command on that computer. A start is confirmed in Alto's own sheet
// (start-sheet.tsx), which names the computer and the folder. Words and a stop go at once, with no question and no press:
// that this browser is on the computer's list, which its person did there once, is enough.
//
// Going on in a conversation that ended ("resume") is a start too, with the same sheet: a new agent reads all of that
// conversation. Which one it is Alto says from its own note of the session that ended in it (the cloud's, never the
// app's word), with the moment it ended as the app read it on the computer: that moment is shown, signed with the
// rest at the press on Start, and the computer refuses it if the conversation ended at another.
import type { InstalledApp } from "../../apps/records/model";
import { deviceCode } from "../../account/identity/device-key";
import { authorLine } from "../../apps/catalog/publisher";
import { startSheets as sheets } from "../../runtime/permissions/app-questions";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { say } from "../../shell/panels/say";
import { cantStart, ENDED_AT, isChoice, MESSAGE_MAX, WORDS_ID } from "../../../../cloud/agents/sessions/protocol";
import { agentProblem } from "../sessions/agent-status";
import { commandsNow, isOver, sendCommand, type Own, type Sent } from "../sessions/agent-commands";
import { isConversation } from "../../../../cloud/agents/sessions/hidden";
import { endedOn, endSession, getSession, hideConversation, knownHosts, listHosts, onSessionsChanged, resumeOnHost, SessionError, startOnHost, type AgentbaseHostView, type HostSessionView } from "../sessions/session-client";
import type { Asker } from "../../files/trash/delete-question";
import { fromTable } from "alto-ui/from-table";

export class CallError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const bad = (message: string) => new CallError("bad-request", message);

/** What the app may ask, by `do`. `thread`: a conversation's id, as the computer names it. */
export type Call = { do: "start"; how: { harness?: unknown; model?: unknown; effort?: unknown; message?: unknown } } | { do: "resume"; thread: unknown; ended: unknown; how: { model?: unknown; effort?: unknown; message?: unknown } } | { do: "send"; thread: unknown; message: unknown } | { do: "interrupt"; thread: unknown } | { do: "hide"; thread: unknown };
export const isCall = (v: unknown): v is Call => typeof v === "object" && v !== null && ["start", "resume", "send", "interrupt", "hide"].includes(String((v as { do?: unknown }).do));

/** The agents as a conversation names them, and as a computer starts them. */
const PROVIDERS: Readonly<Record<string, string>> = { "claude-code": "claude", codex: "codex" };

/** The sheet on screen for a start (start-sheet.tsx). */
export interface StartSheet extends Asker {
  id: number;
  /** What the app is called, for the sentence that says what it may do. */
  app: string;
  host: AgentbaseHostView;
  provider: string;
  model?: string;
  effort?: string;
  text: string;
  /** It goes on in a conversation that ended: the name of the session that ended in it and where that worked, as Alto noted them, and when it ended, as the computer said it (ISO 8601). */
  goesOn?: { name: string; folder?: string; ended: string };
  /** Starts it in `folder`; `waits` is told while the computer asks its person too. Resolves with the conversation's id, or throws what went wrong. */
  start(how: { folder?: string; asksThere?: boolean; waits: (message?: string) => void; gone: AbortSignal }): Promise<string>;
  answer: (thread: string | null) => void;
}
export const currentStartSheet = sheets.current;
export const onStartSheets = sheets.on;
export const answerStartSheet = sheets.answer;

const wordsOf = (message: unknown): { id: string; text: string } => {
  const { id, text } = (message ?? {}) as { id?: unknown; text?: unknown };
  if (typeof id !== "string" || !WORDS_ID.test(id)) throw bad("message.id is a UUID of the app's own.");
  if (typeof text !== "string" || !text.trim()) throw bad("message.text is what the person wrote.");
  if (text.length > MESSAGE_MAX) throw new CallError("too-long", `An agent takes ${MESSAGE_MAX.toLocaleString()} characters at once.`);
  return { id, text };
};

/** The computer as it is now, to be written to from this browser. `ids`: what is sent needs its `hello.ids`. */
async function writable(host: string, ids = true): Promise<AgentbaseHostView> {
  const h = (await listHosts()).find((x) => x.id === host);
  if (!h) throw new CallError("offline", "This host isn't connected to Alto any more.");
  if (!h.online) throw new CallError("offline", `${h.name} is offline.`);
  if (ids && !h.hello?.ids) throw new CallError("needs-update", `${h.name} can't be written to from here yet. Update Alto's program on it.`);
  return h;
}
/** How a person puts this browser on a computer's list, which only they can, there: never the code itself, which Alto's Agents page alone shows. */
export const notPaired = (computer: string) => `This browser isn't on ${computer}'s list yet: in Alto's Settings, open Agents, pick ${computer} and set up this browser there, which shows a code to enter on that host once.`;
const NOT_PAIRED = (h: AgentbaseHostView) => new CallError("not-paired", notPaired(h.name));

/** How long a start may take until its conversation is there: as long as the computer may wait for its person's yes. */
const START_MS = 15 * 60_000;
const cancelled = () => new CallError("cancelled", "The person closed Alto's window.");
/** The conversation of the session `id`, once its agent has one. "late": it has none after START_MS. */
function threadOf(host: string, id: string, waits: (message?: string) => void, gone: AbortSignal): Promise<string> {
  if (gone.aborted) return Promise.reject(cancelled());
  return new Promise((resolve, reject) => {
    const end = (then: () => void) => {
      off();
      clearTimeout(late);
      gone.removeEventListener("abort", left);
      then();
    };
    const left = () => end(() => reject(cancelled()));
    const look = async () => {
      const h = (await listHosts().catch(() => undefined))?.find((x) => x.id === host);
      const s = h?.sessions.find((x) => x.id === id);
      if (!h) return;
      if (s?.conversation && (s.state !== "error" || s.waits)) return end(() => resolve(s.conversation!));
      if (!s || s.state === "ended" || (s.state === "error" && !s.waits)) return end(() => reject(new CallError("no-agent", s?.error ?? `${h.name} didn't start it.`)));
      waits(s.waits === true ? `${h.name} asks too: say yes there.` : agentProblem(h.name, s));
    };
    const off = onSessionsChanged(() => void look());
    const late = setTimeout(() => end(() => reject(new CallError("late", "It didn't start in time."))), START_MS);
    gone.addEventListener("abort", left);
    void look();
  });
}

/** The model and the effort the app names, each the agent's own word for it; none: its own choice. */
function choiceOf(model: unknown, effort: unknown): { model?: string; effort?: string } {
  for (const word of [model, effort]) if (word !== undefined && (typeof word !== "string" || !isChoice(word))) throw bad("model and effort are the agent's own names for them.");
  return { ...(model !== undefined && { model: model as string }), ...(effort !== undefined && { effort: effort as string }) };
}

/**
 * Asks the person in Alto's sheet, for a start or for going on (`shown.goesOn`), and waits for the conversation. `begin` makes the
 * session, signed, at their press there and not before; what it began ends again if they leave meanwhile.
 */
async function askInSheet(app: InstalledApp, h: AgentbaseHostView, shown: Pick<StartSheet, "provider" | "text" | "model" | "effort" | "goesOn">, begin: (how: { folder?: string; asksThere?: boolean }) => Promise<{ id: string }>, over: AbortSignal, may: () => Promise<boolean>): Promise<{ thread: string }> {
  const name = shownName(app.name, app.bundleId);
  if (over.aborted) throw new CallError("cancelled", "It was asked for no more.");
  const asked = sheets.ask({
    ...{ appName: name, app: name, icon: app.icon, appKey: app.key, publisher: authorLine(app) },
    ...{ host: h, ...shown },
    async start({ folder, asksThere, waits, gone }) {
      // The sheet may have stood a while: another app may be the assistant by now, as picked on another device.
      if (!(await may())) throw new CallError("no-access", `${name} isn't your assistant any more, or Alto can't check that now.`);
      if (gone.aborted) throw cancelled();
      const made = await begin({ folder, asksThere });
      try {
        return await threadOf(h.id, made.id, waits, gone);
      } catch (e) {
        // Closed while it was starting, or a yes there may still come: it shouldn't run unseen.
        if (gone.aborted || (e instanceof CallError && e.code === "late")) await endSession(undefined, made.id).catch(() => say(`Alto couldn't stop the agent it was starting on ${h.name}, so it may run there. End it in Settings, under Agents.`, true));
        throw e;
      }
    },
  });
  const sheet = sheets.queued().at(-1);
  const away = () => sheet && answerStartSheet(sheet.id, null);
  over.addEventListener("abort", away);
  const [thread] = await asked.finally(() => over.removeEventListener("abort", away));
  if (!thread) throw cancelled();
  return { thread };
}

async function start(app: InstalledApp, host: string, { harness, model, effort, message }: Extract<Call, { do: "start" }>["how"], over: AbortSignal, may: () => Promise<boolean>): Promise<{ thread: string }> {
  const { id: promptId, text } = wordsOf(message);
  const provider = typeof harness === "string" ? fromTable(PROVIDERS, harness) : undefined;
  const choice = choiceOf(model, effort);
  const h = await writable(host);
  const why = provider ? cantStart(h, { provider, ...choice }) : "This agent can't be started from Alto yet.";
  if (!provider || why) throw new CallError("no-agent", why!);
  if (!h.hello?.devices?.includes((await deviceCode()).kid)) throw NOT_PAIRED(h);
  const begin = ({ folder, asksThere }: { folder?: string; asksThere?: boolean }) => startOnHost({ host, known: h, asksThere, provider, ...choice, prompt: text, promptId, ...(folder ? { folder } : {}), name: text.trim().split("\n")[0]!.slice(0, 80) });
  return askInSheet(app, h, { provider, text, ...choice }, begin, over, may);
}

/** Has an agent go on in conversation `thread` of `host`, which ended at `ended`, with the person's next words, once they said yes in Alto's sheet. */
async function resume(app: InstalledApp, host: string, { thread, ended, how }: Extract<Call, { do: "resume" }>, over: AbortSignal, may: () => Promise<boolean>): Promise<{ thread: string }> {
  const { model, effort, message } = how ?? {};
  const { id: promptId, text } = wordsOf(message);
  if (!isConversation(thread)) throw bad("thread is a conversation's id.");
  if (typeof ended !== "string" || !ENDED_AT.test(ended)) throw bad("ended is when the conversation ended, as its host's list says it.");
  const choice = choiceOf(model, effort);
  const h = await writable(host);
  if (!h.hello?.resumes) throw new CallError("needs-update", `${h.name} can't go on in a conversation that ended yet. Update Alto's program on it.`);
  if (h.sessions.some((s) => s.conversation === thread && !s.failed)) throw new CallError("not-ended", "An agent is in this conversation already.");
  if (!h.hello.devices?.includes((await deviceCode()).kid)) throw NOT_PAIRED(h);
  const was = await endedOn(host, thread);
  if (!was) throw new CallError("no-conversation", `Alto doesn't know this conversation any more, so it can't go on from here. Start a new one on ${h.name}.`);
  // What it was called is Alto's word on which one it is: without it nothing is asked, and nothing signed.
  const named = await getSession(undefined, was.session).then((s) => s.name, () => undefined);
  if (!named) throw new CallError("try-again", "Alto can't check which conversation this is right now. Try again in a moment.");
  const begin = ({ asksThere }: { asksThere?: boolean }) => resumeOnHost({ known: h, from: was.session, asksThere, conversation: thread, ended, prompt: text, promptId, ...choice, name: named });
  return askInSheet(app, h, { provider: was.provider, text, ...choice, goesOn: { ended, name: named, ...(was.folder && { folder: was.folder }) } }, begin, over, may);
}

/** Why the computer didn't take a command, as the app hears it. */
const REFUSED: Readonly<Record<string, string>> = { late: "late", unlisted: "not-paired", "before-added": "not-paired", "too-many-wait": "too-many-wait", "wrong-place": "ended" };

/** How often it is looked whether the computer answered, unless it says so before. */
const LOOK_MS = 1_000;
const NO_ACCESS = () => new CallError("no-access", "It was asked for no more.");
/** `sent` with the computer's answer, however long that takes; `over` ends the wait, not what was sent. */
async function answered(session: string, host: string, sent: Sent, over: AbortSignal): Promise<Sent> {
  for (let now = sent; ; ) {
    if (isOver(now)) return now;
    if (over.aborted) throw NO_ACCESS();
    await new Promise<void>((done) => {
      const off = onSessionsChanged(() => (off(), done()));
      setTimeout(() => (off(), done()), LOOK_MS);
    });
    const all = await commandsNow(session, host).catch(() => undefined);
    const own = all?.sent.find((s) => s.command === sent.command);
    // Not among this browser's any more: somebody else is signed in.
    if (all && !own) throw NO_ACCESS();
    now = own ?? now;
    if (all?.ended && !isOver(now)) throw new CallError("ended", "This conversation ended before the host answered, so it may not have got this.");
  }
}

/** How long an agent that runs may take until its host says what it can be told. One that waits for a yes there is `starting` for as long as that takes. */
const STARTS_MS = 60_000;
/** What the cloud refuses an app's command with (routes.ts /commands, agentbase.ts). */
const APP_REFUSED = ["no-session", "forbidden", "no-access", "unsupported", "too-many", "bad-request", "other-user"];
/** The assistant names a thread. A starting file is bound to one session even if a thread is reused. */
export async function command(host: string, target: { thread: unknown } | { session: string; from: { app: string; lw: string }; beforeSign: () => Promise<void> }, what: Extract<Own, { event: "message" | "interrupt" }>, over: AbortSignal, went?: () => void): Promise<void> {
  const { kid, key } = await deviceCode();
  const sessionOf = (h: AgentbaseHostView): HostSessionView | undefined => h.sessions.find((x) =>
    ("session" in target ? x.id === target.session : typeof target.thread === "string" && x.conversation === target.thread) && x.state !== "ended" && !x.failed);
  const mayWrite = (h: AgentbaseHostView, s: HostSessionView) => !!h.hello?.devices?.includes(kid) || s.writer === key;
  // Chat needs `ids`. For the file that started an agent, the host says what that agent accepts.
  const ids = "thread" in target;
  // As this page knows it, with no request, where it can be; else as it is now, so that every no is of now.
  const fits = (h: AgentbaseHostView) => {
    const s = h.online && (!ids || h.hello?.ids) ? sessionOf(h) : undefined;
    return !!s && mayWrite(h, s) && !agentProblem(h.name, s);
  };
  const h = knownHosts().find((one) => one.id === host && fits(one)) ?? (await writable(host, ids));
  const s = sessionOf(h);
  if (!s) throw new CallError("ended", "This conversation has ended.");
  if (!mayWrite(h, s)) throw NOT_PAIRED(h);
  const problem = agentProblem(h.name, s);
  if (problem) throw new CallError("try-again", problem);
  // Before it is signed: an agent that can't be told whose words they are never gets an app's.
  if ("session" in target && (what.event === "message" ? !s.ofApps : s.interrupts !== true)) {
    if (s.state === "starting" || Date.now() - (s.runsSince ?? s.at) < STARTS_MS) throw new CallError("try-again", "This agent is still starting. Try again in a moment.");
    const why = what.event === "message" ? "This agent can't take messages from apps." : "Apps can't interrupt this agent.";
    throw new CallError("unsupported", `${why} Update Alto's program on ${h.name}, then start a new one.`);
  }
  if (over.aborted) throw NO_ACCESS();
  const sent = await sendCommand(s.id, host, s.ofConversations ? { ...what, conversation: s.conversation } : what, "session" in target ? target : undefined);
  went?.();
  const now = await answered(s.id, host, sent, over);
  if (now.answer?.state !== "refused") return;
  const { code, text } = now.answer.why;
  // Chat shows the turn's end itself: a stop that came just after it has nothing left to do.
  if (code === "idle" && "thread" in target) return;
  if (code === "no-interrupt") throw new CallError("try-again", `${h.name} couldn't stop it now. A question may be open on the agent's screen there.`);
  // The app is told in the cloud's words what the cloud refused.
  if ("session" in target && APP_REFUSED.includes(code)) throw new CallError(code, text);
  if (code === "begin-again") throw new CallError(code, `${h.name} lost its record of what you sent, so it takes nothing more until you start over with it: in Alto's Settings, open Agents, then this conversation, and press "Start over with it".`);
  // One that names no conversation always ends the agent: Alto's own, on its page in Settings.
  const other = what.event === "interrupt" ? `so it wasn't stopped. To end the agent whatever it is in, open Agents in Alto's Settings, pick ${h.name}, then this agent, and end its session.` : "so it didn't get this.";
  if (code === "another-conversation") throw new CallError("ended", `The agent went on in another conversation on ${h.name}, ${other}`);
  throw new CallError(fromTable(REFUSED, code) ?? code, `${h.name} didn't take it: ${text}.`);
}

/** Takes conversation `thread`, whose agent has ended, out of what the app is given. It stays on the computer. */
async function hide(host: string, thread: unknown, over: AbortSignal): Promise<void> {
  if (!isConversation(thread)) throw bad("thread is a conversation's id.");
  const h = (await listHosts()).find((x) => x.id === host);
  if (!h) throw new CallError("offline", "This host isn't connected to Alto any more.");
  if (h.sessions.some((s) => s.conversation === thread && s.state !== "ended" && (s.state !== "error" || !!s.waits))) throw new CallError("not-ended", "Its agent still runs. End it first, then remove it.");
  if (over.aborted) throw NO_ACCESS();
  const there = await hideConversation(h, thread);
  if (there === "too-soon") throw new CallError(there, `It was brought back on ${h.name} just now. Try again in two minutes.`);
  if (there === "late") throw new CallError(there, `${h.name} didn't take it out: the clocks of ${h.name} and this device differ, or it was brought back there. Check this device's time, then try again.`);
}

/** Does `call` for `app` on the person's computer `host`; `over`: the page that asked may ask no more; `may`: whether the app is still the assistant, asked anew; `went`: what was asked is on its way, or the person is being asked. Throws a CallError, whose message names the computer as the person does. */
export async function onHost(app: InstalledApp, host: string, call: Call, over: AbortSignal, may: () => Promise<boolean>, went: () => void): Promise<{ thread?: string }> {
  try {
    if (call.do !== "send" && call.do !== "interrupt") went();
    if (call.do === "start") return await start(app, host, call.how ?? {}, over, may);
    if (call.do === "resume") return await resume(app, host, call, over, may);
    if (call.do === "hide") return await hide(host, call.thread, over), {};
    if (call.do === "send") await command(host, { thread: call.thread }, { event: "message", ...wordsOf(call.message) }, over, went);
    else await command(host, { thread: call.thread }, { event: "interrupt" }, over, went);
    return {};
  } catch (e) {
    throw e instanceof SessionError ? new CallError(e.code === "device-not-trusted" ? "not-paired" : e.code, e.message) : e;
  }
}
