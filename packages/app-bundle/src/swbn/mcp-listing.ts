// alto.mcpListing: "mcp.json" names a file in the bundle that lists what the MCP server each of the app's files serves
// (alto.mcp) offers agents, as its own tools/list and events/list answer them: { "tools": [...], "events": [...] }.
// App info shows it only when no file of the app on a host answers (none made yet, or it can't be reached): the server
// is the truth. Alto's own apps write it in their build from the server itself (scripts/mcp-listing.mjs).
//
// The packers (the SDK's pack(), the CLI's, Mint's) refuse a build whose listing is missing or malformed
// (bundleMcpListingError); nothing here can check it against the server. The shell reads it leniently (parseMcpListing).
import { findManifestAt } from "./boot-manifest.ts";
import { platformFields } from "./platform-key.ts";
import { readWbn, wbnText } from "./wbn.ts";

/** A tool of a file's MCP server, as its tools/list names it. */
export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** An event of a file's MCP server, as its events/list (statewire's useMcpEvent) names it. */
export interface McpEvent {
  name: string;
  description?: string;
  inputSchema?: unknown;
  payloadSchema?: unknown;
}

export interface McpListing {
  tools: McpTool[];
  events: McpEvent[];
}

/** The biggest listing read: names, words and schemas. */
const MAX_LISTING_BYTES = 512 * 1024;
const JSON_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.json$/;

/** alto.mcpListing as a path in the bundle without its leading "/" ("mcp.json"), or undefined when it isn't one. */
export function mcpListingPath(v: unknown): string | undefined {
  const path = typeof v === "string" ? v.replace(/^\/+/, "") : undefined;
  return path && JSON_PATH.test(path) ? path : undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The listing in `text` (the file at `path`), or why it isn't one. Keeps the fields App info shows. */
export function parseMcpListing(text: string, path: string): McpListing | { error: string } {
  if (new TextEncoder().encode(text).length > MAX_LISTING_BYTES) return { error: `${path} is over ${MAX_LISTING_BYTES >> 10} KB.` };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return { error: `${path} isn't valid JSON: ${(e as Error).message}` };
  }
  if (!isObject(v) || !Array.isArray(v.tools)) return { error: `${path} must be { "tools": [...], "events": [...] }, as tools/list and events/list answer them ("events" may be left out).` };
  if (v.events !== undefined && !Array.isArray(v.events)) return { error: `${path}: "events" must be a list.` };
  const out: McpListing = { tools: [], events: [] };
  for (const [kind, list] of [["tools", v.tools], ["events", v.events ?? []]] as const) {
    const names = new Set<string>();
    for (const [i, raw] of (list as unknown[]).entries()) {
      if (!isObject(raw) || typeof raw.name !== "string" || !raw.name) return { error: `${path}: ${kind}[${i}] needs a "name".` };
      const { name } = raw;
      const what = `${kind === "tools" ? "tool" : "event"} "${name}"`;
      if (names.has(name)) return { error: `${path}: two ${kind} are named "${name}".` };
      names.add(name);
      for (const k of ["title", "description"] as const) if (raw[k] !== undefined && typeof raw[k] !== "string") return { error: `${path}: ${what}'s "${k}" must be a string.` };
      const schemas = kind === "tools" ? (["inputSchema", "annotations"] as const) : (["inputSchema", "payloadSchema"] as const);
      for (const k of schemas) if (raw[k] !== undefined && !isObject(raw[k])) return { error: `${path}: ${what}'s "${k}" must be an object.` };
      const keep = kind === "tools" ? ["name", "title", "description", "inputSchema", "annotations"] : ["name", "description", "inputSchema", "payloadSchema"];
      const entry = Object.fromEntries(keep.filter((k) => raw[k] !== undefined).map((k) => [k, raw[k]]));
      if (kind === "tools") out.tools.push(entry as unknown as McpTool);
      else out.events.push(entry as unknown as McpEvent);
    }
  }
  return out;
}

/**
 * Why the .wbn's alto.mcpListing won't do, or undefined when it does or its manifest has none. What is wrong in the
 * manifest names the manifest ("manifest.json: alto.mcpListing …"), what is wrong in the listing names the listing.
 */
export function bundleMcpListingError(wbn: Uint8Array): string | undefined {
  const reader = readWbn(wbn);
  const read = wbnText(reader);
  const found = findManifestAt(read, reader.primary ?? "/");
  const alto = platformFields(found?.manifest);
  if (!found || !alto || !Object.hasOwn(alto, "mcpListing")) return undefined;
  const at = found.path.slice(1);
  const path = mcpListingPath(alto.mcpListing);
  if (!path) return `${at}: alto.mcpListing must be the path of a .json file in the bundle, like "mcp.json".`;
  if (alto.mcp !== true) return `${at}: alto.mcpListing needs "mcp": true beside it: it lists what the MCP server each file serves (alto.mcp) offers.`;
  const text = read(`/${path}`);
  if (text === undefined) return `${at}: alto.mcpListing names ${path}, and the bundle has no ${path}.`;
  const listing = parseMcpListing(text, path);
  return "error" in listing ? listing.error : undefined;
}
