/**
 * `appos session …`: appOS agent sessions (Agents in appOS's menu; workers/cloud/agent-session.ts), on the CLI's own sign-in
 * (`appos login <host>`): the device login's access token as the bearer at `/api/cloud/cli/agents`.
 *
 *   appos session ls [--json]                          your sessions
 *   appos session new [name] [--json]                  a new one, and its URL
 *   appos session open <id> <address> [--as <alias>] [--view]
 *                                                      opens one of your files in it (its address in appOS)
 *   appos session close <id> <alias>                   closes it
 *   appos session end <id>                             ends the session (every agent disconnected, every file closed)
 *   appos session connect <url|id>                     connects this machine's agent: a grant on the session for this
 *                                                      CLI, kept here (its refresh token rotates on every use)
 *   appos session headers <id>                         an access token for it, as the JSON headers harness-launcher's
 *                                                      headersCommand reads: {"Authorization":"Bearer …"}
 *
 * All take `--host <host>` (the appOS site by default). Nothing here prints a refresh token; `headers` prints the
 * access token, which lasts an hour and reaches that session alone.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { Usage, flag, has, parseArgs } from "./args.ts";
import { SignedOut, deviceHeaders } from "./auth.ts";
import { configDir, readJson, writeJson } from "./config.ts";
import { Refused, hostOrigin, type Out } from "./host.ts";
import { siteOf } from "./self-update.ts";

const ROUTE = "/api/cloud/cli/agents";
const ID = /^as_[A-Za-z0-9_-]{22}$/;

type Grant = { url: string; refresh: string; access?: string; expiresAt?: number };
const grantsFile = () => join(configDir(), "agent-sessions.json");
const grants = () => readJson<Record<string, Grant>>(grantsFile(), {});

async function answerOf(host: string, res: Response): Promise<any> {
  const answer = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  if (res.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: appos login ${host}`);
  if (!res.ok) {
    const code = typeof answer?.error === "string" ? answer.error : `http-${res.status}`;
    throw new Refused(code, typeof answer?.message === "string" ? answer.message : `${host} answered ${res.status} (${code}).`);
  }
  return answer;
}

async function call(host: string, path: string, method = "GET", body?: unknown): Promise<any> {
  const to = `${host}${ROUTE}${path}`;
  const res = await fetch(to, {
    method,
    headers: { ...(await deviceHeaders(host, method, to)), accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return answerOf(host, res);
}

/** A session's id from its id or its URL. */
function idOf(raw: string | undefined): string {
  const id = raw && (ID.test(raw) ? raw : /\/agents\/(as_[A-Za-z0-9_-]{22})\/mcp$/.exec(raw)?.[1]);
  if (!id) throw new Usage("Name the session by its id (as_…) or its URL (…/agents/as_…/mcp).");
  return id;
}

type View = { id: string; name: string; url: string; at: number; ended?: number; files: { alias: string; name: string; role: string; tools: string[]; events: string[] }[]; agents: { name: string; connected: boolean }[] };
const line = (s: View) => `${s.id}  ${s.name}${s.ended ? " (ended)" : ""}  ${s.files.length} files  ${s.agents.filter((a) => a.connected).length}/${s.agents.length} agents connected\n    ${s.url}`;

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
 * process at a time. A refresh token rotates on every use and appOS revokes the whole grant when a used one comes back,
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
async function accessToken(id: string): Promise<string> {
  const kept = grants()[id];
  if (!kept) throw new Usage(`This machine isn't connected to ${id}. Run: appos session connect ${id}`);
  return fresh(kept) ?? withGrants(() => refresh(id));
}

async function refresh(id: string): Promise<string> {
  const all = grants();
  const g = all[id];
  if (!g) throw new Usage(`This machine isn't connected to ${id}. Run: appos session connect ${id}`);
  const access = fresh(g);
  if (access) return access;
  const origin = new URL(g.url).origin;
  const res = await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: g.refresh, client_id: "appos-cli", resource: g.url }),
    signal: AbortSignal.timeout(LOCK_STALE_MS - 2_000),
  });
  const out = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
  if (!res.ok || !out?.access_token || !out.refresh_token) {
    if (out?.error === "invalid_grant") {
      delete all[id];
      writeJson(grantsFile(), all);
      throw new Refused("disconnected", `${id} let this machine go (disconnected, ended, or signed out). Run: appos session connect ${id}`);
    }
    throw new Refused(out?.error ?? `http-${res.status}`, out?.error_description ?? `${origin} answered ${res.status}.`);
  }
  all[id] = { url: g.url, refresh: out.refresh_token, access: out.access_token, expiresAt: Date.now() + (out.expires_in ?? 3600) * 1000 };
  writeJson(grantsFile(), all);
  return out.access_token;
}

export async function sessionCommand(argv: string[], io: Out): Promise<number> {
  const [sub = "ls", ...rest] = argv;
  const args = parseArgs(rest, ["json", "view"]);
  const host = hostOrigin(flag(args, "host") ?? siteOf());
  const json = has(args, "json");
  const pos = args._;
  switch (sub) {
    case "ls": {
      const { sessions } = (await call(host, "")) as { sessions: View[] };
      io.out(json ? JSON.stringify({ sessions }) : sessions.length ? sessions.map(line).join("\n") : "No agent sessions. Start one: appos session new [name]");
      return 0;
    }
    case "new": {
      const { session } = (await call(host, "", "POST", pos[0] ? { name: pos.join(" ") } : {})) as { session: View };
      io.out(json ? JSON.stringify({ session }) : `${line(session)}\nOpen files in it: appos session open ${session.id} <address> [--as <alias>]`);
      return 0;
    }
    case "open": {
      const id = idOf(pos[0]);
      if (!pos[1]) throw new Usage("Usage: appos session open <id> <address> [--as <alias>] [--view]");
      const { session } = (await call(host, `/${id}/files`, "POST", { path: pos[1], ...(flag(args, "as") ? { alias: flag(args, "as") } : {}), ...(has(args, "view") ? { role: "viewer" } : {}) })) as { session: View };
      io.out(json ? JSON.stringify({ session }) : session.files.map((f) => `${f.alias}  ${f.name}  ${f.role}  ${f.tools.length} tools, ${f.events.length} events`).join("\n"));
      return 0;
    }
    case "close": {
      const id = idOf(pos[0]);
      if (!pos[1]) throw new Usage("Usage: appos session close <id> <alias>");
      await call(host, `/${id}/files/${encodeURIComponent(pos[1])}`, "DELETE");
      io.out(`Closed ${pos[1]}.`);
      return 0;
    }
    case "end": {
      const id = idOf(pos[0]);
      await call(host, `/${id}/end`, "POST", {});
      io.out(`Ended ${id}.`);
      return 0;
    }
    case "connect": {
      const id = idOf(pos[0]);
      const at = pos[0]!.startsWith("http") ? new URL(pos[0]!).origin : host;
      const made = (await call(at, `/${id}/grant`, "POST", { device: `appos CLI on ${hostname()}` })) as { refresh_token: string; url: string };
      await withGrants(async () => {
        const all = grants();
        all[id] = { url: made.url, refresh: made.refresh_token };
        writeJson(grantsFile(), all);
      });
      io.out(`Connected this machine to ${made.url}.\nharness-launcher: "headersCommand": "appos session headers ${id}"`);
      return 0;
    }
    case "headers": {
      const id = idOf(pos[0]);
      io.out(JSON.stringify({ Authorization: `Bearer ${await accessToken(id)}` }));
      return 0;
    }
    default:
      throw new Usage("appos session ls | new [name] | open <id> <address> [--as <alias>] [--view] | close <id> <alias> | end <id> | connect <url|id> | headers <id>");
  }
}
