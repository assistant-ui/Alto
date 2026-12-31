// Preview's LiveWorker (alto.actors.Preview): one original file and what it is. Its doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands;
//     GET and PUT /parts/<id>/<n>, the original's bytes, a part of at most 1 MB at a time (alto-ui/original-host)
//   Through Alto, signed in (Library's Upload): liveWorker.call's begin and
//     finish, with the parts between them, for a file no page of its own is open on
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp().
//
// Who calls is the person the platform verified, with their role on the file; nobody gets in without one.
import { DurableObject } from "cloudflare:workers";
import { canWrite, fileEvents } from "@alto-os/sdk/statewire";
import type { Original } from "alto-ui/original";
import { begin, servePart, Store, type Blobs } from "alto-ui/original-host";
import { finish, infoOf, previewHost } from "./host";

type Env = { alto?: { blobs?: Blobs; caller(): { roles: string[] } | undefined } };

export class Preview extends DurableObject<Env> {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray(), () => this.env.alto?.blobs);
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  readonly #file: Parameters<typeof previewHost>[0] = { store: this.#store, events: this.#events, atomic: (work) => this.ctx.storage.transactionSync(work) };
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= previewHost(this.#file, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  #mayWrite(): void {
    if (!canWrite(this.env.alto?.caller()?.roles ?? [])) throw new Error("Only the file's owner and editors put a file here.");
  }
  begin(id: unknown, name: unknown, type: unknown, size: unknown): Promise<{ id: string }> {
    this.#mayWrite();
    return begin(this.#store, id, name, type, size);
  }
  finish(id: unknown): Original {
    this.#mayWrite();
    const { now, another } = this.ctx.storage.transactionSync(() => finish(this.#store, id));
    this.#file.show?.(now);
    if (another) this.#events.emit("replaced", infoOf(now));
    return now;
  }

  fetch(request: Request): Promise<Response> {
    return servePart(this.#store, request, this.env.alto?.caller()?.roles ?? []) ?? this.#serve(request);
  }
}
