// The coding agents whose sessions trajectory-tail reads, and where each keeps them on this machine. Each one's log is
// append-only JSONL that @assistant-ui/trajectory's converters fold a line at a time (LogFold), so they all go the same way: the tailer
// (tailer.ts) sends the log's new bytes and the files beside it, and the trace (trace.ts) folds them.
//
//   claude-code       ~/.claude/projects ($CLAUDE_CONFIG_DIR/projects)   <project>/<session>.jsonl, and its folder's
//                                                                         tool-results/*.txt (and subagents/, asked for)
//   antigravity-cli   ~/.gemini/antigravity-cli                          brain/<id>/.system_generated/logs/
//                                                                         transcript_full.jsonl, and steps/<n>/output.txt
//   codex             ~/.codex ($CODEX_HOME), and each harness-launcher  sessions/<yyyy>/<mm>/<dd>/rollout-*-<id>.jsonl
//                     agent's own (agents/<name>/codex/<account>)
//
// A session is found by its id alone (a UUID: Claude Code's session, agy's conversation, Codex's thread), only in these
// folders, so a name can't reach any other file.
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { antigravity, antigravityFold, antigravitySessionDocument, claudeCode, claudeCodeFold, claudeCodeSessionDocument, codex, codexFold, codexSessionDocument, type FileRole, type LogFold } from "@assistant-ui/trajectory/convert";
import type { TrajectoryDocument, TrajectoryWithSteps } from "@assistant-ui/trajectory";

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A folder of a session's files the tailer sends beside its log, and which of its files (by name). */
export type Part = { dir: string; keep: (name: string) => boolean };

export interface Kind {
  agent: "claude-code" | "antigravity-cli" | "codex";
  /** A file by its path in the agent's store: the session it is of, and whether it is a log. */
  roleOf(path: string): FileRole | undefined;
  /** A log's fold. `sub`: a Claude Code sub-agent's log. */
  fold(o: { path: string; session: string; persisted: (name: string) => string | undefined; sub?: { id: string; meta?: Record<string, unknown>; parent: string } }): LogFold;
  /** The session's document over its logs' trajectories (its own log's first, its fold `main`). */
  document(trajectories: TrajectoryWithSteps[], session: string, main: LogFold | undefined): TrajectoryDocument;
  /** The folders of the files beside `log` (absolute) the tailer sends. */
  parts(log: string, subagents: boolean): Part[];
}

export const kinds: Record<Kind["agent"], Kind> = {
  "claude-code": {
    agent: "claude-code",
    roleOf: claudeCode.roleOf,
    fold: (o) => claudeCodeFold(o),
    document: (trajectories, session, main) => claudeCodeSessionDocument(trajectories, session, main?.title, main?.cost),
    parts: (log, subagents) => {
      const dir = log.replace(/\.jsonl$/, "");
      return [{ dir: join(dir, "tool-results"), keep: (n) => n.endsWith(".txt") }, ...(subagents ? [{ dir: join(dir, "subagents"), keep: (n: string) => /^agent-.+\.(jsonl|meta\.json)$/.test(n) }] : [])];
    },
  },
  "antigravity-cli": {
    agent: "antigravity-cli",
    roleOf: antigravity.roleOf,
    fold: ({ path, session, persisted }) => antigravityFold({ path, session, persisted }),
    document: (trajectories, session) => antigravitySessionDocument(trajectories, session),
    // .system_generated/logs/transcript_full.jsonl → .system_generated/steps/<n>/output.txt
    parts: (log) => [{ dir: join(dirname(dirname(log)), "steps"), keep: (n) => n === "output.txt" }],
  },
  codex: {
    agent: "codex",
    roleOf: codex.roleOf,
    fold: ({ path, session }) => codexFold({ path, session }),
    document: (trajectories, session) => codexSessionDocument(trajectories, session),
    parts: () => [],
  },
};

/** A session found on this machine: its agent, the store its paths are relative to, and its log. */
export type Found = { kind: Kind; root: string; log: string };

export interface Stores {
  /** ~/.claude/projects. */
  projects: string;
  /** ~/.gemini/antigravity-cli. */
  antigravity: string;
  /** Codex homes: ~/.codex and harness-launcher agents' own. */
  codexHomes: () => string[];
}

/** This machine's stores, from the environment as the agents read it. */
export function defaultStores(env: NodeJS.ProcessEnv = process.env): Stores {
  const home = homedir();
  const agents = resolve(env.XDG_STATE_HOME || join(home, ".local", "state"), "harness-launcher", "agents");
  return {
    projects: resolve(env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "projects"),
    antigravity: join(home, ".gemini", "antigravity-cli"),
    codexHomes: () => [resolve(env.CODEX_HOME || join(home, ".codex")), ...dirs(agents).flatMap((name) => dirs(join(agents, name, "codex")).map((account) => join(agents, name, "codex", account)))],
  };
}

const dirs = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
};

function isMainLog(kind: Kind, root: string, path: string, id: string): boolean {
  const role = kind.roleOf(relative(root, path).split("\\").join("/"));
  if (!role?.log || role.role !== "main" || role.session !== id) return false;
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** A Claude Code session's log by its id, in any project. */
export function sessionLog(projects: string, id: string): string | undefined {
  if (!SESSION_ID.test(id)) return undefined;
  for (const project of dirs(projects)) {
    const path = join(projects, project, `${id}.jsonl`);
    if (isMainLog(kinds["claude-code"], projects, path, id)) return path;
  }
  return undefined;
}

/** A Codex thread's rollout by its id in one Codex home: the newest days first, then the archived. */
function rolloutOf(home: string, id: string): string | undefined {
  const named = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return undefined;
    }
    for (const name of names) {
      if (!name.endsWith(`-${id}.jsonl`)) continue;
      const path = join(dir, name);
      if (isMainLog(kinds.codex, home, path, id)) return path;
    }
  };
  const sessions = join(home, "sessions");
  const desc = (dir: string) => dirs(dir).filter((d) => /^\d+$/.test(d)).sort().reverse();
  for (const y of desc(sessions)) for (const m of desc(join(sessions, y))) for (const d of desc(join(sessions, y, m))) {
    const found = named(join(sessions, y, m, d));
    if (found) return found;
  }
  return named(join(home, "archived_sessions"));
}

/** A session by its id, of whichever agent has it on this machine. */
export function findSession(stores: Stores, id: string): Found | undefined {
  if (!SESSION_ID.test(id)) return undefined;
  const claude = sessionLog(stores.projects, id);
  if (claude) return { kind: kinds["claude-code"], root: stores.projects, log: claude };
  const agy = join(stores.antigravity, "brain", id, ".system_generated", "logs", "transcript_full.jsonl");
  if (isMainLog(kinds["antigravity-cli"], stores.antigravity, agy, id)) {
    return { kind: kinds["antigravity-cli"], root: stores.antigravity, log: agy };
  }
  for (const home of stores.codexHomes()) {
    const rollout = rolloutOf(home, id);
    if (rollout) return { kind: kinds.codex, root: home, log: rollout };
  }
  return undefined;
}

/** The session a log is of, by its file name. */
export const sessionOfLog = (found: Found) => found.kind.roleOf(found.log.slice(found.root.length + 1))?.session ?? basename(found.log, ".jsonl");
