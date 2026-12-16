// A copy of assistant-ui/board packages/cli/src/listening.ts at ed16da7b67936e499c3ce9e3f49c1741ffef8bda: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Whether an agent's own `board stream` runs on this machine: each one marks itself here, one file per process under its
 * agent and its session (`streams/<key>/<pid>.json`), renewed at each of its beats and removed when it ends. `board connect`
 * reads them (a stream that runs is kept), and the Codex plugin's Stop hook: it hands a session its news as its turn ends unless a stream of its own
 * (`board codex`'s) already does. In Claude Code the plugin's monitor runs it, or the Monitor `board connect` has the agent start.
 * The plugin's monitor marks itself under `plugin:<session>` too (pluginKey), so `board connect` and the session's start
 * know the plugin's monitor runs (AUI-489: the installed plugin starts it with the `board:connect` skill).
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive } from "./proc.ts";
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
      // The session's plugin monitor renews its claim too, so a claim left by a process that is gone, or by one whose
      // pid another process has now, goes stale.
      if (key.startsWith("plugin:") && claimOf(ownerFile(key))?.pid === pid) writeFileSync(ownerFile(key), claimText(pid, now));
    } catch {
      // A mark is a hint for the hooks; a stream never stops for one.
    }
  }
}

/** This process's stream ended. */
export function unmarkStream(keys: (string | undefined)[], pid = process.pid): void {
  for (const key of keysOf(keys)) {
    rmSync(join(dirOf(key), `${pid}.json`), { force: true });
    // Its claim goes with it, so a resumed session's monitor doesn't meet it.
    if (key.startsWith("plugin:") && claimOf(ownerFile(key))?.pid === pid) rmSync(ownerFile(key), { force: true });
  }
}

const ownerFile = (key: string) => join(dirOf(key), "owner");
const claimText = (pid: number, at: number) => JSON.stringify({ pid, at });
/** A claim's holder and when it last said it holds it (its last mark). */
function claimOf(file: string): { pid: number; at: number; text: string } | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  try {
    const c = JSON.parse(text) as { pid?: unknown; at?: unknown };
    if (typeof c.pid === "number" && typeof c.at === "number") return { pid: c.pid, at: c.at, text };
  } catch {
    // A claim from before it said when: as old as can be.
  }
  return { pid: Number(text), at: 0, text };
}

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
      if (mark && typeof mark.pid === "number" && typeof mark.at === "number" && now - mark.at <= STREAM_MARK_MS && alive(mark.pid)) return true;
      rmSync(join(dirOf(key), file), { force: true });
    }
  }
  return false;
}

/**
 * Whether another monitor took the session's plugin claim from this process: after a sleep longer than STREAM_MARK_MS
 * the claim is stale though this process runs, and a waiting monitor may take it over before this one's next beat. It
 * then stops, so one monitor follows the board. A claim that's gone (none) is not another's.
 */
export function lostPluginClaim(session: string, pid = process.pid): boolean {
  const c = claimOf(ownerFile(pluginKey(session)));
  return !!c && c.pid !== pid;
}

/** The key the plugin's monitor marks its stream under, beside its agent's and its session's. */
export const pluginKey = (session: string) => `plugin:${session}`;

/** Whether the board plugin's monitor runs a stream for this session now. */
export const pluginStreamAlive = (session: string, now = Date.now()): boolean => streamAlive([pluginKey(session)], now);

/**
 * Takes the session's plugin monitor for this process: true when it holds it (it made the claim, or the claim went
 * stale), false while another holds it. The claim is one file made with O_EXCL, so of two monitors that start together
 * only one follows the boards (their marks come later, once each stream runs). Its holder renews it at each mark and
 * removes it as it ends (markStream, unmarkStream); one whose process is gone, or that wasn't renewed for
 * STREAM_MARK_MS (its pid may be another process's now), is stale. A stale claim is taken over in place by the one
 * monitor that holds its lock (`owner.lock`, made with O_EXCL too), which reads it again first; the others wait for
 * their next try.
 */
export function claimPluginStream(session: string, pid = process.pid, now = Date.now()): boolean {
  const dir = dirOf(pluginKey(session));
  const file = join(dir, "owner");
  const held = () => {
    const c = claimOf(file);
    if (!c) return undefined;
    return { mine: c.pid === pid, live: Number.isInteger(c.pid) && c.pid > 0 && alive(c.pid) && now - c.at <= STREAM_MARK_MS };
  };
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, claimText(pid, now), { flag: "wx" });
    return true;
  } catch (error) {
    // Not one this can make (a read-only config): the marks alone guard, as before.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") return true;
  }
  const first = held();
  if (first?.mine) return true;
  if (first?.live) return false;
  const lock = `${file}.lock`;
  try {
    writeFileSync(lock, String(pid), { flag: "wx" });
  } catch {
    // Another monitor takes it over now, or one died doing so: a lock that old goes, for a later try.
    try {
      if (now - statSync(lock).mtimeMs > LOCK_MS) rmSync(lock, { force: true });
    } catch {
      // Gone already.
    }
    return false;
  }
  try {
    const again = held();
    if (again?.mine) return true;
    if (again?.live) return false;
    writeFileSync(file, claimText(pid, now));
    return true;
  } finally {
    rmSync(lock, { force: true });
  }
}

/** How long a takeover's lock may stand before it counts as left by a monitor that died holding it. */
const LOCK_MS = 10_000;
