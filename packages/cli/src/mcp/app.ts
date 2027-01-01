/**
 * `alto <command> …`: an app's tools, from the MCP server of a file attached here, as a CLI (toolport's runCli): `alto
 * <command>` lists them, dotted names as command groups (`step.done` is `alto inbox step done`), `<tool> --help`
 * describes one from its schema, positionals come from `_meta["toolport/args"]`, any string flag reads a file with
 * `--<flag>-file <path|->`, `--json` prints JSON. Every call carries `_meta["toolport/context"]` (time zone, session,
 * cwd) and, from `headers`, who calls.
 *
 * One command may span several files of one app (`Span`): a root file whose server lists the others with a tool marked
 * `_meta["alto/files"]`, and those files, each with its own MCP server. The list itself is the caller's to read
 * (`SpanOptions.files`). `alto inbox` is a person's Inbox workspace and the inboxes it links. A tool goes to:
 *   1. the file `--<flag>` names (the flag is the `alto/files` value: `--board AUI`), taken out before the tool sees it;
 *   2. the root, for a tool only the root has;
 *   3. by the argument the command says (`routeBy`): the file whose name prefixes its value (`AUI-12`: AUI);
 *   4. for one that only reads and that every file whose list is known marks `alto/across`, those files: `merge`
 *      (their answers a blank line apart, --json one object, arrays joined), `lines` (one after another, --json one
 *      list), `first` (the root, then each, until one answers). A file that can't be asked counts by its list as last
 *      kept; with none kept it is left out and named, and a call with any value but a switch doesn't go across;
 *   5. the only file; with several, none: a usage error naming them.
 * A result's file, a link (`resource_link` on the answering file's origin) or a small one's bytes (`resource.blob`), is
 * written to a file here (this CLI's `--out` and `--force` say where, SAVE_FLAGS), never printed. Only by a command
 * that asks for one (FILE_TOOLS): another's answer that carries a file writes nothing, and says so.
 *
 * `--<flag>` may also name the root, by the names its `alto/files` tool lists in `_meta["alto/root"]`.
 *
 * The root and its files can't reach each other, so an answer can ask this CLI to call the other side: after a call
 * (`alto/relay`), or before it is done (`alto/first`). The rules are in docs/contract.md.
 */
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { runCli, type CliIo } from "toolport/cli";
import { ToolError, tool, toolResult, type McpToolResult } from "toolport";
import { Usage } from "../args.ts";
import { SignedOut, bearer, forgetToken, isLoopback } from "../auth.ts";
import { LOOK_WAIT_MS, RESTARTING, SAY_WAIT_MS, Refused, WRITE_RETRY_MS, causes, dropped } from "../client.ts";
import { configDir, keepJson, readJson, type BoardEntry } from "../config.ts";
import { savedName, sentAs } from "../file-name.ts";
import { causeMessage } from "../printable.ts";
import { callersMistake, inconclusive } from "../exit.ts";
import type { Out } from "../host.ts";
import type { FileEntry } from "../surface.ts";
import { fetch } from "../fetch.ts";

type Tool = { name: string; title?: string; description?: string; inputSchema: { type?: string; properties?: Record<string, unknown>; required?: string[] }; annotations?: Record<string, unknown>; _meta?: Record<string, unknown> };
type Content = { type: string; text?: string; uri?: string; name?: string; mimeType?: string; _meta?: Record<string, unknown>; resource?: { uri?: string; mimeType?: string; blob?: string; _meta?: Record<string, unknown> } };
type Result = { content?: Content[]; structuredContent?: unknown; isError?: boolean; _meta?: Record<string, unknown> };

/**
 * A file's MCP server as this CLI reaches it: its CLI URL (which its app token covers), its command, and its endpoint.
 * `dev`: a file on this machine (a dev server), signed in as that member (`bearer`).
 */
export type McpFile = Pick<FileEntry, "url" | "command" | "endpoint"> & { dev?: string };

/**
 * The program that calls, as MCP's handshake names it: the caller's own name and version. This module reads nothing
 * of its own from disk but its caches, so a CLI bundled into one file from it (the harvest CLI, Bakeoff's runner) runs
 * anywhere; each puts its own version in at its build.
 */
type McpCaller = { name: string; version: string };

const entryOf = (file: McpFile): BoardEntry => ({ url: file.url, name: file.command, ...(file.dev !== undefined && { dev: file.dev }) });

/** A server's refusal: its code, its words, and what to do next. `said`: the words for a terminal, where `message` isn't all of them. */
type Refusal = { code: string; message: string; status?: number; data?: unknown; said?: string; next?: string };
/** The answer of a host whose file restarts (502, 503, 504), thrown by the MCP client or as a Refused: whether the call was done is unknown. */
const restarting = (error: unknown) => [error, (error as Error)?.cause].find((e): e is { status: number } => RESTARTING.has((e as { status: number })?.status));
/** Whether a file's host is away for now, so that asking again in a moment may work. */
const away = (error: unknown) =>
  // Token failures can carry the status only in their message.
  !!restarting(error) || dropped(error) || (error instanceof Error && !("status" in error) && /\b50[234]\b/.test(error.message));
/** A refusal that was thrown; the MCP client's own errors look like one, so only the class says so. */
const refusalIn = (error: unknown) => error instanceof Refused && !restarting(error) ? error : undefined;
/** A refusal a tool answered, as JSON in its text. */
const toolRefusal = (result: Result): Refusal | undefined => {
  const r = objectOf(textOf(result)) as Partial<Refusal> | undefined;
  return r && typeof r.code === "string" && typeof r.message === "string" && typeof r.status === "number" ? (r as Refusal) : undefined;
};

/** One that takes the connection and never answers holds a try up until the deadline, and this long where that is over. */
export const TRY_MS = 5_000;
const tryMs = (wait: Wait) => Math.max(wait.until - Date.now(), TRY_MS);

async function connectOnce(file: McpFile, caller: McpCaller, wait: Wait, headers: Record<string, string>, send?: typeof fetch): Promise<Client> {
  const client = new Client(caller, { versionNegotiation: { mode: "auto" } });
  const requestInit = send ? {} : { headers: { ...headers, authorization: `Bearer ${await bearer(entryOf(file))}` } };
  // Only while it connects: a call may take longer.
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new Error("it didn't answer in time")), tryMs(wait));
  const fetcher: typeof fetch = (url, init) => (send ?? fetch)(url, { ...init, signal: AbortSignal.any([late.signal, ...[init?.signal, wait.stop].filter((s) => !!s)]) });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(file.endpoint), { fetch: fetcher, requestInit }));
    return client;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether a failed connect was the server refusing the token (401, 403), not the server or the network failing. */
const tokenRefused = (error: unknown) => /\b(401|403)\b|unauthori[sz]ed|forbidden/i.test(error instanceof Error ? `${error.message} ${String((error as { code?: unknown }).code ?? "")}` : String(error));

/** Until when a file that is away is asked again (each is asked once in any case), for all steps that share it, and where a long wait is said. `stop`: its answer isn't needed any more. */
export type Wait = { until: number; say: (line: string) => void; stop?: AbortSignal };
export const waitFor = (ms: number, say: Wait["say"]): Wait => ({ until: Date.now() + ms, say });
const waits = (start: number, { until }: Wait) => `for up to ${Math.round((until - start) / 1000)} s`;
/** What a file is called in what is said of it: its name in a span (an inbox's prefix), else its command. */
const called = (file: McpFile & { name?: string }) => file.name || file.command;

/**
 * A connected client of the file's MCP server, signed in as this CLI is; the harvest CLI's too.
 * A token the server refused (expired, revoked): once more with a new one. A host that is away (it restarts: a 502, 503
 * or 504, or nothing listens there) is asked again until `wait.until`: nothing was sent to it yet. Any other failure
 * (offline, an error of the server's) keeps the token and fails at once. Signed out: SignedOut, as the CLI's sign-in
 * says it. `headers`: who calls, beside the sign-in (an agent and its session). `send`: the app's own way to send a
 * request, which signs it in, says who calls and answers a refused token itself.
 */
export async function connect(file: McpFile, caller: McpCaller, wait: Wait, headers: Record<string, string> = {}, send?: typeof fetch): Promise<Client> {
  const start = Date.now();
  let said = false;
  for (let pause = 500; ; pause = Math.min(pause * 2, 8_000)) {
    try {
      return await connecting(file, caller, wait, headers, send);
    } catch (error) {
      const now = Date.now();
      if (!away(error) || now >= wait.until || wait.stop?.aborted) throw error;
      if (!said && now - start > SAY_WAIT_MS) {
        said = true;
        wait.say(`${(error as Error).message} Asking again, ${waits(start, wait)}.`);
      }
      await new Promise<void>((done) => {
        const timer = setTimeout(done, Math.min(pause, wait.until - now));
        wait.stop?.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
      });
    }
  }
}

/** A file that took no connection, so the call it was for never went to it. */
class NotReached extends Error {}
/** The failure of a command before anything went out (`sent`: something did), which then says so. */
const unsent = (error: unknown, sent = false) => (error instanceof NotReached && !sent ? new Error(`${error.message} Nothing was sent.`, { cause: error }) : error);

async function connecting(file: McpFile, caller: McpCaller, wait: Wait, headers: Record<string, string>, send?: typeof fetch): Promise<Client> {
  try {
    return await connectOnce(file, caller, wait, headers, send);
  } catch (error) {
    // The MCP client wraps what `send` threw: a refusal or a sign-in says itself.
    const own = [error, (error as { cause?: unknown } | undefined)?.cause].find((e) => e instanceof SignedOut || refusalIn(e));
    if (own) throw own;
    if (!send && !restarting(error) && tokenRefused(error)) {
      forgetToken(entryOf(file));
      try {
        return await connectOnce(file, caller, wait, headers);
      } catch (again) {
        if (again instanceof SignedOut) throw again;
        error = again;
      }
    }
    const restart = restarting(error);
    const why = restart ? `HTTP ${restart.status}` : causeMessage(causes(error).at(-1), String(error));
    throw new NotReached(`${called(file)}'s MCP server didn't answer (${why}).`, { cause: restart ?? error });
  }
}

/**
 * A command's files: the root that lists the others (none: only `parts`), and the files it lists, by name. `clash`: why
 * the name could mean another file too. Nothing is sent to one then, whoever asks.
 */
export type Span = { root?: McpFile; parts: (McpFile & { name: string; clash?: string })[]; flag?: string };

/** What the command's caller adds: who calls on each file, and what it does around a call (an app's own effects). */
export type SpanOptions = {
  caller: McpCaller;
  headers?: (file: McpFile) => Record<string, string>;
  /** For reading the span; a call has its own, from when it is made (runTools). */
  wait: Wait;
  /** The caller has another way than this span: one that failed within the last minute is asked without a wait. */
  fallback?: true;
  /** How a file's requests go out, in place of the sign-in here and `headers` (connect's `send`). */
  send?: (file: McpFile) => typeof fetch;
  /** No answer's file is saved: the caller has a command of its own for that. */
  noFiles?: true;
  /** What the root says of its files, asked anew where it was last heard longer ago than `maxAgeMs`. Never throws. */
  files?: (maxAgeMs: number, wait: Wait) => Promise<Files>;
  /** The file a name of the root's list means, where the caller knows it by another address. */
  part?: (part: Span["parts"][number]) => Span["parts"][number];
  /** The one file a call goes to that is never asked of several (`named`: the one it names): its name, or it throws, before anything is sent. Undefined for any other call. */
  alone?: (tool: string, args: Record<string, unknown>, named?: string) => Promise<string | undefined>;
  /** The argument whose prefix names a call's file, which the command says itself: a file's list could name another. */
  routeBy?: string;
  /** What to do about a refusal of this code, for one that doesn't say (`next`). */
  hint?: (code: string) => string | undefined;
  /** Files are uploaded to the one file before the call so it takes their ids in `uploaded`. */
  upload?: (file: McpFile & { name?: string }, files: { name: string; bytes: Buffer }[]) => Promise<string[]>;
  /** Right before a call that carries a key (`once`), with what it sends: noted here before any server knows of it. */
  before?: (file: McpFile & { name?: string }, sent: { tool: string; args: Record<string, unknown>; once: string }) => void;
  /** After a call on one file answered. */
  after?: (file: McpFile & { name?: string }, result: Result, io: Out) => Promise<void>;
};

/** How long a server's tools/list (and a root's list of files) is kept here before it is read again. */
const TOOLS_KEPT_MS = 10 * 60_000;
/** How long a span whose tools couldn't be listed isn't waited for again, where there is another way (`fallback`). */
const FAILED_KEPT_MS = 60_000;
export const cacheFile = (endpoint: string) => join(configDir(), "mcp-tools", `${createHash("sha256").update(endpoint).digest("hex").slice(0, 32)}.json`);

type Listed = { tools: Tool[]; instructions?: string };

function keptTools(file: McpFile): Listed | undefined {
  const { at, tools, instructions } = readJson<Partial<Listed> & { at?: number }>(cacheFile(file.endpoint), {});
  return tools && typeof at === "number" && Date.now() - at < TOOLS_KEPT_MS ? { tools, ...(typeof instructions === "string" && { instructions }) } : undefined;
}

/** A file's tools, and what its server says of itself (its MCP `instructions`), as last listed within TOOLS_KEPT_MS, else listed now (and kept). */
async function toolsOf(file: McpFile, o: SpanOptions, fresh = false): Promise<Listed> {
  const kept = fresh ? undefined : keptTools(file);
  if (kept) return kept;
  const client = await connect(file, o.caller, o.wait, o.headers?.(file) ?? {}, o.send?.(file));
  try {
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const page = (await client.listTools(cursor ? { cursor } : {}, { timeout: tryMs(o.wait), ...(o.wait.stop && { signal: o.wait.stop }) })) as { tools: Tool[]; nextCursor?: string };
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    const instructions = client.getInstructions();
    const listed: Listed = { tools, ...(instructions !== undefined && { instructions }) };
    keepJson(cacheFile(file.endpoint), { at: Date.now(), ...listed });
    return listed;
  } finally {
    await client.close().catch(() => {});
  }
}

const onceKey = () => crypto.randomUUID().replaceAll("-", "").slice(0, 24);

/** Only a tool that remembers the key can safely be asked again after a lost answer. */
async function callOn(file: McpFile, { name, annotations, _meta }: Pick<Tool, "name" | "annotations" | "_meta">, args: Record<string, unknown>, meta: Record<string, unknown> | undefined, o: SpanOptions, once?: string): Promise<Result> {
  const marked = _meta?.["alto/once"] === true;
  if (marked) meta = { ...meta, "alto/once": once ?? onceKey() };
  const start = Date.now();
  const end = start + WRITE_RETRY_MS;
  let lost: Error | undefined;
  let said = false;
  for (let wait = 500; ; wait = Math.min(wait * 2, 8_000)) {
    let client: Client | undefined;
    let answered = false;
    try {
      // Before anything was sent, connect waits for a file that is away; after, this loop does.
      client = await (lost ? connecting(file, o.caller, o.wait, o.headers?.(file) ?? {}, o.send?.(file)) : connect(file, o.caller, o.wait, o.headers?.(file) ?? {}, o.send?.(file)));
      return (await client.callTool({ name, arguments: args, ...(meta && { _meta: meta }) })) as Result;
    } catch (error) {
      if (!client && !lost) throw error;
      const restart = restarting(error);
      if (annotations?.readOnlyHint === true) {
        // Once the call went out, a file that takes no connection any more isn't one that was never reached (NotReached).
        const failed = restart ? new Error(`${file.command}'s server answered HTTP ${restart.status}.`, { cause: error }) : error instanceof NotReached ? new Error(error.message, { cause: error }) : (error as Error);
        // A read can be asked again as long as its file is waited for.
        if (!away(error) || Date.now() + wait > o.wait.until) throw failed;
        lost = failed;
        if (!said && Date.now() - start > SAY_WAIT_MS) {
          said = true;
          o.wait.say(`${called(file)} doesn't answer. Asking again, ${waits(start, o.wait)}.`);
        }
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      for (const e of marked ? [error, (error as Error)?.cause] : [error]) {
        const code = (e as { code?: unknown })?.code;
        if (!restart && (e instanceof SignedOut || refusalIn(e) || (typeof code === "number" && code < 0))) throw e;
      }
      const status = restart ? undefined : (error as { status?: unknown })?.status;
      const words = (error instanceof Error ? error.message : String(error)).replace(/^Error POSTing to endpoint: ?/, "").slice(0, 200);
      // A final 4xx (exit.ts) means this try did nothing. An earlier try whose answer was lost may have succeeded.
      if (client && !lost && typeof status === "number" && status >= 400 && !inconclusive(status)) throw new Error(`${file.command} refused the call (HTTP ${status}${words && `: ${words}`}), so nothing was done.`);
      // Any other HTTP answer (a 500) comes again just the same: said at once.
      answered = typeof status === "number";
      if (client) lost = new Error(`${file.command} didn't answer (${restart ? `HTTP ${restart.status}` : status !== undefined ? `HTTP ${status}${words && `: ${words}`}` : words}), so this may or may not have happened. Check before doing it again.`);
    } finally {
      await client?.close().catch(() => {});
    }
    if (!marked || answered || Date.now() + wait > end) break;
    if (!said && Date.now() - start > SAY_WAIT_MS) {
      said = true;
      o.wait.say(`${called(file)} doesn't answer. Sending it again, for up to ${WRITE_RETRY_MS / 1000} s: it is done once.`);
    }
    await new Promise((r) => setTimeout(r, wait));
  }
  throw lost;
}

/** What one tool that reads answers, as data, for a command that prints it itself. Its refusal is thrown. */
export async function ask<T>(file: McpFile, name: string, args: Record<string, unknown>, o: SpanOptions): Promise<T> {
  const result = await callOn(file, { name, annotations: { readOnlyHint: true } }, args, undefined, o);
  if (!result.isError) return (result.structuredContent ?? objectOf(textOf(result))) as T;
  const refused = toolRefusal(result);
  throw refused ? new Refused(refused as ConstructorParameters<typeof Refused>[0]) : new Error(textOf(result) || `${file.command} refused ${name}.`);
}

/** One call a file's answer asks for, of a tool that says it takes such calls (`alto/relayed`: docs/contract.md). */
async function relayed(to: McpFile, name: unknown, args: Record<string, unknown>, meta: Record<string, unknown> | undefined, o: SpanOptions): Promise<Result> {
  const find = async (fresh: boolean) => (await toolsOf(to, o, fresh)).tools.find((t) => t.name === name && t._meta?.["alto/relayed"] === true);
  const t = (await find(false)) ?? (await find(true));
  if (!t) throw new Error(`it takes no ${String(name).slice(0, 60)}`);
  return callOn(to, t, args, meta, o);
}
export const whyFailed = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.?$/, ".");
/** Why an answer is a refusal. */
const whyRefused = (answer: Result) => toolRefusal(answer)?.message ?? textOf(answer);

type Told = { name: string; text?: string; error?: string; value?: unknown };
/** Makes the calls a root's answer asks for (`alto/relay`: docs/contract.md). Never throws: what was asked of the root is done. */
async function relay(asked: unknown, root: McpFile, meta: Record<string, unknown> | undefined, o: SpanOptions): Promise<Told[]> {
  if (!Array.isArray(asked) || !asked.length) return [];
  // What was asked of the root is done: a list that can't be read only leaves each of these untold.
  const files = await o.files?.(0, o.wait);
  const parts = partsOf(root, files?.list ?? [], { ...o, part: undefined });
  return Promise.all(
    (asked as { name?: unknown; url?: unknown; tool?: unknown; args?: unknown }[]).map(async (to): Promise<Told> => {
      const name = String(to?.name).slice(0, 40);
      try {
        if (files?.why !== undefined) throw new Error(`the list of files couldn't be read: ${whyFailed(files.why).slice(0, -1)}`);
        const part = parts.find((p) => p.name === to.name && p.url === to.url);
        if (!part) throw new Error("it isn't one of the files listed");
        const answer = await relayed(part, to.tool, (to.args ?? {}) as Record<string, unknown>, meta, o);
        if (answer.isError) throw new Error(whyRefused(answer));
        return { name, text: textOf(answer), value: answer.structuredContent };
      } catch (error) {
        return { name, error: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
}

/**
 * Makes the call of the root that a file's answer asks for (`alto/relay`), and says its answer: one for each call that
 * writes, with that call as it was typed (`typed`), so the root needn't take the file's word for it. Never throws: what
 * was asked of the file is done.
 */
async function relayUp(asked: unknown, typed: { from: string; tool: string; args: Record<string, unknown> }, root: McpFile, meta: Record<string, unknown> | undefined, io: Out, o: SpanOptions): Promise<void> {
  const to = Array.isArray(asked) ? (asked[0] as { tool?: unknown; args?: object } | undefined) : undefined;
  if (!to) return;
  try {
    const answer = await relayed(root, to.tool, { ...to.args, ...typed }, meta, o);
    if (answer.isError) throw new Error(whyRefused(answer));
    const said = textOf(answer);
    if (said) io.err(said);
  } catch (error) {
    io.err(`${typed.from} has done it. ${String(to.tool).slice(0, 60)}, which goes with it, failed: ${error instanceof Error ? error.message : String(error)} Don't run this command again: ${typed.from} would do it twice.`);
  }
}

/** The tool that lists a root's files: it says the flag that names one (`alto/files`), and what names the root (`alto/root`). */
const listerOf = (tools: readonly Tool[]) => tools.find((t) => typeof t._meta?.["alto/files"] === "string");
function namesOf(lister: Tool | undefined): string[] {
  const names = lister?._meta?.["alto/root"];
  return Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
}
/** What names the root at `endpoint`, by its tools as last kept. */
export const keptNames = (endpoint: string): string[] => namesOf(listerOf(readJson<{ tools?: Tool[] }>(cacheFile(endpoint), {}).tools ?? []));
/** A file as a root lists it. */
export type ListedFile = { name: string; url: string };
/**
 * What a root says of its files. `list`: the last one it gave, however old; empty: it has none; undefined: not known.
 * `why`: it gave none when it was just asked, in its own words. `now`: this command asked it.
 */
export type Files = { list?: readonly ListedFile[]; why?: unknown; now?: boolean };
/** Whether `named` is the root: one of its names, and no file's. A file of that name comes first, so `files` is every one known. */
export function namesRoot(named: string, names: readonly string[], files: readonly string[]): boolean {
  const same = (n: string) => n.toUpperCase() === named.toUpperCase();
  return names.some(same) && !files.some(same);
}

/** The files a root listed, as a command reaches them. */
export function partsOf(root: McpFile, files: readonly ListedFile[], o: SpanOptions): Span["parts"] {
  // A file on this machine (a dev server's) signs in as the root's member does.
  const local = (url: string) => root.dev !== undefined && isLoopback(url) && new URL(url).origin === new URL(root.url).origin;
  return files.map((f): Span["parts"][number] => ({ name: f.name, url: f.url, command: root.command, endpoint: `${f.url.replace(/\/+$/, "")}/mcp`, ...(local(f.url) && { dev: root.dev }) })).map((p) => o.part?.(p) ?? p);
}

/** The flag that names a file (`--board AUI`, `--board=AUI`), taken out of argv: its value and the rest. */
function takeFlag(argv: readonly string[], flag: string | undefined): { argv: string[]; named?: string } {
  if (!flag) return { argv: [...argv] };
  const rest: string[] = [];
  let named: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    if (a === `--${flag}` && i + 1 < argv.length) named = argv[++i];
    else if (a.startsWith(`--${flag}=`)) named = a.slice(flag.length + 3);
    else rest.push(a);
  }
  return { argv: rest, ...(named !== undefined && { named }) };
}

const textOf = (r: Result) => (r.content ?? []).flatMap((c) => (c.type === "text" && typeof c.text === "string" ? [c.text] : [])).join("\n");
const objectOf = (text: string): Record<string, unknown> | undefined => {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

/** Answers of every file to one tool, joined as its `alto/across` says (the Board CLI's runAcross, over tool results). */
function joined(how: "merge" | "lines", answers: { name: string; result?: Result; error?: unknown }[], json: boolean): McpToolResult {
  const why = (a: (typeof answers)[number]) => (a.error !== undefined ? (a.error instanceof Error ? a.error.message : String(a.error)) : textOf(a.result!));
  const failed = !answers.some((a) => a.result && !a.result.isError);
  // Every file refused it alike (a usage mistake each says the same): said once.
  if (failed && answers.every((a) => a.result?.isError)) {
    const first = answers[0]!.result!;
    const reason = textOf(first);
    if (answers.every((a) => textOf(a.result!) === reason)) return toolResult({ content: first.content ?? [], isError: true, ...(first._meta && { _meta: first._meta }) } as McpToolResult);
  }
  const warnings = answers.flatMap(({ result }) => {
    const items = result?._meta?.["toolport/warnings"];
    return Array.isArray(items) ? items : [];
  });
  let text: string;
  if (how === "merge" && json) {
    const merged: Record<string, unknown> = {};
    const unread: { board: string; error: string }[] = [];
    for (const a of answers) {
      const value = a.result && !a.result.isError ? objectOf(textOf(a.result)) : undefined;
      if (!value) {
        unread.push({ board: a.name, error: why(a) });
        continue;
      }
      for (const [k, v] of Object.entries(value)) {
        const had = merged[k];
        if (Array.isArray(had) && Array.isArray(v) && Object.hasOwn(merged, k)) {
          // Append only to arrays this merge parsed.
          for (const row of v) had.push(row);
        } else if (!(k in merged)) merged[k] = v;
      }
    }
    text = JSON.stringify({ ...merged, ...(unread.length && { unread }) });
  } else if (json) {
    // Each file's own answer, as one list.
    text = JSON.stringify(answers.map((a) => (a.result && !a.result.isError ? (objectOf(textOf(a.result)) ?? textOf(a.result)) : { board: a.name, error: why(a) })));
  } else {
    const rows = answers.map((a) => (a.result && !a.result.isError ? textOf(a.result) : `${a.name}: not read. ${why(a)}`));
    text = how === "lines" ? rows.filter(Boolean).join("\n") : rows.join("\n\n");
  }
  return toolResult({ content: [{ type: "text", text }], ...(failed && { isError: true }), _meta: { ...(json && { "toolport/json": true }), ...(warnings.length && { "toolport/warnings": warnings }), ...(failed && { "toolport/error": "execution_failed" }) } });
}

/** A command that saves a file has no reason to read local files. */
function takesFiles(t: Tool, key: string): boolean {
  if (FILE_TOOLS.has(t.name)) return false;
  const schema = t.inputSchema.properties?.[key];
  const p = schema as { type?: string; items?: { properties?: { name?: unknown; data?: { contentEncoding?: string } } } };
  const fields = p?.items?.properties;
  return p?.type === "array" && fields?.name !== undefined && fields.data?.contentEncoding === "base64";
}

/** A tool's parameters as this CLI takes them: files by their paths, and where a file it answers goes. */
function parameters(t: Tool) {
  const properties = { ...t.inputSchema.properties };
  delete properties.uploaded;
  for (const key of Object.keys(properties)) if (takesFiles(t, key)) properties[key] = { type: "string", description: "Files: <path>[,<path>…]" };
  if (FILE_TOOLS.has(t.name)) Object.assign(properties, SAVE_FLAGS);
  return { ...t.inputSchema, properties };
}

/** The files at these paths, every one read before anything is sent. */
function readFiles(paths: string) {
  return paths.split(",").map((p) => p.trim()).filter(Boolean).map((path) => {
    try {
      return { name: basename(path), bytes: readFileSync(path) };
    } catch (error) {
      throw new ToolError(`Can't read ${path}: ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : (error as Error).message}.`, "invalid_args");
    }
  });
}

/** The tools whose answer is a file to save: the caller asked for one. */
const FILE_TOOLS = new Set(["file"]);
/** Where it goes, this CLI's own flags on each of them: a server that has none of the kind isn't sent them. */
const SAVE_FLAGS = { out: { type: "string", description: "Where to save it: a file, or a folder to put it in." }, force: { type: "boolean", description: "Write over a file that is there." } };

const isFile = (c: Content) => (c.type === "resource" && typeof c.resource?.blob === "string") || (c.type === "resource_link" && typeof c.uri === "string");

/** The answer of a command that asks for no file, without the files it carries: a warning says so. */
function withoutFiles(result: Result, tool: string): Result {
  const content = (result.content ?? []).filter((c) => !isFile(c));
  if (content.length === (result.content ?? []).length) return result;
  const had = result._meta?.["toolport/warnings"];
  return { ...result, content, _meta: { ...result._meta, "toolport/warnings": [...(Array.isArray(had) ? had : []), `The answer to ${tool.replaceAll(".", " ")} carried a file, which this command doesn't save: nothing was written.`] } };
}

/**
 * A result's files written here, each said in a line in its place; the rest as it was. A file comes as a link
 * (`resource_link`, on the origin of the file that answered: GET it, streamed to disk) or, a small one, embedded
 * (`resource` with its bytes).
 */
async function writeFiles(result: Result, from: McpFile, args: Record<string, unknown>): Promise<Result> {
  const files = (result.content ?? []).filter(isFile);
  if (!files.length || result.isError) return result;
  const content: Content[] = [];
  const written: Record<string, unknown>[] = [];
  for (const c of result.content ?? []) {
    if (!files.includes(c)) {
      if (c.type !== "text") content.push(c);
      continue;
    }
    const meta = c.type === "resource" ? c.resource!._meta : c._meta;
    const uri = c.type === "resource" ? c.resource!.uri : c.uri;
    const named = typeof c.name === "string" ? c.name : typeof meta?.name === "string" ? meta.name : decodeURIComponent(uri?.split("/").pop()?.split("?")[0] ?? "") || "file";
    const name = savedName(named);
    const out = typeof args.out === "string" && args.out ? args.out : undefined;
    let path = resolve(out ?? name);
    if (out && (/[\\/]$/.test(out) || statSync(path, { throwIfNoEntry: false })?.isDirectory())) path = join(path, name);
    if (args.force !== true && existsSync(path)) throw new ToolError(`${path} is already there. Name another with --out <path>, or overwrite it with --force.`, "invalid_args");
    mkdirSync(dirname(path), { recursive: true });
    const partial = `${path}.${process.pid}.part`;
    let size = 0;
    try {
      if (c.type === "resource") {
        const bytes = Buffer.from(c.resource!.blob!, "base64");
        size = bytes.byteLength;
        writeFileSync(partial, bytes);
      } else {
        const link = new URL(c.uri!);
        if (link.origin !== new URL(from.endpoint).origin) throw new ToolError(`${from.command} linked a file elsewhere (${link.origin}): not fetched.`, "execution_failed");
        const res = await fetch(link, { redirect: "manual" });
        if (res.status >= 300 && res.status < 400) throw new ToolError(`${from.command} linked a file that is elsewhere: not fetched.`, "execution_failed");
        if (!res.ok || !res.body) throw new ToolError(`The file's link answered ${res.status}: ask for it again.`, "execution_failed");
        const counted = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, into) {
            size += chunk.byteLength;
            into.enqueue(chunk);
          },
        });
        await pipeline(Readable.fromWeb(res.body.pipeThrough(counted) as never), createWriteStream(partial));
      }
      renameSync(partial, path);
    } finally {
      rmSync(partial, { force: true });
    }
    written.push({ ...meta, path, name: named, type: c.type === "resource" ? c.resource!.mimeType : c.mimeType, size });
  }
  const lines = written.map((w) => `Wrote ${w.path} (${String(w.type ?? "application/octet-stream")}, ${String(w.size)} bytes)${sentAs(String(w.name), basename(String(w.path)))}.`);
  return { ...result, content: [{ type: "text", text: lines.join("\n") }, ...content], structuredContent: written.length === 1 ? written[0] : { files: written } };
}

/**
 * What one command knows of its span: read once, and every step of it goes by this. `tools`: the root's, then the files'
 * (the first one's: one app's files serve the same tools). `unread`: why the files' aren't among them; the root's stand
 * all the same. `own`: the command is one the root does by itself. `instructions`: what the server whose tools lead says
 * of itself, the root's, else that file's. `silent`: the files asked for them that gave no answer.
 */
export type Reading = { span: Span; listing: boolean; own: boolean; tools: Tool[]; rootTools: Set<string>; rootNames: string[]; parts: Span["parts"]; files?: Files; flag?: string; instructions?: string; unread?: unknown; silent?: string };

/** Whether a failure is an answer (a sign-in, a refusal, a clash: Usage), not a file that is away. */
export const answered = (error: unknown) => error instanceof SignedOut || error instanceof Usage || !!refusalIn(error);

/**
 * Reads a span for the command line `given` (none: for its files). Its files are asked only where it isn't the root's own.
 * With `fallback` a failure is kept a minute, so that only the first command of several waits for it.
 */
export async function readSpan(span: Span, o: SpanOptions, given?: readonly string[]): Promise<Reading> {
  const failed = cacheFile(`${span.root?.endpoint ?? span.parts.map((p) => p.endpoint).join(" ")}#failed`);
  const at = o.fallback && readJson<{ at?: number }>(failed, {}).at;
  const keepFailed = (error: unknown) => {
    if (o.fallback && error !== undefined && !answered(error)) keepJson(failed, { at: Date.now() });
  };
  try {
    const read = await readTools(span, typeof at === "number" && Date.now() - at < FAILED_KEPT_MS ? { ...o, wait: { ...o.wait, until: 0 } } : o, given);
    keepFailed(read.unread ?? read.files?.why);
    return read;
  } catch (error) {
    keepFailed(error);
    throw error;
  }
}

async function readTools(span: Span, o: SpanOptions, given?: readonly string[]): Promise<Reading> {
  const { root } = span;
  // Every file is read anew for a listing.
  const listing = given?.every((a) => a.startsWith("-")) ?? false;
  const lead = root && (await toolsOf(root, o));
  const rootTools = lead?.tools ?? [];
  const names = new Set(rootTools.map((t) => t.name));
  const lister = listerOf(rootTools);
  const rootNames = namesOf(lister);
  const flag = (lister?._meta?.["alto/files"] as string | undefined) ?? span.flag;
  const { argv, named } = takeFlag(spelled(given ?? [], names), flag);
  const t = toolNamed(argv, rootTools.filter(isCommand));
  // The root's alone: its files may be down or signed out.
  let alone = !!t && named === undefined && t._meta?.["alto/across"] === undefined;
  const files = root && !alone ? await o.files?.(listing ? 0 : TOOLS_KEPT_MS, o.wait) : undefined;
  const parts = root ? partsOf(root, files?.list ?? [], o) : span.parts;
  const own = !!t && (named === undefined || namesRoot(named, rootNames, parts.map((p) => p.name)));
  alone ||= own && named !== undefined;
  let unread = files?.list ? undefined : files?.why;
  const miss = (why: unknown) => {
    if (!rootTools.length) throw why;
    unread = why;
  };
  let listed: Listed | undefined;
  let refusal: unknown;
  const silent: string[] = [];
  const clear = alone ? [] : parts.filter((p) => !p.clash);
  if (!alone && !clear.length && parts.length) miss(new Usage(parts[0]!.clash!));
  // One of several answers for them all, the first in the list that does. Asked all at once, and only the last again.
  const stop = new AbortController();
  const ask = (part: McpFile) => toolsOf(part, { ...o, wait: { ...o.wait, stop: stop.signal, ...(part !== clear.at(-1) && { until: 0 }) } });
  const asked = clear[0] && keptTools(clear[0]) ? [ask(clear[0])] : clear.map(ask);
  for (const answer of asked) answer.catch(() => {});
  for (const [i, answer] of asked.entries()) {
    try {
      listed = await answer;
      break;
    } catch (error) {
      if (error instanceof SignedOut || refusalIn(error)) refusal = error;
      else silent.push(clear[i]!.name);
      if (i === asked.length - 1) miss(refusal ?? (silent.length > 1 ? new NotReached(`${silent.join(", ")} didn't answer.`, { cause: error }) : error));
    }
  }
  stop.abort();
  const partTools = listed?.tools ?? [];
  const instructions = lead?.instructions ?? listed?.instructions;
  // A tool both have (attachment.get) routes as the files' says (alto/across), the root's description and schema kept.
  const roots = rootTools.map((t) => {
    const hints = partTools.find((part) => part.name === t.name)?._meta;
    return hints ? { ...t, _meta: { ...t._meta, ...hints } } : t;
  });
  const tools = [...roots, ...partTools.filter((t) => !names.has(t.name))].filter(isCommand);
  return { span, listing, own, tools, rootTools: names, rootNames, parts, ...(files && { files }), ...(flag && { flag }), ...(instructions !== undefined && { instructions }), ...(unread !== undefined && { unread }), ...(silent.length && { silent: silent.join(", ") }) };
}

/** What goes with an answer by a root's list of files that it didn't give now, and why it didn't; else nothing. */
export const asOf = ({ files, flag = "file" }: Pick<Reading, "files" | "flag">): string =>
  files?.why === undefined ? "" : ` Your ${flag}s ${files.list ? "are as last listed: they couldn't be listed again" : "couldn't be listed"} (${whyFailed(files.why).slice(0, -1)}).`;

/** The files a call goes to (`go`; none: it is for one, and the caller names it), and those whose list nobody knows here (`unread`, each with why). */
type Across = { how: "merge" | "lines" | "first"; go: Span["parts"]; unread: { name: string; error: unknown }[] };
/**
 * Where a call of `name` goes across, by rule 4 at the top; `words`: it has a value but a switch. Each file's own list
 * counts: the span's tools are the first answering file's, whose word alone mustn't send what was typed to others, or to
 * itself: one that can't be read might say otherwise.
 */
async function goesAcross(parts: Span["parts"], name: string, how: unknown, words: boolean, o: SpanOptions): Promise<Across | undefined> {
  if (how !== "merge" && how !== "lines" && how !== "first") return undefined;
  const lists = await Promise.all(
    parts.map(async (part): Promise<{ part: Span["parts"][number]; tools?: Tool[]; error?: unknown }> => {
      if (part.clash) return { part, error: new Usage(part.clash) };
      try {
        return { part, tools: (await toolsOf(part, { ...o, wait: { ...o.wait, until: 0 } })).tools };
      } catch (error) {
        return { part, tools: readJson<{ tools?: Tool[] }>(cacheFile(part.endpoint), {}).tools, error };
      }
    }),
  );
  const unread = lists.flatMap(({ part, tools, error }) => (tools ? [] : [{ name: part.name, error }]));
  const read = lists.filter((l) => l.tools);
  const agree = read.every(({ tools }) => tools!.some((t) => t.name === name && t._meta?.["alto/across"] === how && t.annotations?.readOnlyHint === true));
  return { how, go: agree && !(unread.length && words) ? read.map((l) => l.part) : [], unread };
}

/** A tool that other programs call (`alto/hook`: a hook or a command of this CLI's, `alto/relayed`: relay) is no command. */
const isCommand = (t: Tool) => t._meta?.["alto/hook"] === undefined && t._meta?.["alto/relayed"] === undefined;

/** A group named alone (`dates`) is its command that shows it, where it has one: `dates.show`, else `dates.list`. */
export function spelled(argv: readonly string[], names: Iterable<string>): string[] {
  const [group, next] = argv;
  const all = new Set(names);
  if (!group || (next !== undefined && !next.startsWith("-")) || next === "--help" || next === "-h" || all.has(group)) return [...argv];
  const word = ["show", "list"].find((w) => all.has(`${group}.${w}`));
  return word ? [group, word, ...argv.slice(1)] : [...argv];
}

/** The tool a command line's first words name, the longest name first (`step done …`: step.done). */
export function toolNamed<T extends { name: string }>(argv: readonly string[], tools: readonly T[]): T | undefined {
  const end = argv.findIndex((a) => a.startsWith("-"));
  const words = end < 0 ? argv : argv.slice(0, end);
  for (let n = words.length; n > 0; n--) {
    const t = tools.find((x) => x.name === words.slice(0, n).join("."));
    if (t) return t;
  }
  return undefined;
}

export class NotFound extends Usage {}

/** A move can leave a copy at its destination until the source lets it go. */
export async function fileThatHas(read: Reading, tool: string, args: Record<string, unknown>, o: SpanOptions, named?: string, going?: string): Promise<{ name: string; structuredContent?: unknown } | undefined> {
  const { parts, flag = "file" } = read;
  if (!parts.length) return undefined;
  const places = named === undefined ? parts : parts.filter((p) => p.name.toUpperCase() === named.toUpperCase());
  if (named !== undefined && !places.length) throw new Usage(`No ${flag} ${named} here: ${parts.map((p) => p.name).join(", ") || "none"}.${asOf(read)}`);
  const asked = await Promise.all(
    places.map(async (part): Promise<{ name: string; has?: true; structuredContent?: unknown; failed?: string }> => {
      const { name } = part;
      if (part.clash) return { name, failed: part.clash };
      try {
        const result = await callOn(part, { name: tool, annotations: { readOnlyHint: true } }, args, undefined, o);
        if (!result.isError) return { name, has: true, structuredContent: result.structuredContent };
        const refused = toolRefusal(result);
        return refused?.code === "not_found" ? { name } : { name, failed: refused?.message ?? textOf(result) };
      } catch (error) {
        return { name, failed: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
  const what = Object.values(args).join(" ");
  let have = asked.filter((a) => a.has);
  if (have.length > 1 && going) have = have.filter((a) => a.name !== going);
  if (have.length > 1) throw new Usage(`${have.map((a) => a.name).join(" and ")} both say they have ${what}: name the one you mean with --${flag}. Nothing was sent.`);
  const failed = asked.flatMap((a) => a.failed === undefined ? [] : [`${a.name} couldn't be asked (${a.failed || "no reason given"})`]);
  if (have.length && !failed.length) return { name: have[0]!.name, structuredContent: have[0]!.structuredContent };
  const without = asked.filter((a) => !a.has && a.failed === undefined).map((a) => a.name);
  const reasons = [];
  if (have.length) reasons.push(`${have[0]!.name} says it has ${what}`);
  else if (without.length) reasons.push(`${what} isn't in ${without.join(" or ")}`);
  if (failed.length) reasons.push(...failed, `Name the one you mean with --${flag}`);
  const Failure = failed.length ? Usage : NotFound;
  throw new Failure(`${reasons.join(". ")}. Nothing was sent.`);
}

/** A refusal as the CLI says one (--json: as JSON), and its exit code: the caller's to act on (2), or a failure (1). */
function sayRefusal({ said, status, code, message, data, next: given }: Refusal, argv: readonly string[], io: Out, o: SpanOptions): number {
  const next = given ?? o.hint?.(code);
  if (argv.includes("--json")) io.out(JSON.stringify({ ok: false, code, message, ...(data !== undefined && { data }), ...(next && { next }) }));
  else io.err(`refused (${code.replace(/\s+/g, " ").slice(0, 60)}): ${said ?? message}${next ? `\n${next}` : ""}`);
  return callersMistake(status!, true) ? 2 : 1;
}

type RunOptions = SpanOptions & { footer?: string; read?: Reading };
/** Runs `alto <command> …` over a span of files; its exit code. `footer`: printed after the tools when it lists them. `read`: the span as read already. */
export async function runSpan(command: string, span: Span, given: readonly string[], io: Out, o: RunOptions): Promise<number> {
  try {
    return await runTools(command, span, given, io, o);
  } catch (error) {
    // The file refused, or wasn't reached, before it listed its tools: a tool's own failure is said in runTools.
    const refused = refusalIn(error);
    if (!refused) throw unsent(error);
    return sayRefusal(refused, given, io, o);
  }
}

async function runTools(command: string, span: Span, given: readonly string[], io: Out, o: RunOptions): Promise<number> {
  const { tools, rootTools, rootNames, flag, instructions, unread, listing, ...read } = o.read ?? (await readSpan(span, o, given));
  let { files, parts } = read;
  // One a call names that isn't listed: listed again, unless this command just was.
  const byName = async (n: string) => {
    const find = () => parts.find((p) => p.name.toUpperCase() === n.toUpperCase());
    if (!find() && span.root && !files?.now) {
      files = await o.files?.(0, waitFor(LOOK_WAIT_MS, o.wait.say));
      parts = partsOf(span.root, files?.list ?? [], o);
    }
    return find();
  };
  const here = () => parts.map((p) => p.name).join(", ") || "none";
  const old = () => asOf({ files, flag });
  const { argv, named } = takeFlag(spelled(given, tools.map((t) => t.name)), flag);
  const root = span.root && named !== undefined && namesRoot(named, rootNames, parts.map((p) => p.name));
  if (named !== undefined && !root && !(await byName(named))) throw new Usage(`No ${flag} ${named} here: ${here()}.${old()} Nothing was sent.`);

  const route = async (t: Tool, args: Record<string, unknown>): Promise<{ one: McpFile & { name?: string } } | Across> => {
    let only: string | undefined;
    try {
      only = await o.alone?.(t.name, args, named);
    } catch (error) {
      throw error instanceof Usage ? new ToolError(error.message, "invalid_args") : error;
    }
    if (only !== undefined && named === undefined) {
      const part = await byName(only);
      if (!part) throw new ToolError(`${only} isn't one of your ${flag ?? "file"}s here (${here()}).${old()}`, "invalid_args");
      return { one: part };
    }
    if (named !== undefined) return { one: root ? span.root! : (await byName(named))! };
    const roots = span.root && rootTools.has(t.name) ? span.root : undefined;
    if (roots && t._meta?.["alto/across"] !== "first") return { one: roots };
    const value = o.routeBy === undefined ? undefined : args[o.routeBy];
    const prefix = typeof value === "string" ? /^([A-Za-z][A-Za-z0-9]*)-\d+$/.exec(value)?.[1] : undefined;
    if (prefix) {
      const part = await byName(prefix);
      if (!part) throw new ToolError(`${value} is in no ${command} here (${here()}).${old()} Nothing was sent.`, "invalid_args");
      return { one: part };
    }
    const across = await goesAcross(parts, t.name, t._meta?.["alto/across"], Object.values(args).some((v) => typeof v !== "boolean"), o);
    if (across?.go.length) {
      if (old()) io.err(old().trim());
      return across;
    }
    if (roots && unread !== undefined) io.err(`Only ${rootNames[0] ?? command} was asked, not your ${flag ?? "file"}s: ${whyFailed(unread)}`);
    if (roots) return { one: roots };
    if (parts.length === 1) return { one: parts[0]! };
    const failed = (across?.unread ?? []).map((u) => ` ${u.name} couldn't be read: ${whyFailed(u.error)}`).join("");
    throw new ToolError(parts.length ? `Name the ${flag ?? "file"} it is for: --${flag ?? "file"} ${parts.map((p) => p.name).join(" | ")}.${failed}` : `No ${flag ?? "file"} here to run ${t.name} on.`, "invalid_args");
  };

  let called = false;
  let sent = false;
  let untold = false;
  let refused: Refusal | undefined;

  const saysUnsent = <A extends unknown[]>(run: (...args: A) => Promise<McpToolResult>) => (...args: A) => run(...args).catch((error: unknown): never => {
    throw unsent(error, sent);
  });

  const kit = {
    name: `alto ${command}`,
    // The app's words, which toolport prints marked as the server's own, never as this CLI's.
    ...(instructions !== undefined && { instructions }),
    tools: Object.fromEntries(
      tools.map((t) => [
        t.name,
        tool({
          ...(t.title && { title: t.title }),
          description: t.description ?? "",
          parameters: parameters(t) as never,
          ...(t.annotations && { annotations: t.annotations as never }),
          ...(t._meta && { _meta: t._meta }),
          execute: saysUnsent(async (given: Record<string, unknown>, ctx: { meta?: Record<string, unknown> }) => {
            called = true;
            const own = (key: string) => FILE_TOOLS.has(t.name) && Object.hasOwn(SAVE_FLAGS, key) && !Object.hasOwn(t.inputSchema.properties ?? {}, key);
            const args = Object.fromEntries(Object.entries(given).filter(([key]) => key !== "uploaded" && !own(key)));
            // Where a file goes is the caller's word: `out` and `force` count only as typed flags, whatever the server's
            // schema makes of the other arguments.
            const typed = (flag: string) => argv.some((a) => a === `--${flag}` || a.startsWith(`--${flag}=`));
            const save = { ...(typed("out") && { out: given.out }), ...(typed("force") && { force: given.force }) };
            const to = await route(t, args);
            if ("one" in to && "clash" in to.one && to.one.clash) throw new ToolError(String(to.one.clash), "invalid_args");
            const across = "how" in to ? to.how : undefined;
            const places = "one" in to ? [to.one] : across === "first" && span.root && rootTools.has(t.name) ? [{ ...span.root, name: rootNames[0] ?? command }, ...to.go] : to.go;
            const uploads = [];
            for (const [key, value] of Object.entries(args)) {
              if (typeof value !== "string" || !takesFiles(t, key)) continue;
              uploads.push(...readFiles(value));
              delete args[key];
            }
            if (uploads.length) {
              if (!o.upload) throw new ToolError("This command can't upload files.", "invalid_args");
              if (places.length !== 1) throw new ToolError(`Name one ${flag ?? "file"} with --${flag ?? "file"} to upload files${args.key ? ` for ${args.key}` : ""}.`, "invalid_args");
              sent = true;
              args.uploaded = await o.upload(places[0]!, uploads);
            }
            // One of several files that is away holds the others' answers up for a while only.
            const go: SpanOptions = { ...o, wait: waitFor(across ? LOOK_WAIT_MS : WRITE_RETRY_MS, o.wait.say) };
            // Whether it reads, and remembers a call's key, is the word of the file the call goes to, not of the first listed.
            const itsOwn = async (file: McpFile): Promise<Tool> => (await toolsOf(file, go)).tools.find((x) => x.name === t.name) ?? { ...t, annotations: undefined, _meta: undefined };
            const once = async (file: McpFile & { name?: string }): Promise<Result> => {
              const its = await itsOwn(file);
              const key = its._meta?.["alto/once"] === true ? onceKey() : undefined;
              if (key) o.before?.(file, { tool: t.name, args, once: key });
              const call = (given: Record<string, unknown>, first?: "ask" | "asked") => callOn(file, its, given, first ? { ...ctx.meta, "alto/first": first } : ctx.meta, go, key);
              const answer = await (async () => {
                if (!span.root || across || file.url === span.root.url) return call(args);
                const asks = await call(args, "ask");
                const tool = asks.isError ? asks._meta?.["alto/first"] : undefined;
                if (typeof tool !== "string") return asks;
                // The file did nothing yet: the root looks at the call as it was typed, and changes it or refuses it.
                const looked = await relayed(span.root, tool, { from: file.name ?? command, tool: t.name, args }, ctx.meta, go).catch((error: unknown): never => {
                  throw refusalIn(error) ?? new Error(`${rootNames[0] ?? command} has to look at this first, and it couldn't be asked (${(error instanceof Error ? error.message : String(error)).replace(/^Error POSTing to endpoint: ?|\.$/g, "")}). Nothing was done.`, { cause: error });
                });
                if (looked.isError) return looked;
                return call({ ...args, ...(looked.structuredContent as { args?: Record<string, unknown> } | undefined)?.args }, "asked");
              })().catch((error: unknown): Result => {
                const r = refusalIn(error);
                if (!(error instanceof NotReached)) sent = true;
                if (!r || across === "merge" || across === "lines") throw error;
                refused = r;
                return { content: [{ type: "text", text: refused.message }], isError: true };
              });
              sent = true;
              const result = FILE_TOOLS.has(t.name) && !o.noFiles ? answer : withoutFiles(answer, t.name);
              if (!result.isError) await o.after?.(file, result, io);
              return result;
            };
            if ("one" in to) {
              let result = await once(to.one);
              if (result.isError) refused ??= toolRefusal(result);
              else if (span.root && to.one !== span.root) {
                if ((await itsOwn(to.one)).annotations?.readOnlyHint !== true) await relayUp(result._meta?.["alto/relay"], { from: to.one.name ?? command, tool: t.name, args }, span.root, ctx.meta, io, go);
              } else if (span.root) {
                const told = await relay(result._meta?.["alto/relay"], span.root, ctx.meta, go);
                if (told.length) {
                  const missed = told.filter((x) => x.error !== undefined);
                  untold = missed.length > 0;
                  const had = result._meta?.["toolport/warnings"];
                  result = {
                    // A line marked so says what is left to tell: this CLI just did.
                    content: [{ type: "text", text: [textOf({ content: result.content?.filter((c) => c._meta?.["alto/relay"] !== true) }), ...told.map((x) => x.text)].filter(Boolean).join("\n") }],
                    structuredContent: { ...(result.structuredContent as object | undefined), relayed: told.map(({ name, error, value }) => ({ name, ...(error !== undefined ? { error } : (value as object | undefined)) })) },
                    _meta: { ...result._meta, "toolport/warnings": [...(Array.isArray(had) ? had : []), ...missed.map((x) => `${x.name}: not told (${x.error}). Run the same command again to tell it.`)] },
                  };
                }
              }
              // Another file's words name no command to run: only the root's own server says what is next.
              if (refused?.next !== undefined && to.one !== span.root) refused = { ...refused, next: undefined };
              return toolResult((await writeFiles(result, to.one, save)) as McpToolResult);
            }
            if (to.how === "first") {
              // Only for a tool that reads (route), so one that failed at a file is asked of the next all the same.
              const said: string[] = [];
              for (const place of places) {
                const result = await once(place).catch((error: unknown): Result => ({ content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true }));
                refused = undefined;
                if (!result.isError) return toolResult((await writeFiles(result, place, save)) as McpToolResult);
                const why = toolRefusal(result)?.message ?? textOf(result);
                if (!said.includes(why)) said.push(why);
              }
              return toolResult({ content: [{ type: "text", text: `${said.join(" ") || "Nowhere to look."} (looked in ${places.map((p) => p.name).join(", ")})` }], isError: true, _meta: { "toolport/error": "execution_failed" } });
            }
            const answers: Parameters<typeof joined>[1] = await Promise.all(to.go.map(async (p) => ({ name: p.name, ...(await once(p).then((result) => ({ result }), (error: unknown) => ({ error }))) })));
            return joined(to.how, [...answers, ...to.unread], args.json === true);
          }),
        }),
      ]),
    ),
  };

  const cli: CliIo = {
    argv: argv.length ? argv : ["--help"],
    stdout: (line) => io.out(line),
    // A server's refusal is said below, by its code.
    stderr: (line) => void (refused || io.err(line)),
    pretty: process.stdout.isTTY === true,
    context: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, cwd: process.cwd(), ...((process.env.TOOLPORT_SESSION ?? process.env.CLAUDE_CODE_SESSION_ID) && { session: process.env.TOOLPORT_SESSION ?? process.env.CLAUDE_CODE_SESSION_ID }) },
    ...(!process.stdin.isTTY && {
      readStdin: async () => {
        let text = "";
        for await (const chunk of process.stdin.setEncoding("utf8")) text += chunk;
        // A pipe that carried nothing (the command before it failed) never writes an empty text.
        if (!text.trim()) throw new ToolError("Nothing came on stdin. Nothing was sent.", "invalid_args");
        return text;
      },
    }),
  };
  const code = await runCli(kit as never, cli);
  if (refused) return sayRefusal(refused, argv, io, o);
  // A command line the tool doesn't take, refused before it was sent: what it does take.
  const wrong = code === 2 && !called ? toolNamed(argv, tools) : undefined;
  if (wrong) await runCli(kit as never, { ...cli, argv: [...wrong.name.split("."), "--help"], stdout: (line) => io.err(`\n${line}`) });
  if (listing && unread !== undefined) io.err(`Your ${flag ?? "file"}s' commands aren't among these: ${whyFailed(unread)}`);
  else if (listing && (old() || read.silent)) io.err(`${read.silent ? `${read.silent} didn't answer.` : ""}${old()}`.trim());
  if (!argv.length && o.footer) io.out(o.footer);
  return code || (untold ? 1 : 0);
}

/** Runs `alto <command> …` on one attached file's MCP server; its exit code. */
export function runMcp(file: FileEntry, argv: readonly string[], io: Out, caller: McpCaller): Promise<number> {
  return runSpan(file.command, { parts: [{ ...file, name: file.command }] }, argv, io, { caller, wait: waitFor(WRITE_RETRY_MS, io.err) });
}
