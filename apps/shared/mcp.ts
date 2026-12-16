// The MCP server of a LiveWorker that keeps its data in methods of its own and has no Statewire host for its page
// (Markdown, PR Summaries, Riff): tools only, at the file's address + /mcp, served by @assistant-ui/appos/statewire's statewireFile
// as Baseline's host is (apps/baseline/backend/src/host.ts). The manifest declares it (appos.mcp), and the class's
// onMcp() hands the request here:
//
//   #mcp?: (request: Request) => Promise<Response>;
//   onMcp(request: Request) { return (this.#mcp ??= mcpTools({ name, instructions, tools }, this.env, this.ctx.storage.sql))(request); }
//
// The platform runs onMcp() as the caller it verified, so env.appos.identity inside a tool is that caller, as it is in
// a method the page calls: the class's own role checks hold. A tool that changes the file checks the caller's roles
// itself too (rolesOf), so its refusal comes before any other.
import { resource } from "@assistant-ui/tap";
import { statewireFile, type AppOSClaims, type Sql } from "@assistant-ui/appos/statewire";
import { useMcpServer, type StatewireMcp } from "statewire/mcp";

type Options = Pick<StatewireMcp.Options<StatewireMcp.Tools, {}>, "name" | "instructions" | "tools">;

const ToolsHost = resource((options: Options) => ({ mcp: useMcpServer(options) }));

/** The caller's roles on the file: ["owner"], ["editor"] or ["viewer"]. */
export const rolesOf = (caller: StatewireMcp.Context["caller"]): readonly string[] => (caller.claims as AppOSClaims | undefined)?.roles ?? [];

/** onMcp's handler: build it once per LiveWorker, on its first request (env.appos is ready then). */
export const mcpTools = (options: Options, env: unknown, sql: Sql): ((request: Request) => Promise<Response>) => statewireFile(() => ToolsHost(options), env, sql);
