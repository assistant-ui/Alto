import { isPlatformHeader, isProxyHeader } from "../../../packages/protocol/src/cloud-headers";
import type { InstanceTarget } from "../routing";
import type { Role } from "../../../packages/protocol/src/live-workers";
import { readJson } from "../platform/bodies";
import type { RoleName } from "../../../packages/app-bundle/src/app-roles";
import { fail } from "../answers";
import { LIMITS } from "../platform/config";
import type { Profile } from "../files/sharing/inbox";

/** What every request without the platform's sign-in gets, unless it reaches a file its owner opened to the web. */
export const signedOut = () => fail("signed-out", "Sign in to Alto to use this app's cloud.", 401);

/**
 * A JSON body, capped at LIMITS.requestBytes as it arrives (a chunked request declares no Content-Length for AppEntry to
 * refuse): null when it is not JSON, undefined over the cap.
 */
export const jsonBody = (request: Request): Promise<unknown> => readJson(request, LIMITS.requestBytes);

/** An IANA time zone, or undefined. */
export function zone(tz: unknown): string | undefined {
  if (typeof tz !== "string" || tz.length > 64) return undefined;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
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
  /** A request from the open web: no user, no token (AppEntry #atAddress). */
  open?: true;
  /**
   * The highest role the call runs with (ROLE_CAP_HEADER): a file another app shows (alto.embedFile) is a viewer's,
   * whatever the person's role; another file's call (from) runs at most at the role of the request it serves. Only
   * lowers: the app, _info and the shell all see the capped role.
   */
  cap?: Role;
  /**
   * A GET or HEAD at a signed URL (AppEntry #atAddress): no user, no token; the
   * signature the LiveWorker asked for lets it in. `exp` is its expiry (epoch seconds), when an event stream ends;
   * `grant`, the open-web grant it was signed under (its `at`), which must still be the file's.
   */
  signed?: { exp: number; grant: number };
  /**
   * An agent's file token at the file's address (AppEntry #atAddress): the grant it came from, and its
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
   * Another file of the same app calling this one's fetch() as the person whose request it serves (app-runner.ts
   * fromRefused): `file`, the calling file's LiveWorker id; `chain`, the files the request passed through before it,
   * first first; `depth`, how many such calls deep this one is (1 for a call made while serving the person's own
   * request). Only the cloud's runners make one, never a client. The file sees env.alto.caller().via "file" and .from.
   */
  from?: { file: string; chain: string[]; depth: number };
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
