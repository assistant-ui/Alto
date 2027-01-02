// Agentbase hosts: a person's machines that run coding agents for them (the `agentbase` daemon, harness-sdk
// packages/agentbase/agentbase), and the agent sessions started on them from the Agents page.
//
//   AgentbaseHost   one per host (ah_…): its owner, its token's hash, the daemon's socket (dialed out, hibernated), its
//                   last hello, and the sessions started on it with their state.
//   AgentTrace      one per agent session (as_…) that runs on a host: where it runs, and its agent's log as the host's
//                   tailer sent it, kept as raw chunks for the Agents page to fold (never folded here).
//
// The host's routes (ShellEntry, before any sign-in; the dashboard passes them on from programs only, never a page):
//   GET    /agentbase/hosts/<id>/connect                    the daemon's WebSocket, the host's token as the bearer. One
//                                                           whose hello doesn't say `signs` is closed (UPDATE)
//   DELETE /agentbase/hosts/<id>                            agentbase logout: the host removes itself
//   POST   /agentbase/hosts/<id>/token                      { token }: a new host token; the one shown stays good until
//                                                           the next rotation. A token lasts TOKEN_LIFE_MS from the
//                                                           rotation that made it: the daemon rotates daily.
//   POST   /agentbase/sessions/<sid>/files/<path>/chunks    the tailer's chunk of a file (trajectory-tail's ingest wire:
//                                                           Offset, Prefix-Digest, Complete, Restart), its host's token
//   GET    /agentbase/sessions/<sid>/files/<path>/chunks    { acked }: where the tailer sends from
//   POST   /agentbase/sessions/<sid>/token                  { access_token, expires_in }: agentbase headers' hour-long
//                                                           token for the session's MCP server, of the session's grant
//                                                           for this host (SessionCore hostGrant), for a session that
//                                                           runs on this host
// The connect, the rotation and the session token check the owner is still a member (members-only), each time.
// and, on the person's device login (agentbase login, through /cli/):
//   POST   /cli/agentbase/hosts { name, platform }          a new host: { id, token }. The daemon keeps the token, and
//                                                           the person's sign-in is revoked. The token reaches these
//                                                           routes, and through the session token the files open in
//                                                           each session on this host (and any of the person's files,
//                                                           in a session where the person turned on agents opening
//                                                           files): it is a credential of the person's.
// The Agents page's own (sessions/routes.ts), on the person's browser session only: /agents/hosts, POST /agents
// { host, … }, /agents/<id>/trace.
//
// A host's session ends in Alto when the host says its agent ended.
//
// The socket carries JSON { t, … }. From the host: hello { version, platform, providers, folders, sessions, confirms?, devices?, added?, asksNew?, choices?, runs?, asks? },
// session.state { id, state, conversation?, error?, waits?, waitsUntil?, why? }, and the ping `{"t":"ping"}`, which the runtime answers
// `{"t":"pong"}` without waking the object; and session.turn { id, turn, at, status }, a turn its agent ended, which the
// file that started the session hears (AgentSession.turnEnded), answered turn.ack { id, turn } once that file's runner has
// it, or nobody is to: until then the host says it again on each connect. To the host: session.start { id, provider, folder?, prompt?,
// model?, effort?, signature?, confirmation? }, session.stop { id } and device { key, passkey? }, a browser its person may add there. The signature is the person's device's, over the rest of the start (the
// dashboard's device-key.ts): it goes on as it came, and the host alone checks it, against the devices trusted there
// (hello's `devices`, their codes). A start or stop waits in `pending`
// until the host says the session's state, and goes again on its next hello: a socket can die without either side
// noticing for a while.
//
// What a person sends an agent that runs on a host (a message, a stop, a file they open) is a command,
// signed by their browser (the dashboard's agent-commands.ts) and checked by the computer alone (harness-launcher's
// commands.ts): session.command { id, command, event, data, signature }, where `command` is the page's name for it.
// This object keeps each until the computer answered for good, sends it again on each hello until then, and shows its
// answer: session.command { id, command, state: received | waits | refused, why?, missing?, value? }. It can hold one
// back or show an answer nobody gave, and no more: it can't make, change or repeat one.
//
// A start that waits on a server may also be answered in the person's Alto for Mac, by that app's own approval key, which
// they put on the server's list by its code (harness-launcher's approval.ts). The app's main process alone asks for this
// (approvals, answer, takeBack), never a page. This object passes on, and can make none of it: to the host, approver
// { key, name }, which counts for nothing until its code is typed there, session.answer { id, answer, signature } and
// session.take-back { id, writer, signature }; from it, session.question { id, question? }, approver.check { check? } and
// session.answered { id, what, counted }.
//
// The person's chat app may read the agents here, experimentally (assistant-line.ts, which checks who asks): each of its
// connections is a socket tagged "assistant", passed on by its id. To the host: assistant.open { c, app, client, signature? }
// (Statewire's client id; the signature is the person's browser's for this one connection, which the host alone checks:
// the shell sends it as its first word, { attach }), assistant.frame { c, data } and assistant.close { c }; from it: assistant.frame { c, data } and
// assistant.close { c }; `why` goes along both ways (LINE_CLOSED; a host says "too-big" for a frame it can't take, "refused" while its owner hasn't let it be read, and what is wrong with the signature). Only to a host whose hello says `assistant`. `data` is one Statewire frame as text; the page's
// never has a command in it (readOnly). Nothing of it is kept, and all end when the host's own socket does. What its agents
// offer such an app is kept, as the host says it in its hello's `offers` and in offers { agents } when it changed (offers.ts).
//
// An agent goes on in a conversation that ended (session.resume { id, conversation, ended, prompt, promptId?, model?, effort?,
// signature, confirmation? }), on a host whose hello says `resumes`: a start in all else. `id` is the session that ended in it, where the
// hello says `sameId`: every state the host says of it from then on has the signature's nonce (`resumed`), so a late word of the
// agent's life before ends nothing. A host from before that takes a new session's id alone.
//
// A conversation the person took out of Chat (hidden.ts): conversation.hide { id, conversation, signature } to a host whose
// hello says `hides`, again on each hello until it answers conversation.hidden { id, why? }.
//
// The owner's pages may watch the host too (GET /agents/hosts/<id>/watch, sessions/routes.ts): a socket tagged
// "watch" that only hears `{"t":"changed"}` each time a session's state here changes (an ended one once Alto ended it),
// and the same ping answer. It says nothing else, and nothing it sends is read: the page reads the sessions again.
import type { CloudExports } from "../../platform/rpc";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { randomId } from "../../b64";
import { agentWait, type AgentWait } from "../../../../packages/protocol/src/agent-wait";
import { answeredHidden, isConversation, stillHidden, withHidden, type HiddenAll } from "./hidden";
import { offersOf } from "./offers";
import type { HostAgent } from "../../../../packages/sdk/src/experimental-hosts";
import { fail, json } from "../../answers";
import { wakeBy } from "../../decided";
import { readRequestCapped } from "../../platform/bodies";
import { sha256B64 } from "../../identity/oauth/oauth";
import { cleanText } from "../../../../packages/protocol/src/shown-name";
import { log } from "../../platform/log";
import { platformKeys } from "../../identity/keys";
import type { Env } from "../../platform/config";
import { FILE_TOKEN_TYPE, signPlatformJwt } from "../../identity/auth/token";
import { OAUTH } from "../../identity/oauth/oauth";
import { HOST_ID, HOSTS_CLOSED, LINE_CLOSED, PROVIDER_NAMES, SESSION_APP, appOn, appsOn, cantStart, tooOld, WORDS_ID, isChoice, isProvider, resumeAsSent, startAsSent, ENDED_AT, type EndedWhy, type HostResume, type HostStart, APP_COMMANDS_A_MINUTE } from "./protocol";
import { DISCORD_REQUIRED } from "../../integrations/discord";
import { mayConverse, type FileOf } from "./converse";
import { AGENTBASE_CLIENT, type SessionView, type Turn } from "./session-core";
import type { Role } from "../../../../packages/protocol/src/live-workers";
import { UNCONFIRMED_OWNER } from "../../identity/auth/auth";
import type { MembershipNow } from "../../identity/oauth/routes";

export { HOST_ID };
/** A page's watch of a host: the tag of its socket, the URL only sessions/routes.ts asks for, and the header naming its owner. */
const WATCH = "watch";
export const WATCH_URL = "https://agentbase.internal/watch";
export const WATCH_OWNER = "x-alto-watch-owner";
/** A chat app's connection: the tag of its socket, the URL only assistant-line.ts asks for, and the headers naming its app and it. */
const LINE = "assistant";
export const LINE_URL = "https://agentbase.internal/assistant";
export const LINE_APP = "x-alto-assistant-app";
export const LINE_CLIENT = "x-alto-assistant-client";
export const LINE_ID = "x-alto-assistant-line";
/** How old one gets before it has to be asked for anew, which checks everything again. */
const LINE_LIFE_MS = 15 * 60_000;
/** One frame at most, in characters: a page's, which only asks, and a host's (Statewire's own limit). And how many a host has at once. */
const LINE_ASK_MAX = 256 * 1024;
const LINE_FRAME_MAX = 8 * 1024 * 1024;
/** What all pages together may have before them that they haven't said they read ({ read }), in characters: this object holds it. */
const LINE_AHEAD_MAX = 32 * 1024 * 1024;
const LINES_MAX = 16;
/** One, as its socket keeps it. `asks`: the host doesn't know of it yet. */
interface Line {
  c: string;
  at: number;
  asks?: { app: string; client: string };
}
/** Why a host may close one, in its own words, beside "refused" and "again". */
const FROM_HOST = ["too-big", "not-paired", "bad-signature", "late"] as const;
/** The browser's signature for a connection, when `raw` is that. */
const signatureIn = (raw: unknown): object | undefined => {
  if (typeof raw !== "string" || !raw.startsWith('{"attach":') || raw.length > SIGNATURE_MAX) return undefined;
  try {
    const { attach } = JSON.parse(raw) as { attach?: unknown };
    return typeof attach === "object" && attach ? attach : undefined;
  } catch {
    return undefined;
  }
};
/**
 * A page's Statewire frame when it only reads: its attach (`headers`), what it wants to see (`ctx`) and what it has (`res`), never
 * a command (`cmd`) nor anything not known here. Written anew, so the host reads what was checked. Of the headers, Statewire's own.
 */
export function readOnly(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > LINE_ASK_MAX) return undefined;
  let frame: unknown;
  try {
    frame = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!frame || typeof frame !== "object" || Array.isArray(frame) || Object.keys(frame).some((k) => k !== "headers" && k !== "ctx" && k !== "res")) return undefined;
  const { headers, ...rest } = frame as { headers?: unknown };
  if (headers === undefined) return JSON.stringify(rest);
  if (!headers || typeof headers !== "object") return undefined;
  return JSON.stringify({ headers: Object.fromEntries(Object.entries(headers).filter(([k]) => /^statewire-/i.test(k))), ...rest });
}
const SESSION_ID = /^as_[A-Za-z0-9_-]{22}$/;
/** A host is online while its socket is open and it was heard from within this long (its pings come every 30 s). */
const ONLINE_MS = 60_000;
/** A host whose connection closed is offline once it stayed away this long. */
const AWAY_MS = 30_000;
/** The socket close code that tells the daemon the host is gone: it stops dialing. */
const REVOKED = 4401;
/** The one for a program that doesn't check who signed what it is sent: nothing goes to it. It logs the reason, and dials again. */
const UPDATE = { code: 4426, reason: "Update Alto's program on this host: this version doesn't check what you sign." } as const;
/** Sessions a host keeps; the oldest ended ones go first. */
const MAX_SESSIONS = 200;
/** A trace's chunks, at most: past it the oldest tool outputs go, then chunks are refused. */
const TRACE_MAX_BYTES = 64 * 1024 * 1024;
/** One chunk, at most: the tailer sends 1 MB, more only for one longer line. */
const CHUNK_MAX_BYTES = 8 * 1024 * 1024;
/** What one read of a trace returns, at most (it says `more`). */
const READ_MAX_BYTES = 2 * 1024 * 1024;
/** A prompt, at most (characters). */
const PROMPT_MAX = 32_000;
/** A start's signature, at most (characters of JSON): one is about 600. */
const SIGNATURE_MAX = 4096;
/** A host token lasts this long from the rotation that made it (or the host's sign-in). */
const TOKEN_LIFE_MS = 30 * 24 * 60 * 60_000;

export type HostState = "starting" | "working" | "idle" | "stopped" | "ended" | "error";
const TURN_STATUS: readonly Turn["status"][] = ["completed", "failed", "interrupted"];
const STATES: readonly HostState[] = ["starting", "working", "idle", "stopped", "ended", "error"];
export interface HostSession {
  id: string;
  provider: string;
  folder?: string;
  /** What it was started on; none: the agent's own choice. */
  model?: string;
  effort?: string;
  state: HostState;
  waits?: AgentWait;
  conversation?: string;
  /** A person's words for it, and a stop, may name the conversation they saw: the host refuses them once it is in another, such as after a /clear typed there. */
  ofConversations?: true;
  /** A message for it may name the app that wrote it, and it hears it as that app's, never as the person's. Not one that runs since before. */
  ofApps?: true;
  /** Its host accepts an app's request to stop this agent's turn. */
  interrupts?: true;
  error?: string;
  /** Its agent's usage limit stopped it: until when its messages wait there (ms). */
  waitsUntil?: number;
  /** The key of the browser that a yes on a server lets write to it, beside those on the server's list. */
  writer?: string;
  /** Its agent also uses, or is about to use, a session on its person's own server. */
  placed?: true;
  /** Its conversation may hold what it read there: nothing of it is sent here any more, for good. */
  private?: true;
  /** It went on in this session after an end, by the signed resume with this nonce. */
  resumed?: string;
  /** That didn't start (`error`): the session is back in Trash, and another may be asked for. It goes from here at the host's next hello, or as the session is deleted. */
  failed?: true;
  /** When its start was asked for: it may wait for a yes there long after. */
  at: number;
  /** When its host first said that it does more than start: none yet, or from before this was noted. */
  runsSince?: number;
}
/**
 * A device on a host's list: `starts` "confirmed" when each of its starts is confirmed on it with its passkey (`code`:
 * the device's with that), "alone" when its signature is enough, "asks" when the host asks its person about each.
 */
export interface AddedDevice {
  kid: string;
  starts: "asks" | "confirmed" | "alone";
  code?: string;
}
const STARTS: readonly unknown[] = ["asks", "confirmed", "alone"];
const addedOf = (list: unknown): AddedDevice[] | undefined =>
  Array.isArray(list)
    ? list.slice(0, 256).flatMap((d: Record<string, unknown> | null) => {
        const [kid, code] = [str(d?.kid, 32), str(d?.code, 32)];
        return kid && STARTS.includes(d?.starts) ? [{ kid, starts: d!.starts as AddedDevice["starts"], ...(code ? { code } : {}) }] : [];
      })
    : undefined;
/** A browser of the person's, and the passkey it confirms starts with: each host is told, so that the code typed there finds them. */
export interface NewDevice {
  key: string;
  passkey?: string;
}
/** A start that its host hasn't said a state for after this long waits for its person there. */
const ASKS_AFTER_MS = 3_000;
/** How many of them a host is told on each connect: the last ones. */
const DEVICES_KEPT = 10;
/** The sessions that ended whose conversation is still known: Trash keeps one for 30 days, and tries to delete it for some hours. */
const ENDED_KEPT = 1000;
const ENDED_KEPT_MS = 33 * 86_400_000;
/** A computer notes that an agent ended a moment after it did; and what was brought back there may be taken out again after two minutes. */
const NOT_ENDED_MS = 5_000;
const TOO_SOON_MS = 125_000;
/** A P-384 or P-256 public key as its raw point, in base64url; the host checks the rest. */
export const deviceOf = (body: Record<string, unknown> | null): NewDevice | undefined => {
  const isKey = (key: unknown, chars: number): key is string => typeof key === "string" && key.length === chars && /^[A-Za-z0-9_-]+$/.test(key);
  if (!body || !isKey(body.key, 130) || (body.passkey !== undefined && !isKey(body.passkey, 87))) return undefined;
  return { key: body.key, ...(body.passkey !== undefined ? { passkey: body.passkey as string } : {}) };
};
export interface Hello {
  version?: string;
  platform?: string;
  providers?: { kind: string; installed: boolean; version?: string }[];
  folders?: string[];
  /** Each start waits there until the person says yes in Alto's app on it (harness-sdk's apps/alto-desktop, daemon/gate.ts). */
  confirms?: true;
  /** Where it asks, when not in Alto's app: in a terminal (`alto-agent-host starts`). */
  asks?: "terminal";
  /** The codes of the devices it starts agents for. */
  devices?: string[];
  /** What a start of each of `devices` needs; a host that says it knows confirmations (session.start's `confirmation`). */
  added?: AddedDevice[];
  /** A start signed by a device that isn't among `devices` waits there for the person's yes; else it refuses it unasked. */
  asksNew?: true;
  /** The codes of the approval keys on a server's list: those apps may answer a start that waits there. */
  approvers?: string[];
  /** It answers a chat app's connections (assistant.open). */
  assistant?: true;
  /** A person's words may bring an id of their own (HostStart's `promptId`, a message's `id`). */
  ids?: true;
  /** It takes an ended conversation out of what a chat app reads, at its person's signed word (conversation.hide). */
  hides?: true;
  /** It lets an agent go on in a conversation that ended there, at its person's signed word (session.resume). */
  resumes?: true;
  /** Also in the session that ended in it (session.resume with that one's id). */
  sameId?: true;
  /** An agent of its may also use one session on a server of its person's own, at its person's signed word (PLACE). */
  places?: true;
  /** It starts an agent on the model and effort asked for. One from before would leave them out unsaid, so it is never sent any. */
  choices?: true;
  /** The agents it starts, by provider; none: Claude Code alone. alto-agent-host lists only what is installed, here and in `providers`. */
  runs?: string[];
}
/** `waits: true`: its start waits there for the person's yes: the host asks for one, and hasn't said a state yet. */
export type HostSessionView = Omit<HostSession, "waits"> & { waits?: true | AgentWait };
export interface HostView {
  id: string;
  name: string;
  platform: string;
  online: boolean;
  /** Its program is too old to be used here (UPDATE): it dialed, and was closed. */
  refused?: true;
  lastSeen?: number;
  hello?: Hello;
  sessions: HostSessionView[];
  at: number;
}
/** Whether a session is apart (#isApart), as it is to hear it: each change has a higher `rev`. `told`: it did. */
type Told = { rev: number; on: boolean; told?: true };
/** The next `rev`: by the clock, so that it rises also over an end, when nothing is left of the one before here and the session has it still. */
const nextRev = (was: Told | undefined) => Math.max(Date.now(), (was?.rev ?? 0) + 1);
/** What tells one signed resume from another, for the host as for here. */
const nonceOf = (signature: unknown): string | undefined => str((signature as { nonce?: unknown } | null | undefined)?.nonce, 128);
type Refused = { error: string; message: string; status: number };
/** `previousHash`: the token the last rotation replaced, good until the next. `tokenAt`: that rotation (else `at`). */
type HostRecord = { id: string; owner: string; name: string; platform: string; tokenHash: string; previousHash?: string; tokenAt?: number; at: number };
/** A person's signed command for an agent, as the page sent it, and what the computer answered. */
export interface SessionCommand {
  command: string;
  event: string;
  /** What was signed, until the computer answered for good. */
  data?: unknown;
  signature?: unknown;
  at: number;
  /** The file whose app it is from (routes.ts): none, it is the person's. */
  from?: FileOf;
  answer?: CommandAnswer;
}
type Asked = Pick<SessionCommand, "command" | "event" | "data" | "signature" | "from">;
/** The newest of them; a PLACE that wasn't answered for good never goes, as nothing else tells of it. */
const newestOf = (all: SessionCommand[]): SessionCommand[] => {
  const over = all.length - COMMANDS_KEPT;
  const gone = new Set(over > 0 ? all.filter((c) => c.event !== PLACE || c.answer?.state === "received" || c.answer?.state === "refused").slice(0, over) : []);
  return gone.size ? all.filter((c) => !gone.has(c)) : all;
};
/** "received" isn't the last word on a message: the computer refuses it later when its agent didn't get it. */
export type CommandAnswer = { state: "received" } | { state: "waits"; missing: number[] } | { state: "refused"; why: { code: string; text: string }; value?: string };
/** An approval key, as the app that has it said it, and how many are kept. */
export interface ApproverKey {
  key: string;
  name: string;
}
const APPROVERS_KEPT = 4;
export const APPROVER_KEY = /^[A-Za-z0-9_-]{130}$/;
/** What an approving app reads of a server: the starts it may answer, and the key that is being added there. Its own checks decide about each. */
export interface Approvals {
  questions: { id: string; question: unknown }[];
  check?: unknown;
}
/** A server asks about five starts at a time. */
const QUESTIONS_KEPT = 5;
const CHECK_MS = 10 * 60_000;
/** How long the app waits for the server's word on an answer. */
const ANSWERED_MS = 10_000;
/** How many of a session's commands are kept, and how large one may be. */
const COMMANDS_KEPT = 200;
/** The signed word that also lets an agent into a session on its person's own server (harness-launcher's `place`). */
export const PLACE = "place";
const COMMANDS_MAX = 1_500_000;
/** When a session is told again that it is apart, or no more. */
const APART_AGAIN_MS = 10_000;
/** A message at its longest, each of its characters escaped (\u0001), with its signature. */
export const COMMAND_MAX = 200_000;
const answerOf = (m: Record<string, unknown>): CommandAnswer | undefined => {
  if (m.state === "received") return { state: "received" };
  if (m.state === "waits") return { state: "waits", missing: Array.isArray(m.missing) ? m.missing.filter((n): n is number => Number.isSafeInteger(n)).slice(0, 50) : [] };
  const why = m.why as { code?: unknown; text?: unknown } | undefined;
  const value = str(m.value, 100);
  if (m.state === "refused") return { state: "refused", why: { code: str(why?.code, 40) ?? "unknown", text: str(why?.text, 300) ?? "" }, ...(value ? { value } : {}) };
  return undefined;
};
/** Who asked for a start, for the host alone to check: the device's signature, and the person's confirmation on it. */
interface Proof {
  signature?: unknown;
  confirmation?: unknown;
}
type Pending = ({ t: "session.start"; id: string } & Proof & HostStart) | ({ t: "session.resume"; id: string } & Proof & HostResume) | { t: "session.stop"; id: string };
/** Either way a session's agent starts. */
const isStart = (p: Pending) => p.t === "session.start" || p.t === "session.resume";

/** A host token: `<host id>.<secret>`; the host keeps the secret's hash. */
const parseToken = (request: Request) => {
  const m = /^Bearer (ah_[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "");
  return m ? { host: m[1]!, secret: m[2]! } : undefined;
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

export class AgentbaseHost extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A PLACE whose session was being asked as the object before this one went: whoever sent it heard that it failed.
    const cut = [...this.#kv.list<true>({ prefix: "placing:" })].map(([key]) => key);
    for (const key of cut) this.#kv.delete(key);
    for (const id of new Set(cut.map((key) => key.split(":")[1]!))) this.#keepApart(id);
  }
  get #kv() {
    return this.ctx.storage.kv;
  }
  #host() {
    return this.#kv.get<HostRecord>("host");
  }
  #sessions() {
    return this.#kv.get<Record<string, HostSession>>("sessions") ?? {};
  }
  #pending() {
    return this.#kv.get<Pending[]>("pending") ?? [];
  }
  /** The daemon's socket: the newest that isn't a page's, once it said a hello that was taken. Before that nothing is sent to it, and it isn't online. */
  #socket(): WebSocket | undefined {
    return this.#daemons().findLast((ws) => this.#saidHello(ws));
  }
  #saidHello = (ws: WebSocket): boolean => (ws.deserializeAttachment() as { hello?: true } | null)?.hello === true;
  #daemons(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => !this.ctx.getTags(ws).length);
  }

  /** A chat app's connection, as its socket keeps it. */
  #line(ws: WebSocket): Line | undefined {
    return this.ctx.getTags(ws).includes(LINE) ? (ws.deserializeAttachment() as Line) : undefined;
  }
  /** How far each one's page is behind, by its id. */
  #ahead = new Map<string, number>();
  /** Those that are open: one that is closing is listed till its page has answered. */
  #lines(): WebSocket[] {
    return this.ctx.getWebSockets(LINE).filter((ws) => ws.readyState === WebSocket.OPEN);
  }
  /** Ends one, and tells the host unless it is what went away. */
  #endLine(ws: WebSocket, why: keyof typeof LINE_CLOSED) {
    const line = this.#line(ws);
    const daemon = this.#socket();
    if (line) this.#ahead.delete(line.c);
    if (line && daemon && why !== "offline") this.#send(daemon, { t: "assistant.close", c: line.c, why });
    try {
      ws.close(LINE_CLOSED[why], why);
    } catch {
      // Already closing.
    }
  }
  /** Ends the chat apps' connections, or the one named (assistant-line.ts endLines). */
  endLines(owner: string, why: "ended" | "again", c?: string): void {
    if (this.#host()?.owner !== owner) return;
    for (const ws of this.#lines()) if (c === undefined || this.#line(ws)?.c === c) this.#endLine(ws, why);
  }
  #linesOffline() {
    for (const ws of this.#lines()) this.#endLine(ws, "offline");
  }
  /** Whether one may pass `data` on; one that may not ends. */
  #passes(ws: WebSocket, data: string | undefined, or: "refused" | "too-big"): data is string {
    const why = !linesOn(this.env, this.#host()?.owner ?? "") ? "ended" : !this.#connected() ? "offline" : data === undefined ? or : Date.now() - this.#line(ws)!.at > LINE_LIFE_MS ? "again" : undefined;
    if (why) this.#endLine(ws, why);
    return !why;
  }
  #openLine(request: Request): Response {
    const h = this.#host();
    if (!h || h.owner !== request.headers.get(WATCH_OWNER)) return fail("no-host", "No such host.", 404);
    const daemon = this.#socket();
    if (!daemon || !this.#connected()) return fail("host-offline", `${h.name} is offline.`, 409);
    if (!this.#kv.get<Hello>("hello")?.assistant) return fail("needs-update", `${h.name} can't be read by a chat app yet. Update ${appsOn({ hello: this.#kv.get<Hello>("hello") })} on it.`, 409);
    if (this.#lines().length >= LINES_MAX) return fail("too-many", `${h.name} has too many connections open already.`, 409);
    const [c, app, client] = [LINE_ID, LINE_APP, LINE_CLIENT].map((name) => request.headers.get(name)!) as [string, string, string];
    if (this.#lines().some((ws) => this.#line(ws)!.c === c)) return fail("exists", "This connection is there already.", 409);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [LINE]);
    pair[1].serializeAttachment({ c, at: Date.now(), asks: { app, client } } satisfies Line);
    void wakeBy(this.ctx.storage, Date.now() + LINE_LIFE_MS);
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }

  /** Tells the owner's pages that watch this host that a session's state changed. */
  #changed() {
    for (const ws of this.ctx.getWebSockets(WATCH)) this.#send(ws, { t: "changed" });
  }
  #lastSeen(): number | undefined {
    const ws = this.#socket();
    if (!ws) return this.#kv.get<number>("seen");
    const pong = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    return Math.max(pong, this.#kv.get<number>("seen") ?? 0);
  }
  /** Its daemon can be told something now. */
  #connected() {
    return !!this.#socket() && (this.#lastSeen() ?? 0) > Date.now() - ONLINE_MS;
  }
  /** As people and apps are told: a connection that dropped a moment ago doesn't count as away. */
  #online() {
    if (this.#socket()) return this.#connected();
    // A deploy cuts the connection and says nothing here, and the pings' times go with it: found so, it is away from now
    // on, as nothing says how long it was quiet before. One never connected is offline.
    return (this.#kv.get<number>("away") ?? (this.#kv.get("seen") === undefined ? 0 : this.#left(Date.now()))) > Date.now() - AWAY_MS;
  }

  /** A new host (ShellEntry, on the owner's device login). False when the id is taken. */
  register(input: { id: string; owner: string; name: string; platform: string; tokenHash: string }): boolean {
    if (this.#host()) return false;
    this.#kv.put("host", { ...input, at: Date.now() });
    // Offline until its first hello, which clears this: a connection that drops before one says nothing of the computer.
    this.#kv.put("away", 0);
    return true;
  }

  /** The owner a host token names, when it is this host's and hasn't run out. */
  async ownerOf(secret: string): Promise<string | null> {
    const h = this.#host();
    if (!h || (h.tokenAt ?? h.at) + TOKEN_LIFE_MS < Date.now()) return null;
    const hash = await sha256B64(secret);
    return hash === h.tokenHash || hash === h.previousHash ? h.owner : null;
  }

  /** A new token for this host, for one of its good tokens: the current one stays good until the next rotation. */
  async rotate(secret: string): Promise<string | null> {
    if ((await this.ownerOf(secret)) === null) return null;
    const next = randomId(32);
    const nextHash = await sha256B64(next);
    // From here on, no await: read, decide, write.
    const h = this.#host();
    if (!h) return null;
    this.#kv.put("host", { ...h, tokenHash: nextHash, previousHash: h.tokenHash, tokenAt: Date.now() } satisfies HostRecord);
    return `${h.id}.${next}`;
  }

  /** A session of this host, as the host last said its state. */
  session(id: string): HostSession | null {
    return this.#sessions()[id] ?? null;
  }

  /** What its agents offer, as it said last, also while it is away; undefined when it never did. */
  offers(owner: string): HostAgent[] | undefined {
    return this.#host()?.owner === owner ? this.#kv.get<HostAgent[]>("offers") : undefined;
  }
  /** Keeps what the computer says it offers, only where a chat app may read it; tells whether that is new. */
  #offer(said: unknown): boolean {
    const offers = linesOn(this.env, this.#host()?.owner ?? "") ? offersOf(said) : undefined;
    const had = this.#kv.get<HostAgent[]>("offers");
    if (JSON.stringify(had) === JSON.stringify(offers)) return false;
    if (offers) this.#kv.put("offers", offers);
    else this.#kv.delete("offers");
    return true;
  }

  #hidden = (): HiddenAll => stillHidden(this.#kv.get<HiddenAll>("hidden"));
  /** Who waits for the computer's answer to a conversation.hide, by its conversation: a person who just pressed. */
  #hides = new Map<string, Set<(why: string | undefined) => void>>();
  /** Those asked about once more since the last hello: a computer that keeps saying the same isn't asked for ever. */
  #hideAgain = new Set<string>();
  /** Passes the person's word on, to a computer that knows it. Whether it was. */
  #hide(conversation: string): boolean {
    const all = this.#hidden();
    const had = all[conversation];
    const ws = this.#socket();
    if (had?.signature === undefined || !ws || !this.#kv.get<Hello>("hello")?.hides) return false;
    if (!had.sent) this.#kv.put("hidden", { ...all, [conversation]: { ...had, sent: true } });
    this.#send(ws, { t: "conversation.hide", id: conversation, conversation, signature: had.signature });
    return true;
  }
  #hiddenThere(conversation: string, why: string | undefined) {
    const waits = this.#hides.get(conversation);
    const now = answeredHidden(this.#hidden(), conversation, why, !!waits?.size);
    if (!now) return;
    this.#kv.put("hidden", now);
    for (const hear of [...(waits ?? [])]) hear(why);
    this.#changed();
    const again = why === "not-ended" ? NOT_ENDED_MS : why === "too-soon" && !waits?.size ? TOO_SOON_MS : undefined;
    if (again === undefined || this.#hideAgain.has(conversation)) return;
    // One whose agent runs is asked about as that ends (#noteEnded): this is for the moment the computer takes to notice.
    if (why === "not-ended" && Object.values(this.#sessions()).some((s) => s.conversation === conversation && s.state !== "ended")) return;
    this.#hideAgain.add(conversation);
    this.ctx.waitUntil(new Promise((done) => setTimeout(done, again)).then(() => void this.#hide(conversation)));
  }
  #leaveOut(conversation: string, signature: unknown): boolean {
    this.#kv.put("hidden", withHidden(this.#hidden(), conversation, signature));
    this.#hideAgain.delete(conversation);
    const sent = this.#hide(conversation);
    this.#changed();
    return sent;
  }
  /**
   * Leaves `conversation` out of what the person's chat app is given from now on, and tells the computer, if they signed
   * that. Resolves with what became of it there: "waits" while it is away or didn't answer, "alto" where only Alto leaves
   * it out, "taken", or why not (hidden.ts). Null: not theirs.
   */
  async hide(owner: string, conversation: string, signature?: unknown): Promise<string | null> {
    if (this.#host()?.owner !== owner) return null;
    let quiet = () => {};
    const said = new Promise<string>((done) => {
      const all = this.#hides.get(conversation) ?? new Set();
      this.#hides.set(conversation, all.add(hear));
      const timer = setTimeout(() => hear("waits"), ANSWERED_MS);
      function hear(why: string | undefined) {
        clearTimeout(timer);
        all.delete(hear);
        done(why ?? "taken");
      }
      quiet = () => hear("waits");
    });
    if (this.#leaveOut(conversation, signature)) return said;
    quiet();
    return signature === undefined || !this.#kv.get<Hello>("hello")?.hides ? "alto" : "waits";
  }
  /**
   * The same by its session, as its person deletes that for good: nobody waits for the computer's answer. Unsigned, the
   * computer can't say that the conversation went on since, so one that another session carries, now or after this one, stays.
   */
  hideSession(owner: string, id: string, signature?: unknown): void {
    const conversation = this.conversationOf(owner, id)?.conversation;
    if (!isConversation(conversation)) return;
    const ended = this.#kv.get<Record<string, { conversation: string; at: number }>>("ended") ?? {};
    // One that is still among this host's sessions has no note yet, and is the newest of them.
    const since = ended[id]?.at ?? (this.#sessions()[id] ? Infinity : 0);
    const after = ([other, e]: [string, { at: number }]) => e.at > since || (e.at === since && other > id);
    const carried = Object.values(this.#sessions()).some((s) => s.id !== id && s.conversation === conversation) || Object.entries(ended).some((one) => one[0] !== id && one[1].conversation === conversation && after(one));
    if (signature !== undefined || !carried) this.#leaveOut(conversation, signature);
  }
  /** The conversations left out. */
  hidden(owner: string): string[] {
    return this.#host()?.owner === owner ? Object.keys(this.#hidden()) : [];
  }
  /** The conversation session `id` was in, also a while after it ended: its person may delete it then. */
  conversationOf(owner: string, id: string): { conversation: string; hides: boolean } | null {
    if (this.#host()?.owner !== owner) return null;
    const conversation = this.#sessions()[id]?.conversation ?? this.#kv.get<Record<string, { conversation: string }>>("ended")?.[id]?.conversation;
    return conversation ? { conversation, hides: this.#kv.get<Hello>("hello")?.hides === true } : null;
  }
  /** Notes the conversation of a session that goes from here. */
  #noteEnded(s: HostSession | undefined) {
    if (!isConversation(s?.conversation)) return;
    if (this.#isApart(s!)) this.#kv.put(`private:${s!.conversation!}`, true);
    // One that didn't go on hasn't ended anew: its conversation may have gone on in another session since.
    if (!s!.failed) {
      // The newest last, also one that had ended before.
      const { [s!.id]: _, ...ended } = this.#kv.get<Record<string, { conversation: string; at: number }>>("ended") ?? {};
      const kept = Object.entries({ ...ended, [s!.id]: { conversation: s!.conversation!, at: Date.now() } }).filter(([, e]) => e.at > Date.now() - ENDED_KEPT_MS);
      this.#kv.put("ended", Object.fromEntries(kept.slice(-ENDED_KEPT)));
    }
    // It was taken out of Chat while its agent ran.
    this.#hideAgain.delete(s!.conversation!);
    this.#hide(s!.conversation!);
  }

  view(owner: string): HostView | null {
    const h = this.#host();
    if (!h || h.owner !== owner) return null;
    const hello = this.#kv.get<Hello>("hello");
    const seen = this.#lastSeen();
    // A host that asks its person first says nothing of a start until they answered.
    const waiting = new Set(hello?.confirms ? this.#pending().flatMap((p) => (isStart(p) ? [p.id] : [])) : []);
    return {
      id: h.id,
      name: h.name,
      platform: h.platform,
      online: this.#online(),
      ...(this.#kv.get("refused") ? { refused: true as const } : {}),
      ...(seen ? { lastSeen: seen } : {}),
      ...(hello ? { hello } : {}),
      sessions: Object.values(this.#sessions())
        .sort((a, b) => b.at - a.at)
        // one that needs no yes there says its state within moments: until then it only starts
        .map((s) => (waiting.has(s.id) && Date.now() - s.at > ASKS_AFTER_MS ? { ...s, waits: true as const } : s)),
      at: h.at,
    };
  }

  #notConnected = (h: HostRecord): string => (this.#kv.get("refused") ? tooOld(h) : `${h.name} isn't connected right now. Try again in a moment, or open ${appsOn({ hello: this.#kv.get<Hello>("hello") })} on it.`);

  /** Starts a session's agent on this host: only its owner's, only while it is online. */
  start(owner: string, s: { id: string } & Proof & HostStart): { ok: true } | { error: string; message: string; status: number } {
    const h = this.#host();
    if (!h || h.owner !== owner) return { error: "no-host", message: "No such host.", status: 404 };
    if (!this.#connected()) return { error: "host-offline", message: this.#notConnected(h), status: 409 };
    const why = cantStart({ name: h.name, hello: this.#kv.get<Hello>("hello") }, s);
    if (why) return { error: "cant-start", message: why, status: 409 };
    const sessions = this.#sessions();
    sessions[s.id] = { id: s.id, provider: s.provider, ...(s.folder ? { folder: s.folder } : {}), ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}), state: "starting", at: Date.now() };
    this.#keepSessions(sessions);
    this.#ask({ t: "session.start", ...s });
    return { ok: true };
  }

  /**
   * The session that last ended in `conversation` here, if an agent may go on in it from Alto: the person didn't take it
   * out of their chat app, and no agent is in it. Null: none that Alto knows, or not theirs.
   */
  endedIn(owner: string, conversation: string): string | null {
    if (this.#host()?.owner !== owner || this.#hidden()[conversation]) return null;
    if (Object.values(this.#sessions()).some((s) => s.conversation === conversation && !s.failed)) return null;
    const ended = Object.entries(this.#kv.get<Record<string, { conversation: string; at: number }>>("ended") ?? {}).filter(([, e]) => e.conversation === conversation);
    return ended.sort(([, a], [, b]) => b.at - a.at)[0]?.[0] ?? null;
  }
  /**
   * Has a session's agent go on in a conversation that ended on this host: only its owner's, only while it is online.
   * `from`: the session that ended in it, as the caller read it (endedIn), and the agent and folder Alto noted for that one. `id`
   * is that one again, or a new one.
   */
  async resume(owner: string, s: { id: string; from: string; provider: string; folder?: string } & Proof & HostResume): Promise<{ ok: true } | Refused> {
    const no = this.#cantResume(owner, s);
    if (no) return no;
    // Said to the new session before its agent is asked for, and before anything of it is kept here: cut off in between, there is no agent.
    const apart: Told | undefined = this.#isPrivate(s.conversation) ? { rev: nextRev(this.#kv.get<Told>(`apart:${s.id}`)), on: true, told: true } : undefined;
    if (apart) {
      const heard = await this.#sayApart(owner, s.id, apart).catch(() => undefined);
      if (heard === undefined) return { error: "try-again", message: "Alto is updating: try again in a minute.", status: 503 };
      if (!heard) return { error: "no-session", message: "No such session, or it ended.", status: 404 };
      const since = this.#cantResume(owner, s);
      if (since) return since;
      this.#kv.put(`apart:${s.id}`, apart);
    }
    const { id, from: _, provider, folder, signature, confirmation, ...asked } = s;
    // In that conversation from here on: no second one goes on in it, and one that ends before the host said a word notes it.
    const sessions = this.#sessions();
    sessions[id] = { id, provider, ...(folder ? { folder } : {}), ...(asked.model ? { model: asked.model } : {}), ...(asked.effort ? { effort: asked.effort } : {}), state: "starting", conversation: asked.conversation, ...(id === s.from && { resumed: nonceOf(signature)! }), ...(apart && { private: true as const }), at: Date.now() };
    this.#keepSessions(sessions);
    this.#ask({ t: "session.resume", id, ...resumeAsSent(asked), ...proofOf({ signature, confirmation }) });
    return { ok: true };
  }
  #cantResume(owner: string, s: { id: string; from: string; conversation: string } & Proof): Refused | undefined {
    const h = this.#host();
    if (!h || h.owner !== owner) return { error: "no-host", message: "No such host.", status: 404 };
    const hello = this.#kv.get<Hello>("hello");
    if (!this.#connected()) return { error: "host-offline", message: this.#notConnected(h), status: 409 };
    if (!hello?.resumes || (s.id === s.from && !hello.sameId)) return { error: "cant-start", message: cantResume(h.name, hello), status: 409 };
    if (s.id === s.from && nonceOf(s.signature) === undefined) return { error: "bad-request", message: "It is signed.", status: 400 };
    // Asked for before the host heard that the agent before is to stop, or said that it did.
    if (this.#pending().some((p) => p.id === s.from && p.t === "session.stop")) return { error: "try-again", message: "The agent before is still ending. Try again in a moment.", status: 409 };
    // Asked again here: another call may have come since the caller read it.
    if (this.endedIn(owner, s.conversation) !== s.from) return { error: "no-conversation", message: NO_CONVERSATION, status: 409 };
    return undefined;
  }

  /** Tells the host of a browser that its person may add there: now, and on its next connects. It adds nothing. */
  device(owner: string, d: NewDevice): boolean {
    const h = this.#host();
    if (!h || h.owner !== owner) return false;
    const kept = [...this.#devices().filter((one) => one.key !== d.key || (one.passkey && one.passkey !== d.passkey)), d].slice(-DEVICES_KEPT);
    this.#kv.put("devices", kept);
    const ws = this.#socket();
    if (ws) this.#send(ws, { t: "device", ...d });
    return true;
  }
  #devices(): NewDevice[] {
    return this.#kv.get<NewDevice[]>("devices") ?? [];
  }
  /** Who may answer a question of this host, from the app that has the key: passed on, and again at each hello. */
  offerApprover(owner: string, one: ApproverKey): boolean {
    const h = this.#host();
    if (!h || h.owner !== owner) return false;
    this.#kv.put("approvers", [...(this.#kv.get<ApproverKey[]>("approvers") ?? []).filter((a) => a.key !== one.key), one].slice(-APPROVERS_KEPT));
    const ws = this.#socket();
    if (ws) this.#send(ws, { t: "approver", ...one });
    return true;
  }
  #questions() {
    return this.#kv.get<Record<string, unknown>>("questions") ?? {};
  }
  approvals(owner: string): Approvals | null {
    const h = this.#host();
    if (!h || h.owner !== owner) return null;
    const check = this.#kv.get<{ check: unknown; at: number }>("check");
    return { questions: this.#connected() ? Object.entries(this.#questions()).map(([id, question]) => ({ id, question })) : [], ...(check && check.at > Date.now() - CHECK_MS ? { check: check.check } : {}) };
  }
  /** Who waits for the host's word on an answer, or on what was taken back. */
  #answered = new Map<string, (counted: boolean) => void>();
  /** Passes an approving app's word on: whether the host counted it, or undefined when it didn't say. */
  async approve(owner: string, id: string, m: { answer: "start" | "no"; signature: unknown } | { writer: string; signature: unknown }): Promise<boolean | undefined> {
    const h = this.#host();
    const ws = this.#socket();
    if (!h || h.owner !== owner || !Object.hasOwn(this.#sessions(), id)) return false;
    if (!ws || !this.#connected()) return undefined;
    const what = "answer" in m ? "answer" : "take-back";
    const key = `${what} ${id}`;
    this.#send(ws, { t: `session.${what}`, id, ...m });
    return new Promise<boolean | undefined>((done) => {
      const timer = setTimeout(() => (this.#answered.delete(key), done(undefined)), ANSWERED_MS);
      this.#answered.set(key, (counted) => (clearTimeout(timer), this.#answered.delete(key), done(counted)));
    });
  }

  /** A session's commands, oldest first. */
  commands(id: string): SessionCommand[] {
    return this.#kv.get<SessionCommand[]>(`commands:${id}`) ?? [];
  }
  #command(ws: WebSocket, id: string, { command, event, data, signature }: SessionCommand) {
    this.#send(ws, { t: "session.command", id, command, event, data, signature });
  }
  #commandAll(ws: WebSocket, id: string) {
    if (this.#sessions()[id]?.state === "starting") return;
    for (const c of this.commands(id)) {
      if (c.answer && c.answer.state !== "waits") continue;
      if (c.from) this.ctx.waitUntil(this.#commandOfApp(ws, id, c, c.from));
      else this.#command(ws, id, c);
    }
  }
  /** An app's that waited for its host goes only if its file may still do that: else it is refused, and never goes. */
  async #commandOfApp(ws: WebSocket, id: string, c: SessionCommand, from: FileOf) {
    const may = await mayConverse(this.ctx.exports, this.#host()?.owner ?? "", id, from, c.event === "message" ? "writes" : "conversation").catch(() => undefined);
    // Not known now: it waits for the next connect.
    if (may === undefined) return;
    if (may === "yes") return this.#command(ws, id, c);
    const all = this.commands(id);
    const at = all.findIndex((one) => one.command === c.command && (!one.answer || one.answer.state === "waits"));
    if (at === -1) return;
    all[at] = { command: c.command, event: c.event, at: c.at, from, answer: { state: "refused", why: { code: "no-access", text: "The app that sent it has no access to this agent any more." } } };
    this.#kv.put(`commands:${id}`, all);
    this.#changed();
  }
  /**
   * Whether a session keeps to what is its person's alone (SessionCore keepApart). Only this says so, from what is kept
   * here: its agent is on its person's own server, a word that puts it there wasn't refused, or its conversation may hold
   * what an agent read there (private, for good). Asked anew after each change of one of these (#keepApart).
   */
  #isApart(s: HostSession): boolean {
    return !!s.placed || !!s.private || this.#placing(s.id).length > 0 || this.commands(s.id).some((c) => c.event === PLACE && c.answer?.state !== "refused");
  }
  /** Whether a conversation may hold what an agent read on its person's own server: whichever session is in it is apart, for good. */
  #isPrivate(conversation: string | undefined): boolean {
    return conversation !== undefined && this.#kv.get(`private:${conversation}`) !== undefined;
  }
  /** Notes whether session `id` is apart, in the same write as what changed it. None: it never was. */
  #noteApart(id: string): Told | undefined {
    const s = this.#sessions()[id];
    const was = this.#kv.get<Told>(`apart:${id}`);
    // It may leave that conversation for another one.
    if ((s?.private || s?.placed) && isConversation(s.conversation) && !this.#isPrivate(s.conversation)) this.#kv.put(`private:${s.conversation}`, true);
    const on = !!s && this.#isApart(s);
    // One noted before Dec 30, 2026 is a text and says neither: it is noted anew.
    if (!s || (was ? on === was.on : !on)) return was;
    const now: Told = { rev: nextRev(was), on };
    this.#kv.put(`apart:${id}`, now);
    // Cut off before the session heard it, it is told then.
    void wakeBy(this.ctx.storage, Date.now() + APART_AGAIN_MS);
    return now;
  }
  /** Notes it, and tells the session what it hasn't heard yet: again at each change, each hello and by the alarm until it did. */
  #keepApart(id: string) {
    const now = this.#noteApart(id);
    const owner = this.#host()?.owner;
    if (!owner || !now || now.told) return;
    this.ctx.waitUntil(twice(() => this.#sayApart(owner, id, now)).catch((e: unknown) => log("session-apart-failed", { error: errorKind(e) })));
  }
  /** Says it to the session: which of its open files others can open too, or null when that ended or isn't `owner`'s. */
  async #sayApart(owner: string, id: string, { rev, on }: Told): Promise<{ shared: string[] } | null> {
    const heard: { shared: string[] } | null = await this.ctx.exports.AgentSession.getByName(id).keepApart(owner, { rev, on });
    const now = this.#kv.get<Told>(`apart:${id}`);
    if (now?.rev === rev && !now.told) this.#kv.put(`apart:${id}`, { rev, on, told: true } satisfies Told);
    return heard;
  }
  /** The `place` words of a session that its open files are being asked about: none went to the host yet. */
  #placing(id: string): string[] {
    return [...this.#kv.list<true>({ prefix: `placing:${id}:` })].map(([key]) => key);
  }

  /**
   * Has a session's agent leave the server it is on beside Alto's (its person's own): now, or on the host's next connect. It
   * only takes away, so nobody signs it.
   */
  leave(owner: string, id: string) {
    const h = this.#host();
    const s = this.#sessions()[id];
    if (!h || h.owner !== owner || !s) return;
    this.#keepApart(id);
    if (!s.placed && !this.commands(id).some((c) => c.event === PLACE && c.answer?.state !== "refused")) return;
    this.#kv.put(`leave:${id}`, true);
    const ws = this.#socket();
    if (ws) this.#send(ws, { t: "session.unplace", id });
  }

  /**
   * Takes a PLACE for a session's agent. The session is apart from here on, noted in one write with the word itself, and
   * hears so before the host gets that. `shared`: files open there that others can open too, so the word is dropped.
   */
  async place(owner: string, id: string, c: Asked): Promise<boolean | "full" | "taken" | { shared: string[] }> {
    if (this.#host()?.owner !== owner || !Object.hasOwn(this.#sessions(), id)) return false;
    const placing = `placing:${id}:${c.command}:${randomId(8)}`;
    this.#kv.put(placing, true);
    const now = this.#noteApart(id)!;
    try {
      const heard = await twice(() => this.#sayApart(owner, id, now));
      // Nothing waits from here to the end, so the word is never neither being asked about nor kept. The session may have gone meanwhile.
      if (!heard || !Object.hasOwn(this.#sessions(), id)) return false;
      if (heard.shared.length) return heard;
      const sent = this.#take(id, c);
      if (sent === true) this.#kv.delete(`leave:${id}`);
      return sent;
    } finally {
      this.#kv.delete(placing);
      this.#keepApart(id);
    }
  }
  /** Takes a command for a session's agent and passes it on: now, once the agent has started, or on the host's next connect. The same one again goes again. A PLACE goes by place. */
  command(owner: string, id: string, c: Asked): boolean | "full" | "taken" | "unsupported" | "too-fast" {
    const h = this.#host();
    if (!h || h.owner !== owner || !Object.hasOwn(this.#sessions(), id) || c.event === PLACE) return false;
    if (c.from) {
      if (c.event === "message" && !this.#sessions()[id]!.ofApps) return "unsupported";
      const all = this.commands(id);
      const since = Date.now() - 60_000;
      if (!all.some((one) => one.command === c.command) && all.filter((one) => one.from && one.at > since).length >= APP_COMMANDS_A_MINUTE) return "too-fast";
    }
    return this.#take(id, c);
  }
  /** `taken`: another word has that name, and an answer names no more than that. */
  #take(id: string, c: Asked): boolean | "full" | "taken" {
    const all = this.commands(id);
    const had = all.find((one) => one.command === c.command);
    if (had && had.event !== c.event) return "taken";
    // Sent again after a refusal, such as one that waits for a missing one: asked again, and answered as the computer has it.
    // A PLACE has no answer until then: refused before, it may be taken now (#isApart).
    const from = had?.from ?? c.from;
    const one: SessionCommand = { ...c, ...(from && { from }), at: had?.at ?? Date.now(), ...(had?.answer && c.event !== PLACE ? { answer: had.answer } : {}) };
    const kept = newestOf(had ? all.map((o) => (o === had ? one : o)) : [...all, one]);
    if (new TextEncoder().encode(JSON.stringify(kept)).length > COMMANDS_MAX) return "full";
    this.#kv.put(`commands:${id}`, kept);
    const ws = this.#socket();
    if (ws && this.#sessions()[id]!.state !== "starting") this.#command(ws, id, one);
    return true;
  }
  commandsFor(owner: string, id: string): { command: string; event: string; at: number; answer?: CommandAnswer }[] | null {
    const h = this.#host();
    if (!h || h.owner !== owner || !Object.hasOwn(this.#sessions(), id)) return null;
    return this.commands(id).map(({ command, event, at, answer }) => ({ command, event, at, ...(answer ? { answer } : {}) }));
  }

  /**
   * Stops a session's agent: now, or on the host's next connect. A start the host hasn't said a state for yet goes
   * first, so its next connect never starts the agent; the stop still goes, for a start that reached it meanwhile (a
   * host that never started it answers that it ended). The session is no longer this host's: what it says of it later
   * ends nothing, as the person may have put it back from Trash by then.
   */
  stop(owner: string, id: string): boolean {
    const h = this.#host();
    const sessions = this.#sessions();
    const s = sessions[id];
    if (!h || h.owner !== owner || !s) return false;
    this.#kv.put("pending", this.#pending().filter((p) => !(isStart(p) && p.id === id)));
    this.#noteEnded(s);
    delete sessions[id];
    this.#kv.delete(`commands:${id}`);
    this.#kv.delete(`apart:${id}`);
    this.#kv.delete(`leave:${id}`);
    const { [id]: _, ...questions } = this.#questions();
    this.#kv.put("questions", questions);
    this.#keepSessions(sessions);
    this.#ask({ t: "session.stop", id });
    this.#changed();
    return true;
  }

  /**
   * Removes the host: its owner from the Agents page, or the host itself (agentbase logout). Its daemon stops dialing,
   * and its sessions end.
   */
  async remove(owner: string): Promise<boolean> {
    const h = this.#host();
    if (!h || h.owner !== owner) return false;
    // Its sessions end with it (their files are told), since no agent of theirs runs anywhere now.
    await Promise.all(Object.keys(this.#sessions()).map((id) => this.#end(id, owner)));
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(REVOKED, "removed");
      } catch {
        // Already closing.
      }
    }
    await this.ctx.storage.deleteAll();
    return true;
  }

  /**
   * The daemon's socket: its token, checked here. A newer socket replaces the one before. Or the owner's page's watch
   * (WATCH_URL, which only sessions/routes.ts makes, naming the signed-in person; the daemon's route passes its
   * own request on, at its own path).
   */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return fail("websocket", "Connect with a WebSocket.", 426);
    if (request.url === WATCH_URL) {
      const h = this.#host();
      if (!h || h.owner !== request.headers.get(WATCH_OWNER)) return fail("no-host", "No such host.", 404);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [WATCH]);
      return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }
    if (request.url === LINE_URL) return this.#openLine(request);
    const token = parseToken(request);
    const h = this.#host();
    if (token && !h) {
      // A removed host: its daemon hears so (REVOKED), stops its agents and stops dialing. It learns nothing else.
      const pair = new WebSocketPair();
      pair[1].accept();
      pair[1].close(REVOKED, "removed");
      return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }
    if (!token || !h || h.id !== token.host || (await this.ownerOf(token.secret)) === null) return fail("signed-out", "This computer's sign-in isn't good any more: sign in there again.", 401);
    for (const old of this.#daemons()) {
      old.serializeAttachment(null);
      try {
        old.close(4000, "replaced");
      } catch {
        // Already closing.
      }
    }
    // The new one knows none of them.
    this.#linesOffline();
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    this.#kv.put("seen", Date.now());
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const line = this.#line(ws);
    if (line) {
      // How much of what it got the page has read: for here alone, never the host's.
      const read = typeof raw === "string" ? /^\{"read":(\d{1,9})\}$/.exec(raw) : null;
      if (read) return void this.#ahead.set(line.c, Math.max(0, (this.#ahead.get(line.c) ?? 0) - Number(read[1])));
      // Its first word: the host hears of it now, with the browser's signature where there is one.
      if (line.asks && this.#connected()) {
        const attach = signatureIn(raw);
        ws.serializeAttachment({ c: line.c, at: line.at } satisfies Line);
        this.#send(this.#socket()!, { t: "assistant.open", c: line.c, ...line.asks, ...(attach ? { signature: attach } : {}) });
        if (attach) return;
      }
      const data = readOnly(raw);
      if (this.#passes(ws, data, "refused")) this.#send(this.#socket()!, { t: "assistant.frame", c: line.c, data });
      return;
    }
    // A page's watch only listens.
    if (typeof raw !== "string" || this.ctx.getTags(ws).includes(WATCH)) return;
    if (raw.startsWith('{"t":"assistant.')) return this.#saidHello(ws) ? this.#fromLine(raw) : undefined;
    if (raw.length > 256 * 1024) return;
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    this.#kv.put("seen", Date.now());
    if (m.t === "hello" && m.signs !== true) {
      ws.serializeAttachment(null);
      this.#kv.put("away", 0);
      const isNews = !this.#kv.get("refused");
      this.#kv.put("refused", true);
      log("agentbase-host-too-old", {});
      ws.close(UPDATE.code, UPDATE.reason);
      // It dials again and again: its pages hear so once.
      return isNews ? this.#changed() : undefined;
    }
    if (m.t === "hello") {
      this.#kv.delete("away");
      this.#kv.delete("refused");
      const providers = Array.isArray(m.providers) ? m.providers.slice(0, 8).map((p: Record<string, unknown>) => ({ kind: str(p?.kind, 32) ?? "?", installed: p?.installed === true, ...(str(p?.version, 32) ? { version: str(p.version, 32) } : {}) })) : [];
      const folders = Array.isArray(m.folders) ? m.folders.slice(0, 16).flatMap((f) => (typeof f === "string" ? [f.slice(0, 512)] : [])) : [];
      const devices = Array.isArray(m.devices) ? m.devices.slice(0, 256).flatMap((d) => (typeof d === "string" ? [d.slice(0, 32)] : [])) : undefined;
      const added = addedOf(m.added);
      const approvers = Array.isArray(m.approvers) ? m.approvers.slice(0, APPROVERS_KEPT).flatMap((a) => (typeof a === "string" ? [a.slice(0, 32)] : [])) : undefined;
      const runs = Array.isArray(m.runs) ? m.runs.slice(0, 8).filter(isProvider) : undefined;
      const hello = { version: str(m.version, 32), platform: str(m.platform, 32), providers, folders, ...(m.confirms === true ? { confirms: true as const } : {}), ...(devices ? { devices } : {}), ...(added ? { added } : {}), ...(approvers ? { approvers } : {}), ...(m.asksNew === true ? { asksNew: true as const } : {}), ...(m.assistant === true ? { assistant: true as const } : {}), ...(m.ids === true ? { ids: true as const } : {}), ...(m.hides === true ? { hides: true as const } : {}), ...(m.resumes === true ? { resumes: true as const } : {}), ...(m.sameId === true ? { sameId: true as const } : {}), ...(m.places === true ? { places: true as const } : {}), ...(m.choices === true ? { choices: true as const } : {}), ...(runs ? { runs } : {}), ...(m.asks === "terminal" ? { asks: m.asks } : {}) } satisfies Hello;
      const before = this.#kv.get<Hello>("hello");
      this.#kv.put("hello", hello);
      // One that lets no chat app read it any more offers it nothing either. One that just started doesn't know yet and says
      // so in a moment: what it said last stands until then, unless its program is another now, which may never say.
      if (!hello.assistant || (m.offers === undefined && before?.version !== hello.version)) this.#offer(undefined);
      else if (m.offers !== undefined) this.#offer(m.offers);
      // What waits comes after this, each question anew.
      this.#kv.delete("questions");
      if (approvers) for (const a of this.#kv.get<ApproverKey[]>("approvers") ?? []) this.#send(ws, { t: "approver", ...a });
      // Whoever asked for it has read why by now. Its stop waits until the host says that it ended.
      for (const s of Object.values(this.#sessions())) if (s.failed) this.stop(this.#host()!.owner, s.id);
      if (Array.isArray(m.sessions)) for (const s of m.sessions.slice(0, MAX_SESSIONS)) this.#state(s as Record<string, unknown>);
      if (added) for (const d of this.#devices()) this.#send(ws, { t: "device", ...d });
      // What the host may have missed: each in order, on this socket.
      for (const p of this.#pending()) {
        // It may have gone back to an older version since. Not installed doesn't end a start that waits: an agent is gone for a
        // moment while it is updated, and the host says so itself if it still is.
        const name = this.#host()?.name ?? "This computer";
        const why = p.t === "session.start" ? cantStart({ name, hello: { ...hello, providers: undefined } }, p) : p.t === "session.resume" && (!hello.resumes || (this.#sessions()[p.id]?.resumed && !hello.sameId)) ? cantResume(name, hello) : undefined;
        if (why) this.#state({ id: p.id, state: "error", error: why, resumed: this.#sessions()[p.id]?.resumed });
        else this.#send(ws, p);
      }
      // One that waits is asked about again: it may have become too old meanwhile.
      for (const id of Object.keys(this.#sessions())) {
        this.#commandAll(ws, id);
        if (this.#kv.get(`leave:${id}`)) this.#send(ws, { t: "session.unplace", id });
        this.#keepApart(id);
      }
      ws.serializeAttachment({ hello: true });
      this.#hideAgain.clear();
      for (const conversation of Object.keys(this.#hidden())) this.#hide(conversation);
      this.#changed();
      return;
    }
    // Before its hello was taken a host is heard on the turns alone that ended while it was away: it says those first (#turn).
    if (m.t !== "session.turn" && !this.#saidHello(ws)) return;
    if (m.t === "conversation.hidden" && isConversation(m.id)) this.#hiddenThere(m.id, m.why === undefined ? undefined : (str(m.why, 32) ?? "refused"));
    if (m.t === "offers" && this.#kv.get<Hello>("hello")?.assistant && this.#offer(m.agents)) this.#changed();
    if (m.t === "session.state") {
      const before = this.#sessions()[String(m.id)]?.state;
      if (this.#state(m)) this.#changed();
      // Told to leave before it was there: once more.
      if (m.placed === true && this.#kv.get(`leave:${String(m.id)}`)) this.#send(ws, { t: "session.unplace", id: String(m.id) });
      if (before === "starting") this.#commandAll(ws, String(m.id));
    }
    if (m.t === "session.command") {
      const [id, answer] = [String(m.id), answerOf(m)];
      const all = Object.hasOwn(this.#sessions(), id) ? this.commands(id) : [];
      const at = all.findIndex((c) => c.command === m.command);
      if (at === -1 || !answer) return;
      const { command, event, at: sentAt, from } = all[at]!;
      all[at] = answer.state === "waits" ? { ...all[at]!, answer } : { command, event, at: sentAt, ...(from && { from }), answer };
      this.#kv.put(`commands:${id}`, all);
      if (event === PLACE) {
        // The computer marks the conversation private before it takes one: so it is here, whatever states come before the one that says so.
        const sessions = this.#sessions();
        if (answer.state === "received") this.#keepSessions({ ...sessions, [id]: { ...sessions[id]!, private: true } });
        this.#keepApart(id);
      }
      this.#changed();
    }
    if (m.t === "session.question") {
      const { [String(m.id)]: _, ...others } = this.#questions();
      const known = typeof m.question === "object" && m.question && Object.hasOwn(this.#sessions(), String(m.id));
      this.#kv.put("questions", Object.fromEntries([...Object.entries(others), ...(known ? [[String(m.id), m.question] as const] : [])].slice(-QUESTIONS_KEPT)));
      this.#changed();
    }
    if (m.t === "approver.check") {
      if (typeof m.check === "object" && m.check) this.#kv.put("check", { check: m.check, at: Date.now() });
      else this.#kv.delete("check");
      this.#changed();
    }
    if (m.t === "session.answered") this.#answered.get(`${m.what === "answer" ? "answer" : "take-back"} ${String(m.id)}`)?.(m.counted === true);
    if (m.t === "session.turn") {
      // One session's turns in the order they ended, each answered before the next.
      const id = String(m.id);
      const known = Object.hasOwn(this.#sessions(), id);
      const turn = (this.#turns.get(id) ?? Promise.resolve()).then(() => this.#turn(ws, m, known));
      this.#turns.set(id, turn);
      this.ctx.waitUntil(turn.then(() => void (this.#turns.get(id) === turn && this.#turns.delete(id))));
    }
  }

  /** What the host says on a chat app's connection. */
  #fromLine(raw: string) {
    let m: { t?: unknown; c?: unknown; data?: unknown; why?: unknown };
    try {
      m = JSON.parse(raw) as typeof m;
    } catch {
      return;
    }
    const ws = this.#lines().find((one) => this.#line(one)?.c === m.c);
    if (!ws) return;
    if (m.t === "assistant.close") return this.#endLine(ws, m.why === "refused" ? "not-allowed" : FROM_HOST.find((w) => w === m.why) ?? "again");
    const data = typeof m.data === "string" && m.data.length <= LINE_FRAME_MAX ? m.data : undefined;
    if (m.t !== "assistant.frame" || !this.#passes(ws, data, "too-big")) return;
    this.#ahead.set(m.c as string, (this.#ahead.get(m.c as string) ?? 0) + data.length);
    // Over it, the one furthest behind ends.
    while ([...this.#ahead.values()].reduce((sum, n) => sum + n, 0) > LINE_AHEAD_MAX) {
      const [last] = [...this.#ahead].reduce((a, b) => (b[1] > a[1] ? b : a));
      this.#ahead.delete(last);
      const slow = this.#lines().find((one) => this.#line(one)?.c === last);
      if (slow) this.#endLine(slow, "slow");
      if (slow === ws) return;
    }
    try {
      ws.send(data);
    } catch {
      // Closing.
    }
  }

  /** The daemon went away. It dials again within seconds after a dropped connection or a deploy here, so its computer reads as offline, and the pages that watch hear so, only once it stays away (alarm). */
  webSocketClose(ws: WebSocket) {
    const line = this.#line(ws);
    if (line) {
      this.#ahead.delete(line.c);
      const daemon = this.#socket();
      if (daemon) this.#send(daemon, { t: "assistant.close", c: line.c });
      return;
    }
    // A removed host's: nothing is kept of it.
    if (!this.#host() || this.ctx.getTags(ws).includes(WATCH) || this.#daemons().some((d) => d !== ws)) return;
    // One whose hello never came, or wasn't taken, wasn't here: it is away since it was before that (register), or from now on.
    if (!this.#saidHello(ws)) return void (this.#kv.get("away") === undefined && this.#left(Date.now()));
    this.#linesOffline();
    // Away from now on, or since it was last heard when that is long ago: a sleeping computer's connection closes late.
    const heard = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, this.#kv.get<number>("seen") ?? 0);
    if (heard) this.#kv.put("seen", heard);
    this.#left(heard > Date.now() - ONLINE_MS ? Date.now() : heard);
  }
  /** Notes since when it is away, and looks again once that makes it offline. */
  #left(at: number): number {
    this.#kv.put("away", at);
    void this.ctx.storage.setAlarm(Math.max(Date.now(), at + AWAY_MS) + 500);
    return at;
  }
  async alarm() {
    if (!this.#online()) this.#changed();
    // It may have come sooner than a host that is away counts as offline.
    else if (!this.#socket()) void wakeBy(this.ctx.storage, (this.#kv.get<number>("away") ?? Date.now()) + AWAY_MS + 500);
    // What a session couldn't be told.
    const untold = [...this.#kv.list<Told>({ prefix: "apart:" })].filter(([, one]) => !one.told).map(([key]) => key.slice("apart:".length));
    for (const id of untold) this.#keepApart(id);
    if (untold.length) await wakeBy(this.ctx.storage, Date.now() + APART_AGAIN_MS);
    // A chat app's connection on which nothing is said ends by its age here (#passes ends the others).
    const on = linesOn(this.env, this.#host()?.owner ?? "");
    for (const ws of this.#lines()) if (!on || this.#line(ws)!.at + LINE_LIFE_MS <= Date.now()) this.#endLine(ws, on ? "again" : "ended");
    const left = this.#lines().map((ws) => this.#line(ws)!.at);
    if (left.length) await wakeBy(this.ctx.storage, Math.min(...left) + LINE_LIFE_MS);
  }
  webSocketError(ws: WebSocket) {
    this.webSocketClose(ws);
  }

  /** Each session's turns being told now. */
  #turns = new Map<string, Promise<void>>();

  /** A turn a session's agent ended, told to the file that started it (`known`: the session was this host's as it came). One that couldn't be is logged, and comes again on the host's next connect. */
  async #turn(ws: WebSocket, m: Record<string, unknown>, known: boolean): Promise<void> {
    const id = str(m.id, 64);
    const turn = str(m.turn, 64);
    const status = TURN_STATUS.find((s) => s === m.status);
    if (!id || !turn || !status || typeof m.at !== "number" || !Number.isFinite(m.at)) return;
    const owner = this.#host()?.owner;
    // The time is the computer's own; never one to come.
    const event: Turn = { turn, at: Math.min(m.at, Date.now()), status };
    try {
      if (owner && known) await twice(() => this.ctx.exports.AgentSession.getByName(id).turnEnded(owner, event));
      this.#send(ws, { t: "turn.ack", id, turn });
    } catch (e) {
      log("session-turn-failed", { error: errorKind(e) });
    }
  }

  /** Keeps a session's state as its host said it, and first of all tells the session if that makes it apart. True when its watchers may hear now (an end: once Alto ended it). */
  #state(m: Record<string, unknown>): boolean {
    const id = str(m.id, 64);
    const state = str(m.state, 16) as HostState | undefined;
    if (!id || !state || !STATES.includes(state)) return false;
    const known = this.#sessions()[id];
    // Said of the agent before it went on here: the host hadn't heard of that yet.
    if (known?.resumed !== undefined && m.resumed !== known.resumed && this.#kv.get<Hello>("hello")?.sameId) return false;
    // The host has it: a start once it says any state, a stop once it says ended (also of a session forgotten here).
    this.#kv.put("pending", this.#pending().filter((p) => !(p.id === id && (isStart(p) || state === "ended"))));
    const sessions = this.#sessions();
    if (!Object.hasOwn(sessions, id) || known?.failed) return false;
    const conversation = str(m.conversation, 64);
    // Private once, private for good, the session and the conversation: also where a computer's older build, or one that doesn't know yet, says nothing of it.
    const { placed: _, waits: _waits, ...was } = sessions[id]!;
    const s: HostSession = { ...was, ...(m.placed === true && { placed: true as const }), ...((m.private === true || this.#isPrivate(conversation)) && { private: true as const }) };
    // Its agent ended here, so the session ends in Alto and goes to Trash. It is this host's until that is done: one cut
    // off in between ends when the daemon says so again, on its next connect.
    if (state === "ended") {
      sessions[id] = { ...s, state };
      const owner = this.#host()?.owner;
      // Its watchers hear it once Alto ended it, so a page that reads the sessions again finds it gone.
      // Turns it ended before are told first: an ended session tells no more.
      const why = m.why === "restarted" ? m.why : undefined;
      if (owner) this.ctx.waitUntil((this.#turns.get(id) ?? Promise.resolve()).then(() => this.#end(id, owner, true, why)).then(() => this.#changed()));
    } else {
      // It goes on, in a session begun since the person took it out: that is newer than their word.
      const hidden = this.#hidden();
      if (conversation && hidden[conversation] && hidden[conversation].at < s.at) this.#kv.put("hidden", Object.fromEntries(Object.entries(hidden).filter(([c]) => c !== conversation)));
      const error = str(m.error, 300);
      const waits = agentWait(m.waits);
      // One that waits for the person as it starts still starts: it may come up yet, or fail as any start does.
      const now = waits && state === "error" && s.state === "starting" ? "starting" : state;
      const waitsUntil = Date.parse(str(m.waitsUntil, 32) ?? "");
      const writer = str(m.writer, 200);
      sessions[id] = { id, provider: s.provider, ...(s.folder ? { folder: s.folder } : {}), ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}), state: now, ...(conversation ? { conversation, ...(m.ofConversations === true && conversation === m.conversation ? { ofConversations: true as const } : {}) } : {}), ...(m.ofApps === true ? { ofApps: true as const } : {}), ...(m.interrupts === true ? { interrupts: true as const } : {}), ...(error ? { error } : {}), ...(waitsUntil > Date.now() ? { waitsUntil } : {}), ...(writer ? { writer } : {}), ...(s.placed ? { placed: true as const } : {}), ...(s.private ? { private: true as const } : {}), ...(s.resumed !== undefined ? { resumed: s.resumed } : {}), at: s.at };
      if (waits) sessions[id].waits = waits;
      const runsSince = s.state === "starting" && now !== "starting" ? Date.now() : s.runsSince;
      if (runsSince !== undefined) sessions[id].runsSince = runsSince;
      // It didn't go on after all: its session goes back to Trash, as it was. Why stays here, for the page that asked.
      if (s.resumed !== undefined && s.state === "starting" && now === "error") {
        sessions[id].failed = true;
        this.#kv.delete(`commands:${id}`);
        const [ws, owner] = [this.#socket(), this.#host()?.owner];
        if (ws) this.#send(ws, { t: "session.stop", id });
        if (owner) this.ctx.waitUntil(this.#end(id, owner).then(() => this.#changed()));
      }
    }
    this.#keepSessions(sessions);
    this.#keepApart(id);
    return state !== "ended";
  }

  /** Ends a session in Alto, then (`forget`) it is no longer this host's. One that couldn't be is logged, and goes on there, where its person can end it. */
  async #end(id: string, owner: string, forget = false, why?: EndedWhy): Promise<void> {
    try {
      await twice(() => this.ctx.exports.AgentSession.getByName(id).end(owner, why));
    } catch (e) {
      return log("session-end-failed", { error: errorKind(e) });
    }
    if (!forget) return;
    const sessions = this.#sessions();
    // Put back from Trash meanwhile, it runs on no host: only what ended here goes.
    if (sessions[id]?.state !== "ended") return;
    this.#noteEnded(sessions[id]);
    this.#kv.delete(`commands:${id}`);
    this.#kv.delete(`apart:${id}`);
    this.#kv.delete(`leave:${id}`);
    delete sessions[id];
    this.#keepSessions(sessions);
  }

  #ask(p: Pending) {
    this.#kv.put("pending", [...this.#pending().filter((q) => !(q.t === p.t && q.id === p.id)), p]);
    const ws = this.#socket();
    if (ws) this.#send(ws, p);
  }

  #send(ws: WebSocket, message: unknown) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Closing: it goes again on the next hello.
    }
  }

  #keepSessions(sessions: Record<string, HostSession>) {
    const all = Object.values(sessions);
    if (all.length > MAX_SESSIONS) {
      const gone = all.filter((s) => s.state === "ended" || (s.state === "error" && !s.waits)).sort((a, b) => a.at - b.at).slice(0, all.length - MAX_SESSIONS);
      for (const s of gone) {
        for (const k of ["commands", "apart", "leave"]) this.#kv.delete(`${k}:${s.id}`);
        delete sessions[s.id];
      }
    }
    this.#kv.put("sessions", sessions);
  }
}

type Answer = { status: 200; acked: number } | { status: 409; expected: number; reason?: "prefix" } | { status: 413 | 507; error: string };

/**
 * A session's file, by its path in its agent's home: Claude Code's log in projects/, or a tool's output beside it; or
 * Codex's rollout, which holds its tools' output.
 */
const TRACE_PATH =
  /^(?:[^/\\]{1,255}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\.jsonl|\/tool-results\/[^/\\]{1,255}\.txt)|sessions\/\d{4}\/\d\d\/\d\d\/rollout-[\dT-]{19}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jsonl)$/;

const PREFIX = 4096;
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const bytesOf = (v: unknown) => new Uint8Array(v as ArrayBuffer);

/**
 * One session's agent log, as raw chunks in order (`rows`), for the Agents page to fold. A log's chunks append at its
 * size, checked against the last PREFIX bytes held (`files.tail`) as trajectory-tail's host does; one at offset 0 starts
 * the file over (its earlier chunks go). A tool output is gathered in `parts` and kept as one row once Complete.
 */
export class AgentTrace extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, tail BLOB, whole INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS rows (seq INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, offset INTEGER NOT NULL, whole INTEGER NOT NULL, data BLOB NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS parts (path TEXT NOT NULL, offset INTEGER NOT NULL, data BLOB NOT NULL)");
  }

  /** Where the session runs (ShellEntry, as it starts it). */
  place(p: { owner: string; host: string; provider: string; folder?: string }) {
    this.ctx.storage.kv.put("place", p);
  }
  placement(owner: string): { host: string; provider: string; folder?: string } | null {
    const p = this.ctx.storage.kv.get<{ owner: string; host: string; provider: string; folder?: string }>("place");
    return p && p.owner === owner ? { host: p.host, provider: p.provider, ...(p.folder ? { folder: p.folder } : {}) } : null;
  }
  #from(host: string) {
    return this.ctx.storage.kv.get<{ host: string }>("place")?.host === host;
  }
  /** The session's owner, when it runs on `host`. */
  ownerOn(host: string): string | null {
    const p = this.ctx.storage.kv.get<{ owner: string; host: string }>("place");
    return p && p.host === host ? p.owner : null;
  }

  acked(host: string, path: string): number | null {
    if (!this.#from(host) || !TRACE_PATH.test(path)) return null;
    const f = this.ctx.storage.sql.exec("SELECT size, whole FROM files WHERE path = ?", path).toArray()[0];
    return f ? (f.size as number) : 0;
  }

  async accept(host: string, path: string, offset: number, bytes: Uint8Array, o: { digest?: string; complete?: boolean; restart?: boolean }): Promise<Answer | null> {
    if (!this.#from(host) || !TRACE_PATH.test(path)) return null;
    const sql = this.ctx.storage.sql;
    const f = sql.exec("SELECT size, tail FROM files WHERE path = ?", path).toArray()[0] as { size: number; tail: ArrayBuffer | null } | undefined;
    if (!path.endsWith(".jsonl")) {
      // A tool's output, written once: its parts until Complete, then one row. From 0 again, it starts over.
      const size = offset === 0 ? 0 : (f?.size ?? 0);
      if (offset !== size) return { status: 409, expected: size };
      if (offset === 0) sql.exec("DELETE FROM parts WHERE path = ?", path);
      if (!this.#room(bytes.length)) return { status: 507, error: "This session's log is full." };
      sql.exec("INSERT INTO parts (path, offset, data) VALUES (?, ?, ?)", path, offset, bytes);
      const total = size + bytes.length;
      sql.exec("INSERT INTO files (path, size, tail, whole) VALUES (?, ?, NULL, 1) ON CONFLICT(path) DO UPDATE SET size = excluded.size", path, total);
      if (o.complete) {
        const parts = sql.exec("SELECT data FROM parts WHERE path = ? ORDER BY offset", path).toArray().map((r) => bytesOf(r.data));
        const all = new Uint8Array(total);
        let at = 0;
        for (const p of parts) all.set(p, (at += p.length) - p.length);
        sql.exec("DELETE FROM parts WHERE path = ?", path);
        // A tailer that started again sends it whole again: one copy is kept.
        sql.exec("DELETE FROM rows WHERE path = ?", path);
        sql.exec("INSERT INTO rows (path, offset, whole, data) VALUES (?, 0, 1, ?)", path, all);
      }
      return { status: 200, acked: total };
    }
    let size = f?.size ?? 0;
    if (o.restart && offset === 0 && size > 0) size = this.#startOver(path);
    if (offset > size) return { status: 409, expected: size };
    if (offset + bytes.length <= size) return { status: 200, acked: size };
    if (offset < size) return { status: 409, expected: size };
    if (size > 0 && o.digest !== undefined && o.digest !== hex(await crypto.subtle.digest("SHA-256", f?.tail ? bytesOf(f.tail) : new Uint8Array(0)))) {
      // Not the file held here (replaced, cut short): it comes again from 0.
      this.#startOver(path);
      return { status: 409, expected: 0, reason: "prefix" };
    }
    if (!this.#room(bytes.length)) return { status: 507, error: "This session's log is full." };
    const held = f?.tail && size > 0 ? bytesOf(f.tail) : new Uint8Array(0);
    const joined = new Uint8Array(held.length + bytes.length);
    joined.set(held);
    joined.set(bytes, held.length);
    const tail = joined.slice(Math.max(0, joined.length - PREFIX));
    sql.exec("INSERT INTO rows (path, offset, whole, data) VALUES (?, ?, 0, ?)", path, offset, bytes);
    sql.exec("INSERT INTO files (path, size, tail, whole) VALUES (?, ?, ?, 0) ON CONFLICT(path) DO UPDATE SET size = excluded.size, tail = excluded.tail", path, size + bytes.length, tail);
    return { status: 200, acked: size + bytes.length };
  }

  #startOver(path: string) {
    this.ctx.storage.sql.exec("DELETE FROM rows WHERE path = ?", path);
    this.ctx.storage.sql.exec("UPDATE files SET size = 0, tail = NULL WHERE path = ?", path);
    return 0;
  }

  /** Whether `more` bytes fit, once the oldest tool outputs are dropped if need be. */
  #room(more: number) {
    const sql = this.ctx.storage.sql;
    const used = () => (sql.exec("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM rows").one().n as number) + (sql.exec("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM parts").one().n as number);
    while (used() + more > TRACE_MAX_BYTES) {
      const oldest = sql.exec("SELECT seq FROM rows WHERE whole = 1 ORDER BY seq LIMIT 1").toArray()[0];
      if (!oldest) return false;
      sql.exec("DELETE FROM rows WHERE seq = ?", oldest.seq);
    }
    return true;
  }

  /** The chunks after `after`, in order, as text, for the session's owner: at most READ_MAX_BYTES of them (`more`). */
  read(owner: string, after: number): { rows: { seq: number; path: string; offset: number; whole: boolean; text: string }[]; more: boolean } | null {
    if (!this.placement(owner)) return null;
    const rows: { seq: number; path: string; offset: number; whole: boolean; text: string }[] = [];
    let bytes = 0;
    const decoder = new TextDecoder();
    for (const r of this.ctx.storage.sql.exec("SELECT seq, path, offset, whole, data FROM rows WHERE seq > ? ORDER BY seq LIMIT 1000", after).toArray()) {
      const data = bytesOf(r.data);
      if (rows.length && bytes + data.length > READ_MAX_BYTES) return { rows, more: true };
      bytes += data.length;
      rows.push({ seq: r.seq as number, path: r.path as string, offset: r.offset as number, whole: r.whole === 1, text: decoder.decode(data) });
    }
    return { rows, more: rows.length === 1000 };
  }

  /** Deletes the log, as its session is deleted (AgentSession #purge). */
  async forget(owner: string) {
    if (this.placement(owner)) await this.ctx.storage.deleteAll();
  }
}

/** The host's own routes (see the top of this file): before any sign-in, on the host's token. Null for any other path. */
export async function agentbaseHostRoute(request: Request, path: string, exports: CloudExports, membership: (user: string) => Promise<MembershipNow>): Promise<Response | null> {
  if (!path.startsWith("/agentbase/")) return null;
  const token = parseToken(request);
  const connect = /^\/agentbase\/hosts\/([^/]+)\/connect$/.exec(path);
  if (connect && request.method === "GET") {
    if (!HOST_ID.test(connect[1]!)) return fail("no-host", "No such host.", 404);
    const stub = exports.AgentbaseHost.getByName(connect[1]);
    // Its owner still a member; a token that isn't good (or a removed host) is the host object's to answer.
    const owner: string | null = token ? await stub.ownerOf(token.secret) : null;
    const refused = owner ? await notMember(membership, owner) : undefined;
    return refused ?? stub.fetch(request);
  }
  if (!token) return fail("signed-out", "Send the host's token as the bearer.", 401);
  const host = exports.AgentbaseHost.getByName(token.host);
  const owner: string | null = await host.ownerOf(token.secret);
  if (!owner) return fail("signed-out", "This computer's sign-in isn't good any more: sign in there again.", 401);
  const rotate = /^\/agentbase\/hosts\/([^/]+)\/token$/.exec(path);
  if (rotate && request.method === "POST") {
    if (rotate[1] !== token.host) return fail("no-host", "No such host.", 404);
    const refused = await notMember(membership, owner);
    if (refused) return refused;
    const next: string | null = await host.rotate(token.secret);
    if (!next) return fail("signed-out", "This computer's sign-in isn't good any more: sign in there again.", 401);
    log("agentbase-host-token-rotated", {});
    return json({ token: next, expires_in: TOKEN_LIFE_MS / 1000 });
  }
  const self = /^\/agentbase\/hosts\/([^/]+)$/.exec(path);
  if (self && request.method === "DELETE") {
    if (self[1] !== token.host) return fail("no-host", "No such host.", 404);
    await host.remove(owner);
    await forgetHostOf(exports, owner, token.host);
    log("agentbase-host-removed", { by: "host" });
    return json({ removed: true });
  }
  const minted = /^\/agentbase\/sessions\/([^/]+)\/token$/.exec(path);
  if (minted && request.method === "POST" && SESSION_ID.test(minted[1]!)) return (await notMember(membership, owner)) ?? sessionToken(exports, owner, token.host, minted[1]!);
  const chunks = /^\/agentbase\/sessions\/([^/]+)\/files\/([^/]+)\/chunks$/.exec(path);
  if (chunks && SESSION_ID.test(chunks[1]!)) {
    let file: string;
    try {
      file = decodeURIComponent(chunks[2]!);
    } catch {
      return fail("bad-path", "Not a file of this session.", 400);
    }
    const trace = exports.AgentTrace.getByName(chunks[1]);
    if (request.method === "GET") {
      const acked: number | null = await trace.acked(token.host, file);
      return acked === null ? fail("not-found", "Not a file of a session on this host.", 404) : json({ acked });
    }
    if (request.method === "POST") {
      const offset = Number(request.headers.get("offset"));
      if (!Number.isSafeInteger(offset) || offset < 0) return fail("bad-offset", "Send the chunk's Offset.", 400);
      const bytes = await readRequestCapped(request, CHUNK_MAX_BYTES);
      if (!bytes) return fail("too-big", `A chunk is at most ${CHUNK_MAX_BYTES >> 20} MB.`, 413);
      const answer: Answer | null = await trace.accept(token.host, file, offset, bytes, {
        ...(request.headers.get("prefix-digest") ? { digest: request.headers.get("prefix-digest")! } : {}),
        complete: request.headers.get("complete") === "1",
        restart: request.headers.get("restart") === "1",
      });
      if (!answer) return fail("not-found", "Not a file of a session on this host.", 404);
      if ("error" in answer) return fail("full", answer.error, answer.status);
      return json(answer.status === 200 ? { acked: answer.acked } : { expected: answer.expected, ...(answer.reason ? { reason: answer.reason } : {}) }, answer.status);
    }
  }
  return fail("not-found", "No such call.", 404);
}

/**
 * agentbase headers: an hour-long token for a session's MCP server, for the agent of a session that runs on this host,
 * of the session's grant for the host (SessionCore hostGrant), signed as the token endpoint signs one. The host keeps no
 * refresh token: its own token is what it shows each time.
 */
async function sessionToken(exports: CloudExports, owner: string, host: string, id: string): Promise<Response> {
  let made: { grant: string; url: string; role?: Role } | null;
  try {
    if ((await exports.AgentTrace.getByName(id).ownerOn(host)) !== owner) return fail("not-found", "Not a session on this host.", 404);
    const stub = exports.AgentbaseHost.getByName(host);
    // Only while its agent may run: not after the host said it ended or never started.
    const s: HostSession | null = await stub.session(id);
    if (!s || s.state === "ended" || s.state === "error") return fail("no-session", "This session's agent isn't running on this host.", 404);
    const name: string = (await stub.view(owner))?.name ?? "host";
    made = await exports.AgentSession.getByName(id).hostGrant(owner, `Agent on ${name}`);
  } catch {
    // An object may run the build before this route for a few minutes after a deploy.
    return fail("try-again", "Alto is updating: try again in a minute.", 503);
  }
  if (!made) return fail("no-session", "This session ended, or another agent is in it.", 404);
  const { signing } = await platformKeys(exports);
  const { token: access } = await signPlatformJwt(
    signing,
    FILE_TOKEN_TYPE,
    // The grant's role (a session object on the build before roles says none: its grants are all the owner's)
    { iss: new URL(made.url).origin, sub: owner, aud: made.url, client_id: AGENTBASE_CLIENT, role: made.role ?? "owner", app: SESSION_APP, lw: id, gid: made.grant },
    OAUTH.accessS,
  );
  log("agentbase-session-token", {});
  return json({ access_token: access, token_type: "Bearer", expires_in: OAUTH.accessS });
}

/**
 * Whether `user` may connect a computer: ALTO_HOST_OWNERS (cloudflare.config.ts), accounts' ids with spaces between, or "*" for
 * everyone; nobody without it. A host checks who signed each start and each word to an agent (UPDATE), but an agent there
 * can do all that its user on that computer can, so each account is let in by name (Simon). One connected before stays.
 */
export const mayAddHost = (env: { ALTO_HOST_OWNERS?: string }, user: string): boolean => {
  const owners = (env.ALTO_HOST_OWNERS ?? "").split(/\s+/);
  return owners.includes("*") || owners.includes(user);
};

/** Whether a switch in cloudflare.config.ts is on for `user`: `list` has accounts' ids with spaces between, or "*" for everyone; nobody without it. */
export const named = (list: string | undefined, user: string): boolean => {
  const on = (list ?? "").split(/\s+/);
  return user !== "" && (on.includes("*") || on.includes(user));
};
/** For whom the chat app they chose may read their computers (assistant-line.ts). */
export const linesOn = (env: { ALTO_ASSISTANT_HOSTS?: string }, user: string): boolean => named(env.ALTO_ASSISTANT_HOSTS, user);

/** A new computer of `user`'s, from either way there is to add one: agentbase login, and Alto's app on it. A removed one that comes back is a new one. */
export async function registerHost(env: { ALTO_HOST_OWNERS?: string }, user: string, exports: CloudExports, body: { name?: unknown; platform?: unknown } | null): Promise<Response> {
  if (!mayAddHost(env, user)) return fail("hosts-closed", HOSTS_CLOSED, 403);
  const name = cleanText(body?.name, 64) ?? "Host";
  const platform = typeof body?.platform === "string" && ["darwin", "linux", "win32"].includes(body.platform) ? body.platform : "other";
  const id = `ah_${randomId(16)}`;
  const secret = randomId(32);
  const ws = exports.Workspace.getByName(user);
  try {
    // Undefined from a Workspace on the build before the refusal: noted.
    if ((await ws.noteAgentbaseHost(id)) === false) return fail("too-many", "You have as many hosts here as Alto keeps. Remove one you no longer use in Alto's Settings, under Agents, then add this one.", 409);
  } catch {
    // Its Workspace may run the build before hosts for a few minutes after a deploy.
    return fail("try-again", "Alto is updating: try again in a minute.", 503);
  }
  if (!(await exports.AgentbaseHost.getByName(id).register({ id, owner: user, name, platform, tokenHash: await sha256B64(secret) }))) return fail("try-again", "Try again.", 503);
  log("agentbase-host-added", { platform });
  return json({ id, token: `${id}.${secret}`, name }, 201);
}

/**
 * Ends a session for its person: to Trash, its agent stopped on its host (AgentSession.endAndStop). Answers whether it is
 * ended now, also when it was. Throws while its object can't: it restarts, or runs the build before this during a deploy.
 */
export const trashSession = (exports: CloudExports, user: string, id: string): Promise<boolean> => twice(() => exports.AgentSession.getByName(id).endAndStop(user));

/** Deletes a session for good, without Trash, whether it goes on or ended: one that never started. Throws when some of it is left, which Alto then tries again. */
export async function deleteSession(exports: CloudExports, user: string, id: string): Promise<void> {
  await trashSession(exports, user, id);
  const session = exports.AgentSession.getByName(id);
  if ((await session.purge(user)) === "later") throw new Error("The session couldn't be deleted yet.");
  // Gone before, and still listed.
  if ((await session.view(user)) === null) await forgetGone(exports, user, id);
}

/** A session that is no more: its agent's log, if one was left, then where its person's Workspace lists it. */
async function forgetGone(exports: CloudExports, user: string, id: string): Promise<void> {
  await exports.AgentTrace.getByName(id).forget(user);
  await exports.Workspace.getByName(user).forgetSession(id);
}

/** What `call` answers, asked again at once where it failed: an object that restarts for a deploy fails what it was doing. */
export const twice = <T>(call: () => Promise<T>): Promise<T> => call().catch(call);

/** An error by its class alone: its message can hold what people wrote. */
export const errorKind = (e: unknown) => (e instanceof Error ? e.name : typeof e);

/** A session as the Agents page lists it (SessionCore.view); one that couldn't be read now as it was last read, marked `unread`. */
type ListedSession = SessionView | (KeptSession & { unread: true });
/** What a person's Workspace keeps of a session: its view without its agents, its log's count and its files' tools, which nothing may take from a copy. */
export type KeptSession = Omit<SessionView, "agents" | "logCount" | "files"> & { files: Omit<SessionView["files"][number], "off" | "selected" | "tools" | "readOnlyTools" | "events" | "subscriptions">[] };

const keptOf = ({ agents: _a, logCount: _n, files, ...v }: SessionView): KeptSession => ({ ...v, files: files.map(({ off: _o, selected: _s, tools: _t, readOnlyTools: _r, events: _e, subscriptions: _u, ...f }) => f) });

/**
 * Keeps a session as it was just read, in its person's Workspace: for the list to show when the session can't be read
 * (liveSessions). `was`: what is kept of it now, when that is known. One that couldn't be kept is kept by the next read.
 */
export async function keepSession(exports: CloudExports, user: string, v: SessionView, was?: KeptSession): Promise<void> {
  const kept = keptOf(v);
  if (JSON.stringify(kept) === JSON.stringify(was)) return;
  await exports.Workspace.getByName(user).keepSession(kept).catch((e: unknown) => log("session-keep-failed", { error: errorKind(e) }));
}

/**
 * The person's sessions that go on, newest first. Only one that says it ended, or that is gone, is left out, so who
 * reads the list may take one that isn't in it for ended. One that couldn't be read is in it as it was last read
 * (`unread`), however long that lasts; `unread` beside the list has the ids of those nothing is kept of. Never an
 * error for all: one that is damaged for good would take the others with it. One noted that ended goes to Trash, and
 * one gone is forgotten.
 */
export async function liveSessions(exports: CloudExports, user: string): Promise<{ sessions: ListedSession[]; unread: string[] }> {
  const noted = await exports.Workspace.getByName(user).notedSessions();
  let error: unknown;
  const views = await Promise.all(noted.map(({ id }) => twice(() => exports.AgentSession.getByName(id).view(user)).catch((e: unknown) => void (error = e))));
  const failed = views.filter((v) => v === undefined).length;
  if (failed) log("session-read-failed", { sessions: failed, error: errorKind(error) });
  await Promise.all(
    views.map(async (v, i) => {
      const { id, kept } = noted[i]!;
      try {
        if (v === null) await forgetGone(exports, user, id);
        else if (v?.ended !== undefined) await exports.AgentSession.getByName(id).trash(user);
        else if (v) await keepSession(exports, user, v, kept);
      } catch (e) {
        // It stays noted: the next read of the list tries again.
        log("session-trash-failed", { error: errorKind(e) });
      }
    }),
  );
  return {
    sessions: views.flatMap((v, i): ListedSession[] => (v === undefined ? (noted[i]!.kept ? [{ ...noted[i]!.kept!, unread: true as const }] : []) : v && v.ended === undefined ? [v] : [])),
    unread: noted.flatMap(({ id, kept }, i) => (views[i] === undefined && !kept ? [id] : [])),
  };
}

/**
 * The session that last ended in `conversation` on `host`, with the agent and the folder Alto noted for it: what an agent
 * that goes on there works as, and where. Undefined: none that may go on (AgentbaseHost.endedIn), or Alto noted nothing of it.
 */
export async function endedSession(exports: CloudExports, user: string, host: string, conversation: string): Promise<{ session: string; provider: string; folder?: string } | undefined> {
  const session: string | null = await exports.AgentbaseHost.getByName(host).endedIn(user, conversation);
  const was: { host: string; provider: string; folder?: string } | null = session === null ? null : await exports.AgentTrace.getByName(session).placement(user);
  return session !== null && was?.host === host ? { session, provider: was.provider, ...(was.folder ? { folder: was.folder } : {}) } : undefined;
}

/** The person's hosts, each as AgentbaseHost.view says; a host gone is forgotten. Throws when they can't be read: none is an answer. */
export async function hostViews(exports: CloudExports, user: string): Promise<HostView[]> {
  const ids = await exports.Workspace.getByName(user).agentbaseHosts();
  const views = await Promise.all(ids.map((id) => exports.AgentbaseHost.getByName(id).view(user)));
  for (const [i, v] of views.entries()) if (v === null) await forgetHostOf(exports, user, ids[i]!);
  return views.filter((v): v is HostView => v !== null);
}

export async function removeHost(exports: CloudExports, user: string, id: string): Promise<boolean> {
  if (!HOST_ID.test(id) || !(await exports.AgentbaseHost.getByName(id).remove(user))) return false;
  await forgetHostOf(exports, user, id);
  log("agentbase-host-removed", { by: "owner" });
  return true;
}

/** A refusal when the host's owner is no longer a member (or that can't be told now); undefined when they are. */
async function notMember(membership: (user: string) => Promise<MembershipNow>, owner: string): Promise<Response | undefined> {
  const m = await membership(owner);
  if (m === "member") return undefined;
  log("agentbase-host-membership", { membership: m });
  if (m === "not-in-discord") return fail("discord-required", DISCORD_REQUIRED, 403);
  if (m === "unconfirmed") return fail("unconfirmed", UNCONFIRMED_OWNER, 403);
  if (m === "closed") return fail("not-a-member", "This host's owner closed their Alto account, or it was closed.", 403);
  return m === "not-member" ? fail("not-a-member", "This host's owner isn't a member of Alto now.", 403) : fail("try-again", "Alto couldn't check membership just now: try again in a minute.", 503);
}

/** One that stays noted is forgotten when the hosts are next read. */
const forgetHostOf = (exports: CloudExports, user: string, id: string) => exports.Workspace.getByName(user).forgetAgentbaseHost(id).catch(() => {});

/** To someone whose host can't have an agent go on in an ended conversation. */
const cantResume = (name: string, hello: Hello | undefined) => `${name} can’t go on in a conversation that ended yet. Update ${appOn(hello)} on it.`;
export const NO_CONVERSATION = "Alto doesn't know this conversation any more, or an agent is in it, so it can't go on from here.";

/** What of a start only the host checks. */
export const proofOf = ({ signature, confirmation }: Proof): Proof => ({ ...(signature !== undefined ? { signature } : {}), ...(confirmation !== undefined ? { confirmation } : {}) });

/**
 * The person's words and what they picked, in what POST /agents takes to start an agent or to have one go on, checked; a
 * string says what is wrong. A model or effort left out is "", the agent's own choice.
 */
function saidIn(body: Record<string, unknown>): { prompt?: string; promptId?: string; model: string; effort: string } | string {
  const { prompt, promptId } = body;
  if (prompt !== undefined && (typeof prompt !== "string" || prompt.length > PROMPT_MAX)) return `prompt is text, at most ${PROMPT_MAX} characters.`;
  if (promptId !== undefined && (typeof promptId !== "string" || !WORDS_ID.test(promptId))) return "promptId is 8 to 64 letters, digits, dashes and underscores.";
  const choice = (what: "model" | "effort") => (typeof body[what] === "string" ? body[what].trim() : body[what] === undefined ? "" : undefined);
  const [model, effort] = [choice("model"), choice("effort")];
  if (model === undefined || (model && !isChoice(model))) return "model is a model's name, as the agent knows it.";
  if (effort === undefined || (effort && !isChoice(effort))) return "effort is a level's name, as the agent knows it.";
  return { ...(prompt !== undefined && { prompt }), ...(promptId !== undefined && { promptId }), model, effort };
}
/**
 * What POST /agents takes to have an agent go on in a conversation that ended on a host (`resume: { conversation, ended }`),
 * checked; a string says what is wrong. Always signed: a host takes no other.
 */
export function hostResumeOf(body: Record<string, unknown>): ({ host: string; id: string } & Proof & HostResume) | string {
  const { conversation, ended } = (typeof body.resume === "object" && body.resume ? body.resume : {}) as { conversation?: unknown; ended?: unknown };
  if (typeof body.host !== "string" || !HOST_ID.test(body.host)) return "Name the host by its id.";
  if (!isConversation(conversation) || typeof ended !== "string" || !ENDED_AT.test(ended)) return "resume names a conversation and when it ended.";
  if (body.provider !== undefined || body.folder !== undefined || body.open !== undefined) return "One that goes on works where it did, as the agent it was.";
  const said = saidIn(body);
  if (typeof said === "string") return said;
  // Its next words are what it goes on with: never none.
  if (!said.prompt?.trim()) return `prompt is text, at most ${PROMPT_MAX} characters.`;
  if (typeof body.id !== "string" || !SESSION_ID.test(body.id) || body.signature === undefined || JSON.stringify(body.signature).length > SIGNATURE_MAX) return "It is signed, and sends its session's id and one signature.";
  if (body.confirmation !== undefined && JSON.stringify(body.confirmation).length > SIGNATURE_MAX) return "A confirmation comes with a signed start.";
  return { host: body.host, id: body.id, ...resumeAsSent({ conversation, ended, ...said, prompt: said.prompt }), ...proofOf(body) };
}
/** What POST /agents takes to start a session on a host, checked; a string says what is wrong. */
export function hostStartOf(body: Record<string, unknown>): ({ host: string; id?: string } & Proof & HostStart) | string {
  if (typeof body.host !== "string" || !HOST_ID.test(body.host)) return "Name the host by its id.";
  const provider = body.provider ?? "claude";
  if (!isProvider(provider)) return `provider is one of ${Object.keys(PROVIDER_NAMES).join(", ")}.`;
  if (body.folder !== undefined && (typeof body.folder !== "string" || body.folder.length > 1024)) return "folder is a path on the host.";
  const said = saidIn(body);
  if (typeof said === "string") return said;
  if (body.id !== undefined && (typeof body.id !== "string" || !SESSION_ID.test(body.id))) return "id is a new session's id.";
  if (body.signature !== undefined && (body.id === undefined || JSON.stringify(body.signature).length > SIGNATURE_MAX)) return "A signed start sends its session's id and one signature.";
  if (body.confirmation !== undefined && (body.signature === undefined || JSON.stringify(body.confirmation).length > SIGNATURE_MAX)) return "A confirmation comes with a signed start.";
  const signed = { ...(body.id !== undefined ? { id: body.id as string } : {}), ...proofOf(body) };
  return { host: body.host, ...startAsSent({ provider, folder: body.folder, ...said }), ...signed };
}
