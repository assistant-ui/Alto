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
import type { StatewireHost } from "statewire/host";
import type { Doc } from "../../shared/doc";
import { docsHost, Store } from "./host";

/** The least time between two `changed` events of the page's: the page edits as a person types. */
const CHANGED_MS = 1000;

export class Docs extends DurableObject {
  #doc = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;
  #told = 0;
  #later: ReturnType<typeof setTimeout> | undefined;

  /** `changed`: an agent's edit at once, told apart as its own; the page's at once after a quiet second, else once the second is up. */
  #changed(doc: Doc, by: StatewireHost.Caller): void {
    const tell = (from?: StatewireHost.Caller) => {
      this.#told = Date.now();
      this.#events.emit("changed", { title: doc.title, blocks: doc.order.length }, from);
    };
    const wait = this.#told + CHANGED_MS - Date.now();
    if (by.connection?.endpoint === "mcp" || wait <= 0) tell(by);
    else
      this.#later ??= setTimeout(() => {
        this.#later = undefined;
        tell();
      }, wait);
  }

  /** `work`'s rows, all or none. Where none, nobody is told later of a change that isn't there. */
  #whole<T>(work: () => T): T {
    const [told, later] = [this.#told, this.#later];
    try {
      return this.ctx.storage.transactionSync(work);
    } catch (e) {
      if (this.#later !== later) clearTimeout(this.#later);
      this.#told = told;
      this.#later = later;
      throw e;
    }
  }

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= docsHost({ doc: this.#doc, events: this.#events, changed: (doc, by) => this.#changed(doc, by), atomic: (work) => this.#whole(work) }, this.env, this.ctx.storage.sql);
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
