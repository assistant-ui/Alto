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
import { bearer } from "./auth.ts";
import { sameBoardUrl } from "./boards.ts";
import { BoardClient, agentSays } from "./client.ts";
import type { BoardEntry } from "./config.ts";
import type { Moved, NamedDate } from "./dates.ts";
import type { Session, SessionCommandResult, SessionView } from "./session.ts";

/** An inbox the workspace links (apps/inbox/src/actor/workspace.ts LinkedBoard): `name` only as last kept; the inbox's own is shown. */
export type LinkedBoard = { prefix: string; name?: string; url: string; actor?: string; linkedAt: number };
/** What the workspace's dates.set and dates.remove answer (apps/inbox/src/actor/workspace.ts dateFanOut). */
export type DateToolAnswer = { date?: NamedDate; was?: NamedDate; removed?: NamedDate; changed: boolean; dates: NamedDate[]; done: { board: string; moved: Moved[] }[]; pending: { board: string; why: string }[]; unreached: { board: string; why: string }[] };
export type WorkspaceInfo = { kind: string; protocol: string; boards: LinkedBoard[]; head: number };

/** The workspace over HTTP: its own routes under `/api/workspace/` (those under `/api/triage/` are TriageClient's). */
export class WorkspaceClient extends BoardClient {
  protected override readonly area: string = "workspace";
  protected override readonly mcpArea: string = "workspace";
  protected override says() {
    return agentSays(this.identity.agent);
  }

  workspaceInfo = () => this.request<WorkspaceInfo>("GET", "info");
  workspaceCommand = (command: "workspace.link" | "workspace.unlink", args: Record<string, unknown>) => this.request<{ board?: LinkedBoard; changed: boolean }>("POST", "commands", { command, args });
  /** The named dates (dates.ts, AUI-565). */
  dates = () => this.request<{ dates: NamedDate[] }>("GET", "dates").then((r) => r.dates);
  /**
   * A named date set or removed by the workspace's own tool (AUI-1140), which tells each of its inboxes in the Alto
   * cloud itself: per inbox, `done` (what moved), `pending` (told on its owner's next request) and `unreached` (the
   * caller's to tell). None where the workspace has no such tool (a host without Alto's files.fetch, a build from
   * before): the caller tells every inbox, as before.
   */
  dateTool = (tool: "dates.set" | "dates.remove", args: { name: string; date?: string; why?: string; until?: string }) =>
    this.viaTool(tool, args, async () => undefined, (value) => value as DateToolAnswer);
  /** A named date set (new, or moved) or removed: what it is now, and the one it replaced. */
  dateCommand = (command: "workspace.date_set" | "workspace.date_remove", args: { name: string; date?: string; why?: string }) =>
    this.request<{ date?: NamedDate; was?: NamedDate; removed?: NamedDate; changed: boolean; dates: NamedDate[] }>("POST", "commands", { command, args });
  /** The open session (or the one named), with its thread and tasks (session.ts). */
  session = (id?: string, rev?: number) => {
    const q = [id && `id=${encodeURIComponent(id)}`, rev !== undefined && `rev=${rev}`].filter(Boolean).join("&");
    return this.request<SessionView>("GET", q ? `session?${q}` : "session");
  };
  sessions = () => this.request<{ sessions: Session[] }>("GET", "sessions");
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

/** A workspace's class in the inbox app (its manifest's alto.actors); the first builds named it Inbox. */
const WORKSPACE_CLASSES = ["Workspace", "Inbox"];

/**
 * The person's own workspace beside an inbox, as its CLI URL, from the inbox's (`<host>/api/cloud/cli/app/<DID>/actor/<id>`):
 * the host lists the person's live workers of the app (Alto's `GET …/cli/app/<DID>/actors`, the list Inbox page
 * finds it in), and theirs of class Workspace is it (an older one of class Inbox is the same; a Workspace first). None:
 * a URL of another form (an inbox on this machine), a host that lists nothing there, or no workspace of theirs yet.
 */
export async function findWorkspace(board: BoardEntry): Promise<string | undefined> {
  const base = /^(.*\/api\/cloud\/cli\/app\/[^/]+)\/actor\/[^/?#]+\/?$/.exec(board.url)?.[1];
  if (!base || board.dev !== undefined) return undefined;
  const response = await fetch(`${base}/actors`, { headers: { authorization: `Bearer ${await bearer(board)}` } });
  if (!response.ok) return undefined;
  const listed = ((await response.json().catch(() => null)) as { actors?: unknown } | null)?.actors;
  const own = (Array.isArray(listed) ? listed : []).filter(
    (a): a is { id: string; name: string } => !!a && typeof a === "object" && typeof a.id === "string" && /^[A-Za-z0-9._:-]+$/.test(a.id) && WORKSPACE_CLASSES.includes(a.name) && a.role === "owner",
  );
  const pick = own.find((a) => a.name === WORKSPACE_CLASSES[0]) ?? own[0];
  return pick && `${base}/actor/${pick.id}`;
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
