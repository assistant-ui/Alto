// Tracelake's LiveWorker (appos.actors.Tracelake): one file of coding agents' sessions, each kept as its raw files
// (store.ts: a blob per file, the index in the LiveWorker's SQLite). Its doors, all through appOS, signed in:
//
//   The CLI (cli/tracelake.ts), on the file's CLI URL with the appOS CLI's sign-in:
//     GET  /api/files?machine=<m>                 what the file holds from that machine: { files: Held[], stored, blobs }
//     POST /api/append?machine&agent&path&offset  one zstd frame of a file's bytes past `offset` (owner, editor);
//                                                 answers { size }; 409 { size } when offset isn't what is held;
//                                                 403 not-yours when another member imports that machine
//   The page:
//     /sw/stream, /sw/frames                      the sessions over Statewire (host.ts)
//     GET  /api/session?machine&agent&session     a session's files: { files: Part[] } (owner, editor)
//     GET  /api/raw/<key>                         one file's blob as it is stored: zstd frames, which the page
//                                                 decompresses and converts to ATIF (packages/atif) (owner, editor)
//   Agents: the file's address + /mcp, the host's MCP server (appos.mcp), which the platform hands to onMcp(): the
//           sessions, and one session as ATIF (host.ts).
//
// Who calls is the person the platform verified, with their role on the file (env.appos.caller()). Anyone on the file
// reads the session list; only its owner and editors read sessions (raw and unredacted: whatever the agents saw) and
// append (canWrite), an editor only under the machines they import (store.ts).
import { DurableObject } from "cloudflare:workers";
import { canWrite } from "@assistant-ui/appos/statewire";
import { tracelakeHost } from "./host";
import { Refusal, Store, type Blobs } from "./store";

const KEY = /^f[0-9a-f]{40}$/;
const MAX_BODY = 1024 * 1024;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (e: Refusal) => json({ error: e.code, message: e.message, ...e.extra }, e.status);

type Env = { appos?: { blobs?: Blobs; caller(): { user?: string; roles: string[] } | undefined } };

export class Tracelake extends DurableObject<Env> {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  #serve(request: Request): Promise<Response> {
    this.#host ??= tracelakeHost({ store: this.#store, blobs: () => this.#blobs }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  get #blobs(): Blobs {
    const blobs = this.env.appos?.blobs;
    if (!blobs) throw new Refusal("no-blobs", "This host keeps no blobs, and Tracelake keeps its files in them.", 501);
    return blobs;
  }

  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return this.#serve(request);
    const caller = this.env.appos?.caller();
    const roles = caller?.roles ?? [];
    if (!roles.length) return json({ error: "forbidden", message: "Only people on this file read it." }, 403);
    const q = (k: string) => url.searchParams.get(k) ?? "";
    const isSession = url.pathname === "/api/session" || url.pathname.startsWith("/api/raw/");
    if (isSession && !canWrite(roles)) return json({ error: "forbidden", message: "Only the file's owner and editors can open sessions." }, 403);
    try {
      if (url.pathname === "/api/files" && request.method === "GET") return json({ files: this.#store.held(q("machine")), ...this.#store.usage() });
      if (url.pathname === "/api/session" && request.method === "GET") return json({ files: this.#store.parts(q("machine"), q("agent"), q("session")) });
      if (url.pathname.startsWith("/api/raw/") && request.method === "GET") {
        const key = url.pathname.slice("/api/raw/".length);
        if (!KEY.test(key) || !this.#store.hasKey(key)) return json({ error: "not-found", message: "No such file." }, 404);
        const blob = await this.#blobs.get(key);
        if (!blob) return json({ error: "not-found", message: "No such file." }, 404);
        return new Response(blob.body, { headers: { "content-type": "application/zstd", "cache-control": "no-store" } });
      }
      if (url.pathname === "/api/append" && request.method === "POST") {
        if (!canWrite(roles) || !caller?.user) return json({ error: "forbidden", message: "Only the file's owner and editors import into it." }, 403);
        const body = new Uint8Array(await request.arrayBuffer());
        if (body.length > MAX_BODY) return json({ error: "too-big", message: "A frame is at most 1 MB." }, 413);
        const by = { user: caller.user, owner: roles.includes("owner") };
        return json(await this.#store.append(this.#blobs, { machine: q("machine"), agent: q("agent"), path: q("path"), offset: q("offset") }, body, by));
      }
      return json({ error: "not-found", message: "No such route." }, 404);
    } catch (error) {
      if (error instanceof Refusal) return refuse(error);
      throw error;
    }
  }
}
