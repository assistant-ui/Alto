// Local coding-agent session store discovery and session grouping for the tracelake CLI.
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { agentFiles, type AgentFiles } from "@assistant-ui/trajectory/convert";

/** One file of an agent's store, as the importer sees it. */
export interface LocalFile {
  agent: string;
  /** Its path in the agent's store, "/"-separated: what the file and the converters know it by. */
  path: string;
  abs: string;
  size: number;
  mtime: number;
  session: string;
  /** A log: sent only up to its last complete line, and cut into frames at line ends. */
  log: boolean;
  main: boolean;
}

export interface Store {
  agent: string;
  root: string;
}

/** The agents' stores on this machine. */
export function stores(): Store[] {
  const home = homedir();
  return [
    { agent: "claude-code", root: join(process.env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "projects") },
    { agent: "antigravity-cli", root: join(home, ".gemini", "antigravity-cli") },
  ];
}

function walk(dir: string, out: string[], depth = 0): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth < 12) walk(p, out, depth + 1);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** The session files in a store, by its converter. Antigravity keeps more than sessions; only its sessions' folders are walked. */
export function find(store: Store): LocalFile[] {
  const converter: AgentFiles = agentFiles[store.agent]!;
  const top = store.agent === "antigravity-cli" ? ["conversations", "brain"].map((d) => join(store.root, d)) : [store.root];
  const out: LocalFile[] = [];
  for (const abs of top.flatMap((d) => walk(d, []))) {
    const path = relative(store.root, abs).split(sep).join("/");
    const role = converter.roleOf(path);
    if (!role) continue;
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    out.push({ agent: store.agent, path, abs, size: st.size, mtime: st.mtimeMs, session: role.session, log: role.log, main: role.role === "main" });
  }
  return out;
}

/** Sessions newest first (by their files' latest change), each its main file first; only those active since `since`. */
export function sessionsOf(files: LocalFile[], since = 0): LocalFile[][] {
  const by = new Map<string, LocalFile[]>();
  for (const f of files) {
    const k = `${f.agent}\n${f.session}`;
    by.set(k, [...(by.get(k) ?? []), f]);
  }
  const latest = (fs: LocalFile[]) => Math.max(...fs.map((f) => f.mtime));
  return [...by.values()]
    .filter((fs) => latest(fs) >= since)
    .sort((a, b) => latest(b) - latest(a))
    .map((fs) => fs.sort((a, b) => Number(b.main) - Number(a.main) || a.path.localeCompare(b.path)));
}

export const projectOf = (f: LocalFile) => (f.agent === "claude-code" ? f.path.split("/")[0]!.replace(/^-+/, "").split("-").slice(-2).join("-") : "antigravity");
