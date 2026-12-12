// A copy of assistant-ui/board packages/cli/src/listening.ts at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Whether an agent's own `board stream` runs on this machine: each one marks itself here, one file per process under its
 * agent and its session (`streams/<key>/<pid>.json`), renewed at each of its beats and removed when it ends. `board connect`
 * reads them (a stream that runs is kept), and the Codex plugin's Stop hook: it hands a session its news as its turn ends unless a stream of its own
 * (`board codex`'s) already does. In Claude Code the plugin's monitor runs it, or the Monitor `board connect` has the agent start.
 * The plugin's monitor marks itself under `plugin:<session>` too (pluginKey), so `board connect` and the session's start
 * know the plugin's monitor runs (AUI-489: the installed plugin starts it with the `board:connect` skill).
 */
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { configDir, readJson, writeJson } from "./config.ts";

/** A mark this old is a stream that stopped beating (three of its minute's beats missed): not alive. */
export const STREAM_MARK_MS = 3 * 60_000;

const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
const dirOf = (key: string) => join(configDir(), "streams", safe(key));
const keysOf = (keys: (string | undefined)[]) => [...new Set(keys.filter((k): k is string => !!k))];

/** This process's stream is alive now, under each of `keys` (its agent, its session). */
export function markStream(keys: (string | undefined)[], pid = process.pid, now = Date.now()): void {
  for (const key of keysOf(keys)) {
    try {
      writeJson(join(dirOf(key), `${pid}.json`), { pid, at: now });
    } catch {
      // A mark is a hint for the hooks; a stream never stops for one.
    }
  }
}

/** This process's stream ended. */
export function unmarkStream(keys: (string | undefined)[], pid = process.pid): void {
  for (const key of keysOf(keys)) rmSync(join(dirOf(key), `${pid}.json`), { force: true });
}

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Whether a stream marked under any of `keys` is alive: its process runs and its mark is fresh. Stale marks go. */
export function streamAlive(keys: (string | undefined)[], now = Date.now()): boolean {
  for (const key of keysOf(keys)) {
    let files: string[];
    try {
      files = readdirSync(dirOf(key)).filter((f) => f.endsWith(".json"));
    } catch {
      continue;
    }
    for (const file of files) {
      const mark = readJson<{ pid?: number; at?: number } | undefined>(join(dirOf(key), file), undefined);
      if (mark && typeof mark.pid === "number" && typeof mark.at === "number" && now - mark.at <= STREAM_MARK_MS && running(mark.pid)) return true;
      rmSync(join(dirOf(key), file), { force: true });
    }
  }
  return false;
}

/** The key the plugin's monitor marks its stream under, beside its agent's and its session's. */
export const pluginKey = (session: string) => `plugin:${session}`;

/** Whether the board plugin's monitor runs a stream for this session now. */
export const pluginStreamAlive = (session: string, now = Date.now()): boolean => streamAlive([pluginKey(session)], now);
