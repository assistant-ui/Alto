// Inbox's LiveWorker (alto.actors.Inbox): one person's threads with their agent sessions. Its data lives in the
// LiveWorker's own SQLite, and one Statewire host per file serves both doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//   Through Alto, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares (alto.mcp)
//     and the platform hands to onMcp(). An agent session the page started (alto.agents) has the file open, and the
//     session relays its calls and event streams here as the person, naming itself (env.alto.caller().session).
//   From Alto, when a session that had the file open ends: onSessionEnded({ session }), and its threads let go of it.
//
// Who calls is the person the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import { Heard } from "../../../shared/mcp";
import { inboxHost } from "./host";
import { Store } from "./store";

/** How long a session's end waits for the host to act on it before the platform is told to try again. */
const ENDED_WAIT_MS = 10_000;

export class Inbox extends DurableObject {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #sessionEnds = new Heard<string>();
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first call (env.alto is ready then). */
  #built() {
    return (this.#host ??= inboxHost({ store: this.#store, events: this.#events, sessionEnds: this.#sessionEnds, atomic: (work) => this.ctx.storage.transactionSync(work) }, this.env, this.ctx.storage.sql));
  }
  #serve(request: Request): Promise<Response> {
    return this.#built()(request);
  }

  /**
   * An agent session that had this file open ended (the platform's onSessionEnded): its threads let go of it now, and
   * the page says so. Not done in time, it throws, and the platform tells it again.
   */
  async onSessionEnded(event: { session: string }): Promise<void> {
    this.#built();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([this.#sessionEnds.tell(event.session), new Promise((_, fail) => (timer = setTimeout(() => fail(new Error("Inbox's host didn't take the session's end in time.")), ENDED_WAIT_MS)))]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The file's MCP server: the platform's /mcp, with who calls. An agent session reads only its own threads' events. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  /** The page's door: /sw, the host's state and commands (any other path is 404). */
  fetch(request: Request): Promise<Response> {
    return this.#serve(request);
  }
}
