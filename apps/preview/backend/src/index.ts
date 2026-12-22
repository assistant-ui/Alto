// Preview's LiveWorker (alto.actors.Preview): one original file and what it is. Its doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//     (host.ts); GET and PUT /parts/<id>/<n>, the original's bytes, a part of at most 1 MB at a time (store.ts)
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp().
//
// Who calls is the person the platform verified, with their role on the file; nobody gets in without one.
import { DurableObject } from "cloudflare:workers";
import { canWrite, fileEvents } from "@alto-os/sdk/statewire";
import { StatewireReject } from "statewire/host";
import { previewHost } from "./host";
import { Store, type Blobs } from "./store";

type Env = { alto?: { blobs?: Blobs; caller(): { roles: string[] } | undefined } };

const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

export class Preview extends DurableObject<Env> {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray(), () => this.env.alto?.blobs);
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= previewHost({ store: this.#store, events: this.#events }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    const part = /^\/parts\/([A-Za-z0-9-]{8,40})\/(\d{1,4})$/.exec(new URL(request.url).pathname);
    return part ? this.#part(request, part[1]!, Number(part[2])) : this.#serve(request);
  }

  async #part(request: Request, id: string, n: number): Promise<Response> {
    const roles = this.env.alto?.caller()?.roles ?? [];
    if (!roles.length) return refuse(403, "forbidden", "Only people on this file can see it.");
    if (request.method === "GET") {
      const part = await this.#store.part(id, n);
      if (!part) return refuse(404, "not-found", "This file was replaced.");
      return new Response(part.body, { headers: { "content-type": "application/octet-stream", "content-length": String(part.size), "cache-control": "private, max-age=31536000, immutable" } });
    }
    if (request.method !== "PUT") return refuse(405, "bad-method", "A part is read with GET and sent with PUT.");
    if (!canWrite(roles)) return refuse(403, "forbidden", "Only the file's owner and editors put a file here.");
    try {
      await this.#store.put(id, n, await request.arrayBuffer());
      return new Response(null, { status: 204 });
    } catch (e) {
      if (e instanceof StatewireReject) return refuse(409, String((e as { code?: unknown }).code ?? "refused"), e.message);
      // The platform's own refusals come as "<code>: <message>" (workers/cloud/blobs.ts).
      const [, code, message] = /^(full|too-big|host-limit): (.*)$/s.exec(e instanceof Error ? e.message : "") ?? [];
      if (code) return refuse(507, code, message!);
      throw e;
    }
  }
}
