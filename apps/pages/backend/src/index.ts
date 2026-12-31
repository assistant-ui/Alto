// Pages' LiveWorker (alto.actors.Pages): one page of writing. Its data lives in the LiveWorker's own SQLite, and one
// Statewire host per file (host.ts) serves both doors:
//
//   Through Alto, signed in (the browser): /sw/stream and /sw/frames, the file's state over Statewire, and its command;
//     and, by the page's liveWorker.call, `about` (what the app's list of pages shows of this one)
//     GET and PUT /media/<id>, the bytes of the pictures, videos and files on the page (media.ts)
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp(). The Alto CLI reaches the same tools: `alto attach <link>`,
//     then `alto pages <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import type { StatewireHost } from "statewire/host";
import type { Page } from "../../shared/doc";
import { pagesHost, Store, type About } from "./host";
import { Media, type Blobs } from "./media";

type Env = { alto?: { blobs?: Blobs; caller(): { roles: string[] } | undefined } };

/** The least time between two `changed` events of the page's: the browser edits as a person types. */
const CHANGED_MS = 1000;

export class Pages extends DurableObject<Env> {
  readonly #sql = (query: string, ...bindings: unknown[]) => this.ctx.storage.sql.exec(query, ...bindings).toArray();
  #page = new Store(this.#sql);
  #media = new Media(this.#sql, () => this.env.alto?.blobs, () => this.#page.media());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;
  #told = 0;
  #later: ReturnType<typeof setTimeout> | undefined;

  /** `changed`: an agent's edit at once, told apart as its own; the page's at once after a quiet second, else once the second is up. */
  #changed(page: Page, by: StatewireHost.Caller): void {
    this.#media.back();
    const tell = (from?: StatewireHost.Caller) => {
      this.#told = Date.now();
      this.#events.emit("changed", { title: page.title, blocks: page.order.length }, from);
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
    if (!this.#host) {
      this.#host = pagesHost({ page: this.#page, events: this.#events, changed: (page, by) => this.#changed(page, by), atomic: (work) => this.#whole(work) }, this.env, this.ctx.storage.sql);
      // Nothing waits for it. (Not every host has ctx.waitUntil.) One cut short is made up for at the next start.
      void this.#media.sweep().catch(() => {});
    }
    return this.#host(request);
  }

  /** The file's name where its host keeps none: the page's title. */
  title(): string | undefined {
    return this.#page.title() || undefined;
  }

  /** What the list of the person's pages shows of this one, for anyone on it. */
  about(): About {
    return this.#page.about();
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  /** The browser's door: /sw, the host's state and commands, and /media, its files' bytes (any other path is 404). */
  fetch(request: Request): Promise<Response> {
    const media = /^\/media\/([A-Za-z0-9-]{8,40})$/.exec(new URL(request.url).pathname);
    return media ? this.#media.fetch(request, media[1]!, this.env.alto?.caller()?.roles ?? []) : this.#serve(request);
  }
}
