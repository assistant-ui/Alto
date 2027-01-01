// Tracelake's LiveWorker (alto.actors.Tracelake): one file of coding agents' sessions, each kept as its raw files
// (store.ts: a blob per file, the index in the LiveWorker's SQLite). Its doors, all through Alto, signed in:
//
//   The CLI (cli/tracelake.ts), on the file's CLI URL with the Alto CLI's sign-in:
//     GET  /api/files?machine=<m>                 what the file holds from that machine: { files: Held[], dropped,
//                                                 stored, blobs }; dropped: its deleted sessions ({ agent, session })
//     POST /api/append?machine&agent&path&offset&upload  one zstd frame of a file's bytes past `offset` (owner, editor);
//                                                 upload only for whole files. Answers { size }. A 409 means a
//                                                 superseded upload or a different offset ({ size }).
//                                                 403 not-yours when another member imports that machine; 410
//                                                 dropped when its session was deleted (the CLI skips it)
//   The page:
//     /sw/stream, /sw/frames                      the sessions over Statewire (host.ts)
//     GET  /api/session?machine&agent&session     a session's files, whether the caller may delete it, and whether
//                                                 they read it redacted (a viewer): { files: Part[], deletable,
//                                                 redacted }
//     DELETE /api/session?machine&agent&session   deletes it (its machine's importer, or the owner), for good: an
//                                                 import never brings it back; answers { files }
//     GET  /api/raw/<key>                         one file, which the page converts to a trajectory (@assistant-ui/trajectory): for
//                                                 the owner and editors its blob as it is stored (zstd frames,
//                                                 which the page decompresses); for a viewer its text with secrets
//                                                 and personal details taken out (redact.ts), text/plain; 403
//                                                 for an agent's database, which can't be redacted
//   Agents: the file's address + /mcp, the host's MCP server (alto.mcp), which the platform hands to onMcp(): the
//           sessions, and one session as a trajectory (host.ts).
//
// Who calls is the person the platform verified, with their role on the file (env.alto.caller()). Anyone on the file
// reads the session list and the sessions: the owner and editors raw (whatever the agents saw), a viewer redacted
// (redact.ts). Only the owner and editors append or delete (canWrite), an editor only under the machines they import
// (store.ts).
import { DurableObject } from "cloudflare:workers";
import { canWrite } from "@alto-os/sdk/statewire";
import { tracelakeHost } from "./host";
import { isDatabase } from "../../shared/read";
import { redactedFile } from "./redact";
import { Refusal, Store, type Blobs } from "./store";

const KEY = /^f[0-9a-f]{40}$/;
const MAX_BODY = 1024 * 1024;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (e: Refusal) => json({ error: e.code, message: e.message, ...e.extra }, e.status);

type Env = { alto?: { blobs?: Blobs; caller(): { user?: string; roles: string[]; via?: string; agent?: string } | undefined } };

export class Tracelake extends DurableObject<Env> {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  #serve(request: Request): Promise<Response> {
    this.#host ??= tracelakeHost({ store: this.#store, blobs: () => this.#blobs }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  get #blobs(): Blobs {
    const blobs = this.env.alto?.blobs;
    if (!blobs) throw new Refusal("no-blobs", "This host has no file storage, which Tracelake needs.", 501);
    return blobs;
  }

  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return this.#serve(request);
    const caller = this.env.alto?.caller();
    const roles = caller?.roles ?? [];
    if (!roles.length) return json({ error: "forbidden", message: "Only people on this file read it." }, 403);
    const q = (k: string) => url.searchParams.get(k) ?? "";
    try {
      if (url.pathname === "/api/files" && request.method === "GET") return json({ files: this.#store.held(q("machine")), dropped: this.#store.dropped(q("machine")), ...this.#store.usage() });
      if (url.pathname === "/api/session" && request.method === "GET") {
        const deletable = canWrite(roles) && !!caller?.user && this.#store.mayDrop(q("machine"), { user: caller.user, owner: roles.includes("owner") });
        return json({ files: this.#store.parts(q("machine"), q("agent"), q("session")), deletable, redacted: !canWrite(roles) });
      }
      if (url.pathname.startsWith("/api/raw/") && request.method === "GET") {
        const key = url.pathname.slice("/api/raw/".length);
        const file = KEY.test(key) ? this.#store.fileOf(key) : undefined;
        if (!file) return json({ error: "not-found", message: "No such file." }, 404);
        // Binary, so the text rules can't find what it holds; the page never reads one.
        if (!canWrite(roles) && isDatabase(file.path)) return json({ error: "forbidden", message: "Viewers can't read an agent's database files." }, 403);
        const blob = await this.#blobs.get(key);
        if (!blob) return json({ error: "not-found", message: "No such file." }, 404);
        if (!canWrite(roles)) return new Response(redactedFile(file.path, file.size, blob.body), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
        return new Response(blob.body, { headers: { "content-type": "application/zstd", "cache-control": "no-store" } });
      }
      if ((url.pathname === "/api/append" && request.method === "POST") || (url.pathname === "/api/session" && request.method === "DELETE")) {
        if (!canWrite(roles) || !caller?.user) return json({ error: "forbidden", message: "Only the file's owner and editors import into it or delete from it." }, 403);
        const by = { user: caller.user, owner: roles.includes("owner") };
        if (request.method === "DELETE" && (caller.via || caller.agent)) return json({ error: "forbidden", message: "Sessions are deleted on Tracelake's page, by their person." }, 403);
        if (request.method === "DELETE") return json(await this.#store.drop(this.#blobs, q("machine"), q("agent"), q("session"), by));
        const body = new Uint8Array(await request.arrayBuffer());
        if (body.length > MAX_BODY) return json({ error: "too-big", message: "A frame is at most 1 MB." }, 413);
        return json(await this.#store.append(this.#blobs, { machine: q("machine"), agent: q("agent"), path: q("path"), offset: q("offset"), upload: q("upload") }, body, by));
      }
      return json({ error: "not-found", message: "No such route." }, 404);
    } catch (error) {
      if (error instanceof Refusal) return refuse(error);
      throw error;
    }
  }
}
