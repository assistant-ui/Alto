/**
 * `appos <command> <tool> --<arg> <value>`: a tool of an attached file's MCP server, with
 * MCP's own client over streamable HTTP and this CLI's sign-in. `appos <command>` or `--help` lists the tools, each
 * with its arguments. A value is read as its argument's schema types it: a number, a boolean, or JSON for an object or
 * a list; any other is the text as typed.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Usage } from "./args.ts";
import { SignedOut, bearer, forgetToken } from "./auth.ts";
import type { FileEntry } from "./surface.ts";

type Out = { out: (text: string) => void; err: (text: string) => void };
type Tool = { name: string; description?: string; inputSchema?: { properties?: Record<string, { type?: string | string[]; description?: string }>; required?: string[] } };
type Result = { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean };

/** A file's MCP server as this CLI reaches it: its CLI URL (which its app token covers), its command, and its endpoint. */
export type McpFile = Pick<FileEntry, "url" | "command" | "endpoint">;

/**
 * The program that calls, as MCP's handshake names it: the caller's own name and version. This module reads nothing
 * of its own from disk, so a CLI bundled into one file from it (the harvest CLI, Bakeoff's runner) runs anywhere; each
 * puts its own version in at its build.
 */
type McpCaller = { name: string; version: string };

async function connectOnce(file: McpFile, caller: McpCaller): Promise<Client> {
  const client = new Client(caller, { versionNegotiation: { mode: "auto" } });
  const token = await bearer({ url: file.url, name: file.command });
  await client.connect(new StreamableHTTPClientTransport(new URL(file.endpoint), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}

/**
 * A connected client of the file's MCP server, signed in as this CLI is; the harvest CLI's too (appOS apps/harvest/cli).
 * A token the server refused (expired, revoked): once more with a new one. Signed out: SignedOut, as auth.ts says it.
 */
export async function connect(file: McpFile, caller: McpCaller): Promise<Client> {
  try {
    return await connectOnce(file, caller);
  } catch (error) {
    if (error instanceof SignedOut) throw error;
    forgetToken({ url: file.url, name: file.command });
    try {
      return await connectOnce(file, caller);
    } catch (again) {
      if (again instanceof SignedOut) throw again;
      throw new Error(`${file.command}'s MCP server didn't answer (${error instanceof Error ? error.message : String(error)}).`);
    }
  }
}

/** The arguments typed after the tool, by its schema: `--name value` (or `--name=value`); a flag alone is true. */
function argumentsOf(argv: readonly string[], tool: Tool): Record<string, unknown> {
  const properties = tool.inputSchema?.properties ?? {};
  const out: Record<string, unknown> = {};
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (!word.startsWith("--")) throw new Usage(`${tool.name} takes its arguments as --<name> <value>; ${JSON.stringify(word).slice(0, 80)} isn't one.`);
    const eq = word.indexOf("=");
    const name = word.slice(2, eq === -1 ? undefined : eq);
    const known = Object.keys(properties).find((p) => p === name || p === name.replaceAll("-", "_"));
    if (!known) throw new Usage(`${tool.name} has no argument --${name}. It takes: ${Object.keys(properties).map((p) => `--${p}`).join(", ") || "none"}.`);
    const types = [properties[known]!.type ?? "string"].flat();
    const next = argv[i + 1];
    let raw: string | undefined = eq === -1 ? undefined : word.slice(eq + 1);
    if (raw === undefined && next !== undefined && !next.startsWith("--")) raw = argv[++i];
    if (raw === undefined) {
      if (!types.includes("boolean")) throw new Usage(`--${name} needs a value.`);
      out[known] = true;
      continue;
    }
    if (types.includes("string") && !types.some((t) => t !== "string" && t !== "null")) out[known] = raw;
    else {
      try {
        out[known] = JSON.parse(raw);
      } catch {
        if (!types.includes("string")) throw new Usage(`--${name} is ${types.join(" or ")}: ${JSON.stringify(raw).slice(0, 80)} isn't.`);
        out[known] = raw;
      }
    }
  }
  return out;
}

/** The tools, as `appos <command> --help` lists them. */
function toolsText(command: string, tools: readonly Tool[]): string {
  if (!tools.length) return `${command} has no tools.`;
  const lines = [`appos ${command} <tool> --<argument> <value>`, ""];
  for (const tool of tools) {
    const properties = tool.inputSchema?.properties ?? {};
    const required = new Set(tool.inputSchema?.required ?? []);
    const args = Object.keys(properties).map((p) => (required.has(p) ? `--${p} <${[properties[p]!.type ?? "value"].flat().join("|")}>` : `[--${p}]`));
    lines.push(`  ${[tool.name, ...args].join(" ")}`);
    if (tool.description) lines.push(`      ${tool.description.split("\n")[0]!.slice(0, 200)}`);
  }
  return lines.join("\n");
}

/** Runs `appos <command> …` on the file's MCP server; its exit code. */
export async function runMcp(file: FileEntry, argv: readonly string[], io: Out, caller: McpCaller): Promise<number> {
  const json = argv.includes("--json");
  const rest = argv.filter((a) => a !== "--json");
  const help = rest.length === 0 || rest[0] === "--help" || rest[0] === "-h" || rest[0] === "help";
  const client = await connect(file, caller);
  try {
    const { tools } = (await client.listTools()) as { tools: Tool[] };
    if (help) {
      io.out(json ? JSON.stringify({ tools }) : toolsText(file.command, tools));
      return 0;
    }
    const [name, ...given] = rest;
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Usage(`${file.command} has no tool ${JSON.stringify(name).slice(0, 80)}. ${toolsText(file.command, tools)}`);
    const wantsHelp = given.includes("--help");
    if (wantsHelp) {
      io.out(toolsText(file.command, [tool]));
      return 0;
    }
    const result = (await client.callTool({ name: tool.name, arguments: argumentsOf(given, tool) })) as Result;
    if (json) io.out(JSON.stringify(result));
    else {
      const texts = (result.content ?? []).map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : JSON.stringify(c)));
      if (texts.length) (result.isError ? io.err : io.out)(texts.join("\n"));
      else if (result.structuredContent !== undefined) io.out(JSON.stringify(result.structuredContent, null, 2));
    }
    return result.isError ? 1 : 0;
  } finally {
    await client.close().catch(() => {});
  }
}
