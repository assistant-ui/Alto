// Switchboard's LiveWorker (appos.actors.Switchboard): one person's switchboard. Its connections and the log live in
// the LiveWorker's own SQLite (store.ts), and one Statewire host per file (host.ts) serves both doors:
//
//   Through appOS, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//   Through appOS, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (appos.mcp) and the platform hands to onMcp(). This is Switchboard's one endpoint: every connection's tools, as
//     <connection>.<tool>. appOS's OAuth server signs agents in to it.
//
// Who calls is the person the platform verified, with their role on the file (@assistant-ui/appos/statewire's checks); nobody gets
// in without one. Its backend lists no host of its own (no appos.network): it reaches each connection through
// appOS (appos.connections, env.appos.connections), which holds the connection's key or sign-in and sends a request
// only to the connection's own server.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@assistant-ui/appos/statewire";
import { switchboardHost } from "./host";
import { Store } from "./store";
import type { Connections } from "./upstream";

export class Switchboard extends DurableObject {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.appos is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= switchboardHost({ store: this.#store, events: this.#events, connections: () => (this.env as { appos?: { connections?: Connections } }).appos?.connections }, this.env, this.ctx.storage.sql);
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
