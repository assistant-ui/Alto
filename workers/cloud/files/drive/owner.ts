import { DurableObject } from "cloudflare:workers";
import { appStore, keptDid } from "../../identity/did/did-alias";
import { DriveError, ROOT, Tree, type Departure, type DriveFile, type Folder } from "./tree";
import { HomeRecords, type HomeAnswer, type HomeWrite } from "./home-layout";
import type { Env } from "../../platform/config";

// Drive: one person's file tree here (tree.ts). The AppStores stay the truth for which files exist. And their Home
// (home-layout.ts), with a socket for each of their browsers that hears when it changed.

const HOME = "home";

export class Drive extends DurableObject<Env> {
  #tree = new Tree(this.ctx.storage.sql);
  #home = new HomeRecords(this.ctx.storage.sql);
  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.#tree = new Tree(this.ctx.storage.sql);
    this.#home = new HomeRecords(this.ctx.storage.sql);
    for (const ws of this.ctx.getWebSockets(HOME)) ws.close(1000, "deleted");
  }
  home(device: string, since: number, writes: HomeWrite[], expect: number | undefined, marks: boolean): HomeAnswer {
    const was = this.#home.rev();
    const answer = this.#home.sync(device, since, writes, expect, marks);
    if (answer.rev !== was) this.#send({ t: "home", rev: answer.rev });
    return answer;
  }
  /** Shows `text`, Alto's own words, in each page of Alto they have open. */
  say(text: string): void {
    this.#send({ t: "say", text });
  }
  #send(what: object) {
    for (const ws of this.ctx.getWebSockets(HOME)) {
      try {
        ws.send(JSON.stringify(what));
      } catch {
        // Closing: it reads when it is back.
      }
    }
  }
  /** GET /home/watch (shell-entry.ts, for the person alone): the socket only listens; a ping is answered without waking this. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Connect with a WebSocket.", { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [HOME]);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }
  webSocketMessage() {}
  webSocketClose() {}
  webSocketError() {}
  list() {
    return this.#tree.list();
  }
  /** A file they just made: named after its app (or what its maker asked for), the first free name at the top, or an unsaved draft. One handed over to them was `made` before. */
  add(app: string, id: string, base: string, folder: string = ROOT, { made, ...opts }: { draft?: boolean; named?: boolean; made?: number } = {}): DriveFile {
    return this.#tree.add(app, id, base, made ?? Date.now(), folder, opts);
  }
  /** Files' names and paths (folders' names, then the file's), for someone they're shared with. */
  names(ids: { app: string; id: string }[]): ((DriveFile & { path?: string[] }) | null)[] {
    return ids.map((f) => {
      const d = this.#tree.get(f.app, f.id);
      const path = this.#tree.pathOf(f.app, f.id);
      return d ? { ...d, ...(path ? { path } : {}) } : null;
    });
  }
  /** The file a URL path reaches and the path inside it (drive/tree.ts locate): a resource an agent names (workers/cloud/identity/oauth/oauth.ts). */
  locate(segments: string[]) {
    return this.#tree.locate(segments) ?? null;
  }
  trash(app: string, id: string) {
    this.#tree.trash(app, id, Date.now());
  }
  restore(app: string, id: string) {
    return this.#tree.restore(app, id) ?? null;
  }
  /** When a file was made (ms), or null when it isn't here. */
  made(app: string, id: string): number | null {
    return this.#tree.made(app, id);
  }
  forget(app: string, id: string) {
    this.#tree.forget(app, id);
  }
  handOver(app: string, id: string) {
    this.#tree.handOver(app, id);
  }
  /** The files that had this address before (drive/tree.ts movedFrom). */
  movedFrom(segments: string[]) {
    return this.#tree.movedFrom(segments);
  }
  /** An app named its file anew soon after it came to its address: that is remembered if somebody else is on the file, and may have it. Never waited for, so names stay in their order. */
  async #leftSoon(left: Departure): Promise<void> {
    const people: boolean = await appStore(this.ctx.exports, keptDid(left.app)).hasPeople(left.id).catch(() => false);
    if (people) this.#tree.leftByApp(left);
  }
  /** One change a person (or their app) asked for; a DriveError comes back as { error } so it crosses RPC whole. */
  change(op: DriveOp): { file?: DriveFile; folder?: Folder; error?: { code: string; message: string; status: number } } {
    try {
      const t = this.#tree;
      switch (op.op) {
        case "new":
          return { file: t.add(op.app, op.id, op.name, Date.now(), op.folder, { exact: true, named: true }) };
        case "rename":
          return { file: t.rename(op.app, op.id, op.name, { auto: op.auto === true, from: op.from, soon: (left) => this.ctx.waitUntil(this.#leftSoon(left)) }) };
        case "move":
          return { file: t.move(op.app, op.id, op.folder, op.from) };
        case "save":
          return { file: t.save(op.app, op.id, op.name, op.folder) };
        case "mkdir":
          return { folder: t.mkdir(op.name, op.parent, Date.now(), { color: op.color, icon: op.icon }) };
        case "folder":
          return { folder: t.updateFolder(op.id, { name: op.name, parent: op.parent, color: op.color, icon: op.icon }) };
        case "rmdir":
          t.rmdir(op.id, op.all);
          return {};
      }
    } catch (e) {
      if (e instanceof DriveError) return { error: { code: e.code, message: e.message, status: e.status } };
      throw e;
    }
  }
}

export type DriveOp =
  /** A new file under the name a person typed, which is theirs as a rename's is: refused when it is taken there. */
  | { op: "new"; app: string; id: string; name: string; folder: string }
  | { op: "rename"; app: string; id: string; name: unknown; auto?: boolean; from?: string }
  | { op: "move"; app: string; id: string; folder: string; from?: string }
  | { op: "save"; app: string; id: string; name: unknown; folder: string }
  | { op: "mkdir"; name: unknown; parent: string; color?: unknown; icon?: unknown }
  | { op: "folder"; id: string; name?: unknown; parent?: string; color?: unknown; icon?: unknown }
  | { op: "rmdir"; id: string; all?: boolean };
