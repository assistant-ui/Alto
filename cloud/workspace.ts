// A person's workspace (docs/oauth.md, "Workspace"; docs/backend.md, "Workspace MCP"): one MCP server per person, at
// <origin>/<handle>/mcp, that reaches the files they attached to an agent, each through that file's own /mcp as them.
// Three layers: a file's MCP server (its app's tools for that one file) → the workspace (one URL, the files you gave
// this agent) → appOS (sign-in, manifests, routing).
//
// Pure parts here: the workspace's resource and paths, and the files attached to each of its agents. The Workspace
// Durable Object (cloud/worker.ts) keeps its agents' grants (cloud/agents.ts, the same rules as a file's) and these
// attachments; AppEntry serves the address (#asWorkspace); cloud/workspace-mcp.ts is the MCP server.
//
// An attachment names a file and the grant linked on that file for this agent (AgentGrant.workspace): the file keeps
// the truth about access, as for any agent. The workspace only says where to look.
import { cleanHandle } from "../src/lib/handles";
import type { Role } from "../src/lib/live-workers/model";
import { OAUTH } from "./oauth";
import type { Kv } from "./agents";

export const WORKSPACE_LIMITS = {
  /** Files one agent of a workspace reaches. */
  files: 50,
  /** A file's name in the workspace, which starts its tools' names. */
  slugChars: 32,
  /**
   * The most the workspace reads from one file's MCP server for one request to it (its tool list, or a call's
   * answer, every response together), and the most tools/list answers in all. AppEntry is shared by everyone's
   * requests, so no file's answer may fill it.
   */
  responseBytes: 2 * 1024 * 1024,
  /** What one tools/list reads from all files together, whatever it keeps of it. */
  listReadBytes: 8 * 1024 * 1024,
  /** Files tools/list asks at once. */
  fanOut: 6,
} as const;

/**
 * The `<file>` part of a workspace's authorization code or refresh token (cloud/oauth.ts formatSecret: `<app>\n<id>`):
 * this, then the person's id. No app's DID is this word.
 */
export const WORKSPACE_SECRET_APP = "workspace";

// --- The resource and the paths

export interface WorkspaceResource {
  handle: string;
  /** The MCP server alone (<origin>/<handle>/mcp); otherwise the workspace (<origin>/<handle>), which covers /agent too. */
  mcp: boolean;
  /** As the cloud names it: <origin>/<handle>, or <origin>/<handle>/mcp. */
  url: string;
}

/**
 * A workspace's resource on `origin`: `<origin>/<handle>` (the workspace: its MCP server and `GET …/agent`) or
 * `<origin>/<handle>/mcp` (its MCP server alone, as an MCP client names the URL it was given). `mcp` in any case;
 * one trailing slash dropped; no query, fragment or credentials. The handle as written must be its clean form.
 * Undefined for anything else, so `…/<handle>/<file>` stays a file's. At the top of a Drive, a file named "mcp"
 * keeps everything under its address (`…/<handle>/mcp/mcp` is its own MCP server), but its bare address as a
 * resource is the workspace's.
 */
export function parseWorkspaceResource(raw: unknown, origin: string): WorkspaceResource | undefined {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > OAUTH.resourceChars) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.origin !== origin || u.username || u.password || u.search || u.hash || raw.includes("#") || raw.includes("?")) return undefined;
  const path = u.pathname.length > 1 && u.pathname.endsWith("/") ? u.pathname.slice(0, -1) : u.pathname;
  const parts = path.split("/");
  if (parts[0] !== "" || parts.length < 2 || parts.length > 3) return undefined;
  let decoded: string[];
  try {
    decoded = parts.slice(1).map((p) => decodeURIComponent(p));
  } catch {
    return undefined;
  }
  let handle: string;
  try {
    handle = cleanHandle(decoded[0]);
  } catch {
    return undefined;
  }
  if (decoded[0] !== handle) return undefined;
  if (decoded.length === 2 && decoded[1]!.toLowerCase() !== "mcp") return undefined;
  const mcp = decoded.length === 2;
  return { handle, mcp, url: `${origin}/${handle}${mcp ? "/mcp" : ""}` };
}

/**
 * A request at a workspace (AppEntry, with a workspace token): `/<handle>/mcp`, its MCP server, or `/<handle>/agent`,
 * where it says so. Spelled exactly so; anything else is no workspace path.
 */
export function workspacePath(pathname: string): { handle: string; at: "mcp" | "agent" } | undefined {
  const parts = pathname.split("/");
  if (parts.length !== 3 || parts[0] !== "" || (parts[2] !== "mcp" && parts[2] !== "agent")) return undefined;
  try {
    if (cleanHandle(parts[1]) !== parts[1]) return undefined;
  } catch {
    return undefined;
  }
  return { handle: parts[1]!, at: parts[2] };
}

/** Whether a workspace token for `aud` reaches `at`: the workspace's covers its MCP server and /agent; the MCP server's, itself alone. */
export const workspaceCovers = (aud: WorkspaceResource, at: "mcp" | "agent") => !aud.mcp || at === "mcp";

// --- The files attached to an agent

export interface Attachment {
  /** The file: its app's DID, its LiveWorker id, and its class (its kind, as the app's manifest names it). */
  app: string;
  id: string;
  kind: string;
  /** The grant linked on that file for this agent (AgentGrant.workspace). */
  grant: string;
  /** The person's role there when it was attached: the most the agent may do there. */
  role: Role;
  /** Its name when it was attached, and its name in the workspace, which starts its tools' names: `<slug>.<tool>`. */
  name: string;
  slug: string;
  at: number;
}

/**
 * A file's name in the workspace: its name in lowercase letters, digits and dashes (accents dropped), at most
 * WORKSPACE_LIMITS.slugChars, and unique among `taken` with -2, -3, …. "file" when nothing is left of it.
 */
export function slugFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, WORKSPACE_LIMITS.slugChars)
      .replace(/-+$/, "") || "file";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const s = `${base.slice(0, WORKSPACE_LIMITS.slugChars - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!taken.has(s)) return s;
  }
}

const FILES = "files:";

/** The files attached to each agent of a workspace, kept by its grant's id. Pure over the Workspace's KV. */
export class WorkspaceFiles {
  constructor(
    private readonly kv: Kv,
    private readonly now: () => number = Date.now,
  ) {}

  list(grant: string): Attachment[] {
    return this.kv.get<Attachment[]>(FILES + grant) ?? [];
  }

  /**
   * Attaches a file to agent `grant`: the same file again keeps its name in the workspace and takes the linked grant
   * and role it has now. Refused past WORKSPACE_LIMITS.files.
   */
  attach(grant: string, file: Omit<Attachment, "slug" | "at">): Attachment | { error: string; message: string } {
    const all = this.list(grant);
    const had = all.find((a) => a.app === file.app && a.id === file.id);
    if (had) {
      const next: Attachment = { ...had, grant: file.grant, role: file.role, kind: file.kind };
      this.kv.put(
        FILES + grant,
        all.map((a) => (a === had ? next : a)),
      );
      return next;
    }
    if (all.length >= WORKSPACE_LIMITS.files) return { error: "too-many", message: `An agent reaches at most ${WORKSPACE_LIMITS.files} files through your workspace.` };
    const made: Attachment = { ...file, slug: slugFor(file.name, new Set(all.map((a) => a.slug))), at: this.now() };
    this.kv.put(FILES + grant, [...all, made]);
    return made;
  }

  /** Takes one file off agent `grant`; answers it, or undefined when it wasn't on. */
  detach(grant: string, app: string, id: string): Attachment | undefined {
    const all = this.list(grant);
    const gone = all.find((a) => a.app === app && a.id === id);
    if (!gone) return undefined;
    this.kv.put(
      FILES + grant,
      all.filter((a) => a !== gone),
    );
    return gone;
  }

  /** Every file of agent `grant`, which went: their linked grants are for the caller to end. */
  drop(grant: string): Attachment[] {
    const all = this.list(grant);
    this.kv.delete(FILES + grant);
    return all;
  }
}

/** A file refused the workspace's forward: its linked grant, or its person's role there, is gone. */
export class Unreachable extends Error {
  constructor(readonly file: string) {
    super(`${file} is no longer reachable from your workspace.`);
  }
}

/** A file's MCP server answered more than WORKSPACE_LIMITS.responseBytes: the workspace stopped reading it. */
export class TooLarge extends Error {
  constructor(readonly limit: number) {
    super(`The answer is over ${Math.round(limit / (1024 * 1024))} MB.`);
  }
}

/** `run` over `items`, at most `limit` at once, in their order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await run(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// --- Tool names

/** A file's tool, as the workspace names it: the file's name in the workspace, a dot, the tool's own name. */
export const toolName = (slug: string, tool: string) => `${slug}.${tool}`;

/** The file and the tool a workspace tool's name names; undefined for a name with no file in it (a meta tool's). */
export function splitToolName(name: string): { slug: string; tool: string } | undefined {
  const dot = name.indexOf(".");
  if (dot <= 0 || dot === name.length - 1) return undefined;
  return { slug: name.slice(0, dot), tool: name.slice(dot + 1) };
}
