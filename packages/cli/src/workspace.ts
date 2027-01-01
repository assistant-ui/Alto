/**
 * A person's board workspace (apps/inbox/src/actor/workspace.ts): one actor that links the inboxes they work across and
 * holds their sessions. Attaching it here (inbox.json, triage.ts) attaches every inbox it
 * links that isn't attached yet, so one URL brings the whole workspace to an agent. `alto inbox attach <board url>` attaches
 * the person's own workspace too, where the host lists it (findWorkspace), so its sessions reach the agent.
 *
 *   alto inbox workspace attach <url>      the workspace and its inboxes (each signs in like any inbox)
 *   alto inbox workspace                   its inboxes and which are attached here
 *   alto inbox workspace link <PREFIX>     an attached inbox into the workspace; unlink <PREFIX> takes it out
 */
import { cmd } from "./edition.ts";
import { bearer, forgetToken } from "./auth.ts";
import { sameBoardUrl, sameHost } from "./boards.ts";
import { BoardClient, agentSays } from "./client.ts";
import type { BoardEntry } from "./config.ts";
import type { SessionCommandResult, SessionView } from "./session.ts";
import { fetch } from "./fetch.ts";

/** An inbox the workspace links (apps/inbox/src/actor/workspace.ts LinkedBoard): `name` only as last kept; the inbox's own is shown. */
export type LinkedBoard = { prefix: string; name?: string; url: string; actor?: string; linkedAt: number };
/** `moved`, `importing`: an older build's, while the workspace goes to another host or comes from one. */
export type WorkspaceInfo = { kind: string; protocol: string; boards: LinkedBoard[]; head: number; moved?: unknown; importing?: unknown };

/** The workspace over HTTP: its own routes under `/api/workspace/` (those under `/api/triage/` are TriageClient's). */
export class WorkspaceClient extends BoardClient {
  protected override readonly area: string = "workspace";
  protected override readonly mcpArea: string = "workspace";
  protected override says() {
    return agentSays(this.identity.agent);
  }

  workspaceInfo = (signal?: AbortSignal) => this.request<WorkspaceInfo>("GET", "info", undefined, false, undefined, signal);
  workspaceCommand = (command: "workspace.link" | "workspace.unlink", args: Record<string, unknown>) => this.request<{ board?: LinkedBoard; changed: boolean }>("POST", "commands", { command, args });
  /** The open session (or the one named), with its thread and tasks (session.ts). */
  session = (id?: string, rev?: number) => {
    const q = [id && `id=${encodeURIComponent(id)}`, rev !== undefined && `rev=${rev}`].filter(Boolean).join("&");
    return this.request<SessionView>("GET", q ? `session?${q}` : "session");
  };
  sessionCommand = (command: `session.${"start" | "say" | "attach" | "join" | "detach" | "reopen" | "end" | "started" | "take" | "rename" | "redact" | "doc"}`, args: Record<string, unknown>) =>
    this.viaTool(command, args, () => this.request<SessionCommandResult>("POST", "commands", { command, args }), (value) => value as SessionCommandResult);
}

/**
 * An inbox's Alto actor id with its host, from the URL `alto inbox attach` takes (`<origin>/api/cloud/cli/app/<did>/actor/<id>`):
 * the cloud's ids name their host already ("cloud-Board-…"); a host's own ids don't ("Board-…"), so its name goes first.
 * None for a URL of another form (an inbox on this machine).
 */
export function actorOfUrl(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const id = /\/api\/cloud\/cli\/app\/[^/]+\/actor\/([^/?#]+)\/?$/.exec(parsed.pathname)?.[1];
  if (!id) return undefined;
  const raw = decodeURIComponent(id);
  if (/^[a-z0-9][a-z0-9.:-]*-[A-Z][A-Za-z0-9_]*-[A-Za-z0-9_-]+$/.test(raw)) return raw;
  return /^[A-Z][A-Za-z0-9_]*-[A-Za-z0-9_-]+$/.test(raw) ? `${parsed.host.toLowerCase()}-${raw}` : undefined;
}

/** The app a CLI URL names, as the URL writes it. */
const appOf = (url: string) => /\/app\/([^/]+)\/actor\//.exec(url)?.[1];

/** Whether two CLI URLs are one inbox: a personal host writes its id with the host's name before it, or without. */
export const sameInbox = (a: string, b: string) => sameBoardUrl(a, b) || (sameHost(a, b) && appOf(a) === appOf(b) && actorOfUrl(a) !== undefined && actorOfUrl(a) === actorOfUrl(b));

/** A workspace's class in the inbox app (its manifest's alto.actors); the first builds named it Inbox. */
const WORKSPACE_CLASSES = ["Workspace", "Inbox"];

/**
 * The person's own workspace beside an inbox, as its CLI URL, from the inbox's (`<host>/api/cloud/cli/app/<DID>/actor/<id>`):
 * the host lists the person's live workers of the app (Alto's `GET …/cli/app/<DID>/actors`, the list Inbox page
 * finds it in), and theirs of class Workspace is it (an older one of class Inbox is the same; a Workspace first). None:
 * a URL of another form (an inbox on this machine), a host that lists nothing there, or no workspace of theirs yet.
 */
export async function findWorkspace(board: BoardEntry): Promise<string | undefined> {
  const own = (await actorsBeside(board))?.filter((a) => WORKSPACE_CLASSES.includes(a.name) && a.role === "owner");
  return (own?.find((a) => a.name === WORKSPACE_CLASSES[0]) ?? own?.[0])?.url;
}

/** How long a host is waited for when it is asked for the person's files: a hook asks too. */
const ACTORS_MS = 3000;

/** The person's files of an inbox's app, as its host lists them, each with its CLI URL and their role. Undefined: no answer. */
export async function actorsBeside(board: BoardEntry, retried = false): Promise<{ name: string; role: unknown; url: string }[] | undefined> {
  const base = /^(.*\/api\/cloud\/cli\/app\/[^/]+)\/actor\/[^/?#]+\/?$/.exec(board.url)?.[1];
  if (!base || board.dev !== undefined) return undefined;
  const response = await fetch(`${base}/actors`, { headers: { authorization: `Bearer ${await bearer(board)}` }, signal: AbortSignal.timeout(ACTORS_MS) });
  if (response.status === 401 && !retried) {
    forgetToken(board);
    return actorsBeside(board, true);
  }
  if (!response.ok) return undefined;
  const listed = ((await response.json().catch(() => null)) as { actors?: unknown } | null)?.actors;
  if (!Array.isArray(listed)) return undefined;
  return listed.flatMap((a: { id?: unknown; name?: unknown; role?: unknown } | null) => (typeof a?.id === "string" && /^[A-Za-z0-9._:-]+$/.test(a.id) && typeof a.name === "string" ? [{ name: a.name, role: a.role, url: `${base}/actor/${a.id}` }] : []));
}

/**
 * The workspace's inboxes, one line each (prefix and name, as `alto inbox boards`; `--json` has their URLs), marked where
 * this machine has them attached (or another inbox under the prefix).
 */
export function workspaceText(info: WorkspaceInfo, attachedHere: Record<string, { url: string }>): string {
  const lines = info.boards.map((b) => {
    const here = attachedHere[b.prefix];
    const mark = !here ? `  (not attached here: ${cmd("workspace")} attach adds it)` : sameBoardUrl(here.url, b.url) ? "" : "  (another inbox is attached here under this prefix)";
    return `  ${b.prefix}  ${b.name ?? ""}${mark}`;
  });
  if (!lines.length) return `Your workspace links no inbox yet (${cmd("workspace")} link <PREFIX>).`;
  return [`Your workspace (${info.boards.length === 1 ? "1 inbox" : `${info.boards.length} inboxes`}):`, ...lines].join("\n");
}
