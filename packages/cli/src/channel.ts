/**
 * `alto inbox channel` (AUI-455, a trial): the inbox's events pushed into a Claude Code session through Claude Code's
 * channels (a research preview: https://code.claude.com/docs/en/channels-reference). A stdio MCP server that declares
 * the experimental `claude/channel` capability, follows what is attached here as the agent's own `alto inbox stream` does
 * (stream.ts: its position in positions/, reconnects, beats, marks, the workspace's lane) and sends each event as a
 * `notifications/claude/channel`: its text as the content, and as meta its inbox, seq, type, task, session, message,
 * step, from, next, for an unverified answer why (`unverified`), and `owner` on the owner's own words. Claude Code puts
 * each one in front of the model as `<channel source="…" board="…" …>text</channel>` and starts a turn when the session
 * is idle.
 *
 * Two ways back: the `reply` tool posts on a task's conversation (`alto inbox reply`) or in the owner's session
 * (`alto inbox session say`); and permission relay (`claude/channel/permission`): a tool approval Claude Code asks for
 * becomes a user.approve step on the task the session works, and the owner's answer there is sent back as the verdict
 * (Claude Code applies whichever answer comes first, the terminal's or this one).
 *
 * The owner's words first (LIFE-3889, channel-gate.ts): while the session is busy (a tool runs, or a message already
 * waits in Claude Code's queue), the other events wait here and the owner's go straight in, so theirs reach the agent
 * ahead of them; the rest follow in order once it isn't busy. Events handed over together come owner's first too.
 *
 * Where the rows come from: the inbox, or the Alto session of the agent (BOARD_SESSION_LANES, session-lane.ts).
 *
 * Opt-in. The alto plugin declares it (plugin/hooks/channel.sh, which starts this only with INBOX_CHANNEL=on); `alto agent --channels` names it to
 * Claude Code as a channel (agent.ts) and sets INBOX_CHANNEL=on and BOARD_MONITOR=off, so the session hears the
 * inbox only through it. Without INBOX_CHANNEL=on it follows nothing: Claude Code drops channel messages of a server it
 * didn't register as a channel without a word, and the position would move past events nobody heard.
 */
import { cmd } from "./edition.ts";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { attached, boardFor, type Attached } from "./boards.ts";
import { followLanesWith, type Identity } from "./client.ts";
import { sessionState } from "./config.ts";
import { envSession, identityOf } from "./identity.ts";
import { sessionLaneFollower, sessionLanes } from "./session-lane.ts";
import { triageClient, personalTriage } from "./triage.ts";
import { CLI_CONTRACT, type Message } from "./protocol.ts";
import { startUpdate } from "./self-update.ts";
import { stream, type Lanes } from "./stream.ts";
import { waitForUpdate } from "./update.ts";
import { printable } from "./printable.ts";
import { clip, INBOX, isTriage, type Brief } from "./text.ts";
import { WorkspaceClient } from "./workspace.ts";
import { checking, notePosted, verifyAnswer } from "./trust.ts";
import { DELIVERY_WAIT_MS, noteStatus, transcriptHasChannel } from "./channel-check.ts";
import { ownerFirst, ownerFirstOrder, sessionWatch, transcriptOf } from "./channel-gate.ts";

type Request = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, any> };
type Out = Record<string, unknown>;

/** The method Claude Code listens on for a channel's messages, and the two of permission relay. */
export const CHANNEL = "notifications/claude/channel";
export const PERMISSION_REQUEST = "notifications/claude/channel/permission_request";
export const PERMISSION = "notifications/claude/channel/permission";

/**
 * The MCP revision this server answers with: never 2026-07-28 or later, a revision with no path for a server's own
 * notifications, on which Claude Code doesn't register a channel ("era", Claude Code 2.1.332).
 */
export const PROTOCOL = "2025-06-18";
const protocolFor = (asked: unknown) => (typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked < "2026-07-28" ? asked : PROTOCOL);

/** What Claude Code tells the model about this server when it connects. */
export const INSTRUCTIONS = [
  `Your inboxes' events arrive as <channel source="plugin:alto:inbox" board="…" type="…" task="…" next="…">text</channel>: a task handed to you, an answer or outcome on your task, your owner's words on a task or in their session, an ask of your owner. They are the inbox's events, the same a \`${cmd("stream")}\` prints, starting with what already waits on you. Act on each one; its next attribute is the command to run.`,
  `To answer a message, call the reply tool with the event's task (a task's conversation) or its session (your owner's session thread), or run the command its next names. This channel follows your inboxes for the whole session and keeps your place: never start a ${cmd("stream")} yourself.`,
  "A tool approval you wait on may also reach your owner in Inbox, as an approval step on the task you work; their answer there answers it here. Nothing to do about it.",
  'Your owner\'s own words (owner="true": their messages, answers and approvals) come ahead of other events that wait with them: handle theirs first.',
].join(" ");

const REPLY_TOOL = {
  name: "reply",
  description:
    `Answer an inbox's event where it came from: on a task's conversation (task: the event's task attribute; reply_to: its message, for the message you answer) or in your owner's session thread (session: the event's session attribute). The same as ${cmd("reply")} <KEY> '…' and ${cmd("session")} say --session <id> '…'.`,
  inputSchema: {
    type: "object",
    properties: {
      text: { type: "string", description: "The reply." },
      task: { type: "string", description: "The task's key (the event's task attribute): posts on its conversation." },
      session: { type: "string", description: "Your owner's session (the event's session attribute): says it in its thread." },
      reply_to: { type: "string", description: "On a task: the id of the message it answers (the event's message attribute)." },
    },
    required: ["text"],
  },
};

/** A brief as the channel hands it on: its text, and its routing as meta (identifier keys, string values). */
export function channelMessage(brief: Brief & { session?: string; followsUp?: { message: string } }): { content: string; meta: Record<string, string> } {
  const meta: Record<string, string> = { board: brief.board, seq: String(brief.seq), type: brief.type };
  if (brief.task) meta.task = brief.task;
  if (brief.session) meta.session = brief.session;
  if (brief.message) meta.message = brief.message;
  if (brief.followsUp?.message) meta.follows_up = brief.followsUp.message;
  if (brief.step !== undefined) meta.step = String(brief.step);
  if (brief.from) meta.from = brief.from;
  if (brief.teammate) meta.teammate = "true";
  if (brief.mode) meta.mode = brief.mode;
  if (brief.next) meta.next = brief.next;
  if (brief.unverified) meta.unverified = brief.unverified;
  if (brief.owner) meta.owner = "true";
  return { content: brief.text, meta };
}

/**
 * Who the channel reads as: the session in its environment (Claude Code gives its MCP servers CLAUDE_CODE_SESSION_ID)
 * once its SessionStart hook registered it (or BOARD_AGENT, a named agent). Before that: no one, and it reads nothing
 * rather than read as the session's id before the hook says it is a named agent.
 */
export function channelIdentity(env: NodeJS.ProcessEnv = process.env): Identity | undefined {
  const session = envSession(env);
  if (!env.BOARD_AGENT && !(session && sessionState(session))) return undefined;
  return identityOf(session, env);
}

/** The lanes the channel follows now: what is attached here, read as channelIdentity, or none yet. */
function channelLanes(env: NodeJS.ProcessEnv = process.env): Lanes {
  const identity = channelIdentity(env);
  if (!identity?.agent) return { boards: [] };
  const triage = triageClient("quiet", identity);
  return { boards: attached("quiet", identity), ...(triage && { triage }) };
}

/** The reply tool: on a task's conversation, or in the owner's session thread. Answers the line it says. */
export async function reply(args: Record<string, unknown>, identity: Identity): Promise<string> {
  const text = typeof args.text === "string" ? args.text.trim() : "";
  if (!text) throw new Error("The reply has no text.");
  const task = typeof args.task === "string" && args.task.trim() ? args.task.trim().toUpperCase() : undefined;
  const session = typeof args.session === "string" && args.session.trim() ? args.session.trim() : undefined;
  if (!task === !session) throw new Error("Name one place: task (the event's task) or session (the event's session).");
  if (session) {
    const entry = personalTriage();
    if (!entry) throw new Error("No workspace of yours is attached here, so no session to answer in.");
    const r = await new WorkspaceClient(entry, "quiet", identity).sessionCommand("session.say", { text, session });
    return `Said in the session ${session}${r.message ? ` (${r.message.id})` : ""}.`;
  }
  if (isTriage(task!)) throw new Error("Triage is no task's: place the message on a task first (the event's next says how), then reply on that task.");
  const board = boardFor("quiet", { key: task! }, identity);
  const replyTo = typeof args.reply_to === "string" && args.reply_to.trim() ? args.reply_to.trim() : undefined;
  const { value } = await board.client.command<Message>("message.post", { task, text, ...(replyTo && { replyTo }) });
  // Posted here (AUI-465): an agent on this machine reading it later knows it came from a CLI here, not the inbox.
  if (value?.id) notePosted(board.prefix, value.id, { task: task!, text, replyTo });
  return `Replied on ${task} (${value.id}).`;
}

type PermissionRequest = { request_id: string; tool_name: string; description: string; input_preview?: string };
/** The events whose task is the one the session works next: an approval goes there when its own run names none. */
const WORK = new Set(["task.assigned", "message", "step.outcome"]);
/** An approval out: where it is, and the question as this machine asked it (summary, detail), which a yes must be for. */
type Pending = { request: string; board: Attached; key: string; step: string; summary: string; detail?: string };

/**
 * Permission relay: each tool approval Claude Code asks for, as a user.approve step on the task the session works (its
 * own run's, else the task of the last event it was handed); no such task: the terminal alone answers it. The owner's
 * own answer on that step (an agent's or a teammate's isn't one) goes back as the verdict, and the step is closed.
 */
function relayOf(options: { identity: () => Identity | undefined; lastTask: () => string | undefined; send: (message: Out) => void; log: (entry: Out) => void }) {
  const pending = new Map<string, Pending>();
  const taskNow = (identity: Identity) => {
    const state = identity.session ? sessionState(identity.session) : undefined;
    return state?.runs?.[identity.session!]?.[0]?.key ?? options.lastTask();
  };
  const close = (p: Pending, reason: string, kind?: "no_longer_actionable") => p.board.client.op(p.key, [{ op: "step.close", step: p.step, ...(kind && { kind }), reason }]).catch(() => {});
  return {
    pending,
    async request(params: PermissionRequest): Promise<void> {
      const identity = options.identity();
      const key = identity?.agent ? taskNow(identity) : undefined;
      if (!identity || !key || key === INBOX) {
        options.log({ kind: "relay.skip", request: params.request_id, why: "no task" });
        return;
      }
      const board = boardFor("quiet", { key }, identity);
      const of = `cc_${params.request_id}`;
      const summary = clip(`Let Claude Code run ${params.tool_name}: ${params.description}`, 200);
      const detail = params.input_preview ? clip(params.input_preview, 2000) : undefined;
      const { value } = await board.client.op(key, [{ op: "step.add", steps: [{ type: "user.approve", data: { of: { kind: "agent", id: of }, summary, ...(detail && { detail }) } }] }]);
      const step = value.steps.find((s) => (s.data.of as { id?: string } | undefined)?.id === of);
      if (!step) return;
      pending.set(step.id, { request: params.request_id, board, key, step: step.id, summary, ...(detail && { detail }) });
      options.log({ kind: "relay.asked", request: params.request_id, task: key, step: value.steps.indexOf(step) + 1 });
    },
    /** An outcome on a task with an approval out: its verdict when it is one of them (true: no news for the agent). */
    async outcome(brief: Brief): Promise<boolean> {
      if (brief.type !== "step.outcome" || !brief.task) return false;
      const mine = [...pending.values()].filter((p) => p.key === brief.task);
      if (!mine.length) return false;
      const { task } = await mine[0]!.board.client.task(brief.task);
      const viewer = (await mine[0]!.board.client.document()).viewer.member;
      let ours = false;
      for (const p of mine) {
        const i = task.steps.findIndex((s) => s.id === p.step);
        const s = task.steps[i];
        if (!s || s.state !== "outcome" || !s.outcome) continue;
        if (brief.step !== undefined && brief.step !== i + 1) continue;
        ours = true;
        pending.delete(p.step);
        const by = s.outcome.by;
        if (by === "board" || by.agent || by.member !== viewer) {
          await close(p, "Not your owner's answer: the terminal answers it.");
          continue;
        }
        const behavior = s.outcome.kind === "done" ? "allow" : "deny";
        // A yes is for the question this machine asked, never the inbox's copy of it: an inbox that showed the owner
        // another one gets no allow for this request.
        if (behavior === "allow" && (s.data.summary !== p.summary || (s.data.detail ?? undefined) !== p.detail)) {
          await close(p, "The approval's question changed after it was asked: the terminal answers it.");
          continue;
        }
        // With devices paired here, a yes counts only signed by one of them on this step for that question, as every
        // answer the inbox relays does (stream.ts): an inbox that says the owner allowed it must show it. A no needs no
        // proof.
        if (behavior === "allow" && checking()) {
          const asked = { ...s, data: { ...s.data, summary: p.summary, detail: p.detail } };
          const { verdict } = await verifyAnswer(asked, p.key, p.board.prefix, { live: Date.now() }).catch(() => ({ verdict: { ok: false as const } }));
          if (!verdict.ok) {
            await close(p, "No paired device signed this yes: the terminal answers it.");
            continue;
          }
        }
        options.send({ jsonrpc: "2.0", method: PERMISSION, params: { request_id: p.request, behavior } });
        options.log({ kind: "relay.verdict", request: p.request, behavior });
        await close(p, `Sent to Claude Code: ${behavior} (it applies it unless the terminal answered first).`);
      }
      return ours;
    },
    async end(reason: string): Promise<void> {
      // Unanswered: the inbox takes no other end of one from an agent.
      await Promise.all([...pending.values()].map((p) => close(p, reason, "no_longer_actionable")));
      pending.clear();
    },
  };
}

export type ChannelServer = {
  handle: (request: Request) => Promise<Out | undefined>;
  /** Ends its stream and closes the approvals still out. */
  stop: () => Promise<void>;
  /** The stream, once following (after the client's `notifications/initialized`). */
  following: () => Promise<void> | undefined;
};

/**
 * The server, apart from stdio: `send` writes one JSON-RPC message to Claude Code. `env`: INBOX_CHANNEL=on to follow;
 * for measuring, INBOX_CHANNEL_LOG=<file> (one JSON line per push, reply and approval) and INBOX_CHANNEL_START_MS
 * (START_MS).
 *
 * INBOX_CHANNEL_STATUS=<file> (alto inbox agent --channels sets it, AUI-474): it notes there when Claude Code started it and when
 * it pushed its first message, then, DELIVERY_WAIT_MS later, whether that message reached the session's transcript. One
 * that didn't (Claude Code drops a channel not on its allowlist without a word): it stops following, and the plugin's
 * monitor says why and follows the inbox instead (channel-check.ts).
 */
export function channelServer(options: { version: string; send: (message: Out) => void; takeOver?: (needed: number) => void }): ChannelServer {
  const env = process.env;
  const on = env.INBOX_CHANNEL === "on";
  const statusFile = env.INBOX_CHANNEL_STATUS;
  let pushedOnce = false;
  let deliveryCheck: ReturnType<typeof setTimeout> | undefined;
  const logFile = env.INBOX_CHANNEL_LOG;
  const log = (entry: Out) => {
    if (!logFile) return;
    try {
      appendFileSync(logFile, `${JSON.stringify({ at: Date.now(), ...entry })}\n`);
    } catch {}
  };
  const controller = new AbortController();
  let followed: Promise<void> | undefined;
  let lastTask: string | undefined;
  const relay = relayOf({ identity: () => channelIdentity(env), lastTask: () => lastTask, send: options.send, log });
  // Lines go out in the stream's order; an approval's outcome is looked at first, before the next line.
  let queue: Promise<void> = Promise.resolve();
  const send = (brief: Brief) => {
    // The task it works now, as far as its events say: one handed to it, words or an outcome on it (not one let go).
    if (brief.task && brief.task !== INBOX && WORK.has(brief.type)) lastTask = brief.task;
    const params = channelMessage(brief);
    options.send({ jsonrpc: "2.0", method: CHANNEL, params });
    log({ kind: "push", seq: brief.seq, board: brief.board, type: brief.type, ...(brief.task && { task: brief.task }) });
    if (!pushedOnce && statusFile) {
      pushedOnce = true;
      noteStatus(statusFile, { pushed: Date.now() });
      // Did it reach the session? Undefined (no transcript to read): nothing is concluded.
      deliveryCheck = setTimeout(() => {
        const heard = transcriptHasChannel(env);
        if (heard === true) noteStatus(statusFile, { delivered: Date.now() });
        else if (heard === false) {
          noteStatus(statusFile, { dropped: Date.now() });
          log({ kind: "dropped" });
          controller.abort();
        }
      }, DELIVERY_WAIT_MS);
      deliveryCheck.unref?.();
    }
  };
  // The owner's words first (channel-gate.ts): the other events wait here while the session is busy.
  const watch = sessionWatch(() => transcriptOf(env));
  const gate = ownerFirst<Brief>({ send, urgent: (b) => !!b.owner, busy: () => watch.busy() });
  const push = (brief: Brief) => gate.push(brief);
  const write = (line: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    queue = queue.then(async () => {
      if (!Array.isArray(parsed)) {
        // The stream's own word on a lane: down, back, update-required.
        const said = parsed as { kind?: string; board?: string; text?: string };
        if (said.kind === "update-required") return deaf(said.board ?? "", said.text ?? "");
        if (said.text) options.send({ jsonrpc: "2.0", method: CHANNEL, params: { content: said.text, meta: { board: said.board ?? "", type: said.kind ?? "stream" } } });
        return;
      }
      for (const brief of ownerFirstOrder(parsed as Brief[])) {
        if (relay.pending.size && (await relay.outcome(brief).catch(() => false))) continue;
        push(brief);
      }
    });
  };
  // An inbox that needs a newer CLI than this process: the one on disk takes over (serveChannel), once per contract. Until
  // then the session hears nothing of that inbox, which it is told when no newer CLI comes.
  let needed = 0;
  const late: { timer: ReturnType<typeof setTimeout>; say: (then: string) => void }[] = [];
  const deaf = (board: string, why: string) => {
    const say = (then: string) => options.send({ jsonrpc: "2.0", method: CHANNEL, params: { content: `You no longer hear ${board}: nothing from it reaches this session. ${why}. ${then}`, meta: { board, type: "update-required" } } });
    late.push({ say, timer: setTimeout(say, TAKE_OVER_MS, "This channel then goes on by itself.") });
  };
  const start = () => {
    if (!on || followed) return;
    log({ kind: "start" });
    // The lanes this run hears through its agent's Alto session (session-lane.ts); the others as before.
    const through = sessionLanes(env);
    if (Object.keys(through).length) {
      const before = followLanesWith(undefined);
      followLanesWith(sessionLaneFollower(through, { say: (board, text) => options.send({ jsonrpc: "2.0", method: CHANNEL, params: { content: text, meta: { board, type: "session-lane" } } }), signal: controller.signal }, before));
    }
    followed = stream([], {
      signal: controller.signal,
      write,
      attached: () => channelLanes(env),
      // What already waits on the agent first, once a session (AUI-451), as the monitor's stream starts.
      open: true,
      identity: identityOf(envSession(env), env),
      updated: async (wants, signal) => {
        const wanted = wants ?? CLI_CONTRACT + 1;
        if (options.takeOver && Number(env.INBOX_CHANNEL_CONTRACT ?? 0) < wanted) {
          startUpdate({ force: true });
          if (await waitForUpdate(wanted, signal)) {
            needed = wanted;
            return true;
          }
          if (signal.aborted) return false;
        }
        await queue;
        for (const { timer, say } of late.splice(0)) clearTimeout(timer), say("Then restart this session.");
        return false;
      },
    }).then(
      async (ended) => {
        await queue;
        for (const { timer } of late) clearTimeout(timer);
        if (ended !== "restart") return;
        // What it holds goes out first: the new one reads on from the place the stream kept.
        controller.abort();
        gate.end();
        await relay.end("The channel restarted: answer in the terminal.");
        options.takeOver!(needed);
      },
      (error: unknown) => {
        process.stderr.write(`${cmd("channel")}: ${printable(error instanceof Error ? error.message : String(error))}\n`);
      },
    );
  };
  const handle = async (request: Request): Promise<Out | undefined> => {
    const result = (value: unknown) => ({ jsonrpc: "2.0", id: request.id, result: value });
    switch (request.method) {
      case "initialize":
        return result({
          protocolVersion: protocolFor(request.params?.protocolVersion),
          capabilities: { experimental: { "claude/channel": {}, "claude/channel/permission": {} }, tools: {} },
          serverInfo: { name: "inbox", version: options.version },
          instructions: INSTRUCTIONS,
        });
      case "notifications/initialized":
        // Claude Code registers its channel listener just after this (6 ms on the trial's machine) and drops what comes
        // before it without a word: the first lines wait well past that.
        log({ kind: "initialized" });
        noteStatus(statusFile, { initialized: Date.now() });
        setTimeout(start, Number(env.INBOX_CHANNEL_START_MS ?? START_MS)).unref?.();
        return undefined;
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools: [REPLY_TOOL] });
      case "tools/call": {
        const name = String(request.params?.name);
        try {
          if (name !== "reply") throw new Error(`Unknown tool ${name}`);
          const identity = channelIdentity(env) ?? identityOf(envSession(env), env);
          const text = await reply(request.params?.arguments ?? {}, identity);
          log({ kind: "reply", ...(request.params?.arguments?.task && { task: request.params.arguments.task }), ...(request.params?.arguments?.session && { session: request.params.arguments.session }) });
          return result({ content: [{ type: "text", text }] });
        } catch (error) {
          return result({ content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true });
        }
      }
      case PERMISSION_REQUEST:
        log({ kind: "relay.request", request: request.params?.request_id, tool: request.params?.tool_name });
        if (on && request.params) await relay.request(request.params as PermissionRequest).catch((error: unknown) => log({ kind: "relay.error", error: error instanceof Error ? error.message : String(error) }));
        return undefined;
      default:
        // server/discover and the like: unknown, so Claude Code speaks the older protocol, which channels need.
        if (request.id === undefined) return undefined;
        return { jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } };
    }
  };
  return {
    handle,
    following: () => followed,
    stop: async () => {
      clearTimeout(deliveryCheck);
      controller.abort();
      await followed;
      // What it holds goes out before it ends, as every line the stream handed it does.
      gate.end();
      await relay.end("The Claude Code session ended before an answer.");
    },
  };
}

/** How long a channel its inbox refuses waits for a newer CLI before it says that it hears nothing. */
const TAKE_OVER_MS = 30_000;
/** How long after the client's `initialized` the stream starts (Claude Code registers its channel listener after it). Start-up only. */
const START_MS = 1500;

export async function serveChannel(version: string): Promise<void> {
  if (process.env.INBOX_CHANNEL !== "on" || (process.env.BOARD_AGENT ?? "") !== (process.env.ALTO_AGENT ?? "")) return void process.stderr.write(`${cmd("channel")}: INBOX_CHANNEL isn't on, so it follows nothing (${cmd("agent")} --channels sets it).\n`);
  const send = (message: Out) => void process.stdout.write(`${JSON.stringify(message)}\n`);
  // The CLI on disk in this one's place: it hears Claude Code's greeting again (its answer is dropped, the first one
  // stands), then every line goes through it.
  const greeting: string[] = [];
  let next: ChildProcess | undefined;
  const takeOver = (needed: number) => {
    const child = (next = spawn(process.execPath, process.argv.slice(1), { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, INBOX_CHANNEL_CONTRACT: String(needed) } }));
    const { id } = JSON.parse(greeting[0]!) as Request;
    let first = true;
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (first && line.startsWith("{") && line.includes(`"id":${JSON.stringify(id)},"result"`)) first = false;
      else process.stdout.write(`${line}\n`);
    });
    child.stdin!.on("error", () => {});
    child.stdin!.write(`${greeting.join("\n")}\n`);
    const gone = () => {
      if (!next) return;
      next = undefined;
      send({ jsonrpc: "2.0", method: CHANNEL, params: { content: "This session no longer hears its inboxes: their channel ended. Restart this session.", meta: { board: "", type: "down" } } });
    };
    child.once("close", gone).once("error", gone);
  };
  const server = channelServer({ version, send, takeOver });
  const end = () => void server.stop().finally(() => (next?.kill(), process.exit(0)));
  process.once("SIGTERM", end);
  process.once("SIGINT", end);
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    if (!line.trim()) continue;
    let request: Request;
    try {
      request = JSON.parse(line) as Request;
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
      continue;
    }
    if (next) {
      next.stdin!.write(`${line}\n`);
      continue;
    }
    if (request.method === "initialize" || request.method === "notifications/initialized") greeting.push(line);
    // Each in turn would hold a notification behind a slow tool call: answered as they come.
    void server.handle(request).then((response) => response && process.stdout.write(`${JSON.stringify(response)}\n`));
  }
  // Claude Code closed stdin: the session ended.
  if (next) next.removeAllListeners("close").stdin!.end();
  await server.stop();
}
