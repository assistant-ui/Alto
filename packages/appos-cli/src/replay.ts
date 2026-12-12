// A copy of assistant-ui/board packages/cli/src/replay.ts at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Restarts and catch-up (appOS docs/appos-cli.md, "Restarts and catch-up"; the appOS CLI only, edition.ts). A restart is a session's stream starting again
 * after it stopped (a resumed session, the CLI or Claude Code crashing, the machine sleeping), and every restart
 * replays, after a goodbye too:
 *   - The replay: the lines the old stream printed in its last REPLAY_MS, at most REPLAY_MAX, each under 500
 *     characters (stream.ts keeps them so), are printed first, each marked `[replay]`, under one line that opens the
 *     block. The stream keeps them, timed, in `replay/<session>.json` in the config folder, and notes every ALIVE_MS
 *     that it is alive, so the next one knows when it stopped.
 *   - The missed events: what came while it was down (after its position), up to MISSED_MAX, each marked missed.
 *   - Back pressure: past MISSED_MAX they aren't printed. A recap file (recapPath) has how long the stream was down,
 *     what still waits, then each missed event as its stream line, by board, oldest first, up to RECAP_MAX (past that,
 *     a count per board), and one line says where it is. The position moves to the newest event once it is written.
 *     Recaps go after RECAPS_KEPT_MS.
 * Nothing here closes what waits: that is the agent inbox's (agent-inbox.ts).
 */
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { configDir, readJson, writeJson } from "./config.ts";

export const REPLAY_MS = 30_000;
export const REPLAY_MAX = 10;
export const ALIVE_MS = 10_000;
export const MISSED_MAX = 20;
export const RECAP_MAX = 2000;
export const RECAPS_KEPT_MS = 7 * 24 * 3600_000;
/** Logs of sessions long gone go too. */
const LOGS_KEPT_MS = 7 * 24 * 3600_000;

type Log = { alive: number; lines: { at: number; line: string }[] };
const safe = (session: string) => session.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
const logDir = () => join(configDir(), "replay");
const logFile = (session: string) => join(logDir(), `${safe(session)}.json`);

/** `14:02`, this machine's time. */
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** A time span as the recap's line says it: `3 h 10 min`, `12 min`, `40 s`. */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

export type Restart = {
  /** When the old stream stopped: its last sign of life. */
  stoppedAt: number;
  /** The block to print first: its opening line, then each line marked. Empty when it printed nothing in its last REPLAY_MS. */
  block: string[];
};

/**
 * The stream starting in `session`: a restart (a stream ran in this session before) or undefined, and from now on this
 * one's log, empty.
 */
export function startLog(session: string, now = Date.now()): Restart | undefined {
  const old = readJson<Log | undefined>(logFile(session), undefined);
  pruneLogs(now);
  writeJson(logFile(session), { alive: now, lines: [] } satisfies Log);
  if (!old || typeof old.alive !== "number") return undefined;
  const lines = Array.isArray(old.lines) ? old.lines.filter((l) => typeof l?.at === "number" && typeof l.line === "string") : [];
  const stoppedAt = Math.max(old.alive, ...lines.map((l) => l.at));
  const last = lines.filter((l) => l.at >= stoppedAt - REPLAY_MS).slice(-REPLAY_MAX);
  if (!last.length) return { stoppedAt, block: [] };
  const opening = `Replay: the last ${last.length === 1 ? "event" : `${last.length} events`} before your stream stopped at ${clock(stoppedAt)}. They were delivered already; act on one only if you haven't.`;
  return { stoppedAt, block: [opening, ...last.map((l) => `[replay] ${l.line}`)] };
}

/** A line this stream printed, kept timed: those of the last REPLAY_MS, at most REPLAY_MAX. */
export function logLine(session: string, line: string, now = Date.now()): void {
  try {
    const log = readJson<Log>(logFile(session), { alive: now, lines: [] });
    const lines = [...(Array.isArray(log.lines) ? log.lines : []), { at: now, line }].filter((l) => l.at >= now - REPLAY_MS).slice(-REPLAY_MAX);
    writeJson(logFile(session), { alive: now, lines } satisfies Log);
  } catch {}
}

/** This stream is alive (every ALIVE_MS): the next one knows when it stopped. */
export function alive(session: string, now = Date.now()): void {
  try {
    const log = readJson<Log>(logFile(session), { alive: now, lines: [] });
    writeJson(logFile(session), { ...log, alive: now } satisfies Log);
  } catch {}
}

const pruneIn = (dir: string, keptMs: number, now: number) => {
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return;
  }
  for (const f of files) {
    try {
      if (now - statSync(join(dir, f)).mtimeMs > keptMs) rmSync(join(dir, f), { force: true });
    } catch {}
  }
};
const pruneLogs = (now: number) => pruneIn(logDir(), LOGS_KEPT_MS, now);

/** Where recaps go: `~/.cache/appos/recaps` (XDG_CACHE_HOME moves it). */
export const recapDir = (env: NodeJS.ProcessEnv = process.env) => join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "appos", "recaps");

/** A recap's one line, in place of the events it holds. */
export const recapLine = (downMs: number, count: number, path: string) =>
  `Your stream was down ${span(downMs)} and ${count} events came in. What you missed: ${path}. Read it, then run "appos inbox" to check you're caught up.`;

/**
 * Writes the recap: how long the stream was down, what still waits, then each missed event's stream line by board,
 * oldest first, at most RECAP_MAX in all (past that, a count per board). Its path.
 */
export function writeRecap(session: string, recap: { downMs: number; waiting: string[]; missed: { board: string; line: string }[] }, now = Date.now()): string {
  const dir = recapDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  pruneIn(dir, RECAPS_KEPT_MS, now);
  const path = join(dir, `${safe(session)}-${new Date(now).toISOString().replace(/[:.]/g, "-")}.md`);
  const boards = [...new Set(recap.missed.map((m) => m.board))];
  const shown = recap.missed.slice(0, RECAP_MAX);
  const out = [
    `# What you missed`,
    "",
    `Your stream was down ${span(recap.downMs)}, until ${new Date(now).toLocaleString("en-GB")}, and ${recap.missed.length} events came in.`,
    "",
    `## What still waits on you`,
    "",
    ...(recap.waiting.length ? recap.waiting : ["Nothing (appos inbox says what waits now)."]),
    "",
    ...boards.flatMap((board) => {
      const lines = shown.filter((m) => m.board === board).map((m) => m.line);
      const all = recap.missed.filter((m) => m.board === board).length;
      return [`## ${board}, oldest first`, "", ...lines, ...(all > lines.length ? [`… and ${all - lines.length} more on ${board}.`] : []), ""];
    }),
  ];
  writeFileSync(path, `${out.join("\n")}\n`, { mode: 0o600 });
  return path;
}
