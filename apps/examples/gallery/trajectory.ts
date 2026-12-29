// What the Agent run tab reads of a run beyond its steps (transcript.tsx): whether a call failed, how a call is named,
// where the run worked, and what the whole run cost. @assistant-ui/trajectory's transcript works these out in its tree;
// the gallery draws its own transcript, so it keeps them here.
import type { Action, FinalMetrics, Step, TrajectoryDocument, TrajectoryWithSteps } from "@assistant-ui/trajectory";

/** An action that errored or whose shell command exited non-zero. */
export const actionFailed = (action: Action) => action.errored === true || action.error !== undefined || (action.canonical?.shell_command?.exit_code ?? 0) !== 0;

const FIRST_STRING_ARGUMENTS = ["command", "file_path", "path", "pattern", "query", "url", "description", "prompt"];

/** One line naming what an action did: its command, path, query or URL. */
function actionSummary(action: Action): string | undefined {
  const c = action.canonical;
  const known = c?.shell_command?.command ?? c?.file_read?.path ?? c?.file_write?.path ?? c?.file_delete?.path ?? c?.file_search?.query ?? c?.search?.query ?? c?.web_fetch?.url ?? c?.subagent?.agent_name ?? c?.subagent?.prompt;
  if (known !== undefined) return known;
  const args = action.arguments ?? {};
  for (const key of FIRST_STRING_ARGUMENTS) if (typeof args[key] === "string") return args[key];
  return Object.values(args).find((value) => typeof value === "string") as string | undefined;
}

/** A call as a reader names it: the agent's own words for it (Claude Code's `description`), and what it ran or touched, a path under `cwd` written from there. */
export function actionLabel(action: Action, cwd?: string): { description?: string; subject?: string } {
  const summary = actionSummary(action);
  const subject = summary !== undefined && cwd && summary.startsWith(`${cwd}/`) ? summary.slice(cwd.length + 1) : summary;
  const description = action.arguments?.["description"];
  return {
    ...(typeof description === "string" && description.trim() !== "" && { description: description.trim() }),
    ...(subject !== undefined && subject !== "" && subject !== description && { subject }),
  };
}

/** The working directory a trajectory ran in, when it says. */
export const cwdOf = (entry: TrajectoryWithSteps) => entry.trajectory.environments?.find((env) => env.cwd !== undefined)?.cwd;

const time = (value: string | undefined) => {
  const ms = value === undefined ? NaN : Date.parse(value);
  return Number.isNaN(ms) ? undefined : ms;
};
const sum = (values: (number | undefined)[]) => (values.some((v) => v !== undefined) ? values.reduce<number>((t, v) => t + (v ?? 0), 0) : undefined);
const callsLlm = (step: Step) => step.metrics !== undefined || (step.source === "agent" && (step.stop_reason !== undefined || (step.content ?? []).some((part) => part.action_id === undefined)));

/**
 * What a whole run cost: every native step of every trajectory, with a total cost only when every model call reported
 * one. A document carrying a single session with `final_metrics` keeps the producer's numbers.
 */
export function runTotals(document: TrajectoryDocument): FinalMetrics {
  const [only, ...others] = document.sessions ?? [];
  if (only?.session.final_metrics && others.length === 0) return only.session.final_metrics;
  const steps = document.trajectories.flatMap((entry) => entry.steps.filter((step) => step.original_trajectory_id === undefined));
  const metered = [...steps.filter(callsLlm).map((step) => step.metrics ?? {}), ...steps.flatMap((step) => (step.actions ?? []).flatMap((action) => (action.metrics ? [action.metrics] : [])))];
  const known = (values: (number | undefined)[]) => values.filter((v) => v !== undefined);
  const first = Math.min(...known(document.trajectories.flatMap((e) => [time(e.trajectory.start_time), ...e.steps.map((s) => time(s.start_time))])));
  const last = Math.max(...known(document.trajectories.flatMap((e) => [time(e.trajectory.end_time), ...e.steps.map((s) => time(s.end_time ?? s.start_time))])));
  const out: FinalMetrics = { total_steps: steps.length, total_llm_calls: metered.length };
  const fields = {
    total_input_tokens: sum(metered.map((m) => m.input_tokens)),
    total_output_tokens: sum(metered.map((m) => m.output_tokens)),
    total_cost_usd: metered.every((m) => m.cost_usd !== undefined) ? sum(metered.map((m) => m.cost_usd)) : undefined,
    total_duration_ms: Number.isFinite(first) && Number.isFinite(last) ? last - first : undefined,
  };
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) out[key as keyof typeof fields] = value;
  return out;
}

/** A cost in US dollars: `$1.50`, or `<$0.01`. */
export const formatCostUsd = (usd: number) => (usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`);
