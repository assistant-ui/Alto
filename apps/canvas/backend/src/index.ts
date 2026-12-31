// Canvas's LiveWorker (alto.actors.Canvas): one board. Its data lives in the LiveWorker's own SQLite, and
// one Statewire host per file serves both doors:
//
//   Through Alto, signed in (the page): /sw, the file's state over Statewire (a socket or HTTP), and its commands
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp(). The Alto CLI reaches the same tools: `alto attach <link>`,
//     then `alto canvas <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import type { AgentNames } from "../../shared/board";
import { canvasHost, type Agents } from "./host";
import { Store } from "./store";

type Env = { alto?: { caller(): { user?: string; roles: string[] } | undefined } };

export class Canvas extends DurableObject {
  #board = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #agents: Agents = new Map();
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= canvasHost({ board: this.#board, events: this.#events, agents: this.#agents, atomic: (work) => this.ctx.storage.transactionSync(work) }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** A picture's data, a data: URL, by the name its item has (ImageItem), for anyone on the board; null when it isn't here. */
  image(id: string): string | null {
    return this.#board.image(String(id)) ?? null;
  }

  /**
   * What the agents that worked on the board call themselves, to whom Alto's Share sheet says it too: the owner, every one,
   * and anyone else their own. The rest see an agent, with no name.
   */
  agentNames(): AgentNames {
    const caller = (this.env as Env).alto?.caller();
    const seen = [...this.#agents.values()].filter((a) => a.says && (caller?.roles.includes("owner") || a.user === caller?.user));
    return Object.fromEntries(seen.map((a) => [a.peer.id, a.says!]));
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
