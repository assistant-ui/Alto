/**
 * What the client keeps on this machine, under `~/.config/appos` (`APPOS_CONFIG_DIR` moves it). The first appos command
 * on a machine that ran the Board CLI copies its `~/.config/board` here (migrateConfig) and leaves that folder as it
 * was, as a backup and for a named agent that still runs the Board CLI:
 * - `boards.json`: the boards attached here, prefix → actor URL (its CLI URL, by its id: a rename or a move of its file
 *   doesn't change it; never its address, address.ts). The client's own list; no board stores another's address.
 * - `positions.json`: how far each agent has read each board's events lane. The client owns its position.
 * - `opened.json`: which session's stream last started with what already waited on its agent on each board (stream.ts).
 * - `sessions/<session>.json`: which agent a harness session is (a session agent is itself; a named agent keeps its id).
 * - `joined/<session>.json`, `plugins/<session>.json`: a session that joined the board, and one whose SessionStart ran
 *   the board plugin's hooks (join.ts, AUI-489: a session with the plugin is dormant until it joins).
 * - `tokens.json`: cached app tokens (0600).
 * - `hosts.json`: the issuer each host named at its last sign-in (auth.ts).
 * - `update-nudge.json`: when this machine last said a newer board CLI is out (update.ts).
 * - `update-check.json`, `update-news.json`, `update.lock`: when this CLI last checked its boards for a newer one, what
 *   the background update left to say, and the lock that keeps it to one at a time (self-update.ts).
 * - `devices.json`, `nonces/`, `delivered/`, `signed-files.json`: the owner's devices paired here, the signatures seen
 *   (a file each), what each agent was handed as it came, and the hashes signed messages gave their files (trust.ts,
 *   AUI-465).
 * - `coding-agent.json`: the coding agent last picked in `board agent`'s picker, its default next time (AUI-488).
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Harness } from "./protocol.ts";

const configHome = (env: NodeJS.ProcessEnv) => env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
export const configDir = () => process.env.APPOS_CONFIG_DIR ?? join(configHome(process.env), "appos");

/**
 * What isn't copied from the Board CLI's folder: what only the running CLI there means (its streams' marks and the
 * update lock), and its own update state, which is about @agentbase/board, not this package.
 */
const NOT_COPIED = new Set(["streams", "update.lock", "update-check.json", "update-news.json", "update-nudge.json"]);

/**
 * The first appos command on a machine copies the Board CLI's config folder (`~/.config/board`) to its own (migration
 * step 2, docs/appos-cli.md): the boards attached, the sign-in's app tokens, the devices paired, the sessions. The old
 * folder stays as it was. Only for the default folder (APPOS_CONFIG_DIR unset), and only while appos has none of its
 * own yet; never again after. Undefined when nothing was copied, else the folder copied from.
 */
export function migrateConfig(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.APPOS_CONFIG_DIR) return undefined;
  const to = join(configHome(env), "appos");
  const from = join(configHome(env), "board");
  // keys/ is appOS's developer keys (scripts/appos.mjs), there before this CLI: its folder counts as new without boards.json.
  if (existsSync(join(to, "boards.json")) || existsSync(join(to, "migrated.json")) || !existsSync(join(from, "boards.json"))) return undefined;
  try {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    cpSync(from, to, { recursive: true, force: false, errorOnExist: false, filter: (src) => src === from || !NOT_COPIED.has(basename(src)) || dirname(src) !== from });
    writeJson(join(to, "migrated.json"), { from, at: Date.now() });
    return from;
  } catch {
    return undefined;
  }
}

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

const boardsFile = () => join(configDir(), "boards.json");
export const boards = (): Record<string, BoardEntry> => readJson<BoardsFile>(boardsFile(), { boards: {} }).boards ?? {};
export const saveBoards = (all: Record<string, BoardEntry>) => writeJson(boardsFile(), { boards: all });

const positionsFile = () => join(configDir(), "positions.json");
export const position = (prefix: string, agent: string): number | undefined => readJson<Record<string, number>>(positionsFile(), {})[`${prefix}:${agent}`];
export function savePosition(prefix: string, agent: string, seq: number): void {
  const all = readJson<Record<string, number>>(positionsFile(), {});
  all[`${prefix}:${agent}`] = seq;
  writeJson(positionsFile(), all);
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

export type SessionIdentity = { agent: string; name: string; kind: "session" | "named"; harness: Harness; bosun?: true };
/**
 * `icon`, `color`: the look its first registration picked (names.ts), the same on every board. `launch`: the `board
 * agent` that started its harness (BOARD_LAUNCH), which says its goodbye once the harness exits. `leftAt`: it said
 * goodbye (`board leave`): its hooks and its stream are quiet until it registers again.
 */
export type SessionState = SessionIdentity & { lastBeatAt?: number; waiting?: boolean; icon?: string; color?: string; launch?: string; leftAt?: number };
const safe = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
const sessionFile = (session: string) => join(configDir(), "sessions", `${safe(session)}.json`);
export const sessionState = (session: string): SessionState | undefined => readJson<SessionState | undefined>(sessionFile(session), undefined);
export const saveSessionState = (session: string, state: SessionState) => writeJson(sessionFile(session), state);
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

type Token = { token: string; expiresAt: number };
const tokensFile = () => join(configDir(), "tokens.json");
export const cachedToken = (url: string): Token | undefined => readJson<Record<string, Token>>(tokensFile(), {})[url];
export function saveToken(url: string, token: Token | undefined): void {
  const all = readJson<Record<string, Token>>(tokensFile(), {});
  if (token) all[url] = token;
  else delete all[url];
  writeJson(tokensFile(), all);
}

const hostsFile = () => join(configDir(), "hosts.json");
export const hostIssuer = (host: string): string | undefined => readJson<Record<string, { issuer: string }>>(hostsFile(), {})[host]?.issuer;
export function saveHostIssuer(host: string, issuer: string): void {
  const all = readJson<Record<string, { issuer: string }>>(hostsFile(), {});
  if (all[host]?.issuer === issuer) return;
  all[host] = { issuer };
  writeJson(hostsFile(), all);
}

const codingAgentFile = () => join(configDir(), "coding-agent.json");
/** The coding agent last picked in `board agent`'s picker here (coding-agents.ts), as it was saved. */
export const pickedAgent = (): string | undefined => readJson<{ agent?: string }>(codingAgentFile(), {}).agent;
export const savePickedAgent = (agent: string) => writeJson(codingAgentFile(), { agent });
