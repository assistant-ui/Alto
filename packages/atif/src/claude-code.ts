// Claude Code's session files to ATIF v2.0 (atif.ts), and the summary Tracelake lists them by.
//
// Where Claude Code keeps them, relative to ~/.claude/projects (or $CLAUDE_CONFIG_DIR/projects):
//
//   <project>/<session id>.jsonl                          the session's log: one JSON object per line
//   <project>/<session id>/subagents/**/agent-<id>.jsonl  a sub-agent's log, and agent-<id>.meta.json beside it
//                                                         (its type, description, model and the parent's tool call)
//   <project>/<session id>/tool-results/<name>.txt        a tool's output too large for the log, which keeps a
//                                                         ~2 KB preview of it inside <persisted-output>
//   <project>/<session id>/…                              anything else of the session's (custom-title.json, …)
//   bakeoff/…                                             not Claude Code's: a Bakeoff run's record of each command
//                                                         its Bash calls ran (bakeoff.ts), onto those calls
//
// A log is a tree through uuid/parentUuid. What the converter reads of it, by line type:
//
//   assistant   one Anthropic API message, written as several lines, one per content block, each repeating the same
//               message.id and the usage so far: they fold into one agent step (the draft's R7), whose metrics are the
//               last line's (snapshot-replaced, never summed). thinking keeps its signature; tool_use opens an action.
//   user        a prompt (a user step; isMeta lines and promptSource "system" ones, which Claude Code writes itself, such
//               as a background task's <task-notification>, a system step), or tool_result
//               blocks: each one's output, error and end time go onto the action it answers (R2), with a persisted
//               output's whole text from tool-results/ when the bundle has it. A sub-agent's result names its agent,
//               which becomes the action's canonical.subagent.trajectory_id.
//   system      compact_boundary: a system step with compaction (tokens before and after; the isCompactSummary user
//               line after it is its summary). api_error: a system step with error. local_command, informational,
//               away_summary, model_refusal_fallback: a system step with the text.
//   api-request its timestamp is when the model call started: the agent step's start_time, so a step spans its model
//               call and duration_ms is that call's wall time.
//   custom-title, ai-title   the trajectory's title (a custom title wins).
//   cost-state  the session's reported cost (final_metrics.total_cost_usd, cost_source "reported").
//
// The winning path: the last line in the file is where the session is now (a rewind appends its new branch), and its
// chain of parents back to the first line is the trajectory. A compaction boundary has no parentUuid but a
// logicalParentUuid, which the chain follows when it is an earlier line (else the line before the boundary). Lines the chain doesn't pass but that belong to a step on it are
// kept: the other blocks of a message on it, and the results of parallel tool calls (each result's parent is its own
// tool call, so the chain passes only one of them). What is left off is a rewound or retried branch.
//
// Mappings ported from Harbor's own Claude Code converter (harbor-framework/harbor, Apache-2.0,
// src/harbor/agents/installed/claude_code.py at 88861296): input tokens as input + cache read + cache creation,
// OpenRouter's plain reasoning inside redacted_thinking, and how a tool result's content becomes text.
import { lineCounts } from "appos-ui/diff-counts";
import type { Action, AtifTrajectoriesDocument, CanonicalAction, ContentPart, FinalMetrics, OutputContentPart, Step, StepMetrics, TrajectoryWithSteps } from "atif-ui/atif";
import { addBakeoffCommands } from "./bakeoff.ts";
import { NAMESPACE, documentMeta, finish, link, sessionOf, type AgentFiles, type Converter, type FileRole, type FileSummary, type Usage, stretchTimes } from "./atif.ts";

/** The converter's version: a document records which one wrote it. */
const CONVERTER = "claude-code@1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How many messages a summary keeps open: lines of one message come close together, but not always next to each other. */
const OPEN = 16;

function roleOf(path: string): FileRole | undefined {
  const parts = path.split("/");
  if (parts.length < 2 || parts.some((p) => !p || p === "." || p === "..")) return undefined;
  const [, second, ...rest] = parts;
  if (rest.length === 0 && second!.endsWith(".jsonl") && UUID.test(second!.slice(0, -6))) return { session: second!.slice(0, -6).toLowerCase(), role: "main", log: true };
  if (rest.length === 0 || !UUID.test(second!)) return undefined;
  const log = rest[0] === "subagents" && /^agent-[^/]+\.jsonl$/.test(rest[rest.length - 1]!);
  return { session: second!.toLowerCase(), role: "part", log };
}

type Json = Record<string, any>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** An Anthropic usage as the draft counts it: input inclusive of the cache reads and writes. */
function usageFrom(u: unknown): Usage | undefined {
  if (!isObj(u)) return undefined;
  const input = num(u.input_tokens) ?? 0;
  const cacheRead = num(u.cache_read_input_tokens) ?? 0;
  const cacheWrite = num(u.cache_creation_input_tokens) ?? 0;
  return { input: input + cacheRead + cacheWrite, output: num(u.output_tokens) ?? 0, cacheRead, cacheWrite };
}

/**
 * Folds one line of a log into its summary, from the line's own top-level fields (a tool's input can hold a
 * "timestamp" or "type" of its own). A message seen again within the open window replaces its entry rather than adding.
 */
function summarize(s: FileSummary, line: string): void {
  if (!line.trim()) return;
  s.lines++;
  let o: Json;
  try {
    const v: unknown = JSON.parse(line);
    if (!isObj(v)) return;
    o = v;
  } catch {
    return;
  }
  stretchTimes(s, str(o.timestamp));
  if (!s.cwd) s.cwd = str(o.cwd);
  if (o.type === "custom-title" && str(o.customTitle)) Object.assign(s, { title: o.customTitle, titleFrom: "custom" });
  if (o.type === "ai-title" && str(o.aiTitle) && s.titleFrom !== "custom") Object.assign(s, { title: o.aiTitle, titleFrom: "ai" });
  if (o.type !== "assistant" || !isObj(o.message)) return;
  const id = str(o.message.id);
  const usage = usageFrom(o.message.usage);
  if (!id || !usage) return;
  const model = str(o.message.model);
  const i = s.open.findIndex(([k]) => k === id);
  const entry: [string, Usage, string?] = model && model !== "<synthetic>" ? [id, usage, model] : [id, usage];
  if (i >= 0) s.open[i] = entry;
  else s.open.push(entry);
  while (s.open.length > OPEN) close(s, s.open.shift()!);
}

/** Counts a message whose lines are all in. */
function close(s: FileSummary, [, u, model]: [string, Usage, string?]) {
  s.usage.input += u.input;
  s.usage.output += u.output;
  s.usage.cacheRead += u.cacheRead;
  s.usage.cacheWrite += u.cacheWrite;
  if (model) s.models[model] = (s.models[model] ?? 0) + u.output;
}

/** The text of a tool result's content, as Harbor's converter makes it. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (isObj(c) && typeof c.text === "string" ? c.text : JSON.stringify(c))).join("\n");
  return content === undefined || content === null ? "" : JSON.stringify(content);
}

/** A message's content (a string, or blocks) as output parts: text, images and documents; anything else as data. */
function partsOf(content: unknown): OutputContentPart[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return [];
  const out: OutputContentPart[] = [];
  for (const c of content) {
    if (!isObj(c)) continue;
    if (c.type === "text" && typeof c.text === "string") out.push({ type: "text", text: c.text });
    else if ((c.type === "image" || c.type === "document") && isObj(c.source)) {
      const s = c.source;
      const media = str(s.media_type) ?? (c.type === "image" ? "image/png" : "application/pdf");
      const uri = s.type === "base64" && typeof s.data === "string" ? `data:${media};base64,${s.data}` : str(s.url);
      out.push({ type: c.type, source: { media_type: media, ...(uri && { uri }) } });
    } else if (c.type !== "tool_result") out.push({ type: "data", data: { ...c } });
  }
  return out;
}

const STOP: Record<string, string> = { end_turn: "completed", tool_use: "tools", max_tokens: "max_tokens", stop_sequence: "completed", refusal: "refused", pause_turn: "tools", model_context_window_exceeded: "context_limit" };

/** The lines an edit adds and deletes, counted as appOS counts a file's (appos-ui's lineCounts). */
function changed(before = "", after = ""): [added: number, deleted: number] {
  const { add, del } = lineCounts(before, after);
  return [add, del];
}

/** A tool call's canonical overlay (the draft's Supplemental 0004-A), for the tools Claude Code ships. */
function canonicalOf(name: string, input: Json, cwd: string | undefined): { canonical?: CanonicalAction; executor: Action["executor"] } {
  const s = (k: string) => str(input[k]);
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return { canonical: { type: "mcp_tool", mcp: { server_name: mcp[1]!, tool_name: mcp[2]! } }, executor: "external" };
  switch (name) {
    case "Bash": {
      const command = s("command");
      if (!command) break;
      const timeout = num(input.timeout);
      return { canonical: { type: "shell_command", shell_command: { command, ...(cwd && { cwd }), ...(timeout && { timeout_sec: timeout / 1000 }) } }, executor: "environment" };
    }
    case "Read": {
      const path = s("file_path");
      if (!path) break;
      const start = num(input.offset);
      const limit = num(input.limit);
      return { canonical: { type: "file_read", file_read: { path, ...(start !== undefined && { line_start: start }), ...(start !== undefined && limit !== undefined && { line_end: start + limit }) } }, executor: "environment" };
    }
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit": {
      const path = s("file_path") ?? s("notebook_path");
      if (!path) break;
      const edits = name === "Write" ? [{ old_string: "", new_string: s("content") }] : name === "MultiEdit" ? (Array.isArray(input.edits) ? input.edits : []) : [input];
      const [added, deleted] = edits.map((e) => changed(str((e as Json)?.old_string), str((e as Json)?.new_string))).reduce((n, [a, d]) => [n[0] + a, n[1] + d], [0, 0]);
      const counted = name !== "NotebookEdit" && edits.every((e) => str((e as Json)?.new_string) !== undefined);
      return { canonical: { type: "file_write", file_write: { path, operation: name === "Write" ? "create" : "edit", ...(counted && { lines_added: added, lines_deleted: deleted }) } }, executor: "environment" };
    }
    case "Grep": {
      const query = s("pattern");
      if (!query) break;
      return { canonical: { type: "file_search", file_search: { query, ...(s("path") && { directory: s("path") }) } }, executor: "environment" };
    }
    case "Glob": {
      const directory = s("path") ?? cwd;
      if (!directory) break;
      return { canonical: { type: "file_list", file_list: { directory, ...(s("pattern") && { glob_pattern: s("pattern") }) } }, executor: "environment" };
    }
    case "Task":
    case "Agent":
      return { canonical: { type: "subagent", subagent: { ...(s("subagent_type") && { agent_name: s("subagent_type") }), ...(s("prompt") && { prompt: s("prompt") }) } }, executor: "client" };
    case "WebFetch":
      if (s("url")) return { canonical: { type: "web_fetch", web_fetch: { url: s("url")! } }, executor: "environment" };
      break;
    case "WebSearch":
      if (s("query")) return { canonical: { type: "search", search: { query: s("query")!, source: "web" } }, executor: "environment" };
      break;
    case "Skill":
      if (s("skill")) return { canonical: { type: "skill_activate", skill_activate: { skill_name: s("skill")! } }, executor: "client" };
      break;
    case "AskUserQuestion": {
      const q = Array.isArray(input.questions) && isObj(input.questions[0]) ? str(input.questions[0].question) : s("question");
      if (q) return { canonical: { type: "elicitation", elicitation: { question: q } }, executor: "client" };
      break;
    }
    case "TaskOutput":
    case "BashOutput": {
      const id = s("task_id") ?? s("bash_id");
      if (id) return { canonical: { type: "task_status", task_status: { task_id: id } }, executor: "environment" };
      break;
    }
    case "TaskStop":
    case "KillShell": {
      const id = s("task_id") ?? s("shell_id");
      if (id) return { canonical: { type: "task_stop", task_stop: { task_id: id } }, executor: "environment" };
      break;
    }
  }
  return { executor: "environment" };
}

type Rec = { n: number; o: Json };

/** The lines of a log, parsed; a line that isn't JSON is left out. */
function parse(text: string): Rec[] {
  const out: Rec[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    try {
      const o: unknown = JSON.parse(line);
      if (isObj(o)) out.push({ n: i + 1, o });
    } catch {
      // A partial last line (the agent is writing it) or a line that isn't JSON: not part of the trajectory.
    }
  }
  return out;
}

const STEP_TYPES = new Set(["user", "assistant", "system"]);

/** The lines on the session's current path (see the top of this file). */
function winningPath(recs: Rec[]): Set<Rec> {
  const byUuid = new Map<string, Rec>();
  for (const r of recs) if (typeof r.o.uuid === "string") byUuid.set(r.o.uuid, r);
  const stepLines = recs.filter((r) => STEP_TYPES.has(r.o.type) && typeof r.o.uuid === "string");
  const chain = new Set<string>();
  // A parent the file doesn't hold (a compaction boundary's logical parent often isn't written) bridges to the step
  // line before it in the file, which was the head when it was written (the draft's bridge rule). So does a logical
  // parent written after the boundary, or already on the chain: some boundaries name an attachment or user line a few
  // lines on, and following it would walk back onto the chain and end it there. The bridge passes lines already on
  // the chain too: a log can hold a line twice.
  for (let r: Rec | undefined = stepLines[stepLines.length - 1]; r; ) {
    if (chain.has(r.o.uuid)) break;
    chain.add(r.o.uuid);
    const direct = str(r.o.parentUuid);
    const parent: string | undefined = direct ?? str(r.o.logicalParentUuid);
    const held: Rec | undefined = parent ? byUuid.get(parent) : undefined;
    const bridge: boolean = !held || (!direct && (held.n > r.n || chain.has(parent!)));
    if (!parent) break;
    if (!bridge) {
      r = held;
      continue;
    }
    // The step line before this one in the file (it may be an attachment, not a step line itself).
    let lo = 0;
    for (let hi = stepLines.length; lo < hi; ) {
      const mid = (lo + hi) >> 1;
      if (stepLines[mid]!.n < r.n) lo = mid + 1;
      else hi = mid;
    }
    let i = lo - 1;
    while (i >= 0 && chain.has(stepLines[i]!.o.uuid)) i--;
    r = stepLines[i];
  }
  const messages = new Set<string>();
  const calls = new Set<string>();
  for (const id of chain) {
    const o = byUuid.get(id)!.o;
    if (o.type !== "assistant" || !isObj(o.message)) continue;
    if (str(o.message.id)) messages.add(o.message.id);
    if (Array.isArray(o.message.content)) for (const c of o.message.content) if (isObj(c) && c.type === "tool_use" && str(c.id)) calls.add(c.id);
  }
  // Message ids and tool calls are only known once the chain is; a message's other blocks may hold more calls.
  for (const r of recs) {
    if (r.o.type === "assistant" && isObj(r.o.message) && messages.has(r.o.message.id) && Array.isArray(r.o.message.content)) {
      for (const c of r.o.message.content) if (isObj(c) && c.type === "tool_use" && str(c.id)) calls.add(c.id);
    }
  }
  const on = new Set<Rec>();
  for (const r of recs) {
    const o = r.o;
    if (!STEP_TYPES.has(o.type)) continue;
    if (chain.has(o.uuid)) on.add(r);
    else if (o.type === "assistant" && isObj(o.message) && messages.has(o.message.id)) on.add(r);
    else if (o.type === "user" && isObj(o.message) && Array.isArray(o.message.content) && o.message.content.length && o.message.content.every((c: unknown) => isObj(c) && c.type === "tool_result" && calls.has(c.tool_use_id))) on.add(r);
    else if (o.type === "system" && typeof o.parentUuid === "string" && chain.has(o.parentUuid)) on.add(r);
  }
  return on;
}

/** What one log file adds to the session's document. */
interface Built {
  trajectory: TrajectoryWithSteps;
  title?: string;
  cost?: number;
}

/** The trajectory of one log: the session's own (`parent` undefined) or a sub-agent's. */
function trajectoryOf(path: string, text: string, files: ReadonlyMap<string, string>, session: string, sub?: { id: string; meta?: Json; parent: string }): Built {
  const recs = parse(text);
  const on = winningPath(recs);
  const dir = path.replace(/\/subagents\/.*$/, "").replace(/\.jsonl$/, "");
  const steps: Step[] = [];
  const actions = new Map<string, Action>();
  const byResponse = new Map<string, Step>();
  const requests = new Map<string, string>();
  const ownerOf = new Map<Action, Step>();
  let version: string | undefined;
  let cwd: string | undefined;
  let branch: string | undefined;
  let custom: string | undefined;
  let ai: string | undefined;
  let cost: number | undefined;
  const lines = (s: Step, n: number) => {
    const x = ((s.extensions ??= {})[NAMESPACE] ??= {}) as { lines?: [number, number] };
    x.lines = x.lines ? [Math.min(x.lines[0], n), Math.max(x.lines[1], n)] : [n, n];
  };
  const later = (a: string | undefined, b: string | undefined) => (!a ? b : !b ? a : Date.parse(b) > Date.parse(a) ? b : a);
  const push = (s: Step, n: number) => {
    lines(s, n);
    steps.push(s);
    return s;
  };

  // A line written twice (same uuid) is one event: read once.
  const seen = new Set<string>();
  for (const r of recs) {
    const o = r.o;
    const type = o.type;
    if (type === "api-request") {
      if (str(o.id) && str(o.timestamp)) requests.set(o.id, o.timestamp);
      continue;
    }
    if (type === "custom-title") custom = str(o.customTitle) ?? custom;
    else if (type === "ai-title") ai = str(o.aiTitle) ?? ai;
    else if (type === "cost-state") cost = num(o.totalCostUSD) ?? cost;
    if (!on.has(r)) continue;
    if (typeof o.uuid === "string") {
      if (seen.has(o.uuid)) continue;
      seen.add(o.uuid);
    }
    version ??= str(o.version);
    cwd ??= str(o.cwd);
    branch ??= str(o.gitBranch);
    const at = str(o.timestamp);

    if (type === "assistant" && isObj(o.message)) {
      const m = o.message;
      const id = str(m.id) ?? `line-${r.n}`;
      let step = byResponse.get(id);
      if (!step) {
        const started = str(o.requestRef) ? requests.get(o.requestRef) : undefined;
        step = { step_id: 0, source: "agent", ...((started ?? at) && { start_time: started ?? at }), content: [] };
        if (str(m.model) && m.model !== "<synthetic>") step.model = { name: m.model, provider: "anthropic" };
        steps.push(step);
        byResponse.set(id, step);
      }
      lines(step, r.n);
      // The effort the model call ran at (Claude Code writes it on a message's lines, not on every one).
      if (step.model && str(o.effort)) step.model.reasoning_effort = o.effort;
      step.end_time = later(step.end_time, at);
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (!isObj(c)) continue;
        if (c.type === "text" && typeof c.text === "string") step.content!.push({ type: "text", text: c.text });
        else if (c.type === "thinking") step.content!.push({ type: "reasoning", reasoning: { ...(typeof c.thinking === "string" && { text: c.thinking }), ...(str(c.signature) && { signature: c.signature }) } });
        else if (c.type === "redacted_thinking") {
          const data = str(c.data) ?? "";
          let plain: string | undefined;
          if (data.startsWith("openrouter.reasoning:")) {
            try {
              const bytes = Uint8Array.from(atob(data.slice("openrouter.reasoning:".length)), (ch) => ch.charCodeAt(0));
              plain = str((JSON.parse(new TextDecoder().decode(bytes)) as Json).text);
            } catch {
              plain = undefined;
            }
          }
          step.content!.push({ type: "reasoning", reasoning: plain ? { text: plain } : { signature: data } });
        } else if ((c.type === "tool_use" || c.type === "server_tool_use") && str(c.id)) {
          const input = isObj(c.input) ? c.input : {};
          const name = str(c.name) ?? "tool";
          const { canonical, executor } = c.type === "server_tool_use" ? { canonical: undefined, executor: "provider" as const } : canonicalOf(name, input, cwd);
          const action: Action = { action_id: c.id, type: "tool", executor, name, arguments: { ...input }, ...(at && { start_time: at }), ...(canonical && { canonical }) };
          if (name === "Bash" && input.run_in_background === true) action.task_detached = true;
          actions.set(c.id, action);
          ownerOf.set(action, step);
          (step.actions ??= []).push(action);
          step.content!.push({ type: "action", action_id: c.id });
        } else if (c.type === "web_search_tool_result" && str(c.tool_use_id)) {
          const action = actions.get(c.tool_use_id);
          if (action) action.output = [{ type: "data", data: { content: c.content } }];
        } else step.content!.push({ type: "data", data: { ...c } });
      }
      const usage = usageFrom(m.usage);
      if (usage) {
        const metrics: StepMetrics = { input_tokens: usage.input, output_tokens: usage.output, cache_read_tokens: usage.cacheRead, cache_write_tokens: usage.cacheWrite, response_id: id };
        const thinking = isObj(m.usage.output_tokens_details) ? num(m.usage.output_tokens_details.thinking_tokens) : undefined;
        if (thinking !== undefined) metrics.reasoning_tokens = thinking;
        step.metrics = metrics;
      }
      if (step.start_time && step.end_time && step.metrics) step.metrics.duration_ms = Math.max(0, Date.parse(step.end_time) - Date.parse(step.start_time));
      const stop = str(m.stop_reason);
      if (stop) step.stop_reason = STOP[stop] ?? stop;
      if (o.isApiErrorMessage === true) step.error = { code: "api_error", message: textOf(m.content) };
      continue;
    }

    if (type === "user" && isObj(o.message)) {
      const content = o.message.content;
      const blocks = Array.isArray(content) ? content : [];
      const results = blocks.filter((c: unknown) => isObj(c) && c.type === "tool_result");
      for (const c of results) {
        const action = actions.get(c.tool_use_id);
        if (!action) continue;
        let parts = partsOf(c.content);
        const preview = textOf(c.content);
        if (preview.includes("<persisted-output>")) {
          const saved = (isObj(o.toolUseResult) ? str(o.toolUseResult.persistedOutputPath) : undefined) ?? /saved to: (.+)/.exec(preview)?.[1]?.trim();
          const name = saved?.split("/").pop();
          const full = name ? files.get(`${dir}/tool-results/${name}`) : undefined;
          if (full !== undefined) {
            parts = [{ type: "text", text: full }];
            ((action.extensions ??= {})[NAMESPACE] ??= {}).persisted_output = `tool-results/${name}`;
          }
        }
        action.output = [...(action.output ?? []), ...parts];
        if (c.is_error === true) {
          action.errored = true;
          action.error = { message: preview.slice(0, 2000) };
        }
        if (at) action.end_time = at;
        const agentId = isObj(o.toolUseResult) ? str(o.toolUseResult.agentId) : undefined;
        if (agentId && action.canonical?.subagent) action.canonical.subagent.trajectory_id = agentId;
        const owner = ownerOf.get(action);
        if (owner) {
          owner.end_time = later(owner.end_time, at);
          lines(owner, r.n);
        }
      }
      const rest = typeof content === "string" ? partsOf(content) : partsOf(blocks.filter((c: unknown) => !(isObj(c) && c.type === "tool_result")));
      if (!rest.length) continue;
      const text = rest.filter((p) => p.type === "text").map((p) => p.text).join("\n");
      const prev = steps[steps.length - 1];
      if (o.isCompactSummary === true) {
        if (prev?.compaction && !prev.compaction.summary) {
          prev.compaction.summary = text;
          lines(prev, r.n);
        } else push({ step_id: 0, source: "system", ...(at && { start_time: at, end_time: at }), compaction: { boundary: "replace", summary: text } }, r.n);
        continue;
      }
      push({ step_id: 0, source: o.isMeta === true || o.promptSource === "system" ? "system" : "user", ...(at && { start_time: at, end_time: at }), content: rest as ContentPart[] }, r.n);
      continue;
    }

    if (type === "system") {
      const sub = str(o.subtype);
      const text = str(o.content);
      if (sub === "compact_boundary") {
        const meta = isObj(o.compactMetadata) ? o.compactMetadata : {};
        const trigger = str(meta.trigger);
        push(
          {
            step_id: 0,
            source: "system",
            ...(at && { start_time: at, end_time: at }),
            compaction: { trigger: trigger === "auto" ? "limit" : (trigger ?? "limit"), boundary: "replace", ...(num(meta.preTokens) !== undefined && { tokens_before: meta.preTokens }), ...(num(meta.postTokens) !== undefined && { tokens_after: meta.postTokens }) },
          },
          r.n,
        );
      } else if (sub === "api_error") {
        push({ step_id: 0, source: "system", ...(at && { start_time: at, end_time: at }), error: { code: "api_error", ...(text && { message: text }) } }, r.n);
      } else if (text && (sub === "local_command" || sub === "informational" || sub === "away_summary" || sub === "model_refusal_fallback")) {
        push({ step_id: 0, source: "system", ...(at && { start_time: at, end_time: at }), content: [{ type: "text", text }] }, r.n);
      }
    }
  }

  const models: Record<string, number> = {};
  for (const s of steps) if (s.model?.name) models[s.model.name] = (models[s.model.name] ?? 0) + (s.metrics?.output_tokens ?? 0);
  const top = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0] ?? (sub?.meta && str(sub.meta.model));
  // The trajectory's model is the one most of its output came from, at the effort most of its calls to it ran at; a
  // step keeps its own only when it differs from that.
  const efforts: Record<string, number> = {};
  for (const s of steps) if (s.model?.name === top && s.model.reasoning_effort) efforts[s.model.reasoning_effort] = (efforts[s.model.reasoning_effort] ?? 0) + 1;
  const effort = Object.entries(efforts).sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const s of steps) if (s.model && s.model.name === top && s.model.reasoning_effort === effort) delete s.model;
  const title = custom ?? ai;
  const id = sub ? sub.id : session;
  const t: TrajectoryWithSteps = {
    type: "trajectory",
    session_id: session,
    trajectory_id: id,
    trajectory: {
      ...(sub && { parent_trajectory_id: sub.parent, parent_reason: "subagent", ...(sub.meta && str(sub.meta.toolUseId) && { parent_action_id: sub.meta.toolUseId }) }),
      ...((title ?? (sub?.meta && str(sub.meta.description))) && { title: title ?? sub!.meta!.description }),
      agent: { name: "claude-code", ...(version && { version }), ...(sub?.meta && str(sub.meta.agentType) && { role: sub.meta.agentType }), ...(top && { model: { name: top, provider: "anthropic", ...(effort && { reasoning_effort: effort }) } }) },
      ...(cwd && { environments: [{ cwd, ...(branch && { vcs: { system: "git", branch } }) }] }),
      extensions: { [NAMESPACE]: { raw: path } },
    },
    steps,
  };
  return { trajectory: finish(t, cost !== undefined && !sub ? { total_cost_usd: cost, cost_source: "reported" } : undefined), ...(title && { title }), ...(cost !== undefined && { cost }) };
}

/**
 * A session's document from whichever of its files `files` holds (path in the store → text): its own log's trajectory
 * and one per sub-agent log given. A sub-agent whose log isn't given still shows as its parent's action, naming it.
 */
export function convert(files: ReadonlyMap<string, string>): AtifTrajectoriesDocument {
  const trajectories: TrajectoryWithSteps[] = [];
  let title: string | undefined;
  let cost: number | undefined;
  let session: string | undefined;
  const main = [...files.keys()].find((p) => roleOf(p)?.role === "main");
  if (main) {
    session = roleOf(main)!.session;
    const built = trajectoryOf(main, files.get(main)!, files, session);
    trajectories.push(built.trajectory);
    title = built.title;
    cost = built.cost;
  }
  for (const [path, text] of files) {
    const role = roleOf(path);
    if (!role?.log || role.role !== "part") continue;
    session ??= role.session;
    const id = /agent-([^/]+)\.jsonl$/.exec(path)![1]!;
    let meta: Json | undefined;
    const metaText = files.get(path.replace(/\.jsonl$/, ".meta.json"));
    if (metaText !== undefined) {
      try {
        const m = JSON.parse(metaText);
        if (isObj(m)) meta = m;
      } catch {
        meta = undefined;
      }
    }
    trajectories.push(trajectoryOf(path, text, files, role.session, { id, parent: role.session, ...(meta && { meta }) }).trajectory);
  }
  // A sub-agent a sub-agent started (a workflow's) hangs under the trajectory whose action started it, when given.
  const owner = new Map<string, string>();
  for (const t of trajectories) for (const s of t.steps) for (const a of s.actions ?? []) owner.set(a.action_id, t.trajectory_id);
  for (const t of trajectories) {
    const by = t.trajectory.parent_action_id ? owner.get(t.trajectory.parent_action_id) : undefined;
    if (by && by !== t.trajectory_id) t.trajectory.parent_trajectory_id = by;
  }
  const doc: AtifTrajectoriesDocument = { meta: documentMeta(CONVERTER), trajectories };
  link(doc);
  const reported: FinalMetrics | undefined = cost !== undefined ? { total_cost_usd: cost, cost_source: "reported" } : undefined;
  if (session) doc.sessions = [sessionOf(session, title, trajectories, reported)];
  // A Bakeoff run's record of each command its Bash calls ran (bakeoff.ts), when its files hold one.
  addBakeoffCommands(doc, files);
  return doc;
}

export const claudeCodeFiles: AgentFiles = { agent: "claude-code", roleOf, summarize };
export const claudeCode: Converter = { ...claudeCodeFiles, convert };
