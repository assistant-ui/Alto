// The tail changes as statepatch (@assistant-ui/trajectory/stream/statewire's writeStatepatch over unist-util-statepatch's
// diffTrees): a step's text that grows goes as an append, a new call as an add, a call that answers as the fields that
// changed, so a page's Statewire client keeps every node that didn't change. A step's node is made again only when its
// step changed or what later steps fold onto its calls did (foldKeyOf); every other step keeps its node.
//
// A step's tool output past OUTPUT_LIMIT characters is cut there before it is converted, ending with where the whole
// is (blobs/<digest>, relative to the page): the host holds the whole in memory.
import { createHash } from "node:crypto";
import type { Action, Step, TrajectoryWithSteps } from "@assistant-ui/trajectory";
import type { LogFold } from "@assistant-ui/trajectory/convert";
import { writeStatepatch } from "@assistant-ui/trajectory/stream/statewire";
import { foldKeyOf, headerOf, highlight, stepToTree, totalsOf, treeContext, type StepNode, type TrajectoryNode, type TreeContext } from "@assistant-ui/trajectory/tree";
import type { StatewireHost } from "statewire/host";
import { diffTrees, type StatepatchOp } from "unist-util-statepatch";
import type { Trace } from "./trace.ts";
import type { ChunkRef, Info, State } from "./wire.ts";

const CHUNK = 64;
/** A step's tool output is cut to this many characters; the rest is a blob. */
const OUTPUT_LIMIT = 16_384;
/** Seal a chunk once this many steps follow it even when some of its calls haven't answered (a background task). */
const UNSETTLED_SEAL = 448;
/** About how many steps one publish converts, the newest first: a long session shows its end while the next ones do the rest. */
const BATCH = 256;
/** The least time between two publishes; more when one takes longer (twice its time), so a huge session never starves ingest. */
const PUBLISH_MS = 50;
/** But never more than this: the computer can sleep in the middle of one, and it would seem to have taken all night. */
const PUBLISH_MAX_MS = 5000;

const settled = (s: Step) => (s.actions ?? []).every((a) => a.output !== undefined || a.end_time !== undefined || a.task_detached);
const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** What the host converts of a step: the step itself, or a copy with its long tool outputs cut (the whole goes to `blobs`). */
function shown(step: Step, blobs: Map<string, string>): Step {
  const long = (a: Action) => a.output?.some((p) => typeof p.text === "string" && p.text.length > OUTPUT_LIMIT);
  if (!step.actions?.some(long)) return step;
  return {
    ...step,
    actions: step.actions.map((a) =>
      !long(a)
        ? a
        : {
            ...a,
            output: a.output!.map((p) => {
              if (typeof p.text !== "string" || p.text.length <= OUTPUT_LIMIT) return p;
              const digest = digestOf(p.text);
              blobs.set(digest, p.text);
              const more = Buffer.byteLength(p.text) - Buffer.byteLength(p.text.slice(0, OUTPUT_LIMIT));
              return { ...p, text: `${p.text.slice(0, OUTPUT_LIMIT)}\n\n[… ${Math.round(more / 1024)} KB more: blobs/${digest}]` };
            }),
          },
    ),
  };
}

/**
 * A step's node, and what later steps say of its calls: its task and skill calls (`tasks`, `skills`), the fold key over
 * those and any call a notification names (foldKeyOf), and `counts`, a cheap stand-in for it (how many notifications
 * each has, how long a skill's instructions are) that says when to work the key out again.
 */
interface Converted {
  node: StepNode;
  tasks: string[];
  skills: string[];
  counts: string;
  key: string;
}

/** The calls of `step` later steps can say something of. */
const foldsOf = (step: Step, c: Pick<Converted, "tasks" | "skills">, context: TreeContext) =>
  (step.actions ?? []).filter((a) => c.tasks.includes(a.action_id) || c.skills.includes(a.action_id) || context.notices.has(a.action_id));

const countsOf = (actions: Action[], context: TreeContext) =>
  actions.map((a) => `${context.notices.get(a.action_id)?.length ?? 0}:${context.skills.get(a.action_id)?.instructions?.length ?? -1}`).join(" ");

/** What later steps say of these calls, as foldKeyOf's text. */
const keyOf = (actions: Action[], entry: TrajectoryWithSteps, context: TreeContext) => actions.map((a) => foldKeyOf(a, entry, context)).join("\n");

const idKey = (node: { id?: unknown }) => node.id;

/** Keeps `state` (and the chunk documents) in step with the session's own trajectory: its steps as tree nodes. */
export function publisher(trace: Trace, state: State, host: StatewireHost.StateHost, blobs: Map<string, string>, mounted: Set<string>) {
  const nodes = new Map<Step, Converted>();
  let cachedFold: LogFold | undefined;
  /** The sealed chunks as published, by number: none before `first` (not converted yet), and no gap after it. */
  const chunks: { nodes: StepNode[]; ref: ChunkRef }[] = [];
  let first = 0;
  /** The tail's tree as last written to `state.tree`, which the next one is diffed against. */
  let sent: TrajectoryNode | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let again = false;
  let wait = PUBLISH_MS;
  let stopped = false;

  const publishOnce = async () => {
    const logs = trace.logs();
    const log = logs.find((l) => !l.sub);
    // A replay makes the steps again from the first: what is published stays until it has them all (it wakes us then).
    if (log && log.ingest.acked !== log.ingest.size) return;
    // The sub-agents' steps reach the page only through what they fold onto the session's calls (a running task's words)
    // and in the totals (totalsOf below).
    let subagents = false;
    for (const l of logs) if (l !== log && l.ingest.fold.takeChanges().changed.size) subagents = true;
    if (!log) return;
    const tid = trace.session;
    const fold = log.ingest.fold;
    const { changed, removed } = fold.takeChanges();
    // After a restart, takeChanges() can't report the previous fold's steps.
    const restarted = fold !== cachedFold;
    if (restarted) nodes.clear();
    else for (const s of changed) nodes.delete(s);
    cachedFold = fold;

    const doc = trace.document();
    const entry = doc.trajectories.find((t) => t.trajectory_id === tid);
    if (!entry) return;
    const context = treeContext(doc);
    const steps = [...fold.steps];
    // A rewind drops the steps after it. The ones before it are the same objects, and keep their nodes.
    if (removed) {
      const held = new Set(steps);
      for (const s of nodes.keys()) if (!held.has(s)) nodes.delete(s);
    }
    // A call a later step now says something else of (a notification, a skill's instructions, a running task's words):
    // its fold key is worked out again only when the counts moved, a sub-agent wrote and it started tasks, or a rewind
    // may have taken what was said and another line said as much since.
    for (const [s, c] of nodes) {
      const folds = c.tasks.length || c.skills.length || c.key ? foldsOf(s, c, context) : (s.actions ?? []).filter((a) => context.notices.has(a.action_id));
      if (!folds.length && !c.key) continue;
      const counts = countsOf(folds, context);
      if (counts === c.counts && !removed && !(subagents && c.tasks.length)) continue;
      const key = keyOf(folds, entry, context);
      if (key !== c.key) nodes.delete(s);
      else c.counts = counts;
    }
    let sealed = Math.min(chunks.length, Math.floor(steps.length / CHUNK));
    while ((sealed + 2) * CHUNK <= steps.length) {
      const range = steps.slice(sealed * CHUNK, (sealed + 1) * CHUNK);
      if (!range.every(settled) && steps.length - (sealed + 1) * CHUNK < UNSETTLED_SEAL) break;
      sealed++;
    }
    const fresh: StepNode[] = [];
    /** The steps from here on have their nodes: a chunk's start, in the sealed ones. */
    let made = steps.length;
    for (; made > 0; made--) {
      if (fresh.length >= BATCH && made <= sealed * CHUNK && made % CHUNK === 0) break;
      const i = made - 1;
      const s = steps[i]!;
      if (nodes.has(s)) continue;
      const node = stepToTree(shown(s, blobs), i, entry, context, s);
      const calls = (kind: string) => node.children.flatMap((c) => (c.type === "call" && c.kind === kind ? [c.id] : []));
      const c = { tasks: calls("task"), skills: calls("skill") };
      const folds = foldsOf(s, c, context);
      nodes.set(s, { node, ...c, counts: countsOf(folds, context), key: keyOf(folds, entry, context) });
      fresh.push(node);
    }
    // Its code colored here, once: the page loads no highlighter.
    await highlight(fresh);
    if (stopped) return;
    const nodeOf = (s: Step) => nodes.get(s)!.node;

    // The chunks before `made` wait for the next publishes. Those published stay as they are until then, except in another
    // log's place or past a gap.
    const next = made / CHUNK;
    const from = restarted || next > chunks.length ? next : Math.min(first, next);
    for (let i = first; i < chunks.length; i++) {
      if (i >= from && i < sealed) continue;
      host.unmount("default", [tid, String(i)]);
      mounted.delete(`${tid}\0${i}`);
      delete chunks[i];
    }
    chunks.length = Math.min(chunks.length, sealed);
    // Chunks whose nodes aren't the ones published (new, changed, moved) are mounted again.
    for (let i = next; i < sealed; i++) {
      const range = steps.slice(i * CHUNK, (i + 1) * CHUNK).map(nodeOf);
      const was = chunks[i]?.nodes;
      if (was && was.length === range.length && was.every((n, j) => n === range[j])) continue;
      const value = { steps: range };
      const key: [string, string] = [tid, String(i)];
      host.mount("default", value, { key });
      mounted.add(key.join("\0"));
      const ref = { key, from: i * CHUNK, to: i * CHUNK + range.length, digest: digestOf(JSON.stringify(value)) };
      chunks[i] = { nodes: range, ref };
      if (from === first) state.chunks[i - first] = ref;
    }
    if (from !== first) state.chunks = chunks.slice(from).map((c) => c.ref);
    else if (state.chunks.length > sealed - first) state.chunks.splice(sealed - first);
    first = from;
    if (next > 0) again = true;

    const tree: TrajectoryNode = { ...(headerOf(entry) as TrajectoryNode), totals: totalsOf(doc), children: steps.slice(sealed * CHUNK).map(nodeOf) };
    const ops: StatepatchOp[] = sent === undefined ? [{ op: "mount", value: tree }] : diffTrees(sent, tree, { key: idKey });
    writeStatepatch(state, "tree", ops);
    sent = tree;

    const t = entry.trajectory;
    const info: Info = {
      ...(t.title !== undefined && { title: t.title }),
      ...(t.agent?.name !== undefined && { agent: t.agent.name }),
      ...(t.end_time !== undefined && { end: t.end_time }),
    };
    if (JSON.stringify(state.info) !== JSON.stringify(info)) state.info = info;
  };

  const publish = async () => {
    timer = undefined;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    const started = Date.now();
    try {
      await publishOnce();
      state.ingest = { bytes: trace.bytes, lines: trace.logs().reduce((n, l) => n + l.ingest.lines, 0), at: new Date().toISOString() };
    } catch (error) {
      process.stderr.write(`trajectory-tail: publishing failed (${error instanceof Error ? error.message : "unknown"})\n`);
    } finally {
      busy = false;
      wait = Math.min(PUBLISH_MAX_MS, Math.max(PUBLISH_MS, 2 * (Date.now() - started)));
    }
    if (again && !stopped) {
      again = false;
      timer ??= setTimeout(publish, wait);
    }
  };

  const stop = trace.listen(() => {
    timer ??= setTimeout(publish, wait);
  });
  return () => {
    stopped = true;
    stop();
    clearTimeout(timer);
    // Statewire never lets a closed host go (its message port stays open), so what this one holds of the session goes here.
    for (const key of mounted) host.unmount("default", key.split("\0"));
    state.tree = null;
    state.chunks = [];
    chunks.length = 0;
    nodes.clear();
    blobs.clear();
    sent = cachedFold = undefined;
    trace.clear();
  };
}
