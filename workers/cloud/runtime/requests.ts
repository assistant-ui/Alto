import { ROLE_HEADER, isPlatformHeader, isProxyHeader } from "../../../packages/protocol/src/cloud-headers";
import type { Deployed } from "../apps/deployment/deploy";
import type { InstanceTarget } from "../routing";
import { parseLiveWorkerId, type Role } from "../../../packages/protocol/src/live-workers";
import { cappedStream, readJson, readRequestCapped } from "../platform/bodies";
import type { RoleName } from "../../../packages/app-bundle/src/app-roles";
import { draftFail, fail } from "../answers";
import { AGENT_REFUSED } from "../names";
import { LIMITS } from "../platform/config";
import type { Profile } from "../files/sharing/inbox";

/** What every request without the platform's sign-in gets, unless it reaches a file its owner opened to the web. */
export const signedOut = () => fail("signed-out", "Sign in to Alto to use this app's cloud.", 401);

export function agentRefused(): Response {
  const r = fail("bad-token", "This token's grant is revoked or gone.", 401);
  r.headers.set(AGENT_REFUSED, "1");
  return r;
}

/**
 * A JSON body, capped at LIMITS.requestBytes as it arrives (a chunked request declares no Content-Length for AppEntry to
 * refuse): null when it is not JSON, undefined over the cap.
 */
export const jsonBody = (request: Request): Promise<unknown> => readJson(request, LIMITS.requestBytes);

export function screenAllows(build: Deployed, { type, action, method }: NonNullable<Call["screen"]>) {
  return build.screens?.some(s => s.type === type && s.action === action && s.calls?.includes(method));
}

/** An IANA time zone, or undefined. */
export function zone(tz: unknown): string | undefined {
  if (typeof tz !== "string" || tz.length > 64) return undefined;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/**
 * A request's body as bytes for app code, capped at LIMITS.requestBytes (undefined above it, once the rest is read:
 * readRequestCapped; null without a body). Never forward the stream itself: a Worker can't read its request once it has
 * answered, so a body the app leaves unread (Statewire's 423 to a stale /frames lease) fails the runtime's pump after
 * the response ("Can't read from request stream after response has been sent."). Read in full first, nothing is left
 * to pump.
 */
export async function bodyBytes(request: Request): Promise<BodyInit | null | undefined> {
  if (request.body === null) return null;
  return await readRequestCapped(request, LIMITS.requestBytes);
}

/**
 * A body to stream into the facet, cut at `limit` by cappedStream. Returns "over" if Content-Length already
 * exceeds it. Attach the facet before sending the stream because a retry cannot send the same stream twice.
 */
export async function bodyStream(request: Request, limit: number, attach: () => Promise<unknown>): Promise<ReturnType<typeof cappedStream> | null | "over"> {
  if (Number(request.headers.get("content-length")) > limit) return "over";
  if (!request.body) return null;
  const capped = cappedStream(request.body, limit);
  await attach();
  return capped;
}

/** Send bytes or a stream to the facet. If the stream exceeded its limit, drain the rest and return "over". */
export async function fetchWithBody(body: BodyInit | ReturnType<typeof cappedStream> | null, send: (init: BodyInit | null) => Promise<Response>): Promise<Response | "over"> {
  const capped = body && typeof body === "object" && "over" in body ? body : undefined;
  const init = capped ? capped.stream : (body as BodyInit | null);
  let res: Response;
  try {
    res = appAnswer(await send(init));
  } catch (e) {
    await capped?.rest();
    if (capped?.over()) return "over";
    throw e;
  }
  if (capped?.over()) {
    await res.body?.cancel().catch(() => {});
    await capped.rest();
    return "over";
  }
  return res;
}

/** What AppEntry tells the supervisor about a request it verified. */
export interface Call {
  app: string;
  user: string;
  /** Its call may also be "_create": AppEntry's, never a client path. */
  target: InstanceTarget;
  client: { version?: string; build?: number; hash?: string };
  /** The caller's name and avatar, from their app token. */
  profile?: Profile;
  /** "cli": the token was minted for a CLI (no bundle of its own; the running build serves it). */
  via?: "cli";
  /**
   * The shell's own call (SHELL_CALL_HEADER, workers/dashboard/src/runtime/live-workers/calls.ts actorCall), never an app frame's,
   * which the shell strips of x-alto-* headers: only these change who a file is shared with or join a link.
   */
  shell?: true;
  /** When the token of a call through the shell, or a CLI's, runs out (epoch seconds); an app's own is `direct`'s, an agent's `agent`'s. */
  exp?: number;
  /** The app's own call from its origin, with its DBAT token (AppEntry): it never passed through a shell. `exp`: when that token runs out (epoch seconds). */
  direct?: { exp: number };
  /** The browser whose shell made or carried the call (DEVICE_HEADER). */
  device?: string;
  /** A request from the open web: no user, no token (atAddress). */
  open?: true;
  /**
   * The highest role the call runs with (ROLE_CAP_HEADER): a file another app shows (alto.embedFile) is a viewer's,
   * whatever the person's role; another file's call (from) runs at most at the role of the request it serves. Only
   * lowers: the app, _info and the shell all see the capped role.
   */
  cap?: Role;
  /**
   * From a page that only shows the file (a picture of it, or a file another app shows), by its token or its own word
   * (AppEntry): with `cap` "viewer". What the platform does for the caller of such a call only reads (CallerTicket.shown).
   */
  shown?: true;
  /** A method the installed screen lists, checked again if the file runs a different build. */
  screen?: { type: string; action: string; method: string };
  /**
   * A GET or HEAD at a signed URL (atAddress): no user, no token; the
   * signature the LiveWorker asked for lets it in. `exp` is its expiry (epoch seconds), when an event stream ends;
   * `grant`, the open-web grant it was signed under (its `at`), which must still be the file's.
   */
  signed?: { exp: number; grant: number };
  /**
   * An agent's file token at the file's address (atAddress): the grant it came from, and its
   * aud. `gitPush`: git's push at the repository (POST …/<name>.git/git-receive-pack), whose body may be as large as
   * the build declares for git.
   */
  agent?: { grant: string; client: string; role: Role; resource: string; exp: number; gitPush?: true };
  /**
   * The host's own call to the person's holder of an OS role (roles.ts toHolder), for `app`, the caller the host vouches for: the home file sees it as
   * env.alto.caller().serving. Never from a client.
   */
  serving?: { role: RoleName; app: string };
  /**
   * An agent session's relay to the file's MCP server (agent-session.ts): the person's own call to /mcp alone, capped at
   * the role the file was opened with; `grant`, `client` and `name`, the session's agent that made it (none: the session
   * itself, listing what the file offers). Never from a client.
   */
  session?: { id: string; role: Role; grant?: string; client?: string; name?: string };
  /**
   * The shell's reading of the files this one lists as belonging with it (sessions/protocol.ts filesBeside), before its
   * person opens it in an agent session: to /mcp alone, as an agent's call is, so the app's code reaches no other file,
   * connection or service through it. The file isn't told of any session. Never from a client.
   */
  beside?: true;
  /**
   * Another file of the same app calling this one's fetch() as the person whose request it serves
   * (fromRefused): `file`, the calling file's LiveWorker id; `chain`, the files the request passed through before it,
   * first first; `depth`, how many such calls deep this one is (1 for a call made while serving the person's own
   * request). Only the cloud's runners make one, never a client. The file sees env.alto.caller().via "file" and .from.
   */
  from?: { file: string; chain: string[]; depth: number };
}

/** The longest a request's env.alto.connections ticket lives, even while the request still runs (AppRunner #callerTicket). */
export const CALLER_TICKET_MS = 5 * 60_000;

/** What a request runs as for env.alto's calls on the person's behalf (AppRunner #callerTicket). */
export interface CallerTicket {
  user: string;
  role: Role;
  exp: number;
  /** The file whose call this request is (Call.from): its own calls to other files go one deeper. */
  from?: Call["from"];
  /** An agent made it (isAgentCall): its grant on this file, or an agent session's relay, reaches no other file. */
  agent?: true;
  /** From a page that only shows the file (Call.shown): a connection and another file are only read (GET, HEAD), and no service acts for the person. */
  shown?: true;
  /** Its env.alto.files.fetch calls: how many it made, how many run now, and who waits for one to end. */
  calls: number;
  running: number;
  waiting: (() => void)[];
}

/** What a call from a page that only shows a file (CallerTicket.shown) hears when its app's code asks the platform to change something for the person. */
export const SHOWN_ONLY = "This file is only shown to the person now, so nothing is sent or changed for them. They open the file to use it.";
/** Whether a request with `method` (GET when it names none) only reads. */
export const readsOnly = (method: unknown): boolean => method === undefined || method === null || (typeof method === "string" && ["GET", "HEAD"].includes(method.toUpperCase()));

/** One request's env.alto.files.fetch calls: in all, at once (the rest wait), and how long each waits for its answer. */
export const FILE_CALLS = 64;
export const FILE_CALLS_AT_ONCE = 6;
export const FILE_CALL_MS = 30_000;

/** Whether a path inside a file is under its MCP server's segment, /mcp, in any case or percent-encoding. */
export function isMcpPath(path: string): boolean {
  const first = path.split("/")[1] ?? "";
  try {
    return decodeURIComponent(first).toLowerCase() === "mcp";
  } catch {
    return false;
  }
}

/** The most calls deep one file's call to another of its app goes (Call.from). */
const FILE_CALL_DEPTH = 3;

/**
 * Why a call from another file of the app (Call.from) is refused, or undefined: it reaches this file's fetch() alone,
 * never the platform's calls, its MCP server or a WebSocket, and goes at most FILE_CALL_DEPTH calls deep without
 * coming back to a file it already passed through (`self`, this file's LiveWorker id).
 */
export function fromRefused(from: NonNullable<Call["from"]>, self: string, target: InstanceTarget, request: Request): Response | undefined {
  const { file, chain, depth } = from;
  if (!parseLiveWorkerId(file) || !Array.isArray(chain) || !Number.isInteger(depth) || depth < 1 || chain.length !== depth - 1 || !chain.every((f) => parseLiveWorkerId(f))) {
    return fail("bad-call", "Malformed call from a file.", 400);
  }
  if (target.call !== undefined || isMcpPath(target.path) || request.headers.get("upgrade")?.toLowerCase() === "websocket") {
    return fail("file-fetch-only", "A file's call to another file reaches only its fetch(), without a WebSocket.", 403);
  }
  if (depth > FILE_CALL_DEPTH) return fail("file-depth", `A file's calls to other files go at most ${FILE_CALL_DEPTH} deep.`, 409);
  if (file === self || chain.includes(self)) return fail("file-loop", "This call came back to a file it already passed through.", 409);
}

/**
 * Whether `call` is an agent's: its grant on the file (agent), or an agent session's relay (session), whether one of
 * the session's agents made it or the session itself did, listing what the file offers for them.
 */
export function isAgentCall(call: Pick<Call, "agent" | "session" | "beside">): boolean {
  return !!call.agent || !!call.session || !!call.beside;
}

export function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * A request's headers as app code may see them: no cookie, nothing the platform sets (x-alto-*), nothing Cloudflare adds
 * about who is calling, such as their address, and no Authorization unless `authorization` (the open web's own: a caller's credential for the app, not Alto's).
 */
export function appHeaders(from: Headers, keep: { authorization?: boolean } = {}): Headers {
  const headers = new Headers();
  for (const [k, v] of from) {
    const name = k.toLowerCase();
    if (name === "cookie" || isPlatformHeader(name) || isProxyHeader(name) || (name === "authorization" && !keep.authorization)) continue;
    headers.set(k, v);
  }
  return headers;
}

/** The answer to a write over the storage quota (sealCtx) that the app didn't catch: the platform's code. Undefined for another error. */
export function storageFull(e: unknown): Response | undefined {
  const message = e instanceof Error ? e.message : String(e);
  if (message.startsWith("guest-fast: ")) return draftFail("guest-fast", message.slice("guest-fast: ".length), 429);
  return message.startsWith("storage-full: ") ? fail("storage-full", message.slice("storage-full: ".length), 507) : undefined;
}

/**
 * The app's own answer as it leaves its facet: no x-alto-* header of its own. Those are the platform's to set (the
 * role, an agent's refusal, a reset the edge retries, the AI prompt), and the runner sets its own after this. A
 * WebSocket's 101 keeps its socket.
 */
export function appAnswer(res: Response): Response {
  if (![...res.headers.keys()].some((k) => isPlatformHeader(k))) return res;
  if (res.status !== 101) return withoutPlatformHeaders(res);
  const headers = new Headers(res.headers);
  for (const k of [...headers.keys()]) if (isPlatformHeader(k)) headers.delete(k);
  return new Response(null, { status: 101, headers, webSocket: res.webSocket });
}

/** `res` with ROLE_HEADER saying `role`, never what the app set. A WebSocket's 101 passes as it is: a page can't read it. */
export function withRole(res: Response, role: Role | null): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  out.headers.delete(ROLE_HEADER);
  if (role) out.headers.set(ROLE_HEADER, role);
  return out;
}

/**
 * An app's answer without the platform's headers (x-alto-*). Its cookies go in AppEntry's withoutCookies (cookies.ts),
 * on every answer there.
 */
export function withoutPlatformHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const k of [...out.headers.keys()]) if (isPlatformHeader(k)) out.headers.delete(k);
  return out;
}

/**
 * `search` without the parameters `names` holds (by name as URLSearchParams reads it), the rest byte for byte and in
 * order: an app that reads its raw query or checks a signature over it gets what its page sent.
 */
export function withoutParams(search: string, names: Set<string>): string {
  if (!search || search === "?") return search;
  const kept = search
    .slice(1)
    .split("&")
    .filter((pair) => {
      const raw = pair.split("=", 1)[0]!.replace(/\+/g, " ");
      let name: string;
      try {
        name = decodeURIComponent(raw);
      } catch {
        name = raw;
      }
      return !names.has(name);
    });
  return kept.length ? `?${kept.join("&")}` : "";
}
