// What packages/atif's converters share: the ATIF v2.0 draft revision their documents follow, and the steps every
// converter takes to finish a document. ATIF is the Agent Trajectory Interchange Format of the Harbor framework
// (Apache-2.0), drafted as RFC 0004 (https://github.com/harbor-framework/harbor/pull/4134). Its types are atif-ui's
// (packages/atif-ui, copied from assistant-ui), at the revision below: the one copy of them in appOS, so a document a
// converter writes is the document atif-ui draws.
import type { AtifTrajectoriesDocument, DocumentMeta, FinalMetrics, Session, SessionRecord, StepMetrics, TrajectoryWithSteps } from "atif-ui/atif";

/** The draft this package follows: RFC 0004 at this commit of its pull request (Dec 5, 2026), the one atif-ui's types
 * follow. A sync of atif-ui that moves the draft fails tests/unit/tracelake.test.ts until this moves with it. */
export const RFC = {
  rfc: "0004",
  url: "https://github.com/harbor-framework/harbor/pull/4134",
  revision: "67d6cacab343b5c376222409a9466fa01ed6cf53",
} as const;

/** The extension namespace this package writes its own fields under (where a step came from in the raw file). */
export const NAMESPACE = "com.assistant-ui.tracelake";

/** What every converter's document says about itself: the draft revision it follows and the converter that wrote it. */
export function documentMeta(converter: string): DocumentMeta {
  return { schema_version: "ATIF-v2.0", document_type: "trajectories", extensions: { [NAMESPACE]: { converter, atif_rfc: { ...RFC } } } };
}

/**
 * Phase 3 of the draft's consolidation for one trajectory whose steps are final: step ids 1..N, start and end time,
 * step count, the rollup of the steps' metrics, and a status from the last step when none was set.
 */
export function finish(t: TrajectoryWithSteps, reported?: FinalMetrics): TrajectoryWithSteps {
  t.steps.forEach((s, i) => (s.step_id = i + 1));
  const times = t.steps.flatMap((s) => [s.start_time, s.end_time, ...(s.actions ?? []).flatMap((a) => [a.start_time, a.end_time])]).filter((x): x is string => !!x);
  const sorted = times.map((x) => [Date.parse(x), x] as const).filter(([n]) => Number.isFinite(n)).sort((a, b) => a[0] - b[0]);
  const tr = t.trajectory;
  if (sorted.length) {
    tr.start_time = sorted[0]![1];
    tr.end_time = sorted[sorted.length - 1]![1];
  }
  tr.step_count = t.steps.length;
  if (t.steps.length) tr.first_step_id = 1;
  const fm: FinalMetrics = { total_steps: t.steps.length };
  const sum = (key: keyof StepMetrics, into: keyof FinalMetrics) => {
    const values = t.steps.map((s) => s.metrics?.[key]).filter((v): v is number => typeof v === "number");
    if (values.length) (fm as Record<string, number>)[into] = values.reduce((a, b) => a + b, 0);
  };
  sum("input_tokens", "total_input_tokens");
  sum("output_tokens", "total_output_tokens");
  sum("cache_read_tokens", "total_cache_read_tokens");
  sum("cache_write_tokens", "total_cache_write_tokens");
  sum("reasoning_tokens", "total_reasoning_tokens");
  fm.total_llm_calls = t.steps.filter((s) => s.metrics || (s.source === "agent" && (s.content?.some((c) => c.type !== "action") || s.stop_reason))).length;
  if (sorted.length) fm.total_duration_ms = sorted[sorted.length - 1]![0] - sorted[0]![0];
  tr.final_metrics = { ...fm, ...reported };
  if (!tr.status) {
    const last = t.steps[t.steps.length - 1];
    const reason = last?.source === "agent" ? last.stop_reason : undefined;
    tr.status = reason === "completed" || reason === "cancelled" || reason === "context_limit" ? reason : reason && ["max_tokens", "errored", "timed_out", "refused"].includes(reason) ? "failed" : "running";
  }
  return t;
}

/**
 * Lineage the draft derives across a document's trajectories: each one's ancestors, depth and direct children, and
 * the step of its parent that started it (the step holding parent_action_id).
 */
export function link(doc: AtifTrajectoriesDocument): AtifTrajectoriesDocument {
  const byId = new Map(doc.trajectories.map((t) => [t.trajectory_id, t]));
  for (const t of doc.trajectories) {
    const ancestors: string[] = [];
    for (let p = t.trajectory.parent_trajectory_id; p && byId.has(p) && !ancestors.includes(p); p = byId.get(p)!.trajectory.parent_trajectory_id) ancestors.unshift(p);
    t.trajectory.ancestor_trajectory_ids = ancestors;
    t.trajectory.trajectory_depth = ancestors.length;
    const parent = t.trajectory.parent_trajectory_id ? byId.get(t.trajectory.parent_trajectory_id) : undefined;
    const at = parent && t.trajectory.parent_action_id ? parent.steps.find((s) => s.actions?.some((a) => a.action_id === t.trajectory.parent_action_id)) : undefined;
    if (at) t.trajectory.parent_step_id = at.step_id;
  }
  for (const t of doc.trajectories) {
    const children = doc.trajectories.filter((c) => c.trajectory.parent_trajectory_id === t.trajectory_id).sort((a, b) => (a.trajectory.start_time ?? "").localeCompare(b.trajectory.start_time ?? ""));
    if (children.length) t.trajectory.child_trajectory_ids = children.map((c) => c.trajectory_id);
  }
  return doc;
}

/** A session's rollup over its trajectories' steps (the draft's Session.final_metrics: native steps only). */
export function sessionOf(session_id: string, title: string | undefined, trajectories: TrajectoryWithSteps[], reported?: FinalMetrics): SessionRecord {
  const all = trajectories.filter((t) => t.session_id === session_id);
  const fm: FinalMetrics = {};
  for (const key of ["total_input_tokens", "total_output_tokens", "total_cache_read_tokens", "total_cache_write_tokens", "total_reasoning_tokens", "total_steps", "total_llm_calls"] as const) {
    const values = all.map((t) => t.trajectory.final_metrics?.[key]).filter((v): v is number => typeof v === "number");
    if (values.length) fm[key] = values.reduce((a, b) => a + b, 0);
  }
  const starts = all.map((t) => t.trajectory.start_time).filter((x): x is string => !!x).sort();
  const ends = all.map((t) => t.trajectory.end_time).filter((x): x is string => !!x).sort();
  const session: Session = { ...(title && { title }), ...(starts[0] && { start_time: starts[0] }), ...(ends.length && { end_time: ends[ends.length - 1] }) };
  if (session.start_time && session.end_time) fm.total_duration_ms = Date.parse(session.end_time) - Date.parse(session.start_time);
  session.final_metrics = { ...fm, ...reported };
  return { type: "session", session_id, session };
}

/** The usage of a session, as Tracelake's list shows it: what its files' summaries add up to. */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * What a converter knows of one of an agent's files from its lines alone, kept up to date as lines are appended: the
 * index Tracelake lists sessions by. JSON, so it can be stored between appends. A converter's `summarize` folds lines in.
 */
export interface FileSummary {
  title?: string;
  /** Where the title came from, when an agent has titles of more than one kind (Claude Code: custom wins over ai). */
  titleFrom?: string;
  cwd?: string;
  first?: string;
  last?: string;
  usage: Usage;
  /** Output tokens per model. */
  models: Record<string, number>;
  /** Messages whose usage may still change (an agent writes one message over several lines): id, usage, model. */
  open: [string, Usage, string?][];
  lines: number;
}

export const emptySummary = (): FileSummary => ({ usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, models: {}, open: [], lines: 0 });

/** A summary's usage with its open messages counted in. */
export function usageOf(s: FileSummary): Usage {
  const u = { ...s.usage };
  for (const [, o] of s.open) {
    u.input += o.input;
    u.output += o.output;
    u.cacheRead += o.cacheRead;
    u.cacheWrite += o.cacheWrite;
  }
  return u;
}

/** A summary's output tokens per model, its open messages counted in. */
export function modelsOf(s: FileSummary): Record<string, number> {
  const out = { ...s.models };
  for (const [, u, model] of s.open) if (model) out[model] = (out[model] ?? 0) + u.output;
  return out;
}

/** One of an agent's files, by its path in the agent's store, as its converter groups it. */
export interface FileRole {
  /** The session the file belongs to. */
  session: string;
  /** main: the session's own log; part: anything else of it (a sub-agent's log, a tool's saved output, metadata). */
  role: "main" | "part";
  /** Whether summarize reads it (a log of the session's messages). */
  log: boolean;
}

/** An agent's converter: how its files group into sessions, the summary of a file, and a session's ATIF document. */
export interface Converter {
  /** The agent's name in ATIF (agent.name) and in Tracelake. */
  agent: string;
  /** The file at this path of the agent's store (relative, "/"-separated), or undefined when it isn't a session's. */
  roleOf(path: string): FileRole | undefined;
  /** Folds one line of a log file into its summary. */
  summarize(summary: FileSummary, line: string): void;
  /** A session's files (path in the store, their bytes as text), in any number: the document of what's there. */
  convert(files: ReadonlyMap<string, string>, options?: ConvertOptions): AtifTrajectoriesDocument;
}

export interface ConvertOptions {
  /** How a line becomes a value: JSON.parse unless given (the loss report passes one that watches what is read). */
  parse?: (line: string) => unknown;
}
