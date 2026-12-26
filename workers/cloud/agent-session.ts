// AgentSession: one agent session in Alto Cloud, one Durable Object per session id. The session itself is SessionCore
// (session-core.ts), which a host runs from the host kit too; this object is Cloud's place for it (SessionPlace):
//   - storage: the object's own KV and SQLite, and its alarm;
//   - connections: the person's custom connections bound to their account for sessions (connections-account.ts, app
//     SESSION_APP), through that account's egress (public https hosts only);
//   - files: the person's Alto files, reached through their app runners as the owner's own call (Call.session), and
//     their Drive for files.list's available files;
//   - the Cloud log.
// An ended session is in its person's Trash (their Workspace lists it) for as long as a file is, and then this object
// deletes it: its agent's log first, itself last, so whatever fails is tried again.
// Its agents' sign-ins and refreshes are the token endpoint's (oauth-routes.ts runnerOf names this object for a
// session's grants), and its MCP server is AppEntry's to reach, only with a token it checked (x-alto-session-call).
import { appRunner, keptDid } from "./did-alias";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import type { AgentView } from "./agents";
import type { ClientKind, Via } from "./oauth";
import { textAnswer } from "./connections";
import { toRunner } from "./runner-reset";
import { ROOT } from "./drive";
import { addressPath } from "../dashboard/src/lib/address";
import { parseLiveWorkerId, purgeAt, trashExpired, type Role } from "../dashboard/src/lib/live-workers/model";
import { loggedAlarm } from "./alarm-error";
import { log, type Call, type Env } from "./worker";
import { errorKind, twice } from "./agentbase";
import { fileToOpen } from "./agent-sessions-routes";
import { SESSION_APP, sessionIdIn, type EndedWhy } from "./agent-sessions";
import { SessionCore, UpstreamError, type OpenFile, type SessionCaller, type SessionPair, type SessionPlace, type SwitchesInput, type Turn } from "./session-core";

export type { CallRow, OpenFile } from "./session-core";

/** What a custom connection a session uses is bound to (connections-account.ts): the person's account, for their sessions. */
const SESSION_CALLER = { app: SESSION_APP, declared: { custom: true as const } };

/** How soon a session that couldn't be deleted is tried again. */
const PURGE_AGAIN_MS = 60 * 60_000;

export class AgentSession extends DurableObject<Env> {
  #core: SessionCore;
  /** Ending, restoring and deleting, one at a time: each waits on other objects, and the Workspace must list the last one's outcome. */
  #turn: Promise<unknown> = Promise.resolve();
  #inTurn<T>(run: () => Promise<T>): Promise<T> {
    const done = this.#turn.then(run);
    this.#turn = done.catch(() => {});
    return done;
  }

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
        call: async (owner, connection, request) => textAnswer(await exports.GithubAccount.getByName(owner).call(SESSION_CALLER, connection, request, true)),
      },
      files: {
        upstream: (f, message, session, signal) => upstream(exports, f, message, session, signal),
        available: (owner, max) => available(exports, owner, max),
        toOpen: (path, role, owner, origin) => fileToOpen({ path, role }, owner, origin, exports),
        ended: (f, session) => ended(exports, f, session.id),
        turnEnded: (f, session, turn) => turnEnded(exports, f, session, turn),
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
  openFile(user: string, input: { alias: string; suggested?: boolean; app: string; lw: string; name: string; role: Role; viewing?: true; aud: string; with?: string }, handle?: string) {
    return this.#core.openFile(user, input, handle);
  }
  openConnection(user: string, input: { alias?: string; connection: string }) {
    return this.#core.openConnection(user, input);
  }
  closeFile(user: string, alias: string) {
    return this.#core.closeFile(user, alias);
  }
  setSwitches(user: string, alias: string, input: SwitchesInput) {
    return this.#core.setSwitches(user, alias, input);
  }
  rename(user: string, name: string) {
    return this.#core.rename(user, name);
  }
  setAgentsOpen(user: string, on: boolean) {
    return this.#core.setAgentsOpen(user, on);
  }
  setPair(user: string, pair: SessionPair | null) {
    return this.#core.setPair(user, pair);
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
  /** Its agent ended a turn, as its host says (agentbase.ts). */
  turnEnded(user: string, turn: Turn): Promise<void> {
    return this.#core.turnEnded(user, turn);
  }

  /** Ends the session, whoever ends it (`why`: nobody did), and moves it to its person's Trash. Again on an ended one: false, and nothing changes. */
  end(user: string, why?: EndedWhy): Promise<boolean> {
    return this.#inTurn(async () => {
      if (!(await this.#core.end(user, true, why))) return false;
      // Not listed there now: its Workspace still notes it as going on, and the next read of the list moves it (liveSessions).
      await this.#toTrash().catch((e: unknown) => log("session-trash-failed", { error: errorKind(e) }));
      return true;
    });
  }
  /**
   * Lists an ended session in Trash: one whose Workspace didn't answer when it ended, or that ended before ending put it
   * there. That one has all its days from now, however long ago it ended.
   */
  trash(user: string): Promise<void> {
    return this.#inTurn(async () => {
      if (this.#core.ended()?.owner === user && !this.ctx.storage.kv.get("purge")) await this.#toTrash();
    });
  }
  async #toTrash() {
    const { id, owner, name, why } = this.#core.ended()!;
    const deleted = this.#core.trash();
    await this.ctx.storage.setAlarm(purgeAt(deleted));
    await this.ctx.exports.Workspace.getByName(owner).trashSession({ id, name, deleted, ...(why ? { why } : {}) });
  }
  /** Out of Trash: it goes on, with what was open in it. "full": its person has as many sessions as Alto keeps. */
  restore(user: string): Promise<boolean | "full"> {
    return this.#inTurn(async () => {
      const s = this.#core.ended();
      if (s?.owner !== user || this.ctx.storage.kv.get("purge")) return false;
      if (!(await this.ctx.exports.Workspace.getByName(user).restoreSession(s.id))) return "full";
      await this.ctx.storage.deleteAlarm();
      return this.#core.restore(user);
    });
  }
  /**
   * Deletes an ended session for good, now. `seen`: since when its person saw it in Trash; one put back and ended again
   * since stays. "later": it couldn't, and tries again by itself.
   */
  purge(user: string, seen?: { trashed: number | undefined }): Promise<boolean | "later" | "not-in-trash" | "trashed-again"> {
    return this.#inTurn(async () => {
      const s = this.#core.ended();
      if (!s) return this.#core.view(user) ? "not-in-trash" : false;
      if (s.owner !== user) return false;
      if (seen && seen.trashed !== s.trashed) return "trashed-again";
      return (await this.#purge()) || "later";
    });
  }
  /**
   * Its agent's log, then where its person's Workspace lists it, then all it kept here: while anything is left, this
   * object is too, and its alarm tries again. False when something failed. From the first try on it can't be restored.
   */
  async #purge(): Promise<boolean> {
    const { id, owner } = this.#core.ended()!;
    this.ctx.storage.kv.put("purge", true);
    await this.ctx.storage.setAlarm(Date.now() + PURGE_AGAIN_MS);
    let step = "trace";
    try {
      await this.ctx.exports.AgentTrace.getByName(id).forget(owner);
      step = "list";
      await this.ctx.exports.Workspace.getByName(owner).forgetSession(id);
      step = "session";
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.deleteAlarm();
    } catch (e) {
      log("session-purge-failed", { step, error: errorKind(e) });
      return false;
    }
    log("session-purged", {});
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

  async alarm() {
    await loggedAlarm("AgentSession", () =>
      this.#inTurn(async () => {
        const s = this.#core.ended();
        if (!s) return this.#core.alarm();
        if (this.ctx.storage.kv.get("purge") || (s.trashed !== undefined && trashExpired(s.trashed, Date.now()))) await this.#purge();
        else await this.#toTrash();
      }),
    );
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
 * Tells `f`'s app runner what happened in a session. A runner that ends just then cuts the call off, so it is made again
 * at once, on the next one: nobody else comes again before the file's next request (AppRunner #orEnd). The same event
 * again, while it waits there, is one.
 */
async function tellRunner(exports: any, f: OpenFile, tell: (runner: any) => Promise<void>): Promise<void> {
  const ref = parseLiveWorkerId(f.lw);
  if (!ref || ref.host !== "cloud") return;
  await twice(() => tell(appRunner(exports, keptDid(f.app), { className: ref.name, name: ref.key })));
}

/**
 * Tells a file's app runner that session `id`, which had it open, ended (AppRunner.sessionEnded: the app's
 * onSessionEnded). A runner on the build before it has no such call, and the file isn't told.
 */
async function ended(exports: any, f: OpenFile, id: string): Promise<void> {
  const session = await idFor(f, id);
  await tellRunner(exports, f, (runner) => runner.sessionEnded(session));
}

/** Tells the file that started a session that its agent ended a turn (AppRunner.turnEnded: the app's onTurnEnded), while the session's owner has a role there. */
async function turnEnded(exports: any, f: OpenFile, session: { id: string; owner: string }, turn: Turn): Promise<void> {
  const event = { session: await idFor(f, session.id), turn: turn.turn, at: turn.at, status: turn.status };
  await tellRunner(exports, f, (runner) => runner.turnEnded(session.owner, event));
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
  return ask(exports, f, target, call, message, signal);
}

/** One request to the MCP server of a file of `user`'s, for the shell alone, before any session has it open (Call.beside). */
export async function askBeside(exports: any, f: { app: string; lw: string }, user: string, message: unknown, signal: AbortSignal): Promise<Response> {
  const ref = parseLiveWorkerId(f.lw)!;
  const target = { kind: "actor" as const, className: ref.name, name: ref.key, path: "/mcp" };
  return ask(exports, f, target, { app: f.app, user, target, client: {}, beside: true }, message, signal);
}

/** `message` posted to a file's /mcp through its app runner. */
function ask(exports: any, f: { app: string; lw: string }, target: Call["target"], call: Call, message: unknown, signal?: AbortSignal): Promise<Response> {
  const body = JSON.stringify(message);
  return toRunner(
    // The file's app as fileToOpen mapped it (did-alias.ts) when it was opened.
    () => appRunner(exports, keptDid(f.app), target),
    () =>
      new Request(`https://alto-cloud.internal/v1/actor/${f.lw}/mcp`, {
        method: "POST",
        headers: { "x-alto-call": JSON.stringify(call), "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
        body,
        ...(signal ? { signal } : {}),
      }),
    { whole: true },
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
