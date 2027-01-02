// A session's agent, live: its Claude Code or Codex log as its Agentbase host sent it (the cloud keeps the raw chunks,
// workers/cloud/agents/sessions/agentbase.ts AgentTrace), folded here with @assistant-ui/trajectory's LogFold, a line at a time, and
// drawn with its TrajectoryTreeTranscript (trajectory-ui, styled by the shell's Tailwind, src/tailwind.css). The transcript
// tree is made here as trajectory-tail's host makes it, without its code colored: only the steps that changed are
// made again, so the others keep their nodes. Loaded only on the page of a session that runs on a host (agents.tsx).
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { claudeCodeFold, claudeCodeSessionDocument, codexFold, codexSessionDocument, type LogFold } from "@assistant-ui/trajectory/convert";
import type { Step } from "@assistant-ui/trajectory";
import { TrajectoryTreeTranscript } from "@assistant-ui/trajectory/react/tree";
import { foldKeyOf, headerOf, stepToTree, totalsOf, treeContext, type StepNode, type TrajectoryNode } from "@assistant-ui/trajectory/tree";
import { useFoot } from "alto-ui/use-foot";
import { noteLines } from "./agent-said";
import { readTrace, type TraceRow } from "./session-client";
import { agentsError, agentsEmpty } from "../../components/looks";

/** How often the page asks for what the host sent since, while it is shown. */
const POLL_MS = 1500;
/** About how many steps are drawn at once, the newest first: a long log shows its end while the earlier ones come above it. */
const BATCH = 128;
/** How long the page is left to the person between two batches. */
const BATCH_MS = 30;

type Log = { fold: LogFold; codex: boolean; session: string; lines: string[]; size: number; first: number; nodes: WeakMap<Step, { node: StepNode; folded: string }>; tree?: TrajectoryNode };
const encoder = new TextEncoder();
const isCodex = (path: string) => path.startsWith("sessions/") && path.includes("/rollout-");

/** The folds of a session's logs, from its chunks in order. False from apply: a chunk past a gap, so read again from 0. */
function traceFold() {
  const logs = new Map<string, Log>();
  const wholes = new Map<string, string>();
  return {
    apply(row: TraceRow): boolean {
      if (row.whole) {
        wholes.set(row.path, row.text);
        for (const log of logs.values()) log.fold.toolResult(row.path, row.text);
        return true;
      }
      let log = logs.get(row.path);
      if (!log || row.offset === 0) {
        // The session's id is at the end of the log's name: <project>/<session>.jsonl, or Codex's sessions/<day>/rollout-<time>-<session>.jsonl.
        const session = row.path.slice(-".jsonl".length - 36, -".jsonl".length);
        const codex = isCodex(row.path);
        log = { fold: codex ? codexFold({ path: row.path, session }) : claudeCodeFold({ path: row.path, session, persisted: (name) => wholes.get(name) }), codex, session, lines: [], size: 0, first: row.seq, nodes: new WeakMap() };
        logs.set(row.path, log);
      }
      if (row.offset !== log.size) return false;
      log.size += encoder.encode(row.text).length;
      // A chunk ends at a line's end (the tailer's), so every line in it is whole.
      for (const line of row.text.split("\n").slice(0, -1)) {
        log.lines.push(line);
        log.fold.line(line, log.lines.length);
        const replay = log.fold.replay;
        if (replay) for (let j = 0; j < replay.upTo; j++) log.fold.replayLine(log.lines[j]!, j + 1);
      }
      return true;
    },
    /** The conversation's log the agent writes now: the one that started last. */
    current: () => [...logs.values()].sort((a, b) => b.first - a.first)[0],
  };
}

/** What this person signed for the agent, as their computer handed it over (harness-launcher's channel), is theirs, under their device's name there. */
function saidByPerson(step: Step): Step {
  for (const e of Object.values(step.extensions ?? {})) {
    const c = (e as { channel?: { attributes?: Record<string, string>; body?: string } } | undefined)?.channel;
    const { server, event, trust, signer } = c?.attributes ?? {};
    if (c?.body && server === "person" && event === "message" && trust === "signed" && signer)
      return { ...step, source: "user", content: [{ type: "text", text: c.body }], extensions: { ...step.extensions, "com.assistant-ui.message": { via: { label: signer, channel: "harness-launcher" } } } };
  }
  return step;
}

/** The log's transcript tree now, from its step `from` on: a step keeps its node until the fold changes it, or later steps say something else of its calls (a background task's end, a skill's instructions). */
function treeOf(log: Log, from: number): TrajectoryNode | undefined {
  const { fold, nodes } = log;
  const { changed, removed } = fold.takeChanges();
  // A rewind gives the numbers of the steps it took to others, and a step's number is its key in the transcript: steps put above after that could be drawn twice.
  if (removed && log.tree) from = 0;
  if (!removed && changed.size === 0 && log.tree?.children.length === fold.steps.length - from) return log.tree;
  for (const s of changed) nodes.delete(s);
  const doc = log.codex ? codexSessionDocument([fold.trajectory()], log.session) : claudeCodeSessionDocument([fold.trajectory()], log.session, fold.title, fold.cost);
  const entry = doc.trajectories[0];
  if (!entry) return undefined;
  const context = treeContext(doc);
  const children = fold.steps.slice(from).map((s, i) => {
    const folded = JSON.stringify([context.hidden.get(s), s.actions?.map((a) => foldKeyOf(a, entry, context))]);
    let made = nodes.get(s);
    if (made?.folded !== folded) nodes.set(s, (made = { node: stepToTree(saidByPerson(s), from + i, entry, context), folded }));
    return made.node;
  });
  return (log.tree = { ...(headerOf(entry) as TrajectoryNode), totals: totalsOf(doc), children });
}

/** Runs `draw`, which puts steps above those drawn. What is on screen stays there: the foot, for who is at it. */
function holding(box: HTMLElement, foot: ReturnType<typeof useFoot>, draw: () => void): void {
  const edge = box.getBoundingClientRect().top;
  const row = foot.along ? undefined : [...box.querySelectorAll("[data-action-id], safe-hast")].find((r) => r.getBoundingClientRect().bottom > edge);
  const top = row?.getBoundingClientRect().top ?? 0;
  flushSync(draw);
  if (foot.along) return foot.toFoot();
  // The browser may have seen to it, but doesn't at the very top, nor does Safari before 27.
  const moved = row?.isConnected ? row.getBoundingClientRect().top - top : 0;
  if (Math.abs(moved) >= 1) box.scrollTop += moved;
  foot.moved();
}

export default function AgentTranscript({ id }: { id: string }) {
  const [tree, setTree] = useState<TrajectoryNode | null>();
  const [error, setError] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const foot = useFoot(box, 40);

  useEffect(() => {
    let dead = false;
    let fold = traceFold();
    let after = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** The log as last read, and how many of its steps are still to come above those drawn: undefined before any is. */
    let log: Log | undefined;
    let above: number | undefined;
    let next: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      const more = above;
      above = Math.max(0, Math.min(above ?? Infinity, log?.fold.steps.length ?? 0) - BATCH);
      const tree = log && treeOf(log, above);
      if (log && tree) above = log.fold.steps.length - tree.children.length;
      const show = () => setTree(tree ?? null);
      if (more && box.current) holding(box.current, foot, show);
      else show();
      clearTimeout(next);
      if (above) next = setTimeout(draw, BATCH_MS);
    };
    const read = async () => {
      timer = undefined;
      try {
        for (;;) {
          const { rows, more } = await readTrace(id, after);
          if (dead) return;
          for (const row of rows) {
            if (!fold.apply(row)) {
              // Something was missed (the host started a file over meanwhile): the whole log again.
              fold = traceFold();
              after = 0;
              break;
            }
            after = row.seq;
          }
          if (!more) break;
        }
        setError(undefined);
        const now = fold.current();
        if (now?.session !== log?.session) above = undefined;
        log = now;
        noteLines(id, log?.lines ?? []);
        draw();
      } catch (e) {
        if (!dead) setError((e as Error).message);
      }
      if (!dead && document.visibilityState === "visible") timer = setTimeout(read, POLL_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && timer === undefined) void read();
    };
    void read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      dead = true;
      clearTimeout(timer);
      clearTimeout(next);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [id]);

  return (
    <div ref={box} className="agents-trace max-h-[70vh] overflow-y-auto py-1 px-0 tw" {...foot.handlers}>
      {error && <p className={agentsError} role="alert">{error}</p>}
      {tree === undefined ? <p className={agentsEmpty}>Reading the agent's log…</p> : tree === null || tree.children.length === 0 ? <p className={agentsEmpty}>Nothing yet: the agent's log comes here as it writes it.</p> : <TrajectoryTreeTranscript tree={tree} />}
    </div>
  );
}
