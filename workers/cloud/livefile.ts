// Live files (workers/dashboard/src/livefile/protocol.ts): one LiveFile Durable Object per file.
// No owner and no account: the link's key is the only credential, and the
// cloud keeps only its hash. The object stores the app's DID, a build hint,
// the file's text and its revision, and relays every write to everyone else
// who has the file open, over hibernatable WebSockets.
//
// ShellEntry (worker.ts) reaches it, through the dashboard worker:
//   POST /api/cloud/files               create { app, data, hash? } → { id, key }; no sign-in,
//                                       rate-limited per client IP (FileQuota)
//   GET  /api/cloud/files/<id>          { app, hash, rev, data }; the key in x-appos-file-key
//   GET  /api/cloud/files/<id>/connect  WebSocket; the key in the subprotocol appos.file-key.<key>
//   PUT  /api/cloud/files/<id>          { data, baseRev? } → { rev }; the key in x-appos-file-key.
//                                       With baseRev, 409 { rev, data } unless it is the current rev.
//   DELETE /api/cloud/files/<id>        deletes it; the key in x-appos-file-key (whoever has
//                                       the link may edit, so may delete)
//
// Files nobody opened for GC_DAYS are deleted by their own alarm.
import { DurableObject } from "cloudflare:workers";
import { parseDid } from "../dashboard/src/lib/swbn/identity";
import {
  FILE_ID_BYTES,
  FILE_KEY_BYTES,
  FILE_KEY_HEADER,
  FILE_PROTOCOL,
  GC_MS,
  MAX_FILE_BYTES,
  MAX_PEERS,
  allowCreate,
  byteLength,
  gcDecision,
  hashKey,
  ipBucket,
  keyFromProtocols,
  parseClientMessage,
  randomToken,
  sameHash,
  type FileMessage,
} from "../dashboard/src/livefile/protocol";

interface Meta {
  app: string;
  hash?: string;
  keyHash: string;
  rev: number;
  created: number;
  openedAt: number;
}

/** Set by the dashboard worker from CF-Connecting-IP (anything the client sent is dropped). */
const CLIENT_IP_HEADER = "x-appos-client-ip";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
const fail = (error: string, message: string, status: number, headers: Record<string, string> = {}) =>
  json({ error, message }, status, headers);

export class LiveFile extends DurableObject {
  #meta(): Meta | undefined {
    return this.ctx.storage.kv.get<Meta>("meta");
  }

  async create(init: { app: string; hash?: string; keyHash: string; data: string }): Promise<boolean> {
    if (this.#meta()) return false;
    const now = Date.now();
    this.ctx.storage.kv.put("meta", { app: init.app, ...(init.hash ? { hash: init.hash } : {}), keyHash: init.keyHash, rev: 1, created: now, openedAt: now } satisfies Meta);
    this.ctx.storage.kv.put("data", init.data);
    await this.ctx.storage.setAlarm(now + GC_MS);
    return true;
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
    if (!meta || !key || !sameHash(await hashKey(key), meta.keyHash)) return fail("not-found", "No such file, or the link is incomplete.", 404);
    return meta;
  }

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
    const meta = await this.#check(upgrade ? keyFromProtocols(request.headers.get("sec-websocket-protocol")) : request.headers.get(FILE_KEY_HEADER));
    if (meta instanceof Response) return meta;
    if (request.method === "DELETE") {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(4000, "gone");
        } catch {
          // Already closing.
        }
      }
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    if (request.method === "PUT") return this.#put(meta, request);
    await this.#opened(meta);
    const data = this.ctx.storage.kv.get<string>("data") ?? "";
    if (!upgrade) return json({ app: meta.app, hash: meta.hash ?? null, rev: meta.rev, data });

    if (this.ctx.getWebSockets().length >= MAX_PEERS) return fail("full", "Too many people have this file open.", 429);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    const peers = this.ctx.getWebSockets().length;
    this.#send(server, { t: "welcome", rev: meta.rev, data, peers });
    this.#broadcast({ t: "peers", peers }, server);
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": FILE_PROTOCOL } } as ResponseInit);
  }

  /** A write over plain HTTP (agents): compare-and-set when baseRev is given. */
  async #put(meta: Meta, request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { data?: unknown; baseRev?: unknown } | null;
    if (typeof body?.data !== "string") return fail("bad-request", "Send { data, baseRev? }.", 400);
    if (body.baseRev !== undefined && typeof body.baseRev !== "number") return fail("bad-request", "baseRev is a number.", 400);
    if (byteLength(body.data) > MAX_FILE_BYTES) return fail("too-big", `Files are capped at ${MAX_FILE_BYTES / 1024} KB.`, 413);
    const current = this.ctx.storage.kv.get<string>("data") ?? "";
    if (body.baseRev !== undefined && body.baseRev !== meta.rev) {
      return json({ error: "conflict", message: "The file changed since baseRev.", rev: meta.rev, data: current }, 409);
    }
    if (body.data !== current) {
      meta.rev++;
      this.ctx.storage.kv.put("data", body.data);
      this.#broadcast({ t: "data", rev: meta.rev, data: body.data });
    }
    await this.#opened(meta);
    return json({ rev: meta.rev });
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
    const msg = typeof raw === "string" ? parseClientMessage(raw) : undefined;
    if (!msg) return this.#send(ws, { t: "error", code: "bad-message", message: "Not understood." });
    if (byteLength(msg.data) > MAX_FILE_BYTES) {
      return this.#send(ws, { t: "error", code: "too-big", message: `Files are capped at ${MAX_FILE_BYTES / 1024} KB.` });
    }
    meta.rev++;
    this.ctx.storage.kv.put("data", msg.data);
    this.ctx.storage.kv.put("meta", meta);
    this.#send(ws, { t: "ack", rev: meta.rev });
    this.#broadcast({ t: "data", rev: meta.rev, data: msg.data }, ws);
  }

  async webSocketClose(ws: WebSocket) {
    this.#gone(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.#gone(ws);
  }

  #gone(ws: WebSocket) {
    const peers = this.ctx.getWebSockets().filter((o) => o !== ws).length;
    this.#broadcast({ t: "peers", peers }, ws);
  }

  async alarm() {
    const meta = this.#meta();
    if (!meta) return;
    const d = gcDecision(meta.openedAt, Date.now(), this.ctx.getWebSockets().length);
    if (d.delete) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    } else {
      await this.ctx.storage.setAlarm(d.at);
    }
  }
}

/** One per client IP bucket: when it made files, for the creation limits. */
export class FileQuota extends DurableObject {
  async take(): Promise<{ ok: boolean; retryAfter?: number }> {
    const r = allowCreate(this.ctx.storage.kv.get<number[]>("times") ?? [], Date.now());
    this.ctx.storage.kv.put("times", r.times);
    return { ok: r.ok, ...(r.retryAfter !== undefined ? { retryAfter: r.retryAfter } : {}) };
  }
}

/** ShellEntry's live file routes. */
export async function liveFileRoute(request: Request, path: string, exports: any): Promise<Response | undefined> {
  if (path === "/files") {
    if (request.method !== "POST") return fail("method", "Not allowed.", 405);
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_FILE_BYTES * 2 + 4096) return fail("too-big", `Files are capped at ${MAX_FILE_BYTES / 1024} KB.`, 413);
    const body = (await request.json().catch(() => null)) as { app?: unknown; data?: unknown; hash?: unknown } | null;
    const app = typeof body?.app === "string" ? body.app : "";
    const data = typeof body?.data === "string" ? body.data : undefined;
    const hash = typeof body?.hash === "string" && /^[0-9a-f]{128}$/.test(body.hash) ? body.hash : undefined;
    if (!parseDid(app)) return fail("bad-did", "Name the file's app by its DID.", 400);
    if (data === undefined) return fail("bad-request", "A file needs data (text).", 400);
    if (byteLength(data) > MAX_FILE_BYTES) return fail("too-big", `Files are capped at ${MAX_FILE_BYTES / 1024} KB.`, 413);
    const ip = request.headers.get(CLIENT_IP_HEADER) ?? "unknown";
    const quota = await exports.FileQuota.getByName(ipBucket(ip)).take();
    if (!quota.ok) {
      return fail("rate-limited", "Too many new files from this network. Try again later.", 429, { "Retry-After": String(quota.retryAfter ?? 3600) });
    }
    const key = randomToken(FILE_KEY_BYTES);
    const keyHash = await hashKey(key);
    for (let i = 0; i < 4; i++) {
      const id = randomToken(FILE_ID_BYTES);
      if (await exports.LiveFile.getByName(id).create({ app, hash, keyHash, data })) return json({ id, key }, 201);
    }
    return fail("error", "Could not name the file. Try again.", 500);
  }
  const m = /^\/files\/([A-Za-z0-9_-]{11})(\/connect)?$/.exec(path);
  if (!m) return undefined;
  if (request.method !== "GET" && !(["DELETE", "PUT"].includes(request.method) && !m[2])) return fail("method", "Not allowed.", 405);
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
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_FILE_BYTES * 2 + 4096) return fail("too-big", `Files are capped at ${MAX_FILE_BYTES / 1024} KB.`, 413);
    return file.fetch(new Request(request.url, { method: "PUT", headers, body: await request.text() }));
  }
  return file.fetch(new Request(request.url, { method: request.method, headers }));
}
