/**
 * A person's board workspace (apps/board/src/actor/workspace.ts): one actor that links the boards they work across and
 * holds their Triage. Attaching it here attaches its Triage (inbox.json, as `board triage attach` does) and every board it
 * links that isn't attached yet, so one URL brings the whole workspace to an agent. `board attach <board url>` attaches
 * the person's own workspace too, where the host lists it (findWorkspace), so its Triage and sessions reach the agent.
 *
 *   board workspace attach <url>      the workspace, its Triage and its boards (each signs in like any board)
 *   board workspace                   its boards (which are attached here) and how many Triage entries wait
 *   board workspace link <PREFIX>     an attached board into the workspace; unlink <PREFIX> takes it out
 *   board project link|unlink|links  projects on different boards linked into one (AUI-157), kept in the workspace
 */
import { cmd } from "./edition.ts";
import { bearer } from "./auth.ts";
import { sameBoardUrl } from "./boards.ts";
import { BoardClient, agentSays } from "./client.ts";
import type { BoardEntry } from "./config.ts";
import type { Moved, NamedDate } from "./dates.ts";
import type { Session, SessionCommandResult, SessionView } from "./session.ts";
import { followPersonal } from "./triage.ts";

/** A board the workspace links (apps/board/src/actor/workspace.ts LinkedBoard): `name` only as last kept; the board's own is shown. */
export type LinkedBoard = { prefix: string; name?: string; url: string; actor?: string; linkedAt: number };
/** A project of one of its boards: the board's prefix and the project's id there (apps/board/src/actor/workspace.ts ProjectRef). */
export type ProjectRef = { board: string; project: string };
/** What the workspace's dates.set and dates.remove answer (apps/board/src/actor/workspace.ts dateFanOut). */
export type DateToolAnswer = { date?: NamedDate; was?: NamedDate; removed?: NamedDate; changed: boolean; dates: NamedDate[]; done: { board: string; moved: Moved[] }[]; pending: { board: string; why: string }[]; unreached: { board: string; why: string }[] };
export type WorkspaceInfo = { kind: string; protocol: string; boards: LinkedBoard[]; projectLinks?: ProjectRef[][]; head: number; unplaced: number; writeFirst?: boolean; moved?: { to: { actor?: string; url?: string }; at: number }; importing?: true };

/** Its owner's own settings (apps/board/src/actor/workspace.ts WorkspaceMe). */
export type WorkspaceMe = { github?: string | null; agentName?: string };

/** The workspace over HTTP: its own routes under `/api/workspace/` (its Triage's, under `/api/inbox/`, are TriageClient's). */
export class WorkspaceClient extends BoardClient {
  protected override readonly area: string = "workspace";
  protected override readonly mcpArea: string = "workspace";
  protected override says() {
    return agentSays(this.identity.agent);
  }
  protected override followMove(to: { url?: string }) {
    return followPersonal(this.entry, to);
  }

  /** Its info; a workspace attached here that moved (AUI-1092): the one it moved to, attached in its place. */
  workspaceInfo = async (): Promise<WorkspaceInfo> => {
    const info = await this.request<WorkspaceInfo>("GET", "info");
    const next = info.moved ? this.followMove(info.moved.to) : undefined;
    if (!next) return info;
    this.entry = next;
    return this.request<WorkspaceInfo>("GET", "info");
  };
  /** Its owner's own settings: their GitHub login, and what they call their own agent (AUI-1065). */
  me = () => this.request<WorkspaceMe>("GET", "me");
  /** Each field given replaces its own (null clears it); one not given stays. */
  setMe = (patch: { github?: string | null; agentName?: string | null }) => this.request<WorkspaceMe>("PUT", "me", patch);
  workspaceCommand = (command: "workspace.link" | "workspace.unlink", args: Record<string, unknown>) => this.request<{ board?: LinkedBoard; changed: boolean }>("POST", "commands", { command, args });
  /** Projects linked into one, or each on its own again: every link as it is now comes back. */
  projectLinks = (command: "workspace.link_projects" | "workspace.unlink_projects", projects: ProjectRef[]) => this.request<{ changed: boolean; projectLinks: ProjectRef[][] }>("POST", "commands", { command, args: { projects } });
  /** The named dates (dates.ts, AUI-565). */
  dates = () => this.request<{ dates: NamedDate[] }>("GET", "dates").then((r) => r.dates);
  /**
   * A named date set or removed by the workspace's own tool (AUI-1140), which tells each of its boards in the Alto
   * cloud itself: per board, `done` (what moved), `pending` (told on its owner's next request) and `unreached` (the
   * caller's to tell). None where the workspace has no such tool (a host without Alto's files.fetch, a build from
   * before, the Board CLI from npm): the caller tells every board, as before.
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
  sessionCommand = (command: `session.${"start" | "say" | "attach" | "join" | "detach" | "wrap" | "reopen" | "end" | "started" | "take" | "rename" | "redact" | "doc"}`, args: Record<string, unknown>) =>
    this.viaTool(command, args, () => this.request<SessionCommandResult>("POST", "commands", { command, args }), (value) => value as SessionCommandResult);
}

/**
 * A board's Alto actor id with its host, from the URL `board attach` takes (`<origin>/api/cloud/cli/app/<did>/actor/<id>`):
 * the cloud's ids name their host already ("cloud-Board-…"); a host's own ids don't ("Board-…"), so its name goes first.
 * None for a URL of another form (a board on this machine).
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

/** A workspace's link without the ending of its API or of its Triage's (`/api/workspace`, `/api/triage`; `/api/inbox`, its older name). */
export const workspaceUrl = (link: string): string => link.replace(/\/(api\/(workspace|triage|inbox)\/?)?$/, "");

/** A workspace's class in the board app (its manifest's alto.actors); the first builds named it Inbox. */
const WORKSPACE_CLASSES = ["Workspace", "Inbox"];

/**
 * The person's own workspace beside a board, as its CLI URL, from the board's (`<host>/api/cloud/cli/app/<DID>/actor/<id>`):
 * the host lists the person's live workers of the app (Alto's `GET …/cli/app/<DID>/actors`, the list the Board page
 * finds it in), and theirs of class Workspace is it (an older one of class Inbox is the same; a Workspace first). None:
 * a URL of another form (a board on this machine), a host that lists nothing there, or no workspace of theirs yet.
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
 * The workspace's boards, one line each (prefix and name, as `board boards`; `--json` has their URLs), marked where
 * this machine has them attached (or another board under the prefix).
 */
export function workspaceText(info: WorkspaceInfo, attachedHere: Record<string, { url: string }>): string {
  const lines = info.boards.map((b) => {
    const here = attachedHere[b.prefix];
    const mark = !here ? `  (not attached here: ${cmd("workspace")} attach adds it)` : sameBoardUrl(here.url, b.url) ? "" : "  (another board is attached here under this prefix)";
    return `  ${b.prefix}  ${b.name ?? ""}${mark}`;
  });
  const triage = info.unplaced === 1 ? "1 entry waits in its Triage" : `${info.unplaced} entries wait in its Triage`;
  if (!lines.length) return `Your workspace links no board yet (${cmd("workspace")} link <PREFIX>). ${triage}.`;
  return [`Your workspace (${info.boards.length === 1 ? "1 board" : `${info.boards.length} boards`}; ${triage}):`, ...lines].join("\n");
}
