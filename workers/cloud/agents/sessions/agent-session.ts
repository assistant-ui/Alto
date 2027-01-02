// AgentSession: one agent session in Alto Cloud, one Durable Object per session id. The session itself is SessionCore
// (session-core.ts), which a host runs from the host kit too; this object is Cloud's place for it (SessionPlace):
//   - storage: the object's own KV and SQLite, and its alarm;
//   - connections: the person's custom connections bound to their account for sessions (connections/account.ts, app
//     SESSION_APP), through that account's egress (public https hosts only);
//   - files: the person's Alto files, reached through their app runners as the owner's own call (Call.session), and
//     their Drive for files.list's available files;
//   - the Cloud log.
// An ended session is in its person's Trash (their Workspace lists it) for as long as a file is, and then this object
// deletes it: its agent's log first, itself last, so whatever fails is tried again.
// Its agents' sign-ins and refreshes are the token endpoint's (oauth/routes.ts runnerOf names this object for a
// session's grants), and its MCP server is AppEntry's to reach, only with a token it checked (x-alto-session-call).
import type { CloudExports } from "../../platform/rpc";
import { appRunner, keptDid } from "../../identity/did/did-alias";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import type { AgentView } from "../../files/sharing/agent-grants";
import type { ClientKind, Via } from "../../identity/oauth/oauth";
import { textAnswer } from "../../integrations/connections/connections";
import { toRunner } from "../../runtime/runner/runner-reset";
import { ROOT } from "../../files/drive/tree";
import { addressPath } from "../../../../packages/protocol/src/address";
import { parseLiveWorkerId, purgeAt, trashExpired, type Role } from "../../../../packages/protocol/src/live-workers";
import { loggedAlarm } from "../../alarm-error";
import { log } from "../../platform/log";
import type { Call } from "../../runtime/requests";
import type { Env } from "../../platform/config";
import { HOST_ID, errorKind, twice } from "./agentbase";
import { fileToOpen } from "./open-file";
import { SESSION_APP, sessionIdIn, type EndedWhy } from "./protocol";
import { SessionCore, UpstreamError, type OpenFile, type SessionCaller, type SessionPair, type SessionStarter, type SessionPlace, type SwitchesInput, type Turn } from "./session-core";

export type { CallRow, OpenFile } from "./session-core";

/** What a custom connection a session uses is bound to (connections/account.ts): the person's account, for their sessions. */
const SESSION_CALLER = { app: SESSION_APP, declared: { custom: true as const } };

/** How soon a session that couldn't be deleted is tried again. */
const PURGE_AGAIN_MS = 60 * 60_000;
/** How long after each failed try the agent's computer is told again to stop it; after the last, Alto gives up. */
const STOP_AGAIN_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000];
/**
 * An agent that has to stop on its computer, until the computer's own object has it (AgentbaseHost.stop, which keeps it
 * until the computer did it). `next`: when it is tried again; none: Alto gave up. While it is tried, it is kept through a
 * restore: the agent of before is no agent of the session's any more.
 */
type Stop = { id: string; owner: string; tries: number; next?: number };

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
      toolAccess: true,
      kv: ctx.storage.kv,
      sql: ctx.storage.sql,
      alarm: {
        get: async () => ctx.storage.kv.get<number>("look") ?? null,
        set: (at) => {
          ctx.storage.kv.put("look", at);
          return this.#setAlarm();
        },
      },
      log,
      connections: {
        list: (owner) => exports.GithubAccount.getByName(owner).list(SESSION_CALLER, "custom"),
        call: async (owner, connection, request, by) => textAnswer(await exports.GithubAccount.getByName(owner).call({ ...SESSION_CALLER, ...(by && { agent: by }) }, connection, request, true)),
      },
      files: {
        upstream: (f, message, session, signal, sending) => upstream(exports, f, message, session, signal, sending),
        available: (owner, max) => available(exports, owner, max),
        toOpen: (path, role, owner, origin) => fileToOpen({ path, role }, owner, origin, exports),
        ended: (f, session) => ended(exports, f, session.id),
        turnEnded: (f, session, turn) => turnEnded(exports, f, session, turn),
        alone: (f, owner) => alone(exports, f, owner),
        leave: async ({ id, owner }) => {
          const placed = await exports.AgentTrace.getByName(id).placement(owner);
          if (placed) await exports.AgentbaseHost.getByName(placed.host).leave(owner, id);
        },
      },
    };
    this.#core = new SessionCore(place);
  }

  /**
   * Sets the object's one alarm from what it keeps, or clears it when nothing waits. Nothing else sets or clears it: whoever
   * changes one of these calls this with no await in between, so the two are one write, whatever is cut off after it.
   *   - "stop": the next try to stop its agent;
   *   - "look": when SessionCore looks at its files again, while the session goes on;
   *   - "purge": the next try to delete it, or the end of its days in Trash, once it is ended.
   */
  #setAlarm(): Promise<void> {
    const kv = this.ctx.storage.kv;
    const s = this.#core.ended();
    const purge = kv.get<number | true>("purge");
    // `true`: one that began before the time was kept with it.
    const own = !s ? kv.get<number>("look") : purge === undefined ? purgeAt(s.trashed ?? Date.now()) : purge === true ? Date.now() + PURGE_AGAIN_MS : purge;
    const at = Math.min(own ?? Infinity, kv.get<Stop>("stop")?.next ?? Infinity);
    return at === Infinity ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(at);
  }

  // --- The owner's calls (ShellEntry)

  /** `hosted`: its place is kept for the agent a host of its person's starts. */
  create({ hosted, ...input }: { id: string; owner: string; name: string; origin: string; url: string; agentsOpen?: boolean; hosted?: boolean; startedBy?: SessionStarter }) {
    const made = this.#core.create(input);
    if (made && hosted) this.#core.goOn(input.owner);
    return made;
  }
  /**
   * `stop`, of an ended one: its agent's computer couldn't be told to stop it: Alto is trying, or gave up. `hosted`: its
   * place is the host's agent's (SessionCore.reserved).
   */
  view(user: string) {
    const v = this.#core.view(user);
    if (!v) return v;
    const stop = this.ctx.storage.kv.get<Stop>("stop");
    return {
      ...v,
      ...(this.#core.reserved(user) && { hosted: true as const }),
      ...(v.ended !== undefined && stop?.tries ? { stop: stop.next === undefined ? ("failed" as const) : ("trying" as const) } : {}),
    };
  }
  openFile(user: string, input: { alias: string; suggested?: boolean; app: string; lw: string; name: string; role: Role; aud: string; with?: string; access?: unknown }, handle?: string) {
    return this.#core.openFile(user, input, handle);
  }
  openConnection(user: string, input: { alias?: string; connection: string; access?: unknown }) {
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
  /** Only the host that runs its agent says so (AgentbaseHost #sayApart). */
  keepApart(user: string, word: { rev: number; on: boolean }) {
    return this.#core.keepApart(user, word);
  }
  /** Whether the agent of `grant` is still connected: a connection asks that had to renew its sign-in first (connections/custom.ts). */
  connected(grant: string) {
    return this.#core.connected(grant);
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
      if (!(await this.#end(user, why))) return false;
      // Not listed there now: its Workspace still notes it as going on, and the next read of the list moves it (liveSessions).
      await this.#toTrash().catch((e: unknown) => log("session-trash-failed", { error: errorKind(e) }));
      return true;
    });
  }
  /** Ends it, with its alarm in the same write: SessionCore keeps that it ended before it waits for anything. */
  async #end(user: string, why?: EndedWhy): Promise<boolean> {
    const ending = this.#core.end(user, true, why);
    const [ended] = await Promise.all([ending, this.#setAlarm()]);
    return ended;
  }
  /**
   * Its person ends it: as end(), and its agent stops on its computer, now or as Alto tries again by itself. Whether it is
   * ended: also when it was, and then its agent is stopped again.
   */
  endAndStop(user: string): Promise<boolean> {
    return this.#inTurn(async () => {
      const v = this.#core.view(user);
      if (!v) return false;
      // The stop goes in the end's own write, as nothing waits between them.
      this.ctx.storage.kv.put("stop", { id: v.id, owner: user, tries: 0, next: Date.now() + STOP_AGAIN_MS[0]! } satisfies Stop);
      if (await this.#end(user)) await this.#toTrash().catch((e: unknown) => log("session-trash-failed", { error: errorKind(e) }));
      await this.#stop();
      return true;
    });
  }
  /** Tells the computer that runs its agent to stop it, if that is still to be done. False: it couldn't, and is tried again, or given up. */
  async #stop(): Promise<boolean> {
    const kv = this.ctx.storage.kv;
    const stop = kv.get<Stop>("stop");
    if (stop?.next === undefined) return true;
    const exports = this.ctx.exports;
    try {
      await twice(async () => {
        const placed: { host: string } | null = await exports.AgentTrace.getByName(stop.id).placement(stop.owner);
        if (placed && HOST_ID.test(placed.host)) await exports.AgentbaseHost.getByName(placed.host).stop(stop.owner, stop.id);
      });
      kv.delete("stop");
      await this.#setAlarm();
      return true;
    } catch (e) {
      // A purge asks between two tries: that is none of them, or a few presses would use them up.
      if (stop.tries && stop.next > Date.now()) return false;
      const again = STOP_AGAIN_MS[stop.tries];
      const { next: _, ...rest } = stop;
      kv.put("stop", { ...rest, tries: stop.tries + 1, ...(again !== undefined && { next: Date.now() + again }) } satisfies Stop);
      await this.#setAlarm();
      log("session-stop-failed", { tries: stop.tries + 1, error: errorKind(e) });
      return false;
    }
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
    await this.#setAlarm();
    // Whether its agent ran on a host: what its person is told before they delete it for good.
    const placed: { host: string } | null = await this.ctx.exports.AgentTrace.getByName(id).placement(owner);
    await this.ctx.exports.Workspace.getByName(owner).trashSession({ id, name, deleted, ...(why ? { why } : {}), onHost: !!placed && HOST_ID.test(placed.host) });
  }
  /** Out of Trash: it goes on, with what was open in it. "full": its person has as many sessions as Alto keeps. */
  restore(user: string): Promise<boolean | "full"> {
    return this.#inTurn(async () => {
      // Back already (another tab, or an answer that got lost): theirs says so, and nothing changes.
      if (!this.#core.ended()) return !!this.#core.view(user);
      return this.#restore(user);
    });
  }
  async #restore(user: string, hosted = false): Promise<boolean | "full"> {
    const s = this.#core.ended()!;
    const kv = this.ctx.storage.kv;
    if (s.owner !== user || kv.get("purge")) return false;
    if (!(await this.ctx.exports.Workspace.getByName(user).restoreSession(s.id))) return "full";
    const restored = this.#core.restore(user, hosted);
    kv.delete("look");
    if (kv.get<Stop>("stop")?.next === undefined) kv.delete("stop");
    await this.#setAlarm();
    return restored;
  }
  /**
   * Its agent goes on in it (POST /agents with `resume`), once its host has said that the one before is over: whether it came
   * out of Trash for that, was reserved for it, or is its agent's already. The first two its caller undoes when the host takes no start.
   */
  goOn(user: string): Promise<"restored" | "reserved" | "live" | "full" | false | "has-agent"> {
    return this.#inTurn(async () => {
      const ended = !!this.#core.ended();
      const back = ended ? await this.#restore(user, true) : this.#core.goOn(user);
      if (back === false || back === "full" || back === "has-agent") return back;
      // A stop still to be told is of the agent before: it would end this one.
      this.ctx.storage.kv.delete("stop");
      await this.#setAlarm();
      return back === true ? "restored" : back;
    });
  }
  /** The host took no start (goOn "reserved"). */
  release(user: string): Promise<void> {
    return this.#inTurn(async () => this.#core.release(user));
  }
  /**
   * Deletes an ended session for good, now. `seen`: since when its person saw it in Trash; one put back and ended again
   * since stays. "later": it couldn't, and tries again by itself. `pressed`: the person asks for it themselves, by a
   * press (a start that failed and a closed account delete one too), so its conversation leaves their chat app with it;
   * `hide`: their word, signed, that it leaves the list on its computer too (hidden.ts).
   */
  purge(user: string, seen?: { trashed: number | undefined }, hide?: unknown, pressed?: true): Promise<boolean | "later" | "not-in-trash" | "trashed-again"> {
    return this.#inTurn(async () => {
      const s = this.#core.ended();
      if (!s) return this.#core.view(user) ? "not-in-trash" : false;
      if (s.owner !== user) return false;
      if (seen && seen.trashed !== s.trashed) return "trashed-again";
      // Their own press: only that takes its conversation out of Chat (#purge). Kept, as the alarm may finish what this began.
      if (pressed) this.ctx.storage.kv.put("pressed", true);
      if (pressed && hide !== undefined) this.ctx.storage.kv.put("hide", hide);
      return (await this.#purge()) || "later";
    });
  }
  /**
   * Its agent, if its computer is still to be told (the log says which one that is), its log, then where its person's Workspace lists it, then all it kept here: while anything is left, this
   * object is too, and its alarm tries again. False when something failed. From the first try on it can't be restored.
   */
  async #purge(): Promise<boolean> {
    const { id, owner } = this.#core.ended()!;
    this.ctx.storage.kv.put("purge", Date.now() + PURGE_AGAIN_MS);
    await this.#setAlarm();
    let step = "stop";
    try {
      if (!(await this.#stop())) throw new Error("Its agent isn't stopped yet.");
      const placed: { host: string } | null = await this.ctx.exports.AgentTrace.getByName(id).placement(owner);
      // What its host's object still has of it, such as why it didn't go on once.
      if (placed && HOST_ID.test(placed.host)) await this.ctx.exports.AgentbaseHost.getByName(placed.host).stop(owner, id);
      step = "hide";
      // One that runs out of Trash by itself hides nothing: nobody pressed, and its conversation may have gone on since.
      if (placed && HOST_ID.test(placed.host) && this.ctx.storage.kv.get("pressed")) await this.ctx.exports.AgentbaseHost.getByName(placed.host).hideSession(owner, id, this.ctx.storage.kv.get("hide"));
      step = "trace";
      await this.ctx.exports.AgentTrace.getByName(id).forget(owner);
      step = "list";
      await this.ctx.exports.Workspace.getByName(owner).forgetSession(id);
      step = "session";
      const gone = this.ctx.storage.deleteAll();
      await Promise.all([gone, this.#setAlarm()]);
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
  unsubscribe(user: string, event: string) {
    return this.#core.unsubscribe(user, event);
  }
  hear(user: string, alias: string) {
    return this.#core.hear(user, alias);
  }

  // --- The Agentbase host that runs the session's agent (agentbase.ts)

  hostGrant(owner: string, name: string) {
    return this.#core.hostGrant(owner, name);
  }

  // --- OAuth, as a file's runner answers it (oauth/routes.ts runnerOf names this object for a session's grants)

  platformAgentConsent(
    input: { user: string; client: string; name: string; kind: ClientKind; via: Via; resource: string; device?: string; replaces?: string } & ({ redirect: string; challenge: string } | { deviceCode: { hash: string; expiresAt: number } }),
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
        const kv = this.ctx.storage.kv;
        const s = this.#core.ended();
        const look = kv.get<number>("look");
        if ((this.ctx.storage.kv.get<Stop>("stop")?.next ?? Infinity) <= Date.now()) await this.#stop();
        if (!s) await this.#core.alarm();
        else if (this.ctx.storage.kv.get("purge") || (s.trashed !== undefined && trashExpired(s.trashed, Date.now()))) await this.#purge();
        else await this.#toTrash();
        // It has looked, and asked for no other look. Not before: with nothing kept the alarm is cleared, and a failure here isn't tried again.
        if (look !== undefined && look <= Date.now() && kv.get<number>("look") === look) kv.delete("look");
        await this.#setAlarm();
      }),
    );
  }

  /** The session's MCP server, for a caller AppEntry checked the token of (x-alto-session-call), which sends a long answer on (heldAnswer). */
  async fetch(request: Request): Promise<Response> {
    let caller: SessionCaller;
    try {
      caller = JSON.parse(request.headers.get("x-alto-session-call") ?? "") as SessionCaller;
    } catch {
      return new Response(JSON.stringify({ error: "bad-call" }), { status: 400, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    return this.#core.reply(request, caller);
  }
}

/**
 * Tells `f`'s app runner what happened in a session. A runner that ends just then cuts the call off, so it is made again
 * at once, on the next one: nobody else comes again before the file's next request (AppRunner #orEnd). The same event
 * again, while it waits there, is one.
 */
async function tellRunner(exports: CloudExports, f: OpenFile, tell: (runner: ReturnType<typeof appRunner>) => Promise<void>): Promise<void> {
  const ref = parseLiveWorkerId(f.lw);
  if (!ref || ref.host !== "cloud") return;
  await twice(() => tell(appRunner(exports, keptDid(f.app), { className: ref.name, name: ref.key })));
}

/**
 * Tells a file's app runner that session `id`, which had it open, ended (AppRunner.sessionEnded: the app's
 * onSessionEnded). A runner on the build before it has no such call, and the file isn't told.
 */
async function ended(exports: CloudExports, f: OpenFile, id: string): Promise<void> {
  const session = await idFor(f, id);
  await tellRunner(exports, f, (runner) => runner.sessionEnded(session));
}

/** Tells the file that started a session that its agent ended a turn (AppRunner.turnEnded: the app's onTurnEnded), while the session's owner has a role there. */
async function turnEnded(exports: CloudExports, f: OpenFile, session: { id: string; owner: string }, turn: Turn): Promise<void> {
  const event = { session: await idFor(f, session.id), turn: turn.turn, at: turn.at, status: turn.status };
  await tellRunner(exports, f, (runner) => runner.turnEnded(session.owner, event));
}

/** Whether `f` is `owner`'s, and nobody else is in it, asked to it, can open it or sends words into it (AppRunner.platformAlone). */
async function alone(exports: CloudExports, f: OpenFile, owner: string): Promise<boolean> {
  const ref = parseLiveWorkerId(f.lw);
  if (!ref || ref.host !== "cloud") return false;
  return (await twice(() => appRunner(exports, keptDid(f.app), { className: ref.name, name: ref.key }).platformAlone(owner))) === true;
}

/** The id `f`'s app knows session `id` by. */
const idFor = async (f: OpenFile, id: string) => (f.own ? sessionIdIn(f.app, id) : id);

/** One request to a file's MCP server through its app runner, as its owner's agent in the session. */
async function upstream(exports: CloudExports, f: OpenFile, message: unknown, session: { id: string; owner: string; by?: { grant: string; client: string; name: string } }, signal?: AbortSignal, sending?: () => void): Promise<Response> {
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
  return ask(exports, f, target, call, message, signal, sending);
}

/** One request to the MCP server of a file of `user`'s, for the shell alone, before any session has it open (Call.beside). */
export async function askBeside(exports: CloudExports, f: { app: string; lw: string }, user: string, message: unknown, signal: AbortSignal): Promise<Response> {
  const ref = parseLiveWorkerId(f.lw)!;
  const target = { kind: "actor" as const, className: ref.name, name: ref.key, path: "/mcp" };
  return ask(exports, f, target, { app: f.app, user, target, client: {}, beside: true }, message, signal);
}

/** `message` posted to a file's /mcp through its app runner. */
function ask(exports: CloudExports, f: { app: string; lw: string }, target: Call["target"], call: Call, message: unknown, signal?: AbortSignal, sending?: () => void): Promise<Response> {
  const body = JSON.stringify(message);
  return toRunner(
    // The file's app as fileToOpen mapped it (did-alias.ts) when it was opened.
    () => appRunner(exports, keptDid(f.app), target),
    () => {
      sending?.();
      return new Request(`https://alto-cloud.internal/v1/actor/${f.lw}/mcp`, {
        method: "POST",
        headers: { "x-alto-call": JSON.stringify(call), "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
        body,
        ...(signal ? { signal } : {}),
      });
    },
    { whole: true },
  );
}

/** The person's own files an agent may open (their Drive's, not in Trash, and no drafts, which have no address), newest first: each one's address and name. */
async function available(exports: CloudExports, owner: string, max: number): Promise<{ file: string; name: string }[]> {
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
