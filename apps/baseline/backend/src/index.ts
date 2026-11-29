// Baseline's LiveWorker (appos.actors.Baseline): one file of notes. Its data lives in the LiveWorker's own SQLite, and
// one Statewire host per file (host.ts) serves both doors:
//
//   Through appOS, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//   Through appOS, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (appos.mcp) and the platform hands to onMcp(). The appOS CLI reaches the same tools: `appos attach <link>`,
//     then `appos baseline <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (appos-statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { mcpEventStore } from "appos-statewire/server";
import { baselineHost, Store } from "./host";

export class Baseline extends DurableObject {
  #notes = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.appos is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= baselineHost({ notes: this.#notes, events: mcpEventStore(this.ctx.storage.sql) }, this.env);
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname.startsWith("/sw/")) return this.#serve(request);
    return Response.json({ error: "not-found", message: "Not found." }, { status: 404 });
  }
}
