// Baseline's LiveWorker (appos.actors.Baseline): one file of notes. Its data lives in the LiveWorker's own SQLite, and
// one Statewire host per file (host.ts) serves both doors:
//
//   Through appOS, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//   Through appOS, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (appos.mcp) and the platform hands to onMcp(). The appOS CLI reaches the same tools: `appos attach <link>`,
//     then `appos baseline <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (@assistant-ui/appos/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@assistant-ui/appos/statewire";
import { baselineHost, Store } from "./host";

export class Baseline extends DurableObject {
  #notes = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.appos is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= baselineHost({ notes: this.#notes, events: this.#events }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  /** The page's door: /sw, the host's state and commands (any other path is 404). */
  fetch(request: Request): Promise<Response> {
    return this.#serve(request);
  }
}
