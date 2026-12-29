// Live files (workers/dashboard/src/files/livefile/protocol.ts): one LiveFile Durable Object per file.
// No owner and no account: the link's key is the only credential, and the
// cloud keeps only its hash. The object stores the app's DID, a build hint,
// the file's text, its revision and when it was stored (`at`, protocol.ts), and
// relays every write to everyone else who has the file open, over hibernatable
// WebSockets.
//
// ShellEntry (shell-entry.ts) reaches it, through the dashboard worker:
//   POST /api/cloud/files               create { app, data, hash? } → { id, key }; signed in only, and rate-limited
//                                       per client IP (FileQuota). Links from before December 27, 2026 were made
//                                       by anyone, and work as they did
//   GET  /api/cloud/files/<id>          { app, hash, rev, data }; the key in x-alto-file-key
//   GET  /api/cloud/files/<id>/connect  WebSocket; the key in the subprotocol alto.file-key.<key>.
//                                       ?watch only hears the file, and doesn't count as having it open
//   PUT  /api/cloud/files/<id>          { data, baseRev? } → { rev }; the key in x-alto-file-key.
//                                       With baseRev, 409 { rev, data } unless it is the current rev.
//   GET  /api/cloud/files/<id>?revisions  { revisions: [{ rev, at, bytes, hour? }] }, newest first: the texts kept
//   PUT  /api/cloud/files/<id>          { restore: rev } → { rev }: that earlier text, as a new write
//
// Whoever has the link may write, so may empty the file. The history must survive any burst of writes from a link
// holder: before a write, the text it replaces is kept once per hour (the hour's first write), and those hourly
// revisions go only by age (HISTORY_HOURS), never to make room, so no number of writes pushes them out. Besides them,
// the last SHRINK_KEPT texts a write cut to less than half are kept (a burst can push those out; the hourly ones stay).
// Any of them can be restored. There is no DELETE. Files nobody opened for GC_DAYS are deleted by their own alarm.
import { DurableObject } from "cloudflare:workers";
import { loggedAlarm } from "../../alarm-error";
import { readJson, readRequestCapped } from "../../platform/bodies";
import { CLIENT_IP_HEADER } from "../../../../packages/protocol/src/cloud-headers";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import {
  FILE_ID_BYTES,
  FILE_KEY_BYTES,
  FILE_KEY_HEADER,
  FILE_PROTOCOL,
  GC_MS,
  MAX_FILE_BYTES,
  MAX_PEERS,
  MAX_WATCHERS,
  WATCH,
  allowCreate,
  byteLength,
  FILE_ID_RE,
  FILE_KEY_PROTOCOL,
  gcDecision,
  ipBucket,
  parseClientMessage,
  type FileMessage,
} from "../../../dashboard/src/files/livefile/protocol";
import { hashKey, keyFromProtocols, randomToken } from "./room-keys";
import { timingSafeEqual } from "../../b64";
import { fail, json } from "../../answers";
import { BUNDLE_HASH } from "../../../../packages/app-bundle/src/swbn/integrity";

interface Meta {
  app: string;
  hash?: string;
  keyHash: string;
  rev: number;
  /** When the text was stored (ms): one later for each write, so no two share it. Files from before it have it from their next open. */
  at?: number;
  openedAt: number;
}

/** Hourly revisions are kept this long; texts a write cut to less than half, this many. */
const HISTORY_HOURS = 24;
const SHRINK_KEPT = 3;
const HOUR_MS = 3600_000;
/**
 * A kept revision, its text under "snapshot:<rev>"; "snapshots" lists them, newest first. `hour`: the hour (since the
 * epoch) whose first write kept it, else a write that shrank the text kept it.
 */
type Snapshot = { rev: number; at: number; bytes: number; hour?: number };

/** When a write stored now is: the clock, or one past the write before if the clock isn't past it. */
const nextAt = (meta: Meta) => Math.max(Date.now(), (meta.at ?? 0) + 1);


const TOO_BIG = `Files are capped at ${MAX_FILE_BYTES / 1024} KB.`;
const tooBig = () => fail("too-big", TOO_BIG, 413);
/**
 * The most a request carrying a file may be: its text with every byte escaped to two in JSON (quotes, backslashes,
 * newlines), and room for the rest. Text heavy in control characters (six bytes escaped) can be refused below 512 KB.
 */
const MAX_REQUEST_BYTES = MAX_FILE_BYTES * 2 + 4096;
const FILE_ROUTE = new RegExp(`^/files/(${FILE_ID_RE.source.slice(1, -1)})(/connect)?$`);

export class LiveFile extends DurableObject {
  #meta(): Meta | undefined {
    return this.ctx.storage.kv.get<Meta>("meta");
  }

  async create(init: { app: string; hash?: string; keyHash: string; data: string }): Promise<boolean> {
    if (this.#meta()) return false;
    const now = Date.now();
    this.ctx.storage.kv.put("meta", { app: init.app, ...(init.hash ? { hash: init.hash } : {}), keyHash: init.keyHash, rev: 1, at: now, openedAt: now } satisfies Meta);
    this.ctx.storage.kv.put("data", init.data);
    await this.ctx.storage.setAlarm(now + GC_MS);
    return true;
  }

  /**
   * Before a write of `next` over the text now (`meta.rev`): keeps that text when it is this hour's first write, or
   * `next` is less than half of it (a board emptied or cut down). Hourly ones go only past HISTORY_HOURS, so writes
   * never push them out; shrink ones past SHRINK_KEPT. Synchronous, with the write after it: no other call comes between.
   */
  #keep(meta: Meta, current: string, next: string) {
    if (!current) return;
    const now = Date.now();
    const hour = Math.floor(now / HOUR_MS);
    let list = this.ctx.storage.kv.get<Snapshot[]>("snapshots") ?? [];
    const entry = { rev: meta.rev, at: meta.at ?? now, bytes: byteLength(current) };
    const add: Snapshot[] = [];
    if (!list.some((k) => k.hour === hour)) add.push({ ...entry, hour });
    if (byteLength(next) * 2 < byteLength(current) && !list.some((k) => k.hour === undefined && k.rev === meta.rev)) add.push(entry);
    if (!add.length) return;
    if (!list.some((k) => k.rev === meta.rev)) this.ctx.storage.kv.put(`snapshot:${meta.rev}`, current);
    list = [...add, ...list];
    const shrinks = list.filter((k) => k.hour === undefined);
    const gone = new Set([...list.filter((k) => k.hour !== undefined && k.hour <= hour - HISTORY_HOURS), ...shrinks.slice(SHRINK_KEPT)]);
    list = list.filter((k) => !gone.has(k));
    for (const k of gone) if (!list.some((o) => o.rev === k.rev)) this.ctx.storage.kv.delete(`snapshot:${k.rev}`);
    this.ctx.storage.kv.put("snapshots", list);
  }

  /** Marks the file opened now: the GC clock starts again. */
  async #opened(meta: Meta) {
    meta.openedAt = Date.now();
    this.ctx.storage.kv.put("meta", meta);
    await this.ctx.storage.setAlarm(meta.openedAt + GC_MS);
  }

  async #check(key: string | undefined | null): Promise<Meta | Response> {
    const meta = this.#meta();
    // Unknown file and wrong key look the same.
    if (!meta || !key || !timingSafeEqual(await hashKey(key), meta.keyHash)) return fail("not-found", "No such file, or the link is incomplete.", 404);
    return meta;
  }

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
    const meta = await this.#check(upgrade ? keyFromProtocols(request.headers.get("sec-websocket-protocol"), FILE_KEY_PROTOCOL) : request.headers.get(FILE_KEY_HEADER));
    if (meta instanceof Response) return meta;
    if (request.method === "PUT") return this.#put(meta, request);
    const at = (meta.at ??= Date.now());
    await this.#opened(meta);
    if (!upgrade && new URL(request.url).searchParams.has("revisions")) return json({ revisions: this.ctx.storage.kv.get<Snapshot[]>("snapshots") ?? [] });
    const data = this.ctx.storage.kv.get<string>("data") ?? "";
    if (!upgrade) return json({ app: meta.app, hash: meta.hash ?? null, rev: meta.rev, data });

    const watches = new URL(request.url).searchParams.has(WATCH);
    if (watches ? this.ctx.getWebSockets(WATCH).length >= MAX_WATCHERS : this.#peers() >= MAX_PEERS) return fail("full", "Too many people have this file open.", 429);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, watches ? [WATCH] : []);
    const peers = this.#peers();
    this.#send(server, { t: "welcome", rev: meta.rev, data, peers, at });
    if (!watches) this.#broadcast({ t: "peers", peers }, server);
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": FILE_PROTOCOL } } as ResponseInit);
  }

  /** A write over plain HTTP (agents): compare-and-set when baseRev is given; or { restore: rev }, a kept revision. */
  async #put(checked: Meta, request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { data?: unknown; baseRev?: unknown; restore?: unknown } | null;
    // Read again after the await: a write over a socket may have come meanwhile.
    const meta = this.#meta() ?? checked;
    if (body && typeof body.restore === "number") {
      const kept = this.ctx.storage.kv.get<string>(`snapshot:${body.restore}`);
      if (kept === undefined) return fail("no-revision", "This file keeps no such revision: GET ?revisions lists them.", 404);
      body.data = kept;
    }
    if (typeof body?.data !== "string") return fail("bad-request", "Send { data, baseRev? } or { restore }.", 400);
    if (body.baseRev !== undefined && typeof body.baseRev !== "number") return fail("bad-request", "baseRev is a number.", 400);
    if (byteLength(body.data) > MAX_FILE_BYTES) return tooBig();
    const current = this.ctx.storage.kv.get<string>("data") ?? "";
    if (body.baseRev !== undefined && body.baseRev !== meta.rev) {
      return json({ error: "conflict", message: "The file changed since baseRev.", rev: meta.rev, data: current }, 409);
    }
    if (body.data !== current) {
      this.#keep(meta, current, body.data);
      meta.rev++;
      meta.at = nextAt(meta);
      this.ctx.storage.kv.put("data", body.data);
      this.#broadcast({ t: "data", rev: meta.rev, data: body.data, at: meta.at });
    }
    await this.#opened(meta);
    return json({ rev: meta.rev });
  }

  /** Whether this connection only hears the file (protocol.ts WATCH). */
  #watches(ws: WebSocket): boolean {
    return this.ctx.getTags(ws).includes(WATCH);
  }

  /** How many have the file open, less `except`: those that only watch aren't among them. */
  #peers(except?: WebSocket): number {
    return this.ctx.getWebSockets().filter((ws) => ws !== except && !this.#watches(ws)).length;
  }

  #send(ws: WebSocket, msg: FileMessage | string) {
    try {
      ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
    } catch {
      // Closing.
    }
  }

  #broadcast(msg: FileMessage, except?: WebSocket) {
    const raw = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.#send(ws, raw);
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const meta = this.#meta();
    if (!meta) return ws.close(4000, "gone");
    if (this.#watches(ws)) return this.#send(ws, { t: "error", code: "bad-message", message: "This connection only watches the file." });
    const msg = typeof raw === "string" ? parseClientMessage(raw) : undefined;
    if (!msg) return this.#send(ws, { t: "error", code: "bad-message", message: "Not understood." });
    if (byteLength(msg.data) > MAX_FILE_BYTES) {
      return this.#send(ws, { t: "error", code: "too-big", message: TOO_BIG });
    }
    const current = this.ctx.storage.kv.get<string>("data") ?? "";
    if (msg.over !== undefined && msg.over !== meta.rev) {
      const at = (meta.at ??= Date.now());
      // Sent again after its answer was lost, it is there already.
      return this.#send(ws, msg.data === current ? { t: "ack", rev: meta.rev, at } : { t: "stale", rev: meta.rev, data: current, at });
    }
    this.#keep(meta, current, msg.data);
    meta.rev++;
    meta.at = nextAt(meta);
    this.ctx.storage.kv.put("data", msg.data);
    this.ctx.storage.kv.put("meta", meta);
    this.#send(ws, { t: "ack", rev: meta.rev, at: meta.at });
    this.#broadcast({ t: "data", rev: meta.rev, data: msg.data, at: meta.at }, ws);
  }

  async webSocketClose(ws: WebSocket) {
    this.#gone(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.#gone(ws);
  }

  #gone(ws: WebSocket) {
    if (!this.#watches(ws)) this.#broadcast({ t: "peers", peers: this.#peers(ws) }, ws);
  }

  async alarm() {
    await loggedAlarm("LiveFile", async () => {
      const meta = this.#meta();
      if (!meta) return;
      const d = gcDecision(meta.openedAt, Date.now(), this.ctx.getWebSockets().length);
      if (d.delete) {
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
      } else {
        await this.ctx.storage.setAlarm(d.at);
      }
    });
  }
}

/** One per client IP bucket: when it made files in the last day, for the creation limits. Others count its uploads of apps' secrets (shell-entry.ts) and its drafts without an account (guest.ts). */
export class FileQuota extends DurableObject {
  async take(most?: { hour: number; day: number }): Promise<{ ok: boolean; retryAfter?: number }> {
    const r = allowCreate(this.ctx.storage.kv.get<number[]>("times") ?? [], Date.now(), most);
    // One refused changes nothing: a flood of them writes no row.
    if (!r.ok) return { ok: false, ...(r.retryAfter !== undefined ? { retryAfter: r.retryAfter } : {}) };
    this.ctx.storage.kv.put("times", r.times);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + QUOTA_MS);
    return { ok: true };
  }
  alarm(): Promise<void> {
    return loggedAlarm("FileQuota", () => this.tidy());
  }
  /** A day after the last one, nothing of it is left. */
  async tidy(): Promise<void> {
    const last = Math.max(0, ...(this.ctx.storage.kv.get<number[]>("times") ?? []));
    if (Date.now() < last + QUOTA_MS) await this.ctx.storage.setAlarm(last + QUOTA_MS);
    else await this.ctx.storage.deleteAll();
  }
}
/** How far back allowCreate counts. */
const QUOTA_MS = 24 * 3600_000;

/** Every page that still asks with no sign-in hears this: old tabs, and apps from before. A signed-in one whose tab is old asks without it too. */
export const SHARE_SIGNED_IN = "Sharing takes an Alto account now. Sign in to share this. If you are signed in, reload Alto and try again.";

/** POST /files, for someone signed in: a new live file. */
export async function createLiveFile(request: Request, exports: any): Promise<Response> {
  const body = (await readJson(request, MAX_REQUEST_BYTES)) as { app?: unknown; data?: unknown; hash?: unknown } | null | undefined;
  if (body === undefined) return tooBig();
  const app = typeof body?.app === "string" ? body.app : "";
  const data = typeof body?.data === "string" ? body.data : undefined;
  const hash = typeof body?.hash === "string" && BUNDLE_HASH.test(body.hash) ? body.hash : undefined;
  if (!parseDid(app)) return fail("bad-did", "Name the file's app by its DID.", 400);
  if (data === undefined) return fail("bad-request", "A file needs data (text).", 400);
  if (byteLength(data) > MAX_FILE_BYTES) return tooBig();
  const ip = request.headers.get(CLIENT_IP_HEADER) ?? "unknown";
  const quota = await exports.FileQuota.getByName(ipBucket(ip)).take();
  if (!quota.ok) {
    return json({ error: "rate-limited", message: "Too many new files from this network. Try again later." }, 429, { "Retry-After": String(quota.retryAfter ?? 3600) });
  }
  const key = randomToken(FILE_KEY_BYTES);
  const keyHash = await hashKey(key);
  for (let i = 0; i < 4; i++) {
    const id = randomToken(FILE_ID_BYTES);
    if (await exports.LiveFile.getByName(id).create({ app, hash, keyHash, data })) return json({ id, key }, 201);
  }
  return fail("error", "Could not name the file. Try again.", 500);
}

/** ShellEntry's routes of a live file that is there: its link is the credential, with no sign-in. */
export async function liveFileRoute(request: Request, path: string, exports: any): Promise<Response | undefined> {
  const m = FILE_ROUTE.exec(path);
  if (!m) return undefined;
  if (request.method !== "GET" && !(request.method === "PUT" && !m[2])) return fail("method", "Not allowed.", 405);
  const file = exports.LiveFile.getByName(m[1]);
  const headers = new Headers();
  if (m[2]) {
    for (const name of ["upgrade", "connection", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"]) {
      const v = request.headers.get(name);
      if (v) headers.set(name, v);
    }
    if (headers.get("upgrade")?.toLowerCase() !== "websocket") return fail("upgrade", "Connect with a WebSocket.", 426);
  } else {
    const key = request.headers.get(FILE_KEY_HEADER);
    if (key) headers.set(FILE_KEY_HEADER, key);
  }
  if (request.method === "PUT") {
    const body = await readRequestCapped(request, MAX_REQUEST_BYTES);
    if (!body) return tooBig();
    return file.fetch(new Request(request.url, { method: "PUT", headers, body }));
  }
  return file.fetch(new Request(request.url, { method: request.method, headers }));
}
