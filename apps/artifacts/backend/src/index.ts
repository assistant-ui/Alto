// Artifacts' LiveWorker (alto.actors.Artifacts): a person's library, every artifact an agent made for them. Its data
// lives in the LiveWorker's own SQLite, and one Statewire host per file (host.ts) serves both doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the library's list over Statewire, and its commands;
//     and `page`, one artifact's HTML, by the page's liveWorker.call
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp(). The Alto CLI reaches the same tools: `alto attach <link>`,
//     then `alto artifacts <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import { artifactsHost, Store, type Page } from "./host";

export class Artifacts extends DurableObject {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= artifactsHost({ store: this.#store, events: this.#events }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** One artifact's HTML and its version, for anyone on the file: the state lists the artifacts without it. null: no such artifact. */
  page(id: string): Page | null {
    return this.#store.page(String(id)) ?? null;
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
