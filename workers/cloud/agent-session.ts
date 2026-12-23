// AgentSession: one agent session in Alto Cloud, one Durable Object per session id. The session itself is SessionCore
// (session-core.ts), which a host runs from the host kit too; this object is Cloud's place for it (SessionPlace):
//   - storage: the object's own KV and SQLite, and its alarm;
//   - connections: the person's custom connections bound to their account for sessions (connections-account.ts, app
//     SESSION_APP), through that account's egress (public https hosts only);
//   - files: the person's Alto files, reached through their app runners as the owner's own call (Call.session), and
//     their Drive for files.list's available files;
//   - the Cloud log.
// Its agents' sign-ins and refreshes are the token endpoint's (oauth-routes.ts runnerOf names this object for a
// session's grants), and its MCP server is AppEntry's to reach, only with a token it checked (x-alto-session-call).
import { appRunner, keptDid } from "./did-alias";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import type { AgentView } from "./agents";
import type { ClientKind, Via } from "./oauth";
import { toRunner } from "./runner-reset";
import { ROOT } from "./drive";
import { addressPath } from "../dashboard/src/lib/address";
import { parseLiveWorkerId, type Role } from "../dashboard/src/lib/live-workers/model";
import { log, type Call, type Env } from "./worker";
import { fileToOpen } from "./agent-sessions-routes";
import { SESSION_APP, sessionIdIn } from "./agent-sessions";
import { SessionCore, UpstreamError, type OpenFile, type SessionCaller, type SessionPlace } from "./session-core";

export type { CallRow, OpenFile } from "./session-core";

/** What a custom connection a session uses is bound to (connections-account.ts): the person's account, for their sessions. */
const SESSION_CALLER = { app: SESSION_APP, declared: { custom: true as const } };

export class AgentSession extends DurableObject<Env> {
  #core: SessionCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const exports = ctx.exports;
    const place: SessionPlace = {
      kv: ctx.storage.kv,
      sql: ctx.storage.sql,
      alarm: { get: () => ctx.storage.getAlarm(), set: (at) => ctx.storage.setAlarm(at) },
      log,
      connections: {
        list: (owner) => exports.GithubAccount.getByName(owner).list(SESSION_CALLER, "custom"),
        call: (owner, connection, request) => exports.GithubAccount.getByName(owner).call(SESSION_CALLER, connection, request),
      },
      files: {
        upstream: (f, message, session, signal) => upstream(exports, f, message, session, signal),
        available: (owner, max) => available(exports, owner, max),
        toOpen: (path, role, owner, origin) => fileToOpen({ path, role }, owner, origin, exports),
        ended: (f, session) => ended(exports, f, session.id),
      },
    };
    this.#core = new SessionCore(place);
  }

  // --- The owner's calls (ShellEntry)

  create(input: { id: string; owner: string; name: string; origin: string; url: string; agentsOpen?: boolean; startedBy?: { app: string; lw: string } }) {
    return this.#core.create(input);
  }
  view(user: string) {
    return this.#core.view(user);
  }
  openFile(user: string, input: { alias: string; suggested?: boolean; app: string; lw: string; name: string; role: Role; viewing?: true; aud: string }, handle?: string) {
    return this.#core.openFile(user, input, handle);
  }
  openConnection(user: string, input: { alias?: string; connection: string }) {
    return this.#core.openConnection(user, input);
  }
  closeFile(user: string, alias: string) {
    return this.#core.closeFile(user, alias);
  }
  setSwitches(user: string, alias: string, input: { readOnly?: unknown; off?: unknown; refresh?: unknown }) {
    return this.#core.setSwitches(user, alias, input);
  }
  rename(user: string, name: string) {
    return this.#core.rename(user, name);
  }
  setAgentsOpen(user: string, on: boolean) {
    return this.#core.setAgentsOpen(user, on);
  }
  setPinned(user: string, on: boolean) {
    return this.#core.setPinned(user, on);
  }
  log(user: string, before?: number, after?: number) {
    return this.#core.log(user, before, after);
  }
  disconnect(user: string, grant: string) {
    return this.#core.disconnect(user, grant);
  }
  end(user: string) {
    return this.#core.end(user);
  }
  /** Deletes an ended session of `user`'s: everything it kept (its lane, grants and call log) and its alarm. */
  async forget(user: string): Promise<boolean> {
    if (this.#core.view(user)?.ended === undefined) return false;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    return true;
  }
  cliGrant(user: string, device: string | undefined) {
    return this.#core.cliGrant(user, device);
  }
  message(user: string, text: string) {
    return this.#core.message(user, text);
  }
  setChannel(user: string, aliases: string[] | string | null) {
    return this.#core.setChannel(user, aliases);
  }
  hear(user: string, alias: string) {
    return this.#core.hear(user, alias);
  }

  // --- The Agentbase host that runs the session's agent (agentbase.ts)

  hostGrant(owner: string, name: string) {
    return this.#core.hostGrant(owner, name);
  }

  // --- OAuth, as a file's runner answers it (oauth-routes.ts runnerOf names this object for a session's grants)

  platformAgentConsent(
    input: { user: string; client: string; name: string; kind: ClientKind; via: Via; resource: string; device?: string } & ({ redirect: string; challenge: string } | { deviceCode: { hash: string; expiresAt: number } }),
  ) {
    return this.#core.platformAgentConsent(input);
  }
  platformAgentRedeem(input: { grant: string; secret: string; client: string; redirect?: unknown; verifier?: unknown; device?: true; resource?: string }) {
    return this.#core.platformAgentRedeem(input);
  }
  platformAgentRefresh(input: { grant: string; secret: string; client: string; resource?: string }) {
    return this.#core.platformAgentRefresh(input);
  }
  platformAgentUser(input: { grant: string; secret: string; client: string }) {
    return this.#core.platformAgentUser(input);
  }
  platformAgentRevoke(grant: string, client: string, proof: { secret: string } | { verified: true }) {
    return this.#core.platformAgentRevoke(grant, client, proof);
  }
  platformAgentOf(input: { user: string; grant: string }): Promise<(AgentView & { file: string }) | null> {
    return this.#core.platformAgentOf(input);
  }
  platformAgentEnd(input: { user: string; grant: string }) {
    return this.#core.platformAgentEnd(input);
  }

  alarm() {
    return this.#core.alarm();
  }

  /** The session's MCP server, for a caller AppEntry checked the token of (x-alto-session-call). */
  async fetch(request: Request): Promise<Response> {
    let caller: SessionCaller;
    try {
      caller = JSON.parse(request.headers.get("x-alto-session-call") ?? "") as SessionCaller;
    } catch {
      return new Response(JSON.stringify({ error: "bad-call" }), { status: 400, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    return this.#core.serve(request, caller);
  }
}

/**
 * Tells a file's app runner that session `id`, which had it open, ended (AppRunner.sessionEnded: the app's
 * onSessionEnded). A runner on the build before it has no such call, and the file isn't told.
 */
async function ended(exports: any, f: OpenFile, id: string): Promise<void> {
  const ref = parseLiveWorkerId(f.lw);
  if (!ref || ref.host !== "cloud") return;
  await appRunner(exports, keptDid(f.app), { className: ref.name, name: ref.key }).sessionEnded(await idFor(f, id));
}

/** The id `f`'s app knows session `id` by. */
const idFor = async (f: OpenFile, id: string) => (f.own ? sessionIdIn(f.app, id) : id);

/** One request to a file's MCP server through its app runner, as its owner's agent in the session. */
async function upstream(exports: any, f: OpenFile, message: unknown, session: { id: string; owner: string; by?: { grant: string; client: string; name: string } }, signal?: AbortSignal): Promise<Response> {
  const ref = parseLiveWorkerId(f.lw);
  if (!ref || ref.host !== "cloud") throw new UpstreamError("This file isn't in the Alto cloud.");
  const target = { kind: "actor" as const, className: ref.name, name: ref.key, path: "/mcp" };
  const call: Call = {
    app: f.app,
    user: session.owner,
    target,
    client: {},
    session: { id: await idFor(f, session.id), role: f.role, ...(session.by ?? {}) },
  };
  const body = JSON.stringify(message);
  return toRunner(
    // The file's app as fileToOpen mapped it (did-alias.ts) when the session opened it.
    () => appRunner(exports, keptDid(f.app), target),
    () =>
      new Request(`https://alto-cloud.internal/v1/actor/${f.lw}/mcp`, {
        method: "POST",
        headers: { "x-alto-call": JSON.stringify(call), "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
        body,
        ...(signal ? { signal } : {}),
      }),
  );
}

/** The person's own files an agent may open (their Drive's, not in Trash, and no drafts, which have no address), newest first: each one's address and name. */
async function available(exports: any, owner: string, max: number): Promise<{ file: string; name: string }[]> {
  const [drive, handle]: [{ folders: { id: string; name: string; parent: string }[]; files: { name: string; folder: string; draft?: true; trashed?: number }[] }, string | null] = await Promise.all([
    exports.Drive.getByName(owner).list(),
    exports.Directory.getByName("all").handleOf(owner),
  ]);
  if (!handle) return [];
  const folderOf = new Map(drive.folders.map((f) => [f.id, f]));
  return drive.files
    .filter((d) => d.trashed === undefined && !d.draft)
    // Drive lists them oldest first: the newest are kept.
    .reverse()
    .slice(0, max)
    .map((d) => {
      const path = [d.name];
      for (let at = d.folder, n = 0; at !== ROOT && n < 64; n++) {
        const f = folderOf.get(at);
        if (!f) break;
        path.unshift(f.name);
        at = f.parent;
      }
      return { file: addressPath(handle, path), name: d.name };
    });
}
