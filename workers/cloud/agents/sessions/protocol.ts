// Agent sessions (AgentSession, agent-session.ts): the pure parts. A session is one MCP server a person owns, at
// https://<shell origin>/agents/<id>/mcp. They connect one agent to it with Alto's OAuth (the session is the grant's
// resource), and open their files in it: each open file's own MCP server (alto.mcp, its /mcp) is relayed, its tools as
// <alias>.<tool> and its events into the session's one lane, so one cursor orders them all.

import { textUpTo } from "../../../../packages/protocol/src/text-up-to";
import { parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { cleanText } from "../../../../packages/protocol/src/shown-name";
import { noAnswer } from "../../integrations/connections/connections";
import { toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys";

/** The `app` an OAuth code, refresh token or access token names for a session (oauth.ts formatSecret, the token's `app`): never a DID. */
export const SESSION_APP = "agent-session";

/** A session's id: "as_" and 16 random bytes. */
export const SESSION_ID = /^as_[A-Za-z0-9_-]{22}$/;

/** The person's choice for one open file or connection. An empty list grants no tools. */
export type ToolAccess = "all" | "readOnly" | string[];

/** What the session relays and its page counts. Opening to view caps every choice. */
export function toolFilter(f: { viewing?: true; readOnly?: boolean; off?: string[]; selected?: string[] }) {
  const off = new Set(f.off);
  const selected = f.selected && new Set(f.selected);
  return (name: string, reads: boolean) => (!(f.viewing || f.readOnly) || reads) && !off.has(name) && (!selected || selected.has(name));
}

/**
 * What a host gets of a start: the folder without blanks around it, and neither it nor the first message when blank. The
 * page signs this (dashboard sessions/session-client.ts) and the cloud passes on this (agentbase.ts hostStartOf): a host
 * refuses a start that isn't what was signed.
 */
export const startAsSent = ({ provider, folder, prompt, promptId, model, effort }: HostStart): HostStart => ({
  provider,
  ...(folder?.trim() ? { folder: folder.trim() } : {}),
  ...(prompt?.trim() ? { prompt, ...(promptId ? { promptId } : {}) } : {}),
  ...(model?.trim() ? { model: model.trim() } : {}),
  ...(effort?.trim() ? { effort: effort.trim() } : {}),
});
/** What a host is asked to start: `model` and `effort` in the agent's own words for them, none for its own choice. */
export interface HostStart {
  provider: string;
  folder?: string;
  prompt?: string;
  /** The id of whoever wrote the prompt for it, which the message keeps in the conversation: only to a host whose hello says `ids`. */
  promptId?: string;
  model?: string;
  effort?: string;
}
/**
 * What a host gets when an agent is to go on in a conversation that ended there: which one, when it ended as its host said
 * it (so one that ended again since is refused there), and the person's next words. Where it works and which agent it is
 * the host knows itself. The page signs this (dashboard sessions/session-client.ts) and the cloud passes on this.
 */
export interface HostResume {
  conversation: string;
  ended: string;
  prompt: string;
  promptId?: string;
  model?: string;
  effort?: string;
}
export const resumeAsSent = ({ conversation, ended, prompt, promptId, model, effort }: HostResume): HostResume => ({
  conversation,
  ended,
  prompt,
  ...(promptId ? { promptId } : {}),
  ...(model?.trim() ? { model: model.trim() } : {}),
  ...(effort?.trim() ? { effort: effort.trim() } : {}),
});
/** When a conversation ended, as a host says it in its list: ISO 8601, to the millisecond. */
export const ENDED_AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** An id a page gives a person's words, as hosts take it (harness-launcher's commands.ts). */
export const WORDS_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The agents a host runs, by the names people call them. */
export const PROVIDER_NAMES: Readonly<Record<string, string>> = { claude: "Claude Code", codex: "Codex" };
export const isProvider = (name: unknown): name is string => typeof name === "string" && Object.hasOwn(PROVIDER_NAMES, name);

/** An agent's name as another agent reads it: its own choice, so it stands in quotes and can't end them. */
export const calledItself = (name: string) => `"${name.replace(/["“”]/g, "")}"`;

/** Why a new sign-in can't connect. Without a named agent the session is reserved for Alto's. */
export function hasAgent(agent?: { name: string; seen: number }): string {
  return agent
    ? `This session has its agent, which calls itself ${calledItself(agent.name)}, last seen ${new Date(agent.seen).toISOString()}. Make a session of your own (alto session new), or have your person disconnect that one in Alto.`
    : "Alto runs this session's agent, so no other can connect. Make a session of your own (alto session new).";
}

/** A session by its agent and the day it started, or just "Session, Dec 15" without a known agent. */
export const sessionLabel = (at: number, agent?: string, timeZone = "America/Los_Angeles") =>
  `${agent || "Session"}, ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })}`;

/** What a host said of itself in its last hello, as far as it decides what it starts (agentbase.ts Hello). */
type HostSays = { platform?: string; providers?: { kind: string; installed: boolean }[]; confirms?: true; asksNew?: true; asks?: "terminal"; choices?: true; runs?: string[] };
/** The program on a host that runs its agents, by the name its person knows. Alto Agent Host: a server's, or a Mac's without Alto's window. */
export const appOn = (hello: HostSays | undefined) => (hello?.asks === "terminal" ? "Alto Agent Host" : "Alto");
/** The one to open on these computers, by their last hellos: each by name for some of each, and both for one never heard from. */
export const appsOn = (...hosts: readonly { hello?: HostSays }[]) => {
  const apps = new Set(hosts.flatMap((h) => (h.hello ? [appOn(h.hello)] : ["Alto", "Alto Agent Host"])));
  return [...apps].join(" or ");
};
/** To the person of a host whose program is too old to be used here, and so isn't let in: it may be the old Agentbase, so this gets Alto's, or its newest version, whichever is there. */
export const tooOld = ({ name, platform }: { name: string; platform: string }) => `Alto’s program on ${name} is too old. ${platform === "linux" ? "Run this there: curl -fsSL https://alto-os.com/linux | sh" : "Install Alto there, from alto-os.com/mac"}`;
/**
 * Why a host wouldn't start this agent, or not as asked; undefined: it does. An older one would start another agent, or
 * on another model, and say nothing.
 */
export const cantStart = (host: { name: string; hello?: HostSays }, { provider, model, effort }: Pick<HostStart, "provider" | "model" | "effort">): string | undefined => {
  const { name, hello } = host;
  const agent = isProvider(provider) ? PROVIDER_NAMES[provider] : provider;
  const app = appOn(hello);
  // it names only what is installed there, so what is missing isn't too old for it. Without `providers` nothing is known of that
  if (app === "Alto Agent Host") {
    // setup is for Linux alone; its two steps work anywhere, also where a host doesn't say what it is
    const steps = hello?.platform === "linux" ? `alto-agent-host setup ${provider}` : `alto-agent-host install ${provider}, then alto-agent-host login ${provider}`;
    if (hello?.providers && !hello.runs?.includes(provider)) return `${agent} isn’t installed on ${name}. Run ${steps} there.`;
  } else if (provider !== "claude" && !hello?.runs?.includes(provider)) return `${name} can’t run ${agent} yet. Update ${app} on it.`;
  if (hello?.providers?.some((p) => p.kind === provider && !p.installed)) return `${agent} isn’t installed on ${name}. Install it in ${app} there.`;
  if ((model || effort) && !hello?.choices) return `${name} can’t start an agent on a model or effort you pick yet. Update ${app} on it, or leave both empty.`;
  return undefined;
};

/** To someone who may not connect a computer yet (agentbase.ts mayAddHost): the cloud's refusal and the pages say the same. */
export const HOSTS_CLOSED = "Connecting a host isn't open yet. Everything else in Alto works.";

/** Why a session ended, when nobody ended it: its computer restarted, and its agent with it. */
export type EndedWhy = "restarted";

/** An Agentbase host's id. */
export const HOST_ID = /^ah_[A-Za-z0-9_-]{22}$/;

/** Whether `word` can name a model or an effort, as hosts check it (harness-launcher's isChoice): the agent knows which there are. */
export const isChoice = (word: string) => word.length <= 64 && /^[\w.:/[\]][\w.:/[\]-]*$/.test(word);

/**
 * The id an app knows session `id` by: the same for that app and session, another in every other app, so two apps in one
 * session can't tell it is one, nor that it is one person's (people.ts). `app`: the DID its data is kept by, as the
 * session names an open file's. Nobody finds `id` from it: that is 16 random bytes no app hears.
 */
export async function sessionIdIn(app: string, id: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`alto:app-session\n${app}\n${id}`)));
  return `as_${toBase64Url(digest.slice(0, 16))}`;
}

/** The session's MCP server's path on the shell's origin. */
export const sessionPath = (id: string) => `/agents/${id}/mcp`;

/**
 * The same session's MCP server for clients that read the tool list only once: two fixed tools, list and call, over
 * the same tools. Same grants and tokens: a token's resource and aud are always sessionPath's URL.
 */
export const STATIC_SUFFIX = "/static";

/** The session whose MCP server a path is (/agents/<id>/mcp, or its /static); undefined for anything else. */
export function sessionOfPath(pathname: string): string | undefined {
  const m = /^\/agents\/(as_[A-Za-z0-9_-]{22})\/mcp(?:\/static)?$/.exec(pathname);
  return m?.[1];
}

/** The session a resource URL on `origin` names (its MCP server's URL exactly); undefined for anything else. */
export function sessionOfResource(raw: unknown, origin: string): string | undefined {
  if (typeof raw !== "string" || raw.length > 512) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.origin !== origin || u.username || u.password || u.search || u.hash || raw.includes("?") || raw.includes("#")) return undefined;
  const id = sessionOfPath(u.pathname);
  return id && raw === `${origin}${sessionPath(id)}` ? id : undefined;
}

/**
 * Whether a verified file token is for session `id`'s MCP server on `origin`: issued here, for the session (not a
 * file), with the session's URL as its audience. A token for another session, or for a file, never is.
 */
export function sessionTokenFits(claims: { iss: string; app: string; lw: string; aud: string }, id: string, origin: string): boolean {
  return !!origin && claims.iss === origin && claims.app === SESSION_APP && claims.lw === id && claims.aud === `${origin}${sessionPath(id)}`;
}

/** Names no open file may take as its alias: the session's own tools and statewire's. */
export const RESERVED_ALIASES = new Set(["session", "files", "wait_for_events", "file", "events"]);

/** An alias as a person may give one: lower-case letters, digits, "-" and "_", no dots (the first dot splits a tool's name). */
export const ALIAS = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** An alias from a file's name: slugged, at most 32 characters; "doc" when nothing usable is left (no Latin letter or digit), or the session has that name itself. */
export function aliasFrom(name: string): string {
  const s = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return s && ALIAS.test(s) && !RESERVED_ALIASES.has(s) ? s : "doc";
}

/** Why an alias can't be used ("" when it can), with `taken` the aliases open now. */
export function aliasRefusal(alias: unknown, taken: ReadonlySet<string>): string {
  if (typeof alias !== "string" || !ALIAS.test(alias)) return "An alias is 1 to 32 lower-case letters, digits, - and _, with no dots.";
  if (RESERVED_ALIASES.has(alias)) return `"${alias}" is the session's own.`;
  if (taken.has(alias)) return `"${alias}" is open in this session already.`;
  return "";
}

/** Splits a session tool name at its first dot: (alias, the file's tool). */
export function splitTool(name: string): { alias: string; tool: string } | undefined {
  const dot = name.indexOf(".");
  if (dot <= 0 || dot === name.length - 1) return undefined;
  return { alias: name.slice(0, dot), tool: name.slice(dot + 1) };
}

/** The longest name plainNames gives: a client counts its own prefix, with the name its person gave the session, to its 64. */
const PLAIN_MAX = 40;
/** How a name with a mark ends. A name of a tool's own that ends so gets a mark too, so none can be another's. */
const MARKED = /--[A-Za-z0-9_-]{12}$/;

/**
 * A session's tools' names for a client that refuses the dots MCP allows, by their own names: board.step.done is
 * board_step_done. One that is too long, all that would have the same name, and one that looks marked already get a mark
 * made from their own: whatever an app calls its tools, no two have the same name, and none comes to mean another file's
 * tool because that one was opened too, so what the person allowed stays what it was.
 */
export async function plainNames(names: string[]): Promise<Map<string, string>> {
  const own = [...new Set(names)];
  const plain = own.map((name) => name.replace(/[^A-Za-z0-9_-]/g, "_"));
  const count = new Map<string, number>();
  for (const p of plain) count.set(p, (count.get(p) ?? 0) + 1);
  const entries = own.map(async (name, i): Promise<[string, string]> => {
    const p = plain[i]!;
    if (p.length <= PLAIN_MAX && count.get(p) === 1 && !MARKED.test(p)) return [name, p];
    const mark = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name)))).slice(0, 12);
    // 26 characters are left beside the mark. The file's name is what is cut: the end is the tool's.
    return [name, `${p.length <= 26 ? p : `${p.slice(0, 9)}_${p.slice(-16)}`}--${mark}`];
  });
  return new Map(await Promise.all(entries));
}

/** The largest event of a file that is relayed whole: a bigger one comes without what it says (an event says what changed, a tool gives it). */
const MAX_EVENT = 256 * 1024;

/** A file or connection by the name it keeps: its address may change (its app's DID, the host's domain), this doesn't. */
export const fileId = (f: { lw: string; connection?: string }): string => f.connection ?? f.lw;

/** An open file's event as the session passes it on: what it says, and where it is from (`alto/source`). */
export function passedOn(f: { lw: string; connection?: string; alias: string; aud: string }, event: string, data: unknown, meta: Record<string, unknown>, place: { cursor?: string; after?: string }) {
  const source = { file: f.alias, event, id: fileId(f), aud: f.aud, ...place };
  const whole = { data: { file: f.alias, event, data: data ?? {} }, _meta: { ...meta, "alto/source": source } };
  if (JSON.stringify(whole).length <= MAX_EVENT) return { ...whole, tooLarge: false };
  return { data: { file: f.alias, event, data: { tooLarge: true } }, _meta: { "alto/source": { ...source, tooLarge: true } }, tooLarge: true };
}

/** The session's own events (events/list), beside one <alias>.<event> per open file's event. */
export const SESSION_EVENTS: Record<string, string> = {
  "session.file.opened": "A file was opened in the session: { file: <alias>, id, name, app, role, aud, by }. id names the file, whatever its address (alto/source's id); aud is the file's stable MCP URL, which its signed events name. by is who opened it: { kind: \"person\", name?: <their handle> } or { kind: \"agent\", name }. Its tools are <alias>.<tool>. Of its events only those the session is subscribed to are heard (events.list).",
  "session.file.closed": "A file was closed: { file: <alias> }. Its tools are gone and none of its events follow.",
  "session.unsubscribed": "A subscription ended: { event: <alias>.<event>, by }. by is who ended it: { kind: \"person\" } or { kind: \"agent\", name }. None of those events follow.",
  "session.taken-over": "Another agent took your place: { was, now, at }, the two names and when.",
  "session.ended": "The session ended: every grant on it is revoked and every file closed.",
  channel:
    "All there is to hear on one stream, each under its own name: session.file.opened, session.unsubscribed, session.taken-over and session.ended, and the open files' events the session is subscribed to (events.subscribe), now and later, as <alias>.<event> with the event's own data. _meta of those is the file event's own (a signature stays as signed) plus _meta[\"alto/source\"] = { file: <alias>, event, id, aud, cursor?, after?, tooLarge?, truncated? }. _meta[\"alto/next\"] = { tool, args? }, where the file's app gives it, is the file's own tool that reads what the event is about: call it as <alias>.<tool>. One that isn't marked as only reading (readOnlyHint) was left out. id names the file, whatever its address. cursor is the event's place in the file's own events, and after the cursor of the one before it (none on the first since the session was subscribed). An after that isn't the last cursor you got means you missed some: call events/poll with the event's name and cursor: the last of these you got; truncated: true says some are gone. tooLarge: true (also data's only field) means the event was over 256 KB and came without its data: read what changed with the file's tools. truncated: true (also data's only field) means that events of that kind are gone, which the file had no more when the session asked: read its state.",
  // No arguments in it: arguments can hold private text (the owner's log has them).
  "session.called": "A call the session relayed, to a file or a connection: { id, at, file: <alias>, tool, by: { name, grant }, ok, ms }. Its arguments are in the owner's log only.",
};

/** A call log row's detail: the arguments as JSON cut to LOG_DETAIL_CHARS, then the error, if one. */
export const LOG_DETAIL_CHARS = 1000;
export function logDetail(args: unknown, error?: string): string {
  let json: string;
  try {
    json = JSON.stringify(args ?? {});
  } catch {
    json = "{}";
  }
  const cut = json.length > LOG_DETAIL_CHARS ? `${json.slice(0, LOG_DETAIL_CHARS)}…` : json;
  return error ? `${cut}\n${error.slice(0, 500)}` : cut;
}

/** One row of the session's lane, as kept. File events are kept once, as "file.event", with their alias and event. */
export interface LaneRow {
  seq: number;
  name: string;
  alias: string | null;
  event: string | null;
  data: string;
  meta: string | null;
  at: string;
}

/** What `channel` carries beside the files' events. */
const CHANNEL = new Set(["session.file.opened", "session.unsubscribed", "session.taken-over", "session.ended"]);

/**
 * A lane row as the subscription `name` sees it, or undefined when it doesn't: the session's events by their own name,
 * a file's as <alias>.<event>, with the file's own data. "channel" brings each by that name of its own.
 */
export function occurrenceFor(name: string, row: LaneRow, epoch: string): { eventId: string; name: string; timestamp: string; data: unknown; _meta?: unknown } | undefined {
  if (name === "channel") return row.name === "file.event" ? occurrenceFor(`${row.alias}.${row.event}`, row, epoch) : CHANNEL.has(row.name) ? occurrenceFor(row.name, row, epoch) : undefined;
  const meta = row.meta ? (JSON.parse(row.meta) as unknown) : undefined;
  const base = { eventId: `${epoch}.${row.seq}`, name, timestamp: row.at, ...(meta !== undefined ? { _meta: meta } : {}) };
  if (row.name === name) {
    const data = JSON.parse(row.data) as Record<string, unknown>;
    // A call's arguments (detail) are the owner's log's alone. Rows written before d8f6b0c0 still hold them: they are
    // left out as any row is served, whenever it was written.
    if (row.name === "session.called" && data && typeof data === "object") delete data.detail;
    return { ...base, data };
  }
  if (row.name === "file.event" && row.alias !== null && name === `${row.alias}.${row.event}`) return { ...base, data: (JSON.parse(row.data) as { data: unknown }).data };
  return undefined;
}

/** Files and connections open in one session at once. */
export const MAX_FILES = 30;
/** How long a message to an agent may be, which harness-launcher takes no more of either. */
export const MESSAGE_MAX = 32_000;
/** The longest message an app sends the agent it started, and how many messages and stops of apps a session takes in a minute. */
export const APP_MESSAGE_MAX = 8_000;
export const APP_COMMANDS_A_MINUTE = 10;

// --- The files a file lists beside itself (a workspace, its boards)

/** The tool that lists them: read-only, with `_meta["alto/files"]`, as Alto's CLI reads it too (packages/cli/src/mcp/app.ts). */
export const listerOf = <T extends { name: string; annotations?: Record<string, unknown>; _meta?: Record<string, unknown> }>(tools: readonly T[]): T | undefined =>
  tools.find((t) => typeof t._meta?.["alto/files"] === "string" && t.annotations?.readOnlyHint === true);

/** A file another one lists: its id, on whichever host, and the name it goes by there (a board's prefix). Only a proposal: anyone who may write to the listing file may have put it there. */
export interface BesideFile {
  id: string;
  name: string;
}
/** More than a session has places for. */
const MAX_BESIDE = 100;
const BESIDE_MS = 10_000;
const BESIDE_BYTES = 1024 * 1024;

/**
 * The files the one behind `post` (its MCP server) lists beside itself, each once and never itself (`lw`); none when it lists none. What it says is
 * checked by whoever shows it: each file's own host says whose it is, what it is called and what the person may do there.
 * Throws when it doesn't answer.
 */
export async function filesBeside(lw: string, post: (message: unknown, signal: AbortSignal) => Promise<Response>): Promise<BesideFile[]> {
  const signal = AbortSignal.timeout(BESIDE_MS);
  // An answer that never begins: not every place ends the call by the signal.
  const late = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }));
  late.catch(() => {});
  const ask = async (method: string, params: unknown): Promise<unknown> => {
    const res = await Promise.race([post({ jsonrpc: "2.0", id: 1, method, params }, signal), late]);
    const text = await textUpTo(res, BESIDE_BYTES, signal);
    const answer = text === undefined ? undefined : rpcAnswerOf(text, res.headers.get("content-type"), 1);
    if (!answer || answer.error) throw new Error(answer?.error?.message ?? `The file answered ${res.status}.`);
    return answer.result;
  };
  const { tools = [] } = ((await ask("tools/list", {})) ?? {}) as { tools?: { name: string; annotations?: Record<string, unknown>; _meta?: Record<string, unknown> }[] };
  const lister = listerOf(Array.isArray(tools) ? tools : []);
  if (!lister) return [];
  const { structuredContent } = ((await ask("tools/call", { name: lister.name, arguments: {} })) ?? {}) as { structuredContent?: { files?: unknown } };
  const listed = Array.isArray(structuredContent?.files) ? (structuredContent.files as { name?: unknown; url?: unknown }[]) : [];
  const files = new Map<string, BesideFile>();
  for (const f of listed) {
    // Its CLI URL, as the CLI takes it from here: only the id in it is read, the address itself is never called.
    const id = typeof f?.url === "string" ? /\/actor\/([^/?#]+)\/?$/.exec(f.url)?.[1] : undefined;
    if (!id || id === lw || files.has(id) || !parseLiveWorkerId(id)) continue;
    files.set(id, { id, name: cleanText(f.name, 60) ?? "" });
  }
  return [...files.values()].slice(0, MAX_BESIDE);
}

/** A list whose whole reading went past what it may take (everyPage): its kept items' size, or its time. */
export class ListOver extends Error {
  constructor(readonly over: "size" | "time") {
    super(`The list is over its ${over}.`);
  }
}

/**
 * Every page of a list a server gives page by page, under one budget for the whole of it: a limit that held for each
 * request alone would be had once per page. `ask`: one page, from the cursor the page before gave. `keep`: whether an
 * item is kept, beside those kept so far. It ends with any server: at `limits.items` items, after as many pages, or at a
 * cursor it gave before. `more`: it ended there and the server had more to give, so the caller says that these are a
 * part. It throws ListOver when the kept items, as JSON, pass `limits.bytes` in total, or when the pages together take
 * longer than `limits.ms`; a page still on its way then is left to its own request's limit.
 */
export async function everyPage<T>(
  ask: (cursor: string | undefined) => Promise<{ items: T[]; next?: unknown }>,
  limits: { items: number; bytes: number; ms: number },
  keep: (item: T, kept: T[]) => boolean,
): Promise<{ items: T[]; more: boolean }> {
  const kept: T[] = [];
  const asked = new Set<string | undefined>();
  const until = Date.now() + limits.ms;
  let bytes = 0;
  let cursor: string | undefined;
  do {
    asked.add(cursor);
    const left = until - Date.now();
    if (left <= 0) throw new ListOver("time");
    let late: ReturnType<typeof setTimeout> | undefined;
    const page = await Promise.race([ask(cursor), new Promise<never>((_, over) => (late = setTimeout(() => over(new ListOver("time")), left)))]).finally(() => clearTimeout(late));
    for (const item of page.items) {
      if (!keep(item, kept)) continue;
      if (kept.length >= limits.items) return { items: kept, more: true };
      bytes += JSON.stringify(item).length;
      if (bytes > limits.bytes) throw new ListOver("size");
      kept.push(item);
    }
    cursor = typeof page.next === "string" ? page.next : undefined;
  } while (cursor !== undefined && !asked.has(cursor) && asked.size < limits.items && kept.length < limits.items);
  // Stopped with a page still to ask for: full, or as many pages as it reads.
  return { items: kept, more: cursor !== undefined && !asked.has(cursor) };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A tool's schema as MCP has it: type "object", with properties that are schemas and a list of required names. `fault`:
 * what isn't so in the one given, which `schema` leaves out. One that is for something else than an object is all left out.
 * A property that is true or false, which is a JSON Schema too, is said as an object, since not every client takes it.
 */
function objectSchema(given: unknown): { schema: Record<string, unknown>; fault?: string } {
  const type = isRecord(given) ? given.type : undefined;
  if (!isRecord(given) || (type !== undefined && type !== "object" && !(Array.isArray(type) && type.includes("object")))) return { schema: { type: "object" }, fault: `isn't a JSON Schema with type "object"` };
  const { properties, required, ...rest } = given;
  const faults: string[] = [];
  if (type !== "object") faults.push(`lacks type: "object"`);
  const schema: Record<string, unknown> = { ...rest, type: "object" };
  if (isRecord(properties)) {
    const entries = Object.entries(properties);
    if (entries.some(([, p]) => !isRecord(p) && typeof p !== "boolean")) faults.push("has a property that isn't a JSON Schema");
    schema.properties = Object.fromEntries(entries.map(([name, p]) => [name, isRecord(p) ? p : p === false ? { not: {} } : {}]));
  } else if (properties !== undefined) faults.push("has properties that aren't an object");
  if (Array.isArray(required) && required.every((r) => typeof r === "string")) schema.required = required;
  else if (required !== undefined) faults.push("has a required that isn't a list of names");
  return { schema, ...(faults.length ? { fault: faults.join(" and ") } : {}) };
}

/** Whether each $ref in a schema points to something in it. One with names of its own ($id, $anchor) isn't judged. */
function refsHold(schema: Record<string, unknown>): boolean {
  const refs: string[] = [];
  const left: unknown[] = [schema];
  while (left.length) {
    const at = left.pop();
    if (typeof at !== "object" || at === null) continue;
    const { $id, $anchor, $ref } = at as { $id?: unknown; $anchor?: unknown; $ref?: unknown };
    if (typeof $id === "string" || typeof $anchor === "string") return true;
    if (typeof $ref === "string") refs.push($ref);
    for (const v of Object.values(at)) left.push(v);
  }
  const holds = (ref: string) => {
    if (ref === "#") return true;
    if (!ref.startsWith("#/")) return false;
    let at: unknown = schema;
    let path: string;
    try {
      path = decodeURIComponent(ref.slice(2));
    } catch {
      return false;
    }
    // A key is looked up, never searched for: the schema is a stranger's, and may have as many $refs as names.
    for (const part of path.split("/")) {
      const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
      if (typeof at !== "object" || at === null || !Object.hasOwn(at, key)) return false;
      at = (at as Record<string, unknown>)[key];
    }
    return true;
  };
  return [...new Set(refs)].every(holds);
}

/** A tool's `_meta` entry with its positional arguments, as toolport's command lines read it: the one entry passed on. */
export const POSITIONALS = "toolport/args";
const isPositional = (args: unknown, schema: Record<string, unknown>): boolean => {
  // The arguments as toolport reads them: a oneOf's or anyOf's over the schema's own.
  const properties: Record<string, unknown> = Object.assign({}, ...[schema, schema.oneOf, schema.anyOf].flat().map((s) => (isRecord(s) && isRecord(s.properties) ? s.properties : {})));
  return (
    Array.isArray(args) &&
    new Set(args).size === args.length &&
    args.every((name, i) => {
      const p = typeof name === "string" && Object.hasOwn(properties, name) ? properties[name] : undefined;
      return isRecord(p) && (i === args.length - 1 || ![p.type].flat().includes("array"));
    })
  );
};

/**
 * What a server says of a tool, as every MCP client takes it. Many read the list whole: one tool they can't read, and they
 * refuse all of them (the MCP SDK's client does, Codex and Antigravity for some faults), those of every other open file
 * too. So a faulty part is mended or left out, and the tool stays: its server checks the arguments all the same.
 * `faults`: what was wrong, for its developer.
 */
export function readableTool(t: { title?: unknown; inputSchema?: unknown; outputSchema?: unknown; annotations?: unknown; _meta?: unknown }) {
  const faults: string[] = [];
  const input = objectSchema(t.inputSchema ?? {});
  if (t.inputSchema === undefined || t.inputSchema === null) faults.push("has no inputSchema");
  else if (input.fault) faults.push(`its inputSchema ${input.fault}`);
  const output = t.outputSchema ? objectSchema(t.outputSchema) : undefined;
  // Clients hold the tool's answers to it, so it is given only as its server meant it. The SDK's 1.x client also reads its
  // $refs with the list, and refuses the list for one that leads nowhere.
  if (output && !output.fault && !refsHold(output.schema)) output.fault = "has a $ref to nothing in it";
  if (output?.fault) faults.push(`its outputSchema ${output.fault}`);
  const title = typeof t.title === "string" ? t.title : undefined;
  if (t.title && title === undefined) faults.push("its title isn't text");
  const said = isRecord(t.annotations) ? Object.entries(t.annotations) : [];
  const kept = said.filter(([k, v]) => (k === "title" ? typeof v === "string" : !k.endsWith("Hint") || typeof v === "boolean"));
  if (kept.length < said.length || (t.annotations && !isRecord(t.annotations))) faults.push("has annotations of the wrong type");
  // Which arguments a command line gives without their names, in order. A CLI made from the tools fails on a list that isn't so.
  const args = isRecord(t._meta) ? t._meta[POSITIONALS] : undefined;
  const positional = args === undefined || isPositional(args, input.schema);
  if (!positional) faults.push(`its ${POSITIONALS} aren't names of its arguments, each once, with an array only at the end`);
  return {
    ...(title ? { title } : {}),
    inputSchema: input.schema,
    ...(output && !output.fault ? { outputSchema: output.schema } : {}),
    ...(kept.length ? { annotations: Object.fromEntries(kept) } : {}),
    ...(positional && Array.isArray(args) && args.length ? { _meta: { [POSITIONALS]: args } } : {}),
    faults,
  };
}

/** A cursor's seq in this session's lane (`<epoch>.<seq>`), or null when it isn't one of its cursors. */
export function seqOf(cursor: unknown, epoch: string): number | null {
  if (typeof cursor !== "string") return null;
  const dot = cursor.lastIndexOf(".");
  if (dot === -1 || cursor.slice(0, dot) !== epoch) return null;
  const seq = Number(cursor.slice(dot + 1));
  return Number.isSafeInteger(seq) && seq >= 0 ? seq : null;
}

/** One JSON-RPC answer from an MCP server's response body: plain JSON, or the message with `id` in an SSE stream. */
export function rpcAnswerOf(text: string, contentType: string | null, id: number | string): { result?: unknown; error?: { code?: number; message?: string } } | undefined {
  const messages: unknown[] = [];
  if ((contentType ?? "").includes("text/event-stream")) {
    for (const line of text.split(/\r?\n/)) {
      const m = /^data: ?(.*)$/s.exec(line);
      if (!m) continue;
      try {
        messages.push(JSON.parse(m[1]!));
      } catch {
        // Not a message: skipped.
      }
    }
  } else {
    try {
      messages.push(JSON.parse(text));
    } catch {
      return undefined;
    }
  }
  for (const m of messages.flat()) {
    const msg = m as { id?: unknown; result?: unknown; error?: { code?: number; message?: string } } | null;
    if (msg && msg.id === id && ("result" in msg || "error" in msg)) return msg;
  }
  return undefined;
}

/** An SSE answer that messages are written to as they come. */
export function sseStream(onGone: () => void) {
  const ts = new TransformStream<Uint8Array, Uint8Array>();
  const writer = ts.writable.getWriter();
  const enc = new TextEncoder();
  let open = true;
  const gone = () => {
    if (!open) return;
    open = false;
    onGone();
  };
  // The reader can cancel between writes.
  writer.closed.catch(gone);
  const write = (chunk: string) => {
    if (!open) return;
    writer.write(enc.encode(chunk)).catch(gone);
  };
  return {
    response: new Response(ts.readable, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } }),
    send: (msg: unknown) => write(`event: message\ndata: ${JSON.stringify(msg)}\n\n`),
    comment: () => write(`: keepalive\n\n`),
    close: () => {
      if (!open) return;
      open = false;
      writer.close().catch(() => {});
    },
    get open() {
      return open;
    },
  };
}

/** The MCP message in `text` when it calls a tool and wants an answer. */
export function toolCallOf(text: string | null): { id: string | number; params?: { _meta?: { progressToken?: unknown } } } | undefined {
  try {
    const call = JSON.parse(text ?? "null") as { id?: unknown; method?: unknown; params?: { _meta?: { progressToken?: unknown } } } | null;
    if (call?.method === "tools/call" && (typeof call.id === "string" || typeof call.id === "number")) return { id: call.id, params: call.params };
  } catch {
    // No message: what it is sent to says so.
  }
  return undefined;
}

/** How long a tool call's answer is waited for before it goes on as a stream, and how often that says it still is. */
const WAITING_MS = 10_000;

/**
 * `answer`, to an agent's `message`, as MCP's Streamable HTTP sends a long one. A tool call's that isn't there after
 * WAITING_MS goes on as an event stream, where the client takes one: progress for the token it sent, or else a comment,
 * every WAITING_MS, then the answer. Without that Claude Code hangs up after a minute, and others may. A tool call
 * always gets an answer of MCP's: when `answer` fails, what ran it stopped, and it says that the call may have gone
 * through (`lost` hears the error). Any other message's answer is passed on as it is.
 */
export async function heldAnswer(message: string | null, accept: string | null, answer: Promise<Response>, lost: (e: unknown) => void): Promise<Response> {
  const call = toolCallOf(message);
  if (!call) return answer;
  const unanswered = { jsonrpc: "2.0", id: call.id, result: { content: [{ type: "text", text: noAnswer("POST").message }], isError: true } };
  const whole = answer
    .then(async (res) => ({ text: await res.text(), status: res.status, headers: res.headers }))
    .catch((e: unknown) => {
      lost(e);
      return { text: JSON.stringify(unanswered), status: 200, headers: new Headers({ "content-type": "application/json", "cache-control": "no-store" }) };
    });
  let late: ReturnType<typeof setTimeout> | undefined;
  const soon = accept?.includes("text/event-stream") ? await Promise.race([whole, new Promise<undefined>((done) => (late = setTimeout(done, WAITING_MS, undefined)))]) : await whole;
  clearTimeout(late);
  if (soon) return new Response(soon.text, soon);
  const token = call.params?._meta?.progressToken;
  const out = sseStream(() => clearInterval(beat));
  let seconds = 0;
  const waiting = () => {
    seconds += WAITING_MS / 1000;
    if (typeof token !== "string" && typeof token !== "number") out.comment();
    else out.send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: seconds, message: `No answer yet, after ${seconds} s` } });
  };
  const beat = setInterval(waiting, WAITING_MS);
  waiting();
  const { id } = call;
  void whole.then(({ text }) => {
    clearInterval(beat);
    out.send(rpcAnswerOf(text, null, id) ?? unanswered);
    out.close();
  });
  return out.response;
}

/** The MCP protocol versions the session speaks, newest first. */
export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/** What a page sends as the session that goes with this one: `null` for none any more; undefined when it is neither. */
export function pairOf(v: unknown): { host: string; id: string; as?: string } | null | undefined {
  if (v === null) return null;
  const { host, id, as } = (v ?? {}) as { host?: unknown; id?: unknown; as?: unknown };
  if (as !== undefined && (typeof as !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(as))) return undefined;
  return typeof host === "string" && /^[a-z0-9.:[\]-]{1,253}$/.test(host) && typeof id === "string" && SESSION_ID.test(id) ? { host, id, ...(as !== undefined && { as }) } : undefined;
}

/**
 * What a file open here was opened with, when that is open in the session this one is paired with: a mark only the person's
 * Alto can match (session-pair.ts markOf), so this server isn't told which file of theirs it is.
 */
export const PAIR_MARK = /^pair:[A-Za-z0-9_-]{43}$/;

/**
 * What closing `f` closes, of the open `files`: it, the files opened with it, and those opened with them (`with` names the
 * file; never a connection's). One rule for a session's own files and for the page's list of two that go together.
 */
export function closesWith<F extends { lw: string; with?: string; kind?: string }>(f: F, files: readonly F[]): F[] {
  const takes = [f];
  for (const t of takes) if (!t.kind) takes.push(...files.filter((o) => o.with === t.lw && !takes.includes(o)));
  return takes;
}

/**
 * Why a chat app's connection to a computer closed (agentbase.ts "assistant"), each with its WebSocket code, which the
 * shell has words for (dashboard agents/assistant/hosts.ts): the page sent more than a question; the computer's owner hasn't
 * let it be read; this browser isn't on the computer's list; its signature didn't hold, or came too late; it ended for good; it is to be asked for anew; the page reads too slowly; the computer sent too much at
 * once; the computer is away.
 */
export const LINE_CLOSED = { refused: 4400, "not-allowed": 4401, "not-paired": 4402, "bad-signature": 4405, late: 4406, ended: 4403, again: 4408, slow: 4409, "too-big": 4413, offline: 4503 } as const;
