// Agentbase hosts: a person's machines that run coding agents for them (the `agentbase` daemon, harness-sdk
// packages/agentbase/agentbase), and the agent sessions started on them from the Agents page.
//
//   AgentbaseHost   one per host (ah_…): its owner, its token's hash, the daemon's socket (dialed out, hibernated), its
//                   last hello, and the sessions started on it with their state.
//   AgentTrace      one per agent session (as_…) that runs on a host: where it runs, and its agent's log as the host's
//                   tailer sent it, kept as raw chunks for the Agents page to fold (never folded here).
//
// The host's routes (ShellEntry, before any sign-in; the dashboard passes them on from programs only, never a page):
//   GET    /agentbase/hosts/<id>/connect                    the daemon's WebSocket, the host's token as the bearer
//   DELETE /agentbase/hosts/<id>                            agentbase logout: the host removes itself
//   POST   /agentbase/hosts/<id>/token                      { token }: a new host token; the one shown stays good until
//                                                           the next rotation. A token lasts TOKEN_LIFE_MS from the
//                                                           rotation that made it: the daemon rotates daily.
//   POST   /agentbase/sessions/<sid>/files/<path>/chunks    the tailer's chunk of a file (trajectory-tail's ingest wire:
//                                                           Offset, Prefix-Digest, Complete, Restart), its host's token
//   GET    /agentbase/sessions/<sid>/files/<path>/chunks    { acked }: where the tailer sends from
//   POST   /agentbase/sessions/<sid>/token                  { access_token, expires_in }: agentbase headers' hour-long
//                                                           token for the session's MCP server, of the session's grant
//                                                           for this host (SessionCore hostGrant), for a session that
//                                                           runs on this host
// The connect, the rotation and the session token check the owner is still a member (members-only), each time.
// and, on the person's device login (agentbase login, through /cli/):
//   POST   /cli/agentbase/hosts { name, platform }          a new host: { id, token }. The daemon keeps the token, and
//                                                           the person's sign-in is revoked. The token reaches these
//                                                           routes, and through the session token the files open in
//                                                           each session on this host (and any of the person's files,
//                                                           in a session where the person turned on agents opening
//                                                           files): it is a credential of the person's.
// The Agents page's own (agent-sessions-routes.ts), on the person's browser session only: /agents/hosts, POST /agents
// { host, … }, /agents/<id>/trace.
//
// A host's session ends in Alto when the host says its agent ended.
//
// The socket carries JSON { t, … }. From the host: hello { version, platform, providers, folders, sessions, confirms? },
// session.state { id, state, conversation?, error? }, and the ping `{"t":"ping"}`, which the runtime answers
// `{"t":"pong"}` without waking the object. To the host: session.start { id, provider, folder?, prompt? } and
// session.stop { id }. A start or stop waits in `pending` until the host says the session's state, and goes again
// on its next hello: a socket can die without either side noticing for a while.
//
// The owner's pages may watch the host too (GET /agents/hosts/<id>/watch, agent-sessions-routes.ts): a socket tagged
// "watch" that only hears `{"t":"changed"}` each time a session's state here changes (an ended one once Alto ended it),
// and the same ping answer. It says nothing else, and nothing it sends is read: the page reads the sessions again.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { randomId } from "./b64";
import { fail, json } from "./answers";
import { readRequestCapped } from "./bodies";
import { sha256B64 } from "./oauth";
import { cleanText } from "../dashboard/src/lib/shown-name";
import { log, platformKeys, type Env } from "./worker";
import { FILE_TOKEN_TYPE, signPlatformJwt } from "./token";
import { OAUTH } from "./oauth";
import { SESSION_APP } from "./agent-sessions";
import { DISCORD_REQUIRED } from "./discord";
import { AGENTBASE_CLIENT, type SessionCore } from "./session-core";
import type { Role } from "../dashboard/src/lib/live-workers/model";

export const HOST_ID = /^ah_[A-Za-z0-9_-]{22}$/;
/** A page's watch of a host: the tag of its socket, the URL only agent-sessions-routes.ts asks for, and the header naming its owner. */
const WATCH = "watch";
export const WATCH_URL = "https://agentbase.internal/watch";
export const WATCH_OWNER = "x-alto-watch-owner";
const SESSION_ID = /^as_[A-Za-z0-9_-]{22}$/;
/** A host is online while its socket is open and it was heard from within this long (its pings come every 30 s). */
const ONLINE_MS = 60_000;
/** The socket close code that tells the daemon the host is gone: it stops dialing. */
const REVOKED = 4401;
/** Sessions a host keeps; the oldest ended ones go first. */
const MAX_SESSIONS = 200;
/** A trace's chunks, at most: past it the oldest tool outputs go, then chunks are refused. */
const TRACE_MAX_BYTES = 64 * 1024 * 1024;
/** One chunk, at most: the tailer sends 1 MB, more only for one longer line. */
const CHUNK_MAX_BYTES = 8 * 1024 * 1024;
/** What one read of a trace returns, at most (it says `more`). */
const READ_MAX_BYTES = 2 * 1024 * 1024;
const PROVIDERS = ["claude"] as const;
/** A prompt, at most (characters). */
const PROMPT_MAX = 32_000;
/** A host token lasts this long from the rotation that made it (or the host's sign-in). */
const TOKEN_LIFE_MS = 30 * 24 * 60 * 60_000;

export type HostState = "starting" | "working" | "idle" | "stopped" | "ended" | "error";
const STATES: readonly HostState[] = ["starting", "working", "idle", "stopped", "ended", "error"];
export interface HostSession {
  id: string;
  provider: string;
  folder?: string;
  state: HostState;
  conversation?: string;
  error?: string;
  at: number;
}
export interface Hello {
  version?: string;
  platform?: string;
  providers?: { kind: string; installed: boolean; version?: string }[];
  folders?: string[];
  /** Each start waits there until the person says yes in Alto's app on it (harness-sdk's apps/alto-desktop, daemon/gate.ts). */
  confirms?: true;
}
/** `waits`: its start waits there for the person's yes: the host asks for one, and hasn't said a state yet. */
export type HostSessionView = HostSession & { waits?: true };
export interface HostView {
  id: string;
  name: string;
  platform: string;
  online: boolean;
  lastSeen?: number;
  hello?: Hello;
  sessions: HostSessionView[];
  at: number;
}
/** `previousHash`: the token the last rotation replaced, good until the next. `tokenAt`: that rotation (else `at`). */
type HostRecord = { id: string; owner: string; name: string; platform: string; tokenHash: string; previousHash?: string; tokenAt?: number; at: number };
type Pending = { t: "session.start"; id: string; provider: string; folder?: string; prompt?: string } | { t: "session.stop"; id: string };

/** A host token: `<host id>.<secret>`; the host keeps the secret's hash. */
const parseToken = (request: Request) => {
  const m = /^Bearer (ah_[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "");
  return m ? { host: m[1]!, secret: m[2]! } : undefined;
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

export class AgentbaseHost extends DurableObject<Env> {
  get #kv() {
    return this.ctx.storage.kv;
  }
  #host() {
    return this.#kv.get<HostRecord>("host");
  }
  #sessions() {
    return this.#kv.get<Record<string, HostSession>>("sessions") ?? {};
  }
  #pending() {
    return this.#kv.get<Pending[]>("pending") ?? [];
  }
  /** The daemon's socket: the newest that isn't a page's watch. */
  #socket(): WebSocket | undefined {
    return this.#daemons().at(-1);
  }
  #daemons(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => !this.ctx.getTags(ws).includes(WATCH));
  }

  /** Tells the owner's pages that watch this host that a session's state changed. */
  #changed() {
    for (const ws of this.ctx.getWebSockets(WATCH)) this.#send(ws, { t: "changed" });
  }
  #lastSeen(): number | undefined {
    const ws = this.#socket();
    if (!ws) return this.#kv.get<number>("seen");
    const pong = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    return Math.max(pong, this.#kv.get<number>("seen") ?? 0);
  }
  #online() {
    return !!this.#socket() && (this.#lastSeen() ?? 0) > Date.now() - ONLINE_MS;
  }

  /** A new host (ShellEntry, on the owner's device login). False when the id is taken. */
  register(input: { id: string; owner: string; name: string; platform: string; tokenHash: string }): boolean {
    if (this.#host()) return false;
    this.#kv.put("host", { ...input, at: Date.now() });
    return true;
  }

  /** The owner a host token names, when it is this host's and hasn't run out. */
  async ownerOf(secret: string): Promise<string | null> {
    const h = this.#host();
    if (!h || (h.tokenAt ?? h.at) + TOKEN_LIFE_MS < Date.now()) return null;
    const hash = await sha256B64(secret);
    return hash === h.tokenHash || hash === h.previousHash ? h.owner : null;
  }

  /** A new token for this host, for one of its good tokens: the current one stays good until the next rotation. */
  async rotate(secret: string): Promise<string | null> {
    if ((await this.ownerOf(secret)) === null) return null;
    const next = randomId(32);
    const nextHash = await sha256B64(next);
    // From here on, no await: read, decide, write.
    const h = this.#host();
    if (!h) return null;
    this.#kv.put("host", { ...h, tokenHash: nextHash, previousHash: h.tokenHash, tokenAt: Date.now() } satisfies HostRecord);
    return `${h.id}.${next}`;
  }

  /** A session of this host, as the host last said its state. */
  session(id: string): HostSession | null {
    return this.#sessions()[id] ?? null;
  }

  view(owner: string): HostView | null {
    const h = this.#host();
    if (!h || h.owner !== owner) return null;
    const hello = this.#kv.get<Hello>("hello");
    const seen = this.#lastSeen();
    // A host that asks its person first says nothing of a start until they answered.
    const waiting = new Set(hello?.confirms ? this.#pending().flatMap((p) => (p.t === "session.start" ? [p.id] : [])) : []);
    return {
      id: h.id,
      name: h.name,
      platform: h.platform,
      online: this.#online(),
      ...(seen ? { lastSeen: seen } : {}),
      ...(hello ? { hello } : {}),
      sessions: Object.values(this.#sessions())
        .sort((a, b) => b.at - a.at)
        .map((s) => (waiting.has(s.id) ? { ...s, waits: true as const } : s)),
      at: h.at,
    };
  }

  /** Starts a session's agent on this host: only its owner's, only while it is online. */
  start(owner: string, s: { id: string; provider: string; folder?: string; prompt?: string }): { ok: true } | { error: string; message: string; status: number } {
    const h = this.#host();
    if (!h || h.owner !== owner) return { error: "no-host", message: "No such host.", status: 404 };
    if (!this.#online()) return { error: "host-offline", message: `${h.name} is offline: open Agentbase on it.`, status: 409 };
    const sessions = this.#sessions();
    sessions[s.id] = { id: s.id, provider: s.provider, ...(s.folder ? { folder: s.folder } : {}), state: "starting", at: Date.now() };
    this.#keepSessions(sessions);
    this.#ask({ t: "session.start", ...s });
    return { ok: true };
  }

  /**
   * Stops a session's agent: now, or on the host's next connect. A start the host hasn't said a state for yet goes
   * first, so its next connect never starts the agent; the stop still goes, for a start that reached it meanwhile (a
   * host that never started it answers that it ended). The session is no longer this host's: what it says of it later
   * ends nothing, as the person may have put it back from Trash by then.
   */
  stop(owner: string, id: string): boolean {
    const h = this.#host();
    const sessions = this.#sessions();
    const s = sessions[id];
    if (!h || h.owner !== owner || !s) return false;
    this.#kv.put("pending", this.#pending().filter((p) => !(p.t === "session.start" && p.id === id)));
    delete sessions[id];
    this.#keepSessions(sessions);
    this.#ask({ t: "session.stop", id });
    this.#changed();
    return true;
  }

  /**
   * Removes the host: its owner from the Agents page, or the host itself (agentbase logout). Its daemon stops dialing,
   * and its sessions end.
   */
  async remove(owner: string): Promise<boolean> {
    const h = this.#host();
    if (!h || h.owner !== owner) return false;
    // Its sessions end with it (their files are told), since no agent of theirs runs anywhere now.
    await Promise.all(Object.keys(this.#sessions()).map((id) => this.#end(id, owner)));
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(REVOKED, "removed");
      } catch {
        // Already closing.
      }
    }
    await this.ctx.storage.deleteAll();
    return true;
  }

  /**
   * The daemon's socket: its token, checked here. A newer socket replaces the one before. Or the owner's page's watch
   * (WATCH_URL, which only agent-sessions-routes.ts makes, naming the signed-in person; the daemon's route passes its
   * own request on, at its own path).
   */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return fail("websocket", "Connect with a WebSocket.", 426);
    if (request.url === WATCH_URL) {
      const h = this.#host();
      if (!h || h.owner !== request.headers.get(WATCH_OWNER)) return fail("no-host", "No such host.", 404);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [WATCH]);
      return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }
    const token = parseToken(request);
    const h = this.#host();
    if (token && !h) {
      // A removed host: its daemon hears so (REVOKED), stops its agents and stops dialing. It learns nothing else.
      const pair = new WebSocketPair();
      pair[1].accept();
      pair[1].close(REVOKED, "removed");
      return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }
    if (!token || !h || h.id !== token.host || (await this.ownerOf(token.secret)) === null) return fail("signed-out", "This host's token isn't good: sign in to Agentbase again.", 401);
    for (const old of this.#daemons()) {
      try {
        old.close(4000, "replaced");
      } catch {
        // Already closing.
      }
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    this.#kv.put("seen", Date.now());
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    // A page's watch only listens.
    if (typeof raw !== "string" || raw.length > 256 * 1024 || this.ctx.getTags(ws).includes(WATCH)) return;
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    this.#kv.put("seen", Date.now());
    if (m.t === "hello") {
      const providers = Array.isArray(m.providers) ? m.providers.slice(0, 8).map((p: Record<string, unknown>) => ({ kind: str(p?.kind, 32) ?? "?", installed: p?.installed === true, ...(str(p?.version, 32) ? { version: str(p.version, 32) } : {}) })) : [];
      const folders = Array.isArray(m.folders) ? m.folders.slice(0, 16).flatMap((f) => (typeof f === "string" ? [f.slice(0, 512)] : [])) : [];
      this.#kv.put("hello", { version: str(m.version, 32), platform: str(m.platform, 32), providers, folders, ...(m.confirms === true ? { confirms: true as const } : {}) } satisfies Hello);
      if (Array.isArray(m.sessions)) for (const s of m.sessions.slice(0, MAX_SESSIONS)) this.#state(s as Record<string, unknown>);
      this.#changed();
      // What the host may have missed: each in order, on this socket.
      for (const p of this.#pending()) this.#send(ws, p);
      return;
    }
    if (m.t === "session.state" && this.#state(m)) this.#changed();
  }

  webSocketClose() {}
  webSocketError() {}

  /** Keeps a session's state as its host said it. True when its watchers may hear now (an end: once Alto ended it). */
  #state(m: Record<string, unknown>): boolean {
    const id = str(m.id, 64);
    const state = str(m.state, 16) as HostState | undefined;
    if (!id || !state || !STATES.includes(state)) return false;
    // The host has it: a start once it says any state, a stop once it says ended (also of a session forgotten here).
    this.#kv.put("pending", this.#pending().filter((p) => !(p.id === id && (p.t === "session.start" || state === "ended"))));
    const sessions = this.#sessions();
    const s = sessions[id];
    if (!s) return false;
    // Its agent ended here, so the session ends in Alto and goes to Trash. The host forgets it.
    if (state === "ended") {
      delete sessions[id];
      const owner = this.#host()?.owner;
      // Its watchers hear it once Alto ended it, so a page that reads the sessions again finds it gone.
      if (owner) this.ctx.waitUntil(this.#end(id, owner).then(() => this.#changed()));
    } else {
      const conversation = str(m.conversation, 64);
      const error = str(m.error, 300);
      sessions[id] = { id, provider: s.provider, ...(s.folder ? { folder: s.folder } : {}), state, ...(conversation ? { conversation } : {}), ...(error ? { error } : {}), at: s.at };
    }
    this.#keepSessions(sessions);
    return state !== "ended";
  }

  /** Ends a session in Alto. One that couldn't be is logged, and goes on there: the Agents page lists it, on no host, where its person can end it. */
  async #end(id: string, owner: string): Promise<void> {
    await twice(() => this.ctx.exports.AgentSession.getByName(id).end(owner)).catch((e: unknown) => log("session-end-failed", { error: errorKind(e) }));
  }

  #ask(p: Pending) {
    this.#kv.put("pending", [...this.#pending().filter((q) => !(q.t === p.t && q.id === p.id)), p]);
    const ws = this.#socket();
    if (ws) this.#send(ws, p);
  }

  #send(ws: WebSocket, message: unknown) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Closing: it goes again on the next hello.
    }
  }

  #keepSessions(sessions: Record<string, HostSession>) {
    const all = Object.values(sessions);
    if (all.length > MAX_SESSIONS) {
      const gone = all.filter((s) => s.state === "ended" || s.state === "error").sort((a, b) => a.at - b.at).slice(0, all.length - MAX_SESSIONS);
      for (const s of gone) delete sessions[s.id];
    }
    this.#kv.put("sessions", sessions);
  }
}

type Answer = { status: 200; acked: number } | { status: 409; expected: number; reason?: "prefix" } | { status: 413 | 507; error: string };

/** A Claude Code session's file, by its path in ~/.claude/projects: its log, or a tool's output beside it. */
const TRACE_PATH = /^[^/\\]{1,255}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.jsonl|\/tool-results\/[^/\\]{1,255}\.txt)$/;

const PREFIX = 4096;
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const bytesOf = (v: unknown) => new Uint8Array(v as ArrayBuffer);

/**
 * One session's agent log, as raw chunks in order (`rows`), for the Agents page to fold. A log's chunks append at its
 * size, checked against the last PREFIX bytes held (`files.tail`) as trajectory-tail's host does; one at offset 0 starts
 * the file over (its earlier chunks go). A tool output is gathered in `parts` and kept as one row once Complete.
 */
export class AgentTrace extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, tail BLOB, whole INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS rows (seq INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, offset INTEGER NOT NULL, whole INTEGER NOT NULL, data BLOB NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS parts (path TEXT NOT NULL, offset INTEGER NOT NULL, data BLOB NOT NULL)");
  }

  /** Where the session runs (ShellEntry, as it starts it). */
  place(p: { owner: string; host: string; provider: string; folder?: string }) {
    this.ctx.storage.kv.put("place", p);
  }
  placement(owner: string): { host: string; provider: string; folder?: string } | null {
    const p = this.ctx.storage.kv.get<{ owner: string; host: string; provider: string; folder?: string }>("place");
    return p && p.owner === owner ? { host: p.host, provider: p.provider, ...(p.folder ? { folder: p.folder } : {}) } : null;
  }
  #from(host: string) {
    return this.ctx.storage.kv.get<{ host: string }>("place")?.host === host;
  }
  /** The session's owner, when it runs on `host`. */
  ownerOn(host: string): string | null {
    const p = this.ctx.storage.kv.get<{ owner: string; host: string }>("place");
    return p && p.host === host ? p.owner : null;
  }

  acked(host: string, path: string): number | null {
    if (!this.#from(host) || !TRACE_PATH.test(path)) return null;
    const f = this.ctx.storage.sql.exec("SELECT size, whole FROM files WHERE path = ?", path).toArray()[0];
    return f ? (f.size as number) : 0;
  }

  async accept(host: string, path: string, offset: number, bytes: Uint8Array, o: { digest?: string; complete?: boolean; restart?: boolean }): Promise<Answer | null> {
    if (!this.#from(host) || !TRACE_PATH.test(path)) return null;
    const sql = this.ctx.storage.sql;
    const f = sql.exec("SELECT size, tail FROM files WHERE path = ?", path).toArray()[0] as { size: number; tail: ArrayBuffer | null } | undefined;
    if (!path.endsWith(".jsonl")) {
      // A tool's output, written once: its parts until Complete, then one row. From 0 again, it starts over.
      const size = offset === 0 ? 0 : (f?.size ?? 0);
      if (offset !== size) return { status: 409, expected: size };
      if (offset === 0) sql.exec("DELETE FROM parts WHERE path = ?", path);
      if (!this.#room(bytes.length)) return { status: 507, error: "This session's log is full." };
      sql.exec("INSERT INTO parts (path, offset, data) VALUES (?, ?, ?)", path, offset, bytes);
      const total = size + bytes.length;
      sql.exec("INSERT INTO files (path, size, tail, whole) VALUES (?, ?, NULL, 1) ON CONFLICT(path) DO UPDATE SET size = excluded.size", path, total);
      if (o.complete) {
        const parts = sql.exec("SELECT data FROM parts WHERE path = ? ORDER BY offset", path).toArray().map((r) => bytesOf(r.data));
        const all = new Uint8Array(total);
        let at = 0;
        for (const p of parts) all.set(p, (at += p.length) - p.length);
        sql.exec("DELETE FROM parts WHERE path = ?", path);
        // A tailer that started again sends it whole again: one copy is kept.
        sql.exec("DELETE FROM rows WHERE path = ?", path);
        sql.exec("INSERT INTO rows (path, offset, whole, data) VALUES (?, 0, 1, ?)", path, all);
      }
      return { status: 200, acked: total };
    }
    let size = f?.size ?? 0;
    if (o.restart && offset === 0 && size > 0) size = this.#startOver(path);
    if (offset > size) return { status: 409, expected: size };
    if (offset + bytes.length <= size) return { status: 200, acked: size };
    if (offset < size) return { status: 409, expected: size };
    if (size > 0 && o.digest !== undefined && o.digest !== hex(await crypto.subtle.digest("SHA-256", f?.tail ? bytesOf(f.tail) : new Uint8Array(0)))) {
      // Not the file held here (replaced, cut short): it comes again from 0.
      this.#startOver(path);
      return { status: 409, expected: 0, reason: "prefix" };
    }
    if (!this.#room(bytes.length)) return { status: 507, error: "This session's log is full." };
    const held = f?.tail && size > 0 ? bytesOf(f.tail) : new Uint8Array(0);
    const joined = new Uint8Array(held.length + bytes.length);
    joined.set(held);
    joined.set(bytes, held.length);
    const tail = joined.slice(Math.max(0, joined.length - PREFIX));
    sql.exec("INSERT INTO rows (path, offset, whole, data) VALUES (?, ?, 0, ?)", path, offset, bytes);
    sql.exec("INSERT INTO files (path, size, tail, whole) VALUES (?, ?, ?, 0) ON CONFLICT(path) DO UPDATE SET size = excluded.size, tail = excluded.tail", path, size + bytes.length, tail);
    return { status: 200, acked: size + bytes.length };
  }

  #startOver(path: string) {
    this.ctx.storage.sql.exec("DELETE FROM rows WHERE path = ?", path);
    this.ctx.storage.sql.exec("UPDATE files SET size = 0, tail = NULL WHERE path = ?", path);
    return 0;
  }

  /** Whether `more` bytes fit, once the oldest tool outputs are dropped if need be. */
  #room(more: number) {
    const sql = this.ctx.storage.sql;
    const used = () => (sql.exec("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM rows").one().n as number) + (sql.exec("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM parts").one().n as number);
    while (used() + more > TRACE_MAX_BYTES) {
      const oldest = sql.exec("SELECT seq FROM rows WHERE whole = 1 ORDER BY seq LIMIT 1").toArray()[0];
      if (!oldest) return false;
      sql.exec("DELETE FROM rows WHERE seq = ?", oldest.seq);
    }
    return true;
  }

  /** The chunks after `after`, in order, as text, for the session's owner: at most READ_MAX_BYTES of them (`more`). */
  read(owner: string, after: number): { rows: { seq: number; path: string; offset: number; whole: boolean; text: string }[]; more: boolean } | null {
    if (!this.placement(owner)) return null;
    const rows: { seq: number; path: string; offset: number; whole: boolean; text: string }[] = [];
    let bytes = 0;
    const decoder = new TextDecoder();
    for (const r of this.ctx.storage.sql.exec("SELECT seq, path, offset, whole, data FROM rows WHERE seq > ? ORDER BY seq LIMIT 1000", after).toArray()) {
      const data = bytesOf(r.data);
      if (rows.length && bytes + data.length > READ_MAX_BYTES) return { rows, more: true };
      bytes += data.length;
      rows.push({ seq: r.seq as number, path: r.path as string, offset: r.offset as number, whole: r.whole === 1, text: decoder.decode(data) });
    }
    return { rows, more: rows.length === 1000 };
  }

  /** Deletes the log, as its session is deleted (AgentSession #purge). */
  async forget(owner: string) {
    if (this.placement(owner)) await this.ctx.storage.deleteAll();
  }
}

/** The host's own routes (see the top of this file): before any sign-in, on the host's token. Null for any other path. */
export async function agentbaseHostRoute(request: Request, path: string, exports: any, membership: (user: string) => Promise<Membership>): Promise<Response | null> {
  if (!path.startsWith("/agentbase/")) return null;
  const token = parseToken(request);
  const connect = /^\/agentbase\/hosts\/([^/]+)\/connect$/.exec(path);
  if (connect && request.method === "GET") {
    if (!HOST_ID.test(connect[1]!)) return fail("no-host", "No such host.", 404);
    const stub = exports.AgentbaseHost.getByName(connect[1]);
    // Its owner still a member; a token that isn't good (or a removed host) is the host object's to answer.
    const owner: string | null = token ? await stub.ownerOf(token.secret) : null;
    const refused = owner ? await notMember(membership, owner) : undefined;
    return refused ?? stub.fetch(request);
  }
  if (!token) return fail("signed-out", "Send the host's token as the bearer.", 401);
  const host = exports.AgentbaseHost.getByName(token.host);
  const owner: string | null = await host.ownerOf(token.secret);
  if (!owner) return fail("signed-out", "This host's token isn't good: sign in to Agentbase again.", 401);
  const rotate = /^\/agentbase\/hosts\/([^/]+)\/token$/.exec(path);
  if (rotate && request.method === "POST") {
    if (rotate[1] !== token.host) return fail("no-host", "No such host.", 404);
    const refused = await notMember(membership, owner);
    if (refused) return refused;
    const next: string | null = await host.rotate(token.secret);
    if (!next) return fail("signed-out", "This host's token isn't good: sign in to Agentbase again.", 401);
    log("agentbase-host-token-rotated", {});
    return json({ token: next, expires_in: TOKEN_LIFE_MS / 1000 });
  }
  const self = /^\/agentbase\/hosts\/([^/]+)$/.exec(path);
  if (self && request.method === "DELETE") {
    if (self[1] !== token.host) return fail("no-host", "No such host.", 404);
    await host.remove(owner);
    await forgetHostOf(exports, owner, token.host);
    log("agentbase-host-removed", { by: "host" });
    return json({ removed: true });
  }
  const minted = /^\/agentbase\/sessions\/([^/]+)\/token$/.exec(path);
  if (minted && request.method === "POST" && SESSION_ID.test(minted[1]!)) return (await notMember(membership, owner)) ?? sessionToken(exports, owner, token.host, minted[1]!);
  const chunks = /^\/agentbase\/sessions\/([^/]+)\/files\/([^/]+)\/chunks$/.exec(path);
  if (chunks && SESSION_ID.test(chunks[1]!)) {
    let file: string;
    try {
      file = decodeURIComponent(chunks[2]!);
    } catch {
      return fail("bad-path", "Not a file of this session.", 400);
    }
    const trace = exports.AgentTrace.getByName(chunks[1]);
    if (request.method === "GET") {
      const acked: number | null = await trace.acked(token.host, file);
      return acked === null ? fail("not-found", "Not a file of a session on this host.", 404) : json({ acked });
    }
    if (request.method === "POST") {
      const offset = Number(request.headers.get("offset"));
      if (!Number.isSafeInteger(offset) || offset < 0) return fail("bad-offset", "Send the chunk's Offset.", 400);
      const bytes = await readRequestCapped(request, CHUNK_MAX_BYTES);
      if (!bytes) return fail("too-big", `A chunk is at most ${CHUNK_MAX_BYTES >> 20} MB.`, 413);
      const answer: Answer | null = await trace.accept(token.host, file, offset, bytes, {
        ...(request.headers.get("prefix-digest") ? { digest: request.headers.get("prefix-digest")! } : {}),
        complete: request.headers.get("complete") === "1",
        restart: request.headers.get("restart") === "1",
      });
      if (!answer) return fail("not-found", "Not a file of a session on this host.", 404);
      if ("error" in answer) return fail("full", answer.error, answer.status);
      return json(answer.status === 200 ? { acked: answer.acked } : { expected: answer.expected, ...(answer.reason ? { reason: answer.reason } : {}) }, answer.status);
    }
  }
  return fail("not-found", "No such call.", 404);
}

/**
 * agentbase headers: an hour-long token for a session's MCP server, for the agent of a session that runs on this host,
 * of the session's grant for the host (SessionCore hostGrant), signed as the token endpoint signs one. The host keeps no
 * refresh token: its own token is what it shows each time.
 */
async function sessionToken(exports: any, owner: string, host: string, id: string): Promise<Response> {
  let made: { grant: string; url: string; role?: Role } | null;
  try {
    if ((await exports.AgentTrace.getByName(id).ownerOn(host)) !== owner) return fail("not-found", "Not a session on this host.", 404);
    const stub = exports.AgentbaseHost.getByName(host);
    // Only while its agent may run: not after the host said it ended or never started.
    const s: HostSession | null = await stub.session(id);
    if (!s || s.state === "ended" || s.state === "error") return fail("no-session", "This session's agent isn't running on this host.", 404);
    const name: string = (await stub.view(owner))?.name ?? "host";
    made = await exports.AgentSession.getByName(id).hostGrant(owner, `Agent on ${name}`);
  } catch {
    // An object may run the build before this route for a few minutes after a deploy.
    return fail("try-again", "Alto is updating: try again in a minute.", 503);
  }
  if (!made) return fail("no-session", "This session ended.", 404);
  const { signing } = await platformKeys(exports);
  const { token: access } = await signPlatformJwt(
    signing,
    FILE_TOKEN_TYPE,
    // The grant's role (a session object on the build before roles says none: its grants are all the owner's)
    { iss: new URL(made.url).origin, sub: owner, aud: made.url, client_id: AGENTBASE_CLIENT, role: made.role ?? "owner", app: SESSION_APP, lw: id, gid: made.grant },
    OAUTH.accessS,
  );
  log("agentbase-session-token", {});
  return json({ access_token: access, token_type: "Bearer", expires_in: OAUTH.accessS });
}

/** POST /cli/agentbase/hosts { name, platform }: agentbase login adds the machine, on the person's device login. */
export async function registerHost(user: string, exports: any, body: { name?: unknown; platform?: unknown } | null): Promise<Response> {
  const name = cleanText(body?.name, 64) ?? "Host";
  const platform = typeof body?.platform === "string" && ["darwin", "linux", "win32"].includes(body.platform) ? body.platform : "other";
  const id = `ah_${randomId(16)}`;
  const secret = randomId(32);
  const ws = exports.Workspace.getByName(user);
  try {
    // Undefined from a Workspace on the build before the refusal: noted.
    if ((await ws.noteAgentbaseHost(id)) === false) return fail("too-many", "You have as many computers here as Alto keeps. Remove one you no longer use on Alto's Agents page, then add this one.", 409);
  } catch {
    // Its Workspace may run the build before hosts for a few minutes after a deploy.
    return fail("try-again", "Alto is updating: try again in a minute.", 503);
  }
  if (!(await exports.AgentbaseHost.getByName(id).register({ id, owner: user, name, platform, tokenHash: await sha256B64(secret) }))) return fail("try-again", "Try again.", 503);
  log("agentbase-host-added", { platform });
  return json({ id, token: `${id}.${secret}`, name }, 201);
}

/** Ends a session for its person: to Trash (AgentSession.end), its agent stopped on its host. Answers whether it was going on. */
export async function trashSession(exports: any, user: string, id: string): Promise<boolean> {
  const ended: boolean = await exports.AgentSession.getByName(id).end(user);
  const placed: { host: string } | null = ended ? await exports.AgentTrace.getByName(id).placement(user) : null;
  // Now, or when the host connects again.
  if (placed && HOST_ID.test(placed.host)) await exports.AgentbaseHost.getByName(placed.host).stop(user, id);
  return ended;
}

/** Deletes a session for good, without Trash, whether it goes on or ended: one that never started. Throws when some of it is left, which Alto then tries again. */
export async function deleteSession(exports: any, user: string, id: string): Promise<void> {
  await trashSession(exports, user, id);
  const session = exports.AgentSession.getByName(id);
  if ((await session.purge(user)) === "later") throw new Error("The session couldn't be deleted yet.");
  // Gone before, and still listed.
  if ((await session.view(user)) === null) await forgetGone(exports, user, id);
}

/** A session that is no more: its agent's log, if one was left, then where its person's Workspace lists it. */
async function forgetGone(exports: any, user: string, id: string): Promise<void> {
  await exports.AgentTrace.getByName(id).forget(user);
  await exports.Workspace.getByName(user).forgetSession(id);
}

/** What `call` answers, asked again at once where it failed: an object that restarts for a deploy fails what it was doing. */
export const twice = <T>(call: () => Promise<T>): Promise<T> => call().catch(call);

/** An error by its class alone: its message can hold what people wrote. */
export const errorKind = (e: unknown) => (e instanceof Error ? e.name : typeof e);

/** A session as the Agents page lists it (SessionCore.view); one that couldn't be read now as it was last read, marked `unread`. */
type ListedSession = SessionView | (KeptSession & { unread: true });
type SessionView = NonNullable<ReturnType<SessionCore["view"]>>;
/** What a person's Workspace keeps of a session: its view without its agents, its log's count and its files' tools, which nothing may take from a copy. */
export type KeptSession = Omit<SessionView, "agents" | "logCount" | "files"> & { files: Omit<SessionView["files"][number], "off" | "tools" | "readOnlyTools" | "events">[] };

const keptOf = ({ agents: _a, logCount: _n, files, ...v }: SessionView): KeptSession => ({ ...v, files: files.map(({ off: _o, tools: _t, readOnlyTools: _r, events: _e, ...f }) => f) });

/**
 * Keeps a session as it was just read, in its person's Workspace: for the list to show when the session can't be read
 * (liveSessions). `was`: what is kept of it now, when that is known. One that couldn't be kept is kept by the next read.
 */
export async function keepSession(exports: any, user: string, v: SessionView, was?: KeptSession): Promise<void> {
  const kept = keptOf(v);
  if (JSON.stringify(kept) === JSON.stringify(was)) return;
  await exports.Workspace.getByName(user).keepSession(kept).catch((e: unknown) => log("session-keep-failed", { error: errorKind(e) }));
}

/**
 * The person's sessions that go on, newest first. Only one that says it ended, or that is gone, is left out, so who
 * reads the list may take one that isn't in it for ended. One that couldn't be read is in it as it was last read
 * (`unread`), however long that lasts; `unread` beside the list has the ids of those nothing is kept of. Never an
 * error for all: one that is damaged for good would take the others with it. One noted that ended goes to Trash, and
 * one gone is forgotten.
 */
export async function liveSessions(exports: any, user: string): Promise<{ sessions: ListedSession[]; unread: string[] }> {
  const noted: { id: string; kept?: KeptSession }[] = await exports.Workspace.getByName(user).notedSessions();
  let error: unknown;
  const views: (SessionView | null | undefined)[] = await Promise.all(noted.map(({ id }) => twice(() => exports.AgentSession.getByName(id).view(user) as Promise<SessionView | null>).catch((e: unknown) => void (error = e))));
  const failed = views.filter((v) => v === undefined).length;
  if (failed) log("session-read-failed", { sessions: failed, error: errorKind(error) });
  await Promise.all(
    views.map(async (v, i) => {
      const { id, kept } = noted[i]!;
      try {
        if (v === null) await forgetGone(exports, user, id);
        else if (v?.ended !== undefined) await exports.AgentSession.getByName(id).trash(user);
        else if (v) await keepSession(exports, user, v, kept);
      } catch (e) {
        // It stays noted: the next read of the list tries again.
        log("session-trash-failed", { error: errorKind(e) });
      }
    }),
  );
  return {
    sessions: views.flatMap((v, i): ListedSession[] => (v === undefined ? (noted[i]!.kept ? [{ ...noted[i]!.kept!, unread: true as const }] : []) : v && v.ended === undefined ? [v] : [])),
    unread: noted.flatMap(({ id, kept }, i) => (views[i] === undefined && !kept ? [id] : [])),
  };
}

/** The person's hosts, each as AgentbaseHost.view says; a host gone is forgotten. Throws when they can't be read: none is an answer. */
export async function hostViews(exports: any, user: string): Promise<HostView[]> {
  const ids: string[] = await exports.Workspace.getByName(user).agentbaseHosts();
  const views = await Promise.all(ids.map((id) => exports.AgentbaseHost.getByName(id).view(user) as Promise<HostView | null>));
  for (const [i, v] of views.entries()) if (v === null) await forgetHostOf(exports, user, ids[i]!);
  return views.filter((v): v is HostView => v !== null);
}

export async function removeHost(exports: any, user: string, id: string): Promise<boolean> {
  if (!HOST_ID.test(id) || !(await exports.AgentbaseHost.getByName(id).remove(user))) return false;
  await forgetHostOf(exports, user, id);
  log("agentbase-host-removed", { by: "owner" });
  return true;
}

type Membership = "member" | "not-member" | "unknown" | "not-in-discord";

/** A refusal when the host's owner is no longer a member (or that can't be told now); undefined when they are. */
async function notMember(membership: (user: string) => Promise<Membership>, owner: string): Promise<Response | undefined> {
  const m = await membership(owner);
  if (m === "member") return undefined;
  log("agentbase-host-membership", { membership: m });
  if (m === "not-in-discord") return fail("discord-required", DISCORD_REQUIRED, 403);
  return m === "not-member" ? fail("not-a-member", "This host's owner isn't a member of Alto now.", 403) : fail("try-again", "Alto couldn't check membership just now: try again in a minute.", 503);
}

/** One that stays noted is forgotten when the hosts are next read. */
const forgetHostOf = (exports: any, user: string, id: string) => exports.Workspace.getByName(user).forgetAgentbaseHost(id).catch(() => {});

/** What POST /agents takes to start a session on a host, checked; a string says what is wrong. */
export function hostStartOf(body: Record<string, unknown>): { host: string; provider: string; folder?: string; prompt?: string } | string {
  if (typeof body.host !== "string" || !HOST_ID.test(body.host)) return "Name the host by its id.";
  const provider = body.provider ?? "claude";
  if (typeof provider !== "string" || !(PROVIDERS as readonly string[]).includes(provider)) return "A host runs Claude Code (provider claude).";
  if (body.folder !== undefined && (typeof body.folder !== "string" || body.folder.length > 1024)) return "folder is a path on the host.";
  if (body.prompt !== undefined && (typeof body.prompt !== "string" || body.prompt.length > PROMPT_MAX)) return `prompt is text, at most ${PROMPT_MAX} characters.`;
  const folder = typeof body.folder === "string" && body.folder.trim() ? body.folder.trim() : undefined;
  const prompt = typeof body.prompt === "string" && body.prompt.trim() ? body.prompt : undefined;
  return { host: body.host, provider, ...(folder ? { folder } : {}), ...(prompt ? { prompt } : {}) };
}
