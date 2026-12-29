// One session as the host holds it: its files by their paths in the agent's store (agents.ts: relative to
// ~/.claude/projects, ~/.gemini/antigravity-cli or a Codex home, as its converter's roleOf names them), each log folded
// as its bytes come. Claude Code's:
//
//   <project>/<session>.jsonl                          the session's log: its trajectory
//   <project>/<session>/subagents/**/agent-<id>.jsonl  a sub-agent's log: a trajectory of its own
//   <project>/<session>/subagents/**/agent-<id>.meta.json
//   <project>/<session>/tool-results/<name>.txt        a tool's whole output, which the log refers to
//
// Antigravity's transcript with its steps' outputs, and Codex's rollout, the same way (agents.ts).
//
// A log is held as its fold (ingest.ts): no bytes of it stay. A tool output and a meta file are held whole, as text,
// once the tailer says it sent all of it (`complete`).
import { claudeCodeSubagentOf, type LogFold } from "@assistant-ui/trajectory/convert";
import type { TrajectoryDocument } from "@assistant-ui/trajectory";
import { kinds, type Kind } from "./agents.ts";
import { logIngest, type Answer, type LogIngest } from "./ingest.ts";

export interface TraceLog {
  path: string;
  trajectoryId: string;
  ingest: LogIngest & { readonly fold: LogFold };
  /** A sub-agent's: what its fold reads its meta from, filled in when the meta file comes. */
  sub?: { id: string; parent: string; meta?: Record<string, unknown> };
}

export interface Trace {
  readonly session: string | undefined;
  /** The logs: the session's own first, then sub-agents' in the order they came. */
  logs(): TraceLog[];
  /** A chunk of a file (the tailer's POST): see ingest.ts for the answers. */
  accept(path: string, offset: number, bytes: Uint8Array, options?: { digest?: string; complete?: boolean; restart?: boolean }): Answer;
  /** The next byte the tailer should send, including during a replay. */
  acked(path: string): number;
  /** The whole document over the folds as they are (the converter's convert's for the same bytes, without "interrupted"). */
  document(): TrajectoryDocument;
  /** Hears every accepted chunk that changed a log, and a log that started over. */
  listen(listener: (log: TraceLog | undefined) => void): () => void;
  readonly bytes: number;
}

/** A trace for `session`'s files (an agent's, Claude Code's unless `kind` says), by its session id; any other session's file is refused. */
export function createTrace(session: string, kind: Kind = kinds["claude-code"]): Trace {
  const logs = new Map<string, TraceLog>();
  const wholes = new Map<string, { size: number; parts: Uint8Array[]; text?: string }>();
  const listeners = new Set<(log: TraceLog | undefined) => void>();
  let bytes = 0;
  const emit = (log: TraceLog | undefined) => {
    for (const l of listeners) l(log);
  };
  const text = (path: string) => wholes.get(path)?.text;

  const logOf = (path: string, role: NonNullable<ReturnType<Kind["roleOf"]>>): TraceLog => {
    let log = logs.get(path);
    if (log) return log;
    // A log beside the session's own: a Claude Code sub-agent's.
    const sub = role.role === "part" ? { ...claudeCodeSubagentOf(path, text(path.replace(/\.jsonl$/, ".meta.json"))), parent: session } : undefined;
    const fold = () => kind.fold({ path, session, ...(sub && { sub }), persisted: text });
    log = { path, trajectoryId: sub ? sub.id : session, ingest: logIngest(fold, () => emit(log)), ...(sub && { sub }) };
    logs.set(path, log);
    return log;
  };

  return {
    session,
    logs: () => [...logs.values()].sort((a, b) => Number(!!a.sub) - Number(!!b.sub)),
    accept(path, offset, chunk, { digest, complete, restart } = {}) {
      const role = kind.roleOf(path);
      if (!role || role.session !== session) throw new Error(`not a file of session ${session}`);
      if (role.log) {
        const log = logOf(path, role);
        const before = log.ingest.size;
        const answer = log.ingest.accept(offset, chunk, digest, restart);
        bytes += Math.max(0, log.ingest.size - before);
        if (answer.status === 200 && log.ingest.size !== before) emit(log);
        return answer;
      }
      // A file sent whole: a tool's output, a sub-agent's meta. From 0 again, it starts over.
      let whole = wholes.get(path);
      if (!whole || offset === 0) wholes.set(path, (whole = { size: 0, parts: [] }));
      if (offset !== whole.size) return { status: 409, expected: whole.size };
      whole.parts.push(new Uint8Array(chunk));
      whole.size += chunk.length;
      if (complete) {
        const all = new Uint8Array(whole.size);
        let at = 0;
        for (const p of whole.parts) all.set(p, (at += p.length) - p.length);
        whole.parts = [];
        whole.text = new TextDecoder().decode(all);
        if (!path.endsWith(".meta.json")) {
          // A tool's whole output: the fold that names it takes it.
          for (const log of logs.values()) log.ingest.fold.toolResult(path, whole.text);
          emit(undefined);
        } else {
          const log = logs.get(path.replace(/\.meta\.json$/, ".jsonl"));
          const meta = claudeCodeSubagentOf(path.replace(/\.meta\.json$/, ".jsonl"), whole.text).meta;
          if (log?.sub && meta) {
            log.sub.meta = meta;
            emit(log);
          }
        }
      }
      return { status: 200, acked: whole.size };
    },
    acked: (path) => logs.get(path)?.ingest.acked ?? wholes.get(path)?.size ?? 0,
    document() {
      const all = [...logs.values()].sort((a, b) => Number(!!a.sub) - Number(!!b.sub));
      const main = all.find((l) => !l.sub)?.ingest.fold;
      return kind.document(
        all.map((l) => l.ingest.fold.trajectory()),
        session,
        main,
      );
    },
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get bytes() {
      return bytes;
    },
  };
}
