// Shared frames (workers/dashboard/src/share/protocol.ts): one ShareRoom Durable Object per
// share. It keeps only the share's metadata (owner, key hash, access level)
// and relays messages between the owner's canvas and guests' viewers over
// hibernatable WebSockets. No canvas content is stored: a guest sees
// something only while the owner's canvas is connected.
//
// ShellEntry (worker.ts) reaches it:
//   POST   /api/cloud/share                 create (signed in) → { id, key, access }
//   GET    /api/cloud/share/<id>/connect    WebSocket; ?role=owner (signed in as the owner) or guest;
//                                           the key in the subprotocol appos.share-key.<key>
//   DELETE /api/cloud/share/<id>            stop (the owner)
import { DurableObject } from "cloudflare:workers";
import {
  COLORS,
  MAX_GUESTS,
  SHARE_PROTOCOL,
  cleanName,
  guestPolicy,
  hashKey,
  isAccess,
  keyFromProtocols,
  parseGuestMessage,
  parseOwnerMessage,
  randomToken,
  type Access,
  type Peer,
  type RoomMessage,
} from "../dashboard/src/share/protocol";

interface Meta {
  owner: string;
  keyHash: string;
  access: Access;
  created: number;
  /** Guests so far, for colours. */
  joins: number;
}

/** Set by ShellEntry only (the room has no other caller). */
const SHARE_USER_HEADER = "x-appos-share-user";

const text = (body: string, status: number) =>
  new Response(JSON.stringify({ error: body }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export class ShareRoom extends DurableObject {
  #meta(): Meta | undefined {
    return this.ctx.storage.kv.get<Meta>("meta");
  }

  async create(owner: string, keyHash: string, access: Access): Promise<void> {
    if (this.#meta()) throw new Error("exists");
    this.ctx.storage.kv.put("meta", { owner, keyHash, access, created: Date.now(), joins: 0 } satisfies Meta);
  }

  /** Ends the share: every socket closes and the link stops working. */
  async stop(user: string): Promise<boolean> {
    const meta = this.#meta();
    if (!meta || meta.owner !== user) return false;
    this.#end();
    return true;
  }

  #end() {
    this.ctx.storage.kv.delete("meta");
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify({ t: "ended" } satisfies RoomMessage));
        ws.close(4000, "ended");
      } catch {
        // Already gone.
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const meta = this.#meta();
    if (!meta) return text("not-found", 404);
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return text("upgrade", 426);
    const key = keyFromProtocols(request.headers.get("sec-websocket-protocol"));
    if (!key || (await hashKey(key)) !== meta.keyHash) return text("bad-key", 403);
    const role = new URL(request.url).searchParams.get("role") === "owner" ? "owner" : "guest";
    const user = request.headers.get(SHARE_USER_HEADER) || undefined;
    if (role === "owner" && user !== meta.owner) return text("not-owner", 403);
    if (role === "guest" && this.ctx.getWebSockets("guest").length >= MAX_GUESTS) return text("full", 429);

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    let peer: Peer;
    if (role === "owner") {
      // One owner connection: a newer one replaces the older.
      for (const old of this.ctx.getWebSockets("owner")) old.close(4001, "replaced");
      peer = { id: "owner", name: "Owner", color: "#0a0a0a", role };
    } else {
      meta.joins++;
      this.ctx.storage.kv.put("meta", meta);
      peer = { id: randomToken(6), name: "Guest", color: COLORS[(meta.joins - 1) % COLORS.length], role };
    }
    this.ctx.acceptWebSocket(server, [role]);
    (server as any).serializeAttachment(peer);
    this.#send(server, { t: "welcome", you: peer, access: meta.access, peers: this.#peers() });
    this.#broadcast({ t: "peers", peers: this.#peers() }, server);
    if (role === "guest") this.#toOwner({ t: "joined", peer });
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": SHARE_PROTOCOL } } as ResponseInit);
  }

  #peers(): Peer[] {
    return this.ctx.getWebSockets().map((ws) => (ws as any).deserializeAttachment() as Peer).filter(Boolean);
  }

  #send(ws: WebSocket, msg: RoomMessage | string) {
    try {
      ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
    } catch {
      // Closing.
    }
  }

  #broadcast(msg: RoomMessage, except?: WebSocket, tag?: string) {
    const raw = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets(tag)) if (ws !== except) this.#send(ws, raw);
  }

  #toOwner(msg: RoomMessage) {
    this.#broadcast(msg, undefined, "owner");
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const meta = this.#meta();
    if (!meta) return ws.close(4000, "ended");
    if (typeof data !== "string") return;
    const peer = (ws as any).deserializeAttachment() as Peer;
    if (peer.role === "owner") return this.#fromOwner(ws, peer, meta, data);

    const msg = parseGuestMessage(data);
    if (!msg) return this.#send(ws, { t: "error", code: "bad-message", message: "Not understood." });
    switch (guestPolicy(meta.access, msg)) {
      case "broadcast":
        if (msg.t === "cursor") {
          this.#broadcast({ t: "cursor", from: peer.id, name: peer.name, color: peer.color, x: msg.x, y: msg.y, ...(msg.click ? { click: true } : {}) }, ws);
        }
        return;
      case "rename":
        if (msg.t === "name") {
          (ws as any).serializeAttachment({ ...peer, name: msg.name });
          this.#broadcast({ t: "peers", peers: this.#peers() });
        }
        return;
      case "to-owner":
        if (msg.t === "op") this.#toOwner({ t: "op", from: peer.id, op: msg.op });
        return;
      case "refuse":
        return this.#send(ws, { t: "error", code: "read-only", message: "This share is view only." });
    }
  }

  #fromOwner(ws: WebSocket, peer: Peer, meta: Meta, data: string) {
    const msg = parseOwnerMessage(data);
    if (!msg) return this.#send(ws, { t: "error", code: "bad-message", message: "Not understood." });
    switch (msg.t) {
      case "scene":
      case "shot":
      case "image":
        return this.#broadcast(msg, undefined, "guest");
      case "cursor": {
        const who = msg.ghost ?? peer;
        return this.#broadcast(
          { t: "cursor", from: msg.ghost ? `ghost-${msg.ghost.id}` : peer.id, name: who.name, color: who.color, x: msg.x, y: msg.y, ...(msg.click ? { click: true } : {}) },
          undefined,
          "guest",
        );
      }
      case "ghost-leave":
        return this.#broadcast({ t: "cursor", from: `ghost-${msg.id}`, name: "", color: "#000000", x: null, y: null }, undefined, "guest");
      case "name": {
        (ws as any).serializeAttachment({ ...peer, name: cleanName(msg.name) ?? peer.name });
        return this.#broadcast({ t: "peers", peers: this.#peers() });
      }
      case "access":
        if (!isAccess(msg.access)) return;
        meta.access = msg.access;
        this.ctx.storage.kv.put("meta", meta);
        return this.#broadcast({ t: "access", access: msg.access });
      case "stop":
        return this.#end();
    }
  }

  async webSocketClose(ws: WebSocket) {
    this.#gone(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.#gone(ws);
  }

  #gone(ws: WebSocket) {
    const peer = (ws as any).deserializeAttachment() as Peer | undefined;
    const peers = this.#peers().filter((p) => p.id !== peer?.id);
    const raw = JSON.stringify({ t: "peers", peers } satisfies RoomMessage);
    for (const other of this.ctx.getWebSockets()) if (other !== ws) this.#send(other, raw);
    if (peer?.role === "guest") {
      this.#broadcast({ t: "cursor", from: peer.id, name: peer.name, color: peer.color, x: null, y: null }, ws);
    }
  }
}

/** ShellEntry's share routes. `user` is the verified signed-in person, if any. */
export async function shareRoute(request: Request, path: string, user: string | undefined, exports: any): Promise<Response | undefined> {
  if (path === "/share" && request.method === "POST") {
    if (!user) return text("signed-out", 401);
    const body = (await request.json().catch(() => null)) as { access?: unknown } | null;
    const access: Access = isAccess(body?.access) ? body.access : "read";
    const id = randomToken(16);
    const key = randomToken(32);
    await exports.ShareRoom.getByName(id).create(user, await hashKey(key), access);
    return new Response(JSON.stringify({ id, key, access }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  const m = /^\/share\/([A-Za-z0-9_-]{22})(\/connect)?$/.exec(path);
  if (!m) return undefined;
  const room = exports.ShareRoom.getByName(m[1]);
  if (m[2] && request.method === "GET") {
    const headers = new Headers(request.headers);
    headers.delete(SHARE_USER_HEADER);
    headers.delete("authorization");
    headers.delete("cookie");
    if (user) headers.set(SHARE_USER_HEADER, user);
    return room.fetch(new Request(request.url, { headers }));
  }
  if (!m[2] && request.method === "DELETE") {
    if (!user) return text("signed-out", 401);
    return (await room.stop(user)) ? new Response(null, { status: 204 }) : text("not-found", 404);
  }
  return text("method", 405);
}
