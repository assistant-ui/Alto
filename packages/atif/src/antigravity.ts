// Antigravity CLI's (agy's) conversations to ATIF v2.0 (atif.ts), and the summary Tracelake lists them by.
//
// Where agy keeps a conversation, relative to ~/.gemini/antigravity-cli:
//
//   conversations/<id>.db                                 the real store: SQLite (WAL), protobuf payloads with no
//                                                         published schema. Kept raw; not read here.
//   brain/<id>/.system_generated/logs/transcript_full.jsonl   agy's own export, one step per line: what this reads
//   brain/<id>/.system_generated/steps/<n>/output.txt     the whole output of step n, a tool's run
//   brain/<id>/…                                          the rest (transcript.jsonl, chunks/, messages/, tasks/)
//
// A transcript line: { step_index, source, type, status, created_at, content, model?, input_tokens?,
// cache_read_tokens?, output_tokens?, tool_calls?: [{ name, args }] }. By source and type:
//
//   USER_EXPLICIT / USER_INPUT     a user step
//   SYSTEM*, or SYSTEM_SDK input   a system step (what agy or its SDK put in: notifications, reminders)
//   MODEL / PLANNER_RESPONSE       an agent step: its text, its tool calls as actions, its tokens (input inclusive of
//                                  the cache reads, as Gemini counts them)
//   MODEL / GENERIC                the run of the tool call before it: the action's output (steps/<n>/output.txt
//                                  when the bundle has it), ending when the line says DONE
//
// A model line's `thinking` is its reasoning. The transcript has no signatures and no tool-call ids (agy 1.5.25); a
// tool call's id here is "<step>.<i>", and a line with several calls is followed by one tool-run line for each, in
// order. A tool-run line whose status is ERROR, INVALID or CANCELED failed, with its `error` when it says why. Harbor's Antigravity converter (harbor-framework/harbor, Apache-2.0,
// src/harbor/agents/installed/antigravity_cli.py at 88861296) reads agy 1.1.x transcripts, whose records differ; only
// its mapping of run_command to a shell action carries over.
import type { Action, AtifTrajectoriesDocument, Step, TrajectoryWithSteps } from "atif-ui/atif";
import { NAMESPACE, documentMeta, finish, link, sessionOf, type AgentFiles, type Converter, type FileRole, type FileSummary, stretchTimes } from "./atif.ts";

/** agy names a model with its effort level: "gemini-4-neon-medium" is gemini-4-neon at medium effort. */
function modelOf(id: string): { name: string; provider: string; reasoning_effort?: string } {
  const m = /^(.+)-(low|medium|high)$/.exec(id);
  return m ? { name: m[1]!, provider: "google", reasoning_effort: m[2]! } : { name: id, provider: "google" };
}

const CONVERTER = "antigravity-cli@1";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOG = ".system_generated/logs/transcript_full.jsonl";

function roleOf(path: string): FileRole | undefined {
  const parts = path.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return undefined;
  if (parts[0] === "conversations" && parts.length === 2) {
    const m = /^(.+?)\.db(-wal)?$/.exec(parts[1]!);
    return m && ID.test(m[1]!) ? { session: m[1]!.toLowerCase(), role: "part", log: false } : undefined;
  }
  if (parts[0] === "brain" && parts.length > 2 && ID.test(parts[1]!)) {
    const main = parts.slice(2).join("/") === LOG;
    return { session: parts[1]!.toLowerCase(), role: main ? "main" : "part", log: main };
  }
  return undefined;
}

type Json = Record<string, any>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function summarize(s: FileSummary, line: string): void {
  if (!line.trim()) return;
  let o: Json;
  try {
    o = JSON.parse(line) as Json;
  } catch {
    return;
  }
  s.lines++;
  stretchTimes(s, str(o.created_at));
  const input = num(o.input_tokens);
  const output = num(o.output_tokens);
  if (input === undefined && output === undefined) return;
  s.usage.input += input ?? 0;
  s.usage.output += output ?? 0;
  s.usage.cacheRead += num(o.cache_read_tokens) ?? 0;
  const model = str(o.model);
  if (model) s.models[model] = (s.models[model] ?? 0) + (output ?? 0);
}

export function convert(files: ReadonlyMap<string, string>): AtifTrajectoriesDocument {
  const trajectories: TrajectoryWithSteps[] = [];
  for (const [path, text] of files) {
    const role = roleOf(path);
    if (role?.role !== "main") continue;
    const dir = path.slice(0, -LOG.length);
    const steps: Step[] = [];
    // The calls still waiting for their tool-run line, oldest first.
    const pending: Action[] = [];
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]!.trim()) continue;
      let o: Json;
      try {
        const v: unknown = JSON.parse(lines[i]!);
        if (!isObj(v)) continue;
        o = v;
      } catch {
        continue;
      }
      const at = str(o.created_at);
      const index = num(o.step_index) ?? i;
      const content = str(o.content) ?? "";
      const source = str(o.source) ?? "";
      const type = str(o.type) ?? "";
      const ext = { [NAMESPACE]: { lines: [i + 1, i + 1] } };
      const times = at ? { start_time: at, end_time: at } : {};
      if (source === "MODEL" && type === "GENERIC" && pending.length) {
        const action = pending.shift()!;
        const full = files.get(`${dir}.system_generated/steps/${index}/output.txt`);
        action.output = [{ type: "text", text: full ?? content }];
        // Its end, failed too: without one, a waterfall stretches it to whatever comes next.
        if ((o.status === "DONE" || o.status === "ERROR" || o.status === "INVALID" || o.status === "CANCELED") && at) action.end_time = at;
        if (o.status === "ERROR" || o.status === "INVALID" || o.status === "CANCELED") {
          action.errored = true;
          action.error = { message: (str(o.error) || String(o.status).toLowerCase()).slice(0, 2000) };
        }
        const owner = steps.find((s) => s.actions?.includes(action));
        if (owner && at) owner.end_time = at;
        const x = owner?.extensions?.[NAMESPACE] as { lines: [number, number] } | undefined;
        if (x) x.lines[1] = i + 1;
        continue;
      }
      if (source === "MODEL") {
        // A model line's calls whose runs never came are left without output.
        pending.length = 0;
        const thinking = str(o.thinking);
        const step: Step = {
          step_id: 0,
          source: "agent",
          ...times,
          content: [...(thinking ? [{ type: "reasoning" as const, reasoning: { text: thinking } }] : []), ...(content ? [{ type: "text" as const, text: content }] : [])],
          extensions: ext,
        };
        const model = str(o.model);
        if (model) step.model = modelOf(model);
        const input = num(o.input_tokens);
        const output = num(o.output_tokens);
        if (input !== undefined || output !== undefined) step.metrics = { ...(input !== undefined && { input_tokens: input }), ...(output !== undefined && { output_tokens: output }), ...(num(o.cache_read_tokens) !== undefined && { cache_read_tokens: o.cache_read_tokens }) };
        const calls = Array.isArray(o.tool_calls) ? o.tool_calls.filter(isObj) : [];
        calls.forEach((call, n) => {
          const name = str(call.name) ?? "tool";
          const args = isObj(call.args) ? { ...call.args } : {};
          const command = name === "run_command" ? str(args.CommandLine) : undefined;
          const action: Action = { action_id: `${index}.${n}`, type: "tool", executor: "environment", name, arguments: args, ...(at && { start_time: at }), ...(command && { canonical: { type: "shell_command", shell_command: { command } } }) };
          (step.actions ??= []).push(action);
          step.content!.push({ type: "action", action_id: action.action_id });
          pending.push(action);
        });
        step.stop_reason = calls.length ? "tools" : o.status === "DONE" ? "completed" : undefined;
        if (!step.stop_reason) delete step.stop_reason;
        steps.push(step);
        continue;
      }
      const user = source === "USER_EXPLICIT";
      steps.push({ step_id: 0, source: user ? "user" : "system", ...times, content: content ? [{ type: "text", text: content }] : [], extensions: ext });
    }
    // The trajectory's model is the one (with its effort) most of its output came from; a step keeps its own only when
    // it differs.
    const key = (m: { name: string; reasoning_effort?: string }) => `${m.name} ${m.reasoning_effort ?? ""}`;
    const models: Record<string, number> = {};
    for (const s of steps) if (s.model?.name) models[key(s.model as { name: string })] = (models[key(s.model as { name: string })] ?? 0) + (s.metrics?.output_tokens ?? 0);
    const topKey = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0];
    const topModel = steps.find((s) => s.model?.name && key(s.model as { name: string }) === topKey)?.model;
    for (const s of steps) if (s.model?.name && key(s.model as { name: string }) === topKey) delete s.model;
    trajectories.push(
      finish({
        type: "trajectory",
        session_id: role.session,
        trajectory_id: role.session,
        trajectory: { agent: { name: "antigravity-cli", ...(topModel && { model: topModel }) }, extensions: { [NAMESPACE]: { raw: path } } },
        steps,
      }),
    );
  }
  const doc: AtifTrajectoriesDocument = { meta: documentMeta(CONVERTER), trajectories };
  link(doc);
  const session = trajectories[0]?.session_id;
  if (session) doc.sessions = [sessionOf(session, undefined, trajectories)];
  return doc;
}

export const antigravityFiles: AgentFiles = { agent: "antigravity-cli", roleOf, summarize };
export const antigravity: Converter = { ...antigravityFiles, convert };
