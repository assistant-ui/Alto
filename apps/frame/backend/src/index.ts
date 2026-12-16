// Frame's LiveWorker (appos.actors.Frame): one design. Its nodes live in the LiveWorker's own SQLite, and one Statewire
// host per file (host.ts) serves both doors:
//
//   Through appOS, signed in (the page): /sw/stream and /sw/frames, the design's live state and commands
//   Through appOS, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (appos.mcp) and the platform hands to onMcp(). `appos attach <link>`, then `appos frame <tool>`, reaches the same.
//
// Who calls is the person the platform verified, with their role on the file (@assistant-ui/appos/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { frameHost, Store } from "./host";

export class Frame extends DurableObject {
  #nodes = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.appos is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= frameHost(this.#nodes, this.env, this.ctx.storage.sql);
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
