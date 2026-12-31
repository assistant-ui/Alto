// Docs' LiveWorker (alto.actors.Docs): one document. Its data lives in the LiveWorker's own SQLite, and one Statewire
// host per file serves both doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp(). The Alto CLI reaches the same tools: `alto attach <link>`,
//     then `alto docs <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import { ChangedSoon } from "../../../shared/changed-soon";
import { docsHost, Store } from "./host";

export class Docs extends DurableObject {
  #doc = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;
  #soon = new ChangedSoon(this.#events, (work) => this.ctx.storage.transactionSync(work));

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= docsHost({ doc: this.#doc, events: this.#events, changed: (doc, by) => this.#soon.changed(() => ({ title: doc.title, blocks: doc.order.length }), by), atomic: (work) => this.#soon.atomic(work) }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** The file's name where its host keeps none: the document's title. */
  title(): string | undefined {
    return this.#doc.title() || undefined;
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
