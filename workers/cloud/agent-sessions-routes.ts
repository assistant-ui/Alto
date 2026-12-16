// The Agents page's calls (ShellEntry, as the signed-in person), and the same for `appos session` on the CLI's device
// login (/cli/agents/…):
//   GET    /agents                          { sessions: [view] }  the person's sessions, newest first
//   POST   /agents { name? }                a new session: { session: view }
//   GET    /agents/<id>                     { session: view }
//   POST   /agents/<id>/end                 ends it (can't be undone)
//   PATCH  /agents/<id> { name?, agentsOpen? }  renames it; "Agents can open files" (files.open), on or off
//   POST   /agents/<id>/files { app, lw, name?, alias?, role? } | { path, alias?, role? }
//                                           opens one of their files in it (path: its address, for the CLI)
//   DELETE /agents/<id>/files/<alias>       closes it (a file or a connection)
//   PATCH  /agents/<id>/files/<alias> { readOnly?, off? }   its switches: read-only tools only, tools off
//   POST   /agents/<id>/connections { connection, alias? }  opens one of their connections for agent sessions
//   GET    /agents/<id>/log[?before=|?after=]           the call log, newest first (only theirs: arguments may be private)
//   DELETE /agents/<id>/agents/<grant>      Disconnect: revokes one agent's grant
//   POST   /cli/agents/<id>/grant { device? }  the CLI only: a grant for appos-cli and its refresh token
import { randomId } from "./b64";
import { fail, json } from "./answers";
import { jsonBody, log } from "./worker";
import { formatSecret } from "./oauth";
import { parseLiveWorkerId, type Role } from "../dashboard/src/lib/live-workers/model";
import { cleanHandle } from "../dashboard/src/lib/handles";
import { cleanText } from "../dashboard/src/lib/shown-name";
import { SESSION_APP, SESSION_ID, aliasFrom, sessionPath } from "./agent-sessions";

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

/** The default name of a session: "Session, Dec 15". */
const defaultName = () => `Session, ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" })}`;

export async function agentsRoute(request: Request, path: string, user: string, cli: boolean, deps: { origin: string; exports: any }): Promise<Response> {
  const { exports, origin } = deps;
  const ws = exports.Workspace.getByName(user);
  const session = (id: string) => exports.AgentSession.getByName(id);
  if (path === "/agents") {
    if (request.method === "GET") {
      const ids: string[] = await ws.sessions();
      const views = await Promise.all(ids.map((id) => session(id).view(user).catch(() => undefined)));
      // Ended over 30 days ago: no longer listed.
      const cutoff = Date.now() - 30 * 86400_000;
      for (const [i, v] of views.entries()) if (v === null || (v?.ended !== undefined && v.ended < cutoff)) await ws.forgetSession(ids[i]!);
      return json({ sessions: views.filter((v) => v && !(v.ended !== undefined && v.ended < cutoff)) });
    }
    if (request.method === "POST") {
      const body = (await jsonBody(request)) as { name?: unknown } | null;
      const name = cleanText(body?.name, 80) ?? defaultName();
      const id = `as_${randomId(16)}`;
      await ws.noteSession(id);
      await session(id).create({ id, owner: user, name, origin, url: `${origin}${sessionPath(id)}` });
      return json({ session: await session(id).view(user) }, 201);
    }
    return fail("method", "GET or POST.", 405);
  }
  const m = /^\/agents\/([^/]+)(\/.*)?$/.exec(path);
  if (!m || !SESSION_ID.test(m[1]!)) return fail("no-session", "No such session.", 404);
  const id = m[1]!;
  const rest = m[2] ?? "";
  const stub = session(id);
  if (rest === "" && request.method === "GET") {
    const v = await stub.view(user);
    return v ? json({ session: v }) : fail("no-session", "No such session.", 404);
  }
  if (rest === "" && request.method === "PATCH") {
    const body = (await jsonBody(request)) as { name?: unknown; agentsOpen?: unknown } | null;
    const name = cleanText(body?.name, 80);
    if (!name && typeof body?.agentsOpen !== "boolean") return fail("bad-request", "Send { name } or { agentsOpen }.", 400);
    if (name && !(await stub.rename(user, name))) return fail("no-session", "No such session, or it ended.", 404);
    if (typeof body?.agentsOpen === "boolean" && !(await stub.setAgentsOpen(user, body.agentsOpen))) return fail("no-session", "No such session, or it ended.", 404);
    return json({ session: await stub.view(user) });
  }
  if (rest === "/end" && request.method === "POST") return (await stub.end(user)) ? json({ ended: true }) : fail("no-session", "No such session, or it ended.", 404);
  if (rest === "/grant" && request.method === "POST") {
    if (!cli) return fail("cli-only", "Connect an agent with its own sign-in.", 403);
    const body = (await jsonBody(request)) as { device?: unknown } | null;
    const made: { grant: string; refresh: string } | null = await stub.cliGrant(user, cleanText(body?.device, 80));
    if (!made) return fail("no-session", "No such session, or it ended.", 404);
    log("session-cli-grant", {});
    return json({ refresh_token: formatSecret({ kind: "rt", app: SESSION_APP, id, grant: made.grant, secret: made.refresh }), url: `${origin}${sessionPath(id)}` });
  }
  if (rest === "/files" && request.method === "POST") {
    const body = (await jsonBody(request)) as FileAsk | null;
    const input = await fileToOpen(body ?? {}, user, origin, exports);
    if (!input) return fail("not-found", "Nothing there, or it isn't shared with you.", 404);
    const r: { file: unknown } | { error: string; message: string; status: number } = await stub.openFile(user, input);
    if ("error" in r) return fail(r.error, r.message, r.status);
    return json({ session: await stub.view(user) });
  }
  if (rest === "/connections" && request.method === "POST") {
    const body = (await jsonBody(request)) as { connection?: unknown; alias?: unknown } | null;
    if (typeof body?.connection !== "string") return fail("bad-request", "Send { connection, alias? }.", 400);
    const r: { file: unknown } | { error: string; message: string; status: number } = await stub.openConnection(user, { connection: body.connection, ...(typeof body.alias === "string" && body.alias ? { alias: body.alias } : {}) });
    if ("error" in r) return fail(r.error, r.message, r.status);
    return json({ session: await stub.view(user) });
  }
  if (rest === "/log" && request.method === "GET") {
    const q = new URL(request.url).searchParams;
    const before = Number(q.get("before")) || undefined;
    const after = q.has("after") && Number.isSafeInteger(Number(q.get("after"))) ? Number(q.get("after")) : undefined;
    const rows = await stub.log(user, before, after);
    return rows ? json({ calls: rows }) : fail("no-session", "No such session.", 404);
  }
  const file = /^\/files\/([^/]+)$/.exec(rest);
  if (file && request.method === "PATCH") {
    const body = (await jsonBody(request)) as { readOnly?: unknown; off?: unknown } | null;
    return (await stub.setSwitches(user, decodeURIComponent(file[1]!), body ?? {})) ? json({ session: await stub.view(user) }) : fail("not-open", "Nothing is open under that alias.", 404);
  }
  if (file && request.method === "DELETE") return (await stub.closeFile(user, decodeURIComponent(file[1]!))) ? json({ session: await stub.view(user) }) : fail("not-open", "No file is open under that alias.", 404);
  const agent = /^\/agents\/([^/]+)$/.exec(rest);
  if (agent && request.method === "DELETE") return (await stub.disconnect(user, agent[1]!)) ? json({ session: await stub.view(user) }) : fail("no-agent", "No such agent.", 404);
  return fail("not-found", "No such call.", 404);
}

/** The file at an address (/<handle>/<folders>/<name>, or the full URL), as the Drive names it. */
/** What to open in a session: a file by its app and LiveWorker, or by its address (path); the rest is optional. */
export interface FileAsk {
  app?: unknown;
  lw?: unknown;
  path?: unknown;
  name?: unknown;
  alias?: unknown;
  role?: unknown;
}

/**
 * The file `user` asks to open, as AgentSession.openFile takes it: only one they may open, at most at their own role
 * on it (the page's open and an agent's files.open alike). Undefined: nothing there, or not theirs to open.
 */
export async function fileToOpen(ask: FileAsk, user: string, origin: string, exports: any): Promise<{ alias: string; app: string; lw: string; name: string; role: Role; aud: string } | undefined> {
  let app: string | undefined;
  let lw: string | undefined;
  let name = cleanText(ask.name, 120);
  if (typeof ask.path === "string") {
    const found = await fileAtPath(ask.path, exports);
    if (found) {
      app = found.app;
      lw = found.lw;
      name ??= found.name;
    }
  } else if (typeof ask.app === "string" && typeof ask.lw === "string") {
    app = ask.app;
    lw = ask.lw;
  }
  const ref = lw ? parseLiveWorkerId(lw) : undefined;
  if (!app || !lw || !ref || ref.host !== "cloud") return undefined;
  const mine: Role | null = await exports.AppStore.getByName(app).roleOf(ref.name, ref.key, user);
  if (!mine) return undefined;
  const asked = ask.role === "viewer" || ask.role === "editor" || ask.role === "owner" ? (ask.role as Role) : mine;
  const role = RANK[asked] <= RANK[mine] ? asked : mine;
  const alias = typeof ask.alias === "string" && ask.alias ? ask.alias : aliasFrom(name ?? ref.name);
  return { alias, app, lw, name: name ?? ref.name, role, aud: `${origin}/api/cloud/cli/app/${encodeURIComponent(app)}/actor/${lw}/mcp` };
}

async function fileAtPath(raw: string, exports: any): Promise<{ app: string; lw: string; name: string } | undefined> {
  let p = raw;
  try {
    if (/^https?:\/\//.test(raw)) p = new URL(raw).pathname;
  } catch {
    return undefined;
  }
  let segments: string[];
  try {
    segments = p.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    return undefined;
  }
  if (segments.length < 2 || segments.length > 66) return undefined;
  let handle: string;
  try {
    handle = cleanHandle(segments[0]);
  } catch {
    return undefined;
  }
  const owner: string | null = await exports.Directory.getByName("all").userOf(handle);
  if (!owner) return undefined;
  const hit: { app: string; id: string } | null = await exports.Drive.getByName(owner).resolve(segments.slice(1));
  return hit ? { app: hit.app, lw: hit.id, name: segments.at(-1)! } : undefined;
}
