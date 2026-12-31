// Images' LiveWorker (alto.actors.Images): one picture and what was done to it. Its doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands;
//     GET and PUT /parts/<id>/<n>, the original's bytes, a part of at most 1 MB at a time (alto-ui/original-host)
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp().
//
// Who calls is the person the platform verified, with their role on the file; nobody gets in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import { servePart, Store, type Blobs } from "alto-ui/original-host";
import { Edits } from "./edits";
import { imagesHost } from "./host";

type Env = { alto?: { blobs?: Blobs; caller(): { roles: string[] } | undefined } };

export class Images extends DurableObject<Env> {
  readonly #sql = (query: string, ...bindings: unknown[]) => this.ctx.storage.sql.exec(query, ...bindings).toArray();
  #store = new Store(this.#sql, () => this.env.alto?.blobs);
  #edits = new Edits(this.#sql);
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= imagesHost({ store: this.#store, edits: this.#edits, events: this.#events, atomic: (work) => this.ctx.storage.transactionSync(work) }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  fetch(request: Request): Promise<Response> {
    return servePart(this.#store, request, this.env.alto?.caller()?.roles ?? []) ?? this.#serve(request);
  }
}
