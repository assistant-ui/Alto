/**
 * `alto session …`: Alto agent sessions (Alto's Agents; workers/cloud/agents/sessions/agent-session.ts), on the CLI's own sign-in
 * (`alto login <host>`): the device login's access token as the bearer at `/api/cloud/cli/agents`.
 *
 *   alto session ls [--json]                          your sessions
 *   alto session new [name] [--json]                  a new one, and its URL
 *   alto session open <id> <address> [--as <alias>] [--view]
 *                                                      opens one of your files in it (its address in Alto)
 *   alto session close <id> <alias>                   closes it
 *   alto session end <id>                             ends the session (its agent disconnected, every file closed);
 *                                                      in Alto it is in Trash for 30 days, where its person can put it back
 *   alto session connect <url|id>                     connects this machine's agent: a grant on the session for this
 *                                                      CLI, kept here (its refresh token rotates on every use)
 *   alto session events [<id>]                       what there is to hear of the files open in it, and what it hears
 *   alto session subscribe [<id>] <alias>.<event>     it hears that event of an open file from now on
 *   alto session unsubscribe [<id>] <alias>.<event>   it no longer does
 *                                                      These three go as this machine's agent, which connect made. Without
 *                                                      an id: the one session this machine is connected to
 *   alto session headers <id>                         an access token for it, as the JSON headers harness-launcher's
 *                                                      headersCommand reads: {"Authorization":"Bearer …"}
 *   alto session login|logout --host <host>           this machine's sign-in for sessions on a personal host
 *
 * A session on one of your Agentbase hosts is started, changed and ended from Alto's Agents page in a browser. Here
 * `ls` reads it and `connect` takes its place while that is free (workers/cloud/agents/sessions/routes.ts).
 *
 * All take `--host <host>` (the Alto site by default). Nothing here prints a refresh token; `headers` prints the
 * access token, which lasts an hour and reaches that session alone.
 *
 * A personal host that runs agent sessions (its sign-in metadata says `alto_agent_sessions`, like nomOS): the same
 * calls at `/alto-host/v1/cli/agents`, on this machine's sign-in there for sessions (`alto session login --host
 * <host>`, the device grant with the sessions scope, approved in person on the host). Its grant answers its own
 * `token_endpoint`, and is kept here per host and session. The person opens its
 * connections and that host's files on its page in Alto, never from here.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { Usage, flag, has, parseArgs, refuseEmptyFlags } from "./args.ts";
import { SignedOut, approval, deviceHeaders, knownHosts, unstoppable } from "./auth.ts";
import { sameHost } from "./boards.ts";
import { configDir, readJson, writeJson } from "./config.ts";
import { defaultCredentialsFile } from "aui-auth/cli";
import { Refused, answerOf, endPersonalSignIn, hostOrigin, personalSignIn, type Out } from "./host.ts";
import { shellWord } from "./shell.ts";
import { signedInSite } from "./site.ts";
import { fetch } from "./fetch.ts";

const ROUTE = "/api/cloud/cli/agents";
/** On a personal host that runs agent sessions. */
const HOST_ROUTE = "/alto-host/v1/cli/agents";
/** The host action a sign-in for sessions asks for (the kit's AGENT_SCOPES). */
const SESSIONS_SCOPE = "sessions:use";
const ID = /^as_[A-Za-z0-9_-]{22}$/;

/** `tokenEndpoint`: where the grant refreshes (a personal host's, from its answer); none: the cloud's /oauth/token. */
type Grant = { url: string; refresh: string; tokenEndpoint?: string; access?: string; expiresAt?: number };
const grantsFile = () => join(configDir(), "agent-sessions.json");
const grants = () => readJson<Record<string, Grant>>(grantsFile(), {});

/** Where `alto session` talks: the Alto site (`personal` false), or a personal host that runs agent sessions. */
type Place = { host: string; personal: boolean };

/** Whether `host` is a personal host that runs agent sessions: its sign-in metadata says so. */
async function placeOf(host: string): Promise<Place> {
  try {
    const res = await fetch(`${host}/.well-known/oauth-authorization-server`, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    const doc = res.ok ? ((await res.json().catch(() => null)) as { alto_agent_sessions?: unknown } | null) : null;
    return { host, personal: doc?.alto_agent_sessions === true };
  } catch {
    return { host, personal: false };
  }
}

/** This machine's sign-in on a personal host for its agent sessions: its own, beside the host's other sign-ins. */
const sessionsLogin = (host: string, notice?: (line: string) => void) => personalSignIn(host, SESSIONS_SIGN_IN, sessionsFile(host), notice);
const SESSIONS_SIGN_IN = `openid profile offline_access ${SESSIONS_SCOPE}`;
const sessionsFile = (host: string) => defaultCredentialsFile(host, `${host} sessions`);

async function call(place: Place, path: string, method = "GET", body?: unknown, answerMs?: number): Promise<any> {
  const { host } = place;
  const to = `${host}${place.personal ? HOST_ROUTE : ROUTE}${path}`;
  let auth: Record<string, string>;
  if (place.personal) {
    const headers = await (await sessionsLogin(host)).headers(method, to);
    if (!headers) throw new SignedOut(host, `Not signed in to ${host} for agent sessions. Run: alto session login --host ${shellWord(host)}`);
    auth = headers;
  } else auth = await deviceHeaders(host, method, to);
  const res = await fetch(to, {
    method,
    headers: { ...auth, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, answerMs);
  if (place.personal && res.status === 401) throw new SignedOut(host, `${host} no longer takes this machine's sign-in for sessions. Run: alto session login --host ${shellWord(host)}`);
  if (place.personal && res.status === 403) {
    const answer = (await res.clone().json().catch(() => null)) as { error?: unknown } | null;
    if (answer?.error === "scope") throw new SignedOut(host, `This machine's sign-in on ${host} may not use agent sessions. Run: alto session login --host ${shellWord(host)}`);
  }
  return answerOf(host, res);
}

/** Opening a file waits for its tools, which the session gives two minutes. */
const OPEN_MS = 130_000;

/** A grant's key here: the session's id in the cloud (as before), the host's origin and the id on a personal host. */
const grantKey = (place: Place, id: string) => (place.personal ? `${place.host} ${id}` : id);

/** A session's id from its id or its URL. */
function idOf(raw: string | undefined): string {
  const id = raw && (ID.test(raw) ? raw : /\/agents\/(as_[A-Za-z0-9_-]{22})\/mcp$/.exec(raw)?.[1]);
  if (!id) throw new Usage("Name the session by its id (as_…) or its URL (…/agents/as_…/mcp).");
  return id;
}

type View = { id: string; name: string; url: string; at: number; ended?: number; files: { alias: string; name: string; role: string; tools: string[]; events: string[] }[]; agents: { name: string; connected: boolean }[] };
/** One Alto couldn't read just now, as it was last read: nothing of its agents. */
type Unread = Omit<View, "agents" | "files"> & { unread: true; files: { alias: string; name: string; role: string }[] };
const UNREAD = "can't be read right now";
const line = (s: View | Unread) => `${s.id}  ${s.name}${s.ended ? " (ended)" : ""}  ${s.files.length} files  ${"unread" in s ? UNREAD : `${s.agents.filter((a) => a.connected).length}/${s.agents.length} agents connected`}\n    ${s.url}`;

/**
 * How long a refresh may hold the grants' lock before it counts as left behind: under harness-launcher's 15 s limit on
 * a headersCommand, which kills a holder without letting it remove the lock.
 */
const LOCK_STALE_MS = 10_000;

/** Whether the process whose pid the lock holds is gone; false while the lock is new and has none yet. */
const holderGone = (lock: string) => {
  let pid: number;
  try {
    pid = Number(readFileSync(join(lock, "pid"), "utf8"));
  } catch {
    return false;
  }
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
};

/**
 * Runs `fn` holding `agent-sessions.json.lock` (a folder: making one is atomic, with its holder's pid in it), one
 * process at a time. A refresh token rotates on every use and Alto revokes the whole grant when a used one comes back,
 * so two processes must never refresh from the same token. A waiter takes over a lock whose holder is gone, or that is
 * older than LOCK_STALE_MS.
 */
async function withGrants<T>(fn: () => Promise<T>): Promise<T> {
  const lock = `${grantsFile()}.lock`;
  mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  for (;;) {
    try {
      mkdirSync(lock);
      writeFileSync(join(lock, "pid"), String(process.pid));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        if (holderGone(lock) || Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

const fresh = (g: Grant | undefined) => (g?.access && (g.expiresAt ?? 0) > Date.now() + 5 * 60_000 ? g.access : undefined);

/**
 * An access token for a session from the grant kept here, refreshed (and the new refresh token kept) when it is near its
 * end. The refresh reads the grant again under the lock, so a process that waited uses the token the first one got.
 */
async function accessToken(key: string, id: string): Promise<string> {
  const kept = grants()[key];
  if (!kept) throw new Usage(`This machine isn't connected to ${id}. Run: ${connectHint(key, id)}`);
  return fresh(kept) ?? withGrants(() => unstoppable(() => refresh(key, id)));
}

/** Every host something for agent sessions is kept here for: a session this machine is connected to, or a sign-in (letGo ends both). */
export const sessionHosts = (): string[] => [...new Set([...Object.values(grants()).map((g) => new URL(g.url).origin), ...knownHosts().filter((host) => existsSync(sessionsFile(host)))])];

/**
 * Signing out of `host` lets go of every session there that this machine's agent is connected to: at the host, then here.
 * Each connection is a grant of its own, which would outlive the sign-in by 30 days. One that the host didn't confirm
 * stays here too, so the next sign-out tries it again. Agents that hold a grant of their own (harness-launcher's, another
 * computer's) aren't touched. Answers whether all of them are gone. Before the sign-in ends: it reads the sessions' names.
 */
export async function letGo(host: string, io: Out): Promise<boolean> {
  const held = Object.entries(grants()).filter(([, g]) => sameHost(g.url, host));
  const signedIn = existsSync(sessionsFile(host));
  const personal = signedIn || held.some(([, g]) => g.tokenEndpoint);
  if (!held.length && !personal) return true;
  const list = held.length ? ((await call({ host, personal }, "").catch(() => undefined)) as { sessions?: { id: string; name: string }[] } | undefined)?.sessions ?? [] : [];
  // On a personal host the sign-in for sessions holds the grants: they end with it.
  const out = !signedIn || (await endPersonalSignIn(host, SESSIONS_SIGN_IN, sessionsFile(host)));
  if (!out) io.err(`${host} didn't confirm the end of this machine's sign-in for agent sessions. It is gone from this machine; end it on that host too.`);
  const gone: string[] = [];
  const stay: string[] = [];
  for (const [key, g] of held) {
    const id = idOf(g.url);
    const name = list.find((s) => s.id === id)?.name;
    ((await letGoOf(key, id)) ? gone : stay).push(name ? `${name} (${id})` : id);
  }
  if (signedIn && out) io.out(`Signed out of ${host}'s agent sessions.`);
  if (gone.length) io.out(`This machine's agent is no longer connected to ${gone.join(", ")}.`);
  if (stay.length) io.err(`${host} didn't confirm that this machine's agent is disconnected from ${stay.join(", ")}. Disconnect it in Alto's Settings, under Agents, or run alto logout ${shellWord(host)} again.`);
  return out && !stay.length;
}

/** Ends the grant at its host, and asks the host for a renewal to see that it did: a revocation is answered 200 whatever it was for. */
const letGoOf = (key: string, id: string): Promise<boolean> =>
  withGrants(() =>
    unstoppable(async () => {
      const g = grants()[key];
      if (!g) return true;
      try {
        if (!g.tokenEndpoint) {
          const body = new URLSearchParams({ token: g.refresh, token_type_hint: "refresh_token", client_id: "appos-cli" });
          const res = await fetch(`${new URL(g.url).origin}/oauth/revoke`, { method: "POST", body, signal: AbortSignal.timeout(LOCK_STALE_MS / 2) });
          if (!res.ok) return false;
        }
        await refresh(key, id, true);
        return false;
      } catch (error) {
        return error instanceof Refused && error.code === "disconnected";
      }
    }),
  );

/** The command that connects again, for a grant's key. */
const connectHint = (key: string, id: string) => (key === id ? `alto session connect ${id}` : `alto session connect ${id} --host ${shellWord(key.slice(0, key.indexOf(" ")))}`);

async function refresh(key: string, id: string, force = false): Promise<string> {
  const all = grants();
  const g = all[key];
  if (!g) throw new Usage(`This machine isn't connected to ${id}. Run: ${connectHint(key, id)}`);
  const access = fresh(g);
  if (!force && access) return access;
  const origin = new URL(g.url).origin;
  const res = await fetch(g.tokenEndpoint ?? `${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: g.refresh, client_id: "appos-cli", resource: g.url }),
    signal: AbortSignal.timeout(LOCK_STALE_MS - 2_000),
  });
  const out = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: unknown; error_description?: unknown } | null;
  if (!res.ok || !out?.access_token || !out.refresh_token) {
    if (out?.error === "invalid_grant") {
      delete all[key];
      writeJson(grantsFile(), all);
      const message = typeof out.error_description === "string" && out.error_description.includes(" took over this session on ")
        ? out.error_description : `${id} let this machine go (disconnected, ended, or signed out). Run: ${connectHint(key, id)}`;
      throw new Refused("disconnected", message, res.status);
    }
    const code = typeof out?.error === "string" ? out.error : `http-${res.status}`;
    const message = typeof out?.error_description === "string" ? out.error_description : `${origin} answered ${res.status}.`;
    throw new Refused(code, message, res.status);
  }
  all[key] = { url: g.url, refresh: out.refresh_token, ...(g.tokenEndpoint && { tokenEndpoint: g.tokenEndpoint }), access: out.access_token, expiresAt: Date.now() + (out.expires_in ?? 3600) * 1000 };
  writeJson(grantsFile(), all);
  return out.access_token;
}

/**
 * The session a command of this machine's agent is for, its place in the grants kept here, and the words after it: the
 * one named, else the only one this machine is connected to.
 */
function agentIn(words: string[], host: string | undefined): { key: string; url: string; rest: string[] } {
  const kept = grants();
  const named = ID.test(words[0] ?? "") || words[0]?.startsWith("http");
  const keys = Object.keys(kept).filter((k) => (named ? k === idOf(words[0]) || k.endsWith(` ${idOf(words[0])}`) : true) && (!host || new URL(kept[k]!.url).origin === host));
  if (keys.length === 1) return { key: keys[0]!, url: kept[keys[0]!]!.url, rest: named ? words.slice(1) : words };
  if (named) throw new Usage(keys.length ? "Two hosts have a session by this id: add --host <host>." : `This machine isn't connected to ${idOf(words[0])}. Run: alto session connect ${shellWord(words[0]!)}`);
  throw new Usage(keys.length ? `This machine is connected to ${keys.length} sessions: name one first (alto session ls).` : "This machine isn't connected to a session. Run: alto session connect <url|id>");
}

/** One of the session's own tools, as this machine's agent. */
async function agentTool(at: { key: string; url: string }, name: string, args: Record<string, unknown>): Promise<{ text: string; structured?: unknown }> {
  const id = idOf(at.url);
  const res = await fetch(at.url, {
    method: "POST",
    headers: { authorization: `Bearer ${await accessToken(at.key, id)}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  if (res.status === 401) throw new Refused("disconnected", `${id} let this machine go (disconnected or ended). Run: ${connectHint(at.key, id)}`, 401);
  const answer = (await res.json().catch(() => null)) as { result?: { content?: { text?: string }[]; structuredContent?: unknown; isError?: boolean }; error?: { message?: string } } | null;
  const text = answer?.error?.message ?? answer?.result?.content?.map((c) => c.text ?? "").join("\n");
  if (!res.ok || !answer?.result || answer.result.isError) throw new Refused("refused", text || `${new URL(at.url).origin} answered ${res.status}.`, res.status);
  return { text: text ?? "", structured: answer.result.structuredContent };
}

export const SESSION_HELP = `  alto session ls | new [name] | open <id> <address> [--as <alias>] [--view] | close <id> <alias> | end <id>
                                  Your Alto agent sessions (in Alto's Settings, under Agents): one MCP server you
                                  connect one agent to, and the files you open in it for the agent.
  alto session events             What there is to hear of the files open in this machine's agent's session, and what
                                  it hears now.
  alto session subscribe|unsubscribe <alias>.<event>
                                  Hear an event, such as canvas.added, or no longer. With more than one session, its
                                  id comes first.
  alto session connect <url|id>   Connect this machine's agent or reuse its sign-in. If another agent is there,
                                  disconnect it in Alto or make a new session. No takeover from the CLI.
  alto session headers <id>       Print its headers (harness-launcher's headersCommand).
  alto session … --host <host>    The same on a personal host that runs agent sessions (like nomOS), after
                                  alto session login --host <host> (approved there in person). You open its
                                  connections and that host's files on its page in Alto.`;

export async function sessionCommand(argv: string[], io: Out): Promise<number> {
  const [sub = "ls", ...rest] = argv;
  const args = parseArgs(rest, ["json", "view"]);
  refuseEmptyFlags(args, ["host", "as"]);
  const host = hostOrigin(flag(args, "host") ?? signedInSite());
  const json = has(args, "json");
  const pos = args._;
  // `headers` reads the grant kept here: no lookup, so harness-launcher's headersCommand stays quick.
  // Only a host named (--host, or a session's URL) may be a personal one; the Alto site is the cloud, as always.
  const named = sub === "connect" && pos[0]?.startsWith("http") ? new URL(pos[0]).origin : flag(args, "host") ? host : undefined;
  const place = sub === "headers" || !named ? undefined : await placeOf(named);
  const at = place ?? { host: named ?? host, personal: false };
  switch (sub) {
    case "login": {
      if (!at.personal) throw new Usage(`${host} runs no agent sessions of its own: on the Alto site, sign in with alto login.`);
      await (await sessionsLogin(host, io.out)).login((authorization) => {
        const { page, code } = approval(host, authorization);
        io.out(`Open ${page} and approve the code ${code} (use your agent sessions there). Waiting…`);
      });
      io.out(`Signed in to ${host}: this machine's agent can use your agent sessions there.`);
      return 0;
    }
    case "logout": {
      if (!at.personal) throw new Usage(`${host} runs no agent sessions of its own: on the Alto site, sign out with alto logout.`);
      if (!sessionHosts().includes(host)) io.out(`No sign-in for ${host}'s agent sessions is kept here.`);
      return (await letGo(host, io)) ? 0 : 1;
    }
    case "ls": {
      // `unread`: ids of those Alto can't read just now and keeps nothing of. One it keeps is listed as last read.
      const { sessions, unread = [] } = (await call(at, "")) as { sessions: (View | Unread)[]; unread?: string[] };
      const lines = [...sessions.map(line), ...unread.map((id) => `${id}  ${UNREAD}`)];
      io.out(json ? JSON.stringify({ sessions, ...(unread.length && { unread }) }) : lines.length ? lines.join("\n") : "No agent sessions. Start one: alto session new [name]");
      return 0;
    }
    case "new": {
      const { session } = (await call(at, "", "POST", pos[0] ? { name: pos.join(" ") } : { tz: Intl.DateTimeFormat().resolvedOptions().timeZone })) as { session: View };
      io.out(json ? JSON.stringify({ session }) : `${line(session)}\n${at.personal ? `Open connections in it in Alto's Settings, under Agents; connect this machine: alto session connect ${shellWord(session.id)} --host ${shellWord(host)}` : `Open files in it: alto session open ${shellWord(session.id)} <address> [--as <alias>]`}`);
      return 0;
    }
    case "open": {
      const id = idOf(pos[0]);
      if (!pos[1]) throw new Usage("Usage: alto session open <id> <address> [--as <alias>] [--view]");
      const { session } = (await call(at, `/${id}/files`, "POST", { path: pos[1], ...(flag(args, "as") ? { alias: flag(args, "as") } : {}), ...(has(args, "view") ? { role: "viewer" } : {}) }, OPEN_MS)) as { session: View };
      io.out(json ? JSON.stringify({ session }) : session.files.map((f) => `${f.alias}  ${f.name}  ${f.role}  ${f.tools.length} tools, ${f.events.length} events`).join("\n"));
      return 0;
    }
    case "close": {
      const id = idOf(pos[0]);
      if (!pos[1]) throw new Usage("Usage: alto session close <id> <alias>");
      await call(at, `/${id}/files/${encodeURIComponent(pos[1])}`, "DELETE");
      io.out(`Closed ${pos[1]}.`);
      return 0;
    }
    case "end": {
      const id = idOf(pos[0]);
      await call(at, `/${id}/end`, "POST", {});
      io.out(`Ended ${id}.`);
      return 0;
    }
    case "connect": {
      const id = idOf(pos[0]);
      const key = grantKey(at, id);
      // A cached access token can outlive a disconnect. Check the grant itself under the rotation lock.
      const connected = await withGrants(async () => {
        if (!grants()[key]) return false;
        try {
          await unstoppable(() => refresh(key, id, true));
          return true;
        } catch (e) {
          if (e instanceof Refused && e.code === "disconnected") return false;
          throw e;
        }
      });
      if (connected) {
        io.out(`This machine is already connected to ${id}.`);
        return 0;
      }
      const made = (await call(at, `/${id}/grant`, "POST", { device: `Alto CLI on ${hostname()}` })) as { refresh_token: string; url: string; token_endpoint?: string };
      // A personal host's token endpoint: only one on that host.
      const tokenEndpoint = at.personal && typeof made.token_endpoint === "string" && new URL(made.token_endpoint).origin === at.host ? made.token_endpoint : undefined;
      if (at.personal && !tokenEndpoint) throw new Refused("bad-grant", `${at.host} sent no token endpoint of its own with the grant.`);
      await withGrants(async () => {
        const all = grants();
        all[key] = { url: made.url, refresh: made.refresh_token, ...(tokenEndpoint && { tokenEndpoint }) };
        writeJson(grantsFile(), all);
      });
      io.out(`Connected this machine to ${made.url}.\nharness-launcher: "headersCommand": ${JSON.stringify(`alto session headers ${id}${at.personal ? ` --host ${shellWord(at.host)}` : ""}`)}`);
      return 0;
    }
    case "events": {
      const { structured } = await agentTool(agentIn(pos, flag(args, "host") ? host : undefined), "events.list", {});
      if (json) return io.out(JSON.stringify(structured)), 0;
      const { events } = structured as { events: { event: string; description?: string; subscribed: boolean }[] };
      // What an app says stays on its line.
      const line = (e: (typeof events)[number]) => `${e.subscribed ? "hears  " : "       "}${e.event}${e.description ? `  ${e.description.replace(/[\p{C}\s]+/gu, " ").trim()}` : ""}`;
      io.out(events.length ? events.map(line).join("\n") : "No file with events is open in this session.");
      return 0;
    }
    case "subscribe":
    case "unsubscribe": {
      const { rest, ...its } = agentIn(pos, flag(args, "host") ? host : undefined);
      if (rest.length !== 1) throw new Usage(`Usage: alto session ${sub} [<id>] <alias>.<event>`);
      const { text } = await agentTool(its, `events.${sub}`, { event: rest[0] });
      io.out(json ? JSON.stringify({ event: rest[0], subscribed: sub === "subscribe" }) : text);
      return 0;
    }
    case "headers": {
      const id = idOf(pos[0]);
      // --host a personal host: its grant, kept under the host (a cloud site's are kept under the id alone).
      const kept = grants();
      const key = flag(args, "host") && kept[`${host} ${id}`] ? `${host} ${id}` : id;
      io.out(JSON.stringify({ Authorization: `Bearer ${await accessToken(key, id)}` }));
      return 0;
    }
    default:
      throw new Usage("alto session ls | new [name] | open <id> <address> [--as <alias>] [--view] | close <id> <alias> | end <id> | connect <url|id> | events | subscribe <alias>.<event> | unsubscribe <alias>.<event> | headers <id> | login | logout   (each with --host <host>)");
  }
}
