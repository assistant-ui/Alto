// A session's agent, live: its log as agent-trace.ts folds it, a line at a time, drawn with @assistant-ui/trajectory's
// TrajectoryTreeTranscript (trajectory-ui, styled by the shell's Tailwind, src/tailwind.css). The transcript
// tree is made here as trajectory-tail's host makes it, without its code colored: only the steps that changed are
// made again, so the others keep their nodes. Loaded only on the page of a session that runs on a host (agents.tsx).
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { claudeCodeSessionDocument, codexSessionDocument } from "@assistant-ui/trajectory/convert";
import { TrajectoryTreeTranscript } from "@assistant-ui/trajectory/react/tree";
import { foldKeyOf, headerOf, stepToTree, totalsOf, treeContext, type TrajectoryNode } from "@assistant-ui/trajectory/tree";
import { useFoot } from "alto-ui/use-foot";
import { noteLines } from "./agent-said";
import { saidByPerson, watchTrace, type Log } from "./agent-trace";
import { readTrace } from "./session-client";
import { agentsError, agentsEmpty } from "../../components/looks";

/** About how many steps are drawn at once, the newest first: a long log shows its end while the earlier ones come above it. */
const BATCH = 128;
/** How long the page is left to the person between two batches. */
const BATCH_MS = 30;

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
    const stop = watchTrace(
      (after) => readTrace(id, after),
      (now) => {
        setError(undefined);
        if (now?.session !== log?.session) above = undefined;
        log = now;
        noteLines(id, log?.lines ?? []);
        draw();
      },
      (e) => setError((e as Error).message),
    );
    return () => {
      stop();
      clearTimeout(next);
    };
  }, [id]);

  return (
    <div ref={box} className="agents-trace max-h-[70vh] overflow-y-auto py-1 px-0 tw" {...foot.handlers}>
      {error && <p className={agentsError} role="alert">{error}</p>}
      {tree === undefined ? <p className={agentsEmpty}>Reading the agent's log…</p> : tree === null || tree.children.length === 0 ? <p className={agentsEmpty}>Nothing yet: the agent's log comes here as it writes it.</p> : <TrajectoryTreeTranscript tree={tree} />}
    </div>
  );
}
