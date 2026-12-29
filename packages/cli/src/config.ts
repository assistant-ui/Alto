// A copy of assistant-ui/board packages/cli/src/config.ts at 5e205fcfc914e44528c2152ccb21d0399c287ca5: change it there, then pnpm -C packages/cli sync:board.
/**
 * What the client keeps on this machine, under `~/.config/board` (`BOARD_CONFIG_DIR` moves it); the Alto CLI's under
 * `~/.config/alto` (`ALTO_CONFIG_DIR`, edition.ts; `~/.config/appos` before the Alto rename), which its first command
 * copies from `~/.config/board`:
 * - `boards.json`: the boards attached here, prefix → actor URL (its CLI URL, by its id: a rename or a move of its file
 *   doesn't change it; never its address, address.ts). The client's own list; no board stores another's address.
 * - `positions/`: how far each agent has read each board's events lane, a file each. The client owns its position.
 * - `opened.json`: which session's stream last started with what already waited on its agent on each board (stream.ts).
 * - `sessions/<session>.json`: which agent a harness session is (a session agent is itself; a named agent keeps its id).
 * - `joined/<session>.json`, `plugins/<session>.json`: a session that joined the board, and one whose SessionStart ran
 *   the board plugin's hooks (join.ts, AUI-489: a session with the plugin is dormant until it joins).
 * - `tokens.json`: cached app tokens (0600, auth.ts).
 * - `hosts.json`: the issuer each host named at its last sign-in (auth.ts).
 * - `update-nudge.json`: when this machine last said a newer board CLI is out, and that the CLI moved to Alto (update.ts).
 * - `update-check.json`, `update-news.json`, `update.lock`: when this CLI last checked its boards for a newer one, what
 *   the background update left to say, and the lock that keeps it to one at a time (self-update.ts).
 * - `devices.json`, `nonces/`, `delivered/`, `signed-files.json`: the devices paired here before AUI-738 (only whether
 *   the check is on: the keys are harness-launcher's), the signatures seen (a file each), what each agent was handed as it
 *   came, and the hashes signed messages gave their files (trust.ts, AUI-465).
 * - `coding-agent.json`: the coding agent last picked in `board agent`'s picker, its default next time (AUI-488).
 * - `cwd-sessions.json` (below), `inbox.json` (inbox.ts), `named.json` (join.ts), `posted/` (trust.ts), `streams/`
 *   (listening.ts) and `replay/` (replay.ts): each described where it is read.
 * The Alto CLI keeps its own beside these: `files.json`, `files/` and `setup.json` (its surface.ts, setup.ts).
 * A key missing from one of these files was removed, never just not yet written: a token or grant dropped at sign-out
 * or refusal, an opened mark forgotten. So a file is never merged with an older copy of itself (Alto's setup.ts).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { alto } from "./edition.ts";
import type { HookFields } from "./hooks.ts";
import type { Harness } from "./protocol.ts";

export const configDir = () => {
  const given = alto() ? process.env.ALTO_CONFIG_DIR : process.env.BOARD_CONFIG_DIR;
  if (given) return given;
  const home = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  if (!alto()) return join(home, "board");
  // The Alto CLI's folder was ~/.config/appos before the Alto rename: kept while it is there and ~/.config/alto isn't
  // (the Alto CLI's first command moves it, leaving a link at the old path).
  return existsSync(join(home, "alto")) || !existsSync(join(home, "appos")) ? join(home, "alto") : join(home, "appos");
};

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

/** Written to a sibling and renamed, so a reader never sees half a file. */
export function writeJson(file: string, value: unknown, mode = 0o600): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode });
  chmodSync(temporary, mode);
  renameSync(temporary, file);
}

export type BoardEntry = {
  /** The actor's base URL; the board's routes are under `<url>/api/board/`. */
  url: string;
  name: string;
  /** A local development board: the member id to act as. Only for loopback URLs. */
  dev?: string;
};
type BoardsFile = { boards: Record<string, BoardEntry> };

const safe = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);

const boardsFile = () => join(configDir(), "boards.json");
export const boards = (): Record<string, BoardEntry> => readJson<BoardsFile>(boardsFile(), { boards: {} }).boards ?? {};
export const saveBoards = (all: Record<string, BoardEntry>) => writeJson(boardsFile(), { boards: all });

/**
 * `positions/<board>:<agent>.json`: one small file per board and agent, so the streams of several sessions (each its own
 * process) never write back each other's older value, and a session long gone is pruned with its marks (join.ts).
 * A `positions.json` from before is split into them once.
 */
const positionsDir = () => join(configDir(), "positions");
const positionFile = (prefix: string, agent: string) => join(positionsDir(), `${safe(`${prefix}:${agent}`)}.json`);
function splitPositions(): void {
  const old = join(configDir(), "positions.json");
  if (!existsSync(old)) return;
  for (const [key, seq] of Object.entries(readJson<Record<string, number>>(old, {}))) {
    const file = join(positionsDir(), `${safe(key)}.json`);
    if (typeof seq === "number" && !existsSync(file)) writeJson(file, seq);
  }
  rmSync(old, { force: true });
}
export function position(prefix: string, agent: string): number | undefined {
  splitPositions();
  const seq = readJson<unknown>(positionFile(prefix, agent), undefined);
  return typeof seq === "number" ? seq : undefined;
}
export function savePosition(prefix: string, agent: string, seq: number): void {
  splitPositions();
  writeJson(positionFile(prefix, agent), seq);
}

/**
 * A prefix detached: where each agent read its lane to, and which sessions started with what waited there, are forgotten,
 * so a board attached later under the same prefix starts at its own head, never at the old board's seq.
 */
export function forgetPositions(prefix: string): void {
  splitPositions();
  const start = safe(`${prefix}:`);
  for (const file of existsSync(positionsDir()) ? readdirSync(positionsDir()) : []) if (file.startsWith(start)) rmSync(join(positionsDir(), file), { force: true });
  const opened = readJson<Record<string, string[]>>(openedFile(), {});
  const kept = Object.fromEntries(Object.entries(opened).filter(([key]) => !key.startsWith(`${prefix}:`)));
  if (Object.keys(kept).length !== Object.keys(opened).length) writeJson(openedFile(), kept);
}

/** `opened.json`: per board and agent, the latest harness sessions whose stream started with what waited on it (stream.ts `open`). */
const openedFile = () => join(configDir(), "opened.json");
const OPENED_KEPT = 20;
export const openedIn = (prefix: string, agent: string, session: string): boolean => (readJson<Record<string, string[]>>(openedFile(), {})[`${prefix}:${agent}`] ?? []).includes(session);
export function saveOpenedIn(prefix: string, agent: string, session: string): void {
  const all = readJson<Record<string, string[]>>(openedFile(), {});
  const key = `${prefix}:${agent}`;
  all[key] = [...(Array.isArray(all[key]) ? all[key] : []).filter((s) => s !== session), session].slice(-OPENED_KEPT);
  writeJson(openedFile(), all);
}

type SessionIdentity = { agent: string; name: string; kind: "session" | "named"; harness: Harness; bosun?: true };
/**
 * `icon`, `color`: the look its first registration picked (names.ts), the same on every board. `launch`: the `board
 * agent` that started its harness (BOARD_LAUNCH), which says its goodbye once the harness exits. `leftAt`: it said
 * goodbye (`board leave`): its hooks and its stream are quiet until it registers again.
 */
export type SessionState = SessionIdentity & { lastBeatAt?: number; waiting?: boolean; icon?: string; color?: string; launch?: string; leftAt?: number } & HookFields;
const sessionFile = (session: string) => join(configDir(), "sessions", `${safe(session)}.json`);
export const sessionState = (session: string): SessionState | undefined => readJson<SessionState | undefined>(sessionFile(session), undefined);

/**
 * Changes a session's state as it is on disk now, under its lock: the hooks of one session run at once (parallel tool
 * calls, sub-agents starting side by side), and a read, change, write without one loses the other's write. `change`
 * answers the new state (undefined: leave it as it is) and must not wait on anything. Answers the state as written.
 */
export function updateSessionState(session: string, change: (now: SessionState | undefined) => SessionState | undefined): SessionState | undefined {
  const file = sessionFile(session);
  return withLock(file, () => {
    const next = change(sessionState(session));
    if (next) writeJson(file, next);
    return next ?? sessionState(session);
  });
}

/** How long a lock may be held before it counts as left by a process that died holding it. */
const LOCK_STALE_MS = 5_000;
/** How long to wait for a lock before going on without it: a hook never hangs its session on one. */
const LOCK_WAIT_MS = 2_000;
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Runs `fn` holding `<file>.lock` (a folder: making one is atomic), one process at a time. */
function withLock<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const until = Date.now() + LOCK_WAIT_MS;
  let held = false;
  while (!held && Date.now() < until) {
    try {
      mkdirSync(lock);
      held = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") break;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      } catch {}
      if (!held) pause(5);
    }
  }
  try {
    return fn();
  } finally {
    if (held) rmSync(lock, { recursive: true, force: true });
  }
}
export const dropSessionState = (session: string) => rmSync(sessionFile(session), { force: true });

/**
 * The newest harness session started in each working directory (its SessionStart): an MCP server the harness starts
 * there without the session in its environment (Codex) reads as that session's agent (#181).
 */
const cwdSessionsFile = () => join(configDir(), "cwd-sessions.json");
export const cwdSession = (cwd: string): string | undefined => readJson<Record<string, { session: string; at: number }>>(cwdSessionsFile(), {})[cwd]?.session;
export function saveCwdSession(cwd: string, session: string | undefined, only?: string): void {
  const all = readJson<Record<string, { session: string; at: number }>>(cwdSessionsFile(), {});
  if (session) all[cwd] = { session, at: Date.now() };
  else if (!only || all[cwd]?.session === only) delete all[cwd];
  else return;
  writeJson(cwdSessionsFile(), all);
}

const codingAgentFile = () => join(configDir(), "coding-agent.json");
/** The coding agent last picked in `board agent`'s picker here (coding-agents.ts), as it was saved. */
export const pickedAgent = (): string | undefined => readJson<{ agent?: string }>(codingAgentFile(), {}).agent;
export const savePickedAgent = (agent: string) => writeJson(codingAgentFile(), { agent });
