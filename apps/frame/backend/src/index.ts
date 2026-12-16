// Frame's LiveWorker (appos.actors.Frame): one design. Its nodes live in the LiveWorker's own SQLite, and one Statewire
// host per file (host.ts) serves the page's live state and commands at /sw/stream and /sw/frames, through appOS,
// signed in. Who calls is the person the platform verified, with their role on the file (@assistant-ui/appos/statewire's checks);
// nobody gets in without one.
import { DurableObject } from "cloudflare:workers";
import { frameHost, Store } from "./host";

export class Frame extends DurableObject {
  #nodes = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The page's door: /sw, the host's state and commands (any other path is 404). Built on the first request, when env.appos is ready. */
  fetch(request: Request): Promise<Response> {
    this.#host ??= frameHost(this.#nodes, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }
}
