// A run's output, drawn with @assistant-ui/trajectory's transcript as Tracelake draws a session: the agent's own trace
// (the run's Detail.trace), read as a trajectory by the converter for its agent, or for a run without one (a craft run,
// or one from before build 10) its log (store.ts's entries) made into one here. While the run runs, the page follows the
// newest step, unless you scrolled up.
import type { Action, TrajectoryDocument, Step } from "@assistant-ui/trajectory";
import { converters, traceFiles } from "@assistant-ui/trajectory/convert";
import { TrajectoryTreeTranscript } from "@assistant-ui/trajectory/react/tree";
import { highlight, toTree, type CallNode, type Part, type SubagentNode, type TrajectoryNode } from "@assistant-ui/trajectory/tree";
import { Boundary } from "alto-ui/boundary";
import { errorText } from "alto-ui/error-text";
import { fromTable } from "alto-ui/from-table";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AGENTS, TRACE_CONVERTER, type Entry, type Run, type TraceChunk } from "../shared/runs";

/** The trace as a trajectory, or why it can't be read. */
function traceDocument(agent: Run["agent"], trace: TraceChunk[]): { document: TrajectoryDocument; problem?: undefined } | { document?: undefined; problem: string } {
  try {
    const converter = converters[TRACE_CONVERTER[agent]];
    if (!converter) throw new Error(`Bakeoff can't read ${agent}'s trace.`);
    return { document: converter.convert(traceFiles(trace)) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

/**
 * The argument a log's tool entry kept (toolText: the first of command, file_path, path, pattern, url or
 * description, or of Antigravity's CommandLine, AbsolutePath, TargetFile and the rest, else the whole input as JSON),
 * by the name the agent's tool takes it under; an Antigravity file's path as the transcript reads one (path).
 */
const KEPT: Record<string, string> = { Bash: "command", Read: "file_path", Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path", Glob: "pattern", Grep: "pattern", LS: "path", WebFetch: "url", Task: "description", Agent: "description", run_command: "CommandLine" };

function argumentsOf(name: string, text: string, title: string | undefined): Record<string, unknown> {
  if (text.startsWith("{")) {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Cut short (an entry keeps 8000 characters): the text as the argument below.
    }
  }
  return { [fromTable(KEPT, name) ?? (text.startsWith("/") ? "path" : "input")]: text, ...(title && { description: title }) };
}

const iso = (at: number) => new Date(at).toISOString();

/** A run's log as a trajectory: the prompt, then the agent's words and calls with what came back, the runner's notes between. */
function logDocument(run: Run, log: Entry[]): TrajectoryDocument {
  const steps: Step[] = [{ step_id: 0, source: "user", start_time: iso(run.started ?? run.created), content: [{ type: "text", text: run.prompt }] }];
  let agent: Step | undefined;
  const calls = new Map<string, Action>();
  let previous: Action | undefined;
  for (const [i, e] of log.entries()) {
    if (e.kind === "note") {
      agent = undefined;
      steps.push({ step_id: steps.length, source: "system", start_time: iso(e.at), content: [{ type: "text", text: e.text }] });
      continue;
    }
    if (e.kind === "result" || e.text.startsWith("  ✗ ")) {
      // Before build 3 the runner kept only a failed result, as a tool entry after its call.
      const call = e.kind === "result" ? (e.call === undefined ? undefined : calls.get(e.call)) : previous;
      if (!call) continue;
      const failed = e.kind !== "result" || e.error === true;
      Object.assign(call, { output: [{ type: "text", text: e.kind === "result" ? e.text : e.text.slice(4) }], end_time: iso(e.at), ...(failed && { errored: true }) });
      continue;
    }
    if (!agent) {
      agent = { step_id: steps.length, source: "agent", start_time: iso(e.at), content: [], actions: [] };
      steps.push(agent);
    }
    if (e.kind === "text") {
      agent.content!.push({ type: "text", text: e.text });
      continue;
    }
    const space = e.text.indexOf(" ");
    const name = space < 0 ? e.text : e.text.slice(0, space);
    const action: Action = { action_id: e.call ?? `entry-${i}`, type: "tool", name, arguments: argumentsOf(name, space < 0 ? "" : e.text.slice(space + 1), e.title), start_time: iso(e.at) };
    calls.set(action.action_id, action);
    previous = action;
    agent.actions!.push(action);
    agent.content!.push({ type: "action", action_id: action.action_id });
  }
  const status = run.status === "running" ? "running" : run.status === "failed" ? "failed" : "completed";
  return {
    meta: { schema_version: "trajectory-v1", document_type: "trajectories" },
    trajectories: [
      {
        type: "trajectory",
        trajectory_id: `run-${run.id}`,
        trajectory: {
          status,
          ...(run.started !== undefined && { start_time: iso(run.started) }),
          ...(run.finished !== undefined && { end_time: iso(run.finished) }),
          ...(run.model && { agent: { name: AGENTS[run.agent], model: { name: run.model, ...(run.effort && { reasoning_effort: run.effort }) } } }),
          environments: [{ cwd: "/work" }],
        },
        steps,
      },
    ],
  };
}

/** What a run's steps say and call, in order, its subagents' too. */
const partsOf = (run: TrajectoryNode | SubagentNode): (Part | CallNode)[] => run.children.flatMap((c) => (c.type === "step" ? c.children : partsOf(c)));
const withParts = <T extends TrajectoryNode | SubagentNode>(run: T, of: (part: Part | CallNode) => Part | CallNode): T => ({
  ...run,
  children: run.children.map((c) => (c.type === "step" ? { ...c, children: c.children.map(of) } : withParts(c, of))),
});

/**
 * The transcript of a document that grows as its run goes: a part that is as it was in the last document keeps its node
 * and its colors, so only what is new is colored and drawn, not the whole run at every step.
 */
const Transcript = memo(function Transcript({ document }: { document: TrajectoryDocument }) {
  const plain = useMemo(() => toTree(document), [document]);
  const keys = useMemo(() => new Map(plain && partsOf(plain).map((part) => [part, JSON.stringify(part)])), [plain]);
  /** The parts colored so far, by what they hold (keys). */
  const [colored, setColored] = useState<ReadonlyMap<string, Part | CallNode>>(() => new Map());
  useEffect(() => {
    const held = new Set(keys.values());
    const fresh = [...new Map([...keys].map(([part, key]) => [key, part]))].filter(([key]) => !colored.has(key));
    if (!fresh.length) return;
    let live = true;
    highlight(structuredClone(fresh.map(([, part]) => part))).then(
      (parts) => live && setColored((was) => new Map([...[...was].filter(([key]) => held.has(key)), ...fresh.map(([key], i) => [key, parts[i]!] as const)])),
      () => {}, // It stays plain.
    );
    return () => {
      live = false;
    };
  }, [keys]);
  const tree = useMemo(() => plain && withParts(plain, (part) => colored.get(keys.get(part)!) ?? part), [plain, keys, colored]);
  return <TrajectoryTreeTranscript tree={tree} />;
});

export function Output({ run, log, trace }: { run: Run; log: Entry[]; trace: TraceChunk[] }) {
  const live = run.status === "running";
  const parsed = useMemo(() => (trace.length ? traceDocument(run.agent, trace) : undefined), [run.agent, trace]);
  const document = useMemo(() => parsed?.document ?? (log.length ? logDocument(run, log) : undefined), [parsed, run, log]);

  // Follow the newest step while the run runs, until the person scrolls up; back at the bottom, follow again.
  const follow = useRef(true);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!live) return;
    let last = scrollY;
    const onScroll = () => {
      const bottom = innerHeight + scrollY >= globalThis.document.documentElement.scrollHeight - 48;
      if (bottom) follow.current = true;
      else if (scrollY < last - 1) follow.current = false;
      last = scrollY;
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, [live]);
  useLayoutEffect(() => {
    if (live && follow.current) end.current?.scrollIntoView({ block: "nearest" });
  }, [document, live]);

  return (
    <article aria-label="Output" className="flex min-w-0 flex-col pb-5">
      {parsed?.problem && <p className="pt-5 text-center text-meta text-destructive">{`The trace couldn't be read: ${parsed.problem}`}</p>}
      {document ? <Boundary of={document}><Transcript document={document} /></Boundary> : <p className="py-10 text-center text-muted-foreground">{live ? "The agent is starting." : run.status === "queued" ? "The run waits for a runner." : "No output."}</p>}
      <div ref={end} />
    </article>
  );
}
