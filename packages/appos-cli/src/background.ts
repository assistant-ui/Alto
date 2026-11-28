/**
 * A Claude Code sub-agent's own background work, read from its transcript. Claude Code fires SubagentStop at the end of
 * every turn of a sub-agent, also when the turn ends to wait on work the sub-agent started in the background (a test run,
 * a CI watch, a helper agent): the sub-agent resumes on the same id when that work reports. Such a stop is not the end of
 * the sub-agent's run; only a stop with none of its own work still going is.
 *
 * - Which work is its own: the launches in its transcript, a `user` entry whose `toolUseResult` has `backgroundTaskId`
 *   (Bash in the background), is `{ isAsync: true, status: "async_launched", agentId }` (a background agent or fork), or
 *   is `{ taskId, timeoutMs }` (a Monitor). A fork's transcript opens with a copy of its parent's, up to the parent's
 *   call that launched it (its `.meta.json` `toolUseId`): that part isn't the fork's.
 * - Which still runs: the hook's `background_tasks`, Claude Code's live task list. It is the whole session's (the main
 *   session's work and every other sub-agent's), so only the sub-agent's own ids in it count. It holds running and
 *   pending work only: a command that finished a moment before the stop has left it while its notification, the one
 *   that resumes the sub-agent, is still on its way. So a background command or helper agent also counts until the
 *   transcript shows its end (a monitor only while listed: its expiry leaves no mark in the transcript).
 * - The transcript's ends: `<task-notification>` blocks with a
 *   `<status>` other than `running` (in a `user` entry's text, or a queued-command `attachment`'s prompt) and TaskStop
 *   answers (`toolUseResult: { task_id, message: "Successfully stopped task…" }`).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where Claude Code keeps a sub-agent's transcript: the hook's `agent_transcript_path`, else beside the session's. */
export function agentTranscript(input: { agent_transcript_path?: string; transcript_path?: string }, agent: string): string | undefined {
  if (input.agent_transcript_path) return input.agent_transcript_path;
  const session = input.transcript_path;
  if (!session?.endsWith(".jsonl")) return undefined;
  return join(dirname(session), session.slice(dirname(session).length + 1, -".jsonl".length), "subagents", `agent-${agent}.jsonl`);
}

/** The sub-agent's `.meta.json` beside its transcript (its launch's `toolUseId`, whether it is a fork), if readable. */
export function agentMeta(transcript: string | undefined): { toolUseId?: string; isFork?: boolean } | undefined {
  if (!transcript) return undefined;
  try {
    const meta = JSON.parse(readFileSync(transcript.replace(/\.jsonl$/, ".meta.json"), "utf8")) as { toolUseId?: unknown; isFork?: unknown };
    return { ...(typeof meta.toolUseId === "string" && meta.toolUseId && { toolUseId: meta.toolUseId }), ...(meta.isFork === true && { isFork: true }) };
  } catch {
    return undefined;
  }
}

const ENDED = new Set(["completed", "failed", "killed", "stopped"]);

/** The ids in Claude Code's live task list that still run, or undefined when the hook has no list. */
export function liveTasks(list: unknown): Set<string> | undefined {
  if (!Array.isArray(list)) return undefined;
  const live = new Set<string>();
  for (const t of list) {
    const { id, status } = (t && typeof t === "object" ? t : {}) as { id?: unknown; status?: unknown };
    if (typeof id === "string" && id && !(typeof status === "string" && ENDED.has(status))) live.add(id);
  }
  return live;
}

/** The lines that are the agent's own: a fork's start after its parent's launching call. */
function ownLines(jsonl: string, forkedBy?: string): string[] {
  const lines = jsonl.split("\n");
  if (!forkedBy) return lines;
  const at = lines.findIndex((l) => l.includes(`"${forkedBy}"`));
  return at < 0 ? lines : lines.slice(at + 1);
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const entry = JSON.parse(line) as unknown;
    return entry && typeof entry === "object" ? (entry as Record<string, unknown>) : undefined;
  } catch {
    return undefined; // a line still being written
  }
}

/** The work a tool's answer started in the background. */
function launchOf(r: Record<string, unknown>, monitors: boolean): string | undefined {
  if (typeof r.backgroundTaskId === "string") return r.backgroundTaskId;
  if (r.isAsync === true && r.status === "async_launched" && typeof r.agentId === "string") return r.agentId;
  return monitors && typeof r.taskId === "string" && typeof r.timeoutMs === "number" ? r.taskId : undefined;
}

const NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const tag = (body: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1]?.trim();

function closeNotified(text: string, open: Set<string>) {
  for (const m of text.matchAll(NOTIFICATION)) {
    const id = tag(m[1]!, "task-id");
    const status = tag(m[1]!, "status");
    if (id && status && status !== "running") open.delete(id);
  }
}

/** Every piece of work the transcript's agent started in the background, ended or not. */
export function backgroundLaunches(jsonl: string, forkedBy?: string): string[] {
  const ids = new Set<string>();
  for (const line of ownLines(jsonl, forkedBy)) {
    if (!line.includes("backgroundTaskId") && !line.includes("async_launched") && !line.includes('"timeoutMs"')) continue;
    const entry = parse(line);
    const r = entry?.type === "user" && entry.toolUseResult && typeof entry.toolUseResult === "object" ? (entry.toolUseResult as Record<string, unknown>) : undefined;
    const id = r && launchOf(r, true);
    if (id) ids.add(id);
  }
  return [...ids];
}

/** The work still open at the end of a transcript, by the transcript alone (launches without an end). */
export function openBackground(jsonl: string, forkedBy?: string): string[] {
  const open = new Set<string>();
  for (const line of ownLines(jsonl, forkedBy)) {
    if (!line.includes("backgroundTaskId") && !line.includes("async_launched") && !line.includes("<task-notification>") && !line.includes("Successfully stopped task")) continue;
    const entry = parse(line);
    if (entry?.type === "attachment") {
      const a = entry.attachment as { type?: unknown; commandMode?: unknown; origin?: { kind?: unknown }; prompt?: unknown } | undefined;
      if (a?.type === "queued_command" && (a.commandMode === "task-notification" || a.origin?.kind === "task-notification") && typeof a.prompt === "string") closeNotified(a.prompt, open);
      continue;
    }
    if (entry?.type !== "user") continue;
    const r = entry.toolUseResult && typeof entry.toolUseResult === "object" ? (entry.toolUseResult as Record<string, unknown>) : undefined;
    if (r) {
      const id = launchOf(r, false);
      if (id) open.add(id);
      if (typeof r.task_id === "string" && typeof r.message === "string" && r.message.startsWith("Successfully stopped task")) open.delete(r.task_id);
    }
    const content = (entry.message as { content?: unknown } | undefined)?.content;
    // A notification is the entry's own text (a tool's answer that quotes one is an array of tool results: not this).
    if (typeof content === "string") closeNotified(content, open);
  }
  return [...open];
}

/**
 * The sub-agent's own background work still going when it stopped: its launches that Claude Code's live list still has,
 * or, with no list, those its transcript shows no end of. None (a real finish): also when there is no transcript to read.
 */
export function waitingOn(input: { agent_transcript_path?: string; transcript_path?: string; background_tasks?: unknown }, agent: string): string[] {
  const path = agentTranscript(input, agent);
  if (!path) return [];
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const meta = agentMeta(path);
  const forkedBy = meta?.isFork ? meta.toolUseId : undefined;
  const live = liveTasks(input.background_tasks);
  // Work that just finished has left the live list, but its notification (which resumes the agent) may not be in the
  // transcript yet: a command or helper agent the transcript shows no end of still counts.
  const due = openBackground(text, forkedBy);
  if (!live) return due;
  return [...new Set([...backgroundLaunches(text, forkedBy).filter((id) => live.has(id)), ...due])].filter((id) => id !== agent);
}
