// Claude Code and Codex logs as the host sent them (AgentTrace), for Agents and the starting file.
import { claudeCodeFold, codexFold, type LogFold } from "@assistant-ui/trajectory/convert";
import type { Step } from "@assistant-ui/trajectory";
import type { StepNode, TrajectoryNode } from "@assistant-ui/trajectory/tree";
import type { TraceRow } from "./session-client";

/** How often the page asks for what the host sent since, while it is shown. */
const POLL_MS = 1500;

export type Log = { fold: LogFold; codex: boolean; session: string; lines: string[]; size: number; first: number; nodes: WeakMap<Step, { node: StepNode; folded: string }>; tree?: TrajectoryNode };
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

/** The app whose message to the agent a step is, and its words: the host names it beside them (harness-launcher's channel), and never shows them as the person's. */
export function saidByApp(step: Step): { app: string; text: string } | undefined {
  for (const e of Object.values(step.extensions ?? {})) {
    const c = (e as { channel?: { attributes?: Record<string, string>; body?: string } } | undefined)?.channel;
    const { server, event, written_by: app } = c?.attributes ?? {};
    if (c?.body && server === "app" && event === "message" && app) return { app, text: unescaped(c.body) };
  }
  return undefined;
}

/** A step as Agents shows it: the person's words under their device, an app's as that app's. */
export function asShown(step: Step): Step {
  const by = saidByApp(step);
  return by ? { ...step, source: "system", content: [{ type: "text", text: `${by.app}, an app, wrote: ${by.text}` }] } : saidByPerson(step);
}

/** Words as they were before the host put them into its channel's tag. */
const unescaped = (text: string) => text.replace(/&(lt|gt|amp);/g, (_, c: string) => ({ lt: "<", gt: ">", amp: "&" })[c]!);
/** What this person signed for the agent, as their computer handed it over (harness-launcher's channel), is theirs, under their device's name there. */
export function saidByPerson(step: Step): Step {
  for (const e of Object.values(step.extensions ?? {})) {
    const c = (e as { channel?: { attributes?: Record<string, string>; body?: string } } | undefined)?.channel;
    const { server, event, trust, signer } = c?.attributes ?? {};
    if (c?.body && server === "person" && event === "message" && trust === "signed" && signer)
      return { ...step, source: "user", content: [{ type: "text", text: unescaped(c.body) }], extensions: { ...step.extensions, "com.assistant-ui.message": { via: { label: signer, channel: "harness-launcher" } } } };
  }
  return step;
}

/** Read the current log from the beginning, then just new chunks while the page is visible. */
export function watchTrace(
  page: (after: number) => Promise<{ rows: TraceRow[]; more: boolean }>,
  show: (log: Log | undefined, changed: boolean) => void,
  failed: (e: unknown) => void,
): () => void {
  let dead = false;
  let reading = false;
  let fold = traceFold();
  let after = 0;
  let changed = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    if (reading || dead) return;
    reading = true;
    clearTimeout(timer);
    try {
      for (;;) {
        const { rows, more } = await page(after);
        if (dead) return;
        for (const row of rows) {
          changed = true;
          if (!fold.apply(row)) {
            // The host started a file over. Read the whole log again.
            fold = traceFold();
            after = 0;
            return;
          }
          after = row.seq;
        }
        if (!more) break;
      }
      show(fold.current(), changed);
      changed = false;
    } catch (e) {
      if (!dead) failed(e);
    } finally {
      reading = false;
      if (!dead && document.visibilityState === "visible") timer = setTimeout(read, POLL_MS);
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") void read();
    else clearTimeout(timer);
  };
  void read();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    dead = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
