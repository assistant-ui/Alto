// Tic-tac-toe's LiveWorker (alto.actors.TicTacToe): one game, the person's home file. Its data lives in the
// LiveWorker's own SQLite, and one Statewire host per file (host.ts) serves both doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the game's state over Statewire, and its commands
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp(). An agent session with the file open relays the same tools, and the
//     Alto CLI reaches them too: `alto attach <link>`, then `alto tictactoe <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import { ticTacToeHost, Store } from "./host";

export class TicTacToe extends DurableObject {
  #game = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= ticTacToeHost({ game: this.#game, events: this.#events }, this.env, this.ctx.storage.sql);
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
