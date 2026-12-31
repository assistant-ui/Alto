// What the apps' LiveWorkers share for MCP: who calls and in which role, a Statewire host's commands as that caller, platform notices for a host, and a server of tools alone.
import { resource } from "@assistant-ui/tap";
import { statewireFile, type AltoClaims, type Sql } from "@alto-os/sdk/statewire";
import type { StatewireHost } from "statewire/host";
import { useMcpServer, type StatewireMcp } from "statewire/mcp";

type Options = Pick<StatewireMcp.Options<StatewireMcp.Tools, {}>, "name" | "instructions" | "tools">;

const ToolsHost = resource((options: Options) => ({ mcp: useMcpServer(options) }));

/** The caller's roles on the file: ["owner"], ["editor"] or ["viewer"]. */
export const rolesOf = (caller: StatewireMcp.Context["caller"]): readonly string[] => (caller.claims as AltoClaims | undefined)?.roles ?? [];

/** The agent session that relayed a call, or opened a subscription, if one did (Alto's caller().session): its id. */
export const sessionOf = (who: { claims: unknown }): string | undefined => (who.claims as AltoClaims | undefined)?.session?.id;

/** The subset `K` of a Statewire host's commands `C` callable as a given MCP caller. */
export type McpCommands<C extends Record<string, (...args: never[]) => unknown>, K extends keyof C = keyof C> = {
  as(caller: StatewireHost.Caller): {
    [P in K]: (...args: Parameters<C[P]>) => Promise<Awaited<ReturnType<C[P]>>>;
  };
};

/**
 * `tool`, which refuses the names of `whose`, each with the words that say how to do what it asks for. The schema
 * declares them too: a name it doesn't is refused before the tool runs, with the names it takes and nothing more.
 */
export const elsewhere = <T extends StatewireMcp.McpTool>(whose: Readonly<Record<string, string>>, tool: T): T => ({
  ...tool,
  parameters: { ...tool.parameters, properties: { ...tool.parameters.properties, ...Object.fromEntries(Object.entries(whose).map(([name, how]) => [name, { description: `Refused. ${how}` }])) } },
  execute: (args, context) => {
    const name = Object.keys(whose).find((one) => args[one] !== undefined);
    if (name) throw new Error(`${name} isn't taken here; nothing was done. ${whose[name]}`);
    return tool.execute(args, context);
  },
});

/**
 * Platform notifications handed from a LiveWorker to its Statewire host: each waits until the host listens, and
 * tell() settles once the host acted on it (or failed to: the platform then tells it again).
 */
export class Heard<T> {
  #listener?: (event: T) => unknown;
  #waiting: { event: T; done: () => void; fail: (e: unknown) => void }[] = [];

  tell(event: T): Promise<void> {
    return new Promise((done, fail) => {
      this.#waiting.push({ event, done, fail });
      this.#flush();
    });
  }

  listen(fn: (event: T) => unknown): () => void {
    this.#listener = fn;
    this.#flush();
    return () => {
      if (this.#listener === fn) this.#listener = undefined;
    };
  }

  #flush() {
    const fn = this.#listener;
    if (!fn) return;
    for (const w of this.#waiting.splice(0)) Promise.resolve().then(() => fn(w.event)).then(() => w.done(), w.fail);
  }
}

/**
 * The MCP server of a LiveWorker that keeps its data in methods of its own and has no Statewire host for its page
 * serves tools only, at the file's address + /mcp, served by @alto-os/sdk/statewire's statewireFile
 * as Baseline's host is. The manifest declares it (alto.mcp), and the class's
 * onMcp() hands the request here, to a handler built once, on its first request (env.alto is ready then):
 *
 *   #mcp?: (request: Request) => Promise<Response>;
 *   onMcp(request: Request) { return (this.#mcp ??= mcpTools({ name, instructions, tools }, this.env, this.ctx.storage.sql))(request); }
 *
 * The platform runs onMcp() as the caller it verified, so env.alto.identity inside a tool is that caller, as it is in
 * a method the page calls: the class's own role checks hold. A tool that changes the file checks the caller's roles
 * itself too (rolesOf), so its refusal comes before any other.
 */
export const mcpTools = (options: Options, env: unknown, sql: Sql): ((request: Request) => Promise<Response>) => statewireFile(() => ToolsHost(options), env, sql);
