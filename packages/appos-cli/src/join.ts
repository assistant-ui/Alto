/**
 * appOS CLI (docs/appos-cli.md): every session follows the files attached here, so a session with the appos plugin is
 * never dormant: autoJoin says "appos" for each one, and the rest of this file is the Board CLI's rule, kept for the
 * marks it reads (a session that said goodbye is quiet until it registers again, as before).
 *
 * The Board CLI's rule: a session with the board plugin is dormant until it joins (AUI-489; Simon: "install the plugin but have sessions be
 * dormant unless some sort of activation command runs"). With the plugin on for every session (scripts/install.sh turns
 * it on user-wide), a session does nothing board-related until then: its hooks register nothing, add no start, bind no
 * run and beat for no agent (hooks.ts pluginHook), and its monitor brings no events (the installed plugin's starts only
 * with the `board:connect` skill; an older copy's waits quietly, cli.ts `board stream`).
 *
 * A session joins, and stays joined across its resumes until `board leave`, when:
 * - it runs `board connect`, or its owner types /board:connect (the plugin's skill, which runs `board connect
 *   --monitor` and starts the plugin's monitor): `joined/<session>.json` in the CLI's own config directory, keyed by
 *   the harness's session id;
 * - it registers on a board at all (hooks.ts register: `board codex`, `board agent register`), which marks it the same;
 * - or it joins by itself (autoJoin): started by `board agent` (BOARD_LAUNCH), a named agent by its environment
 *   (BOARD_AGENT, as nom), or started in a folder a standing agent registered (`named.json`);
 * - and a session registered here already (its state, from before this rule) stays as it was.
 *
 * `plugins/<session>.json`: that the board plugin's hooks run in the session (its SessionStart says so, joined or not),
 * the harness, and when the plugin's monitor starts (its monitors.json `when`), as the session loaded it at its start.
 * Claude Code reads a plugin's monitors and skills once, as the session starts, so a later hook reads this, never the
 * plugin's files again: they may be a newer copy by then (AUI-498). `board connect` reads it to say how the session
 * hears the board: the plugin's monitor, started by the skill, instead of a Monitor of its own.
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { configDir, readJson, sessionState, writeJson } from "./config.ts";

/** Named agents by working directory: a new session started there attaches as that agent. */
type NamedFile = Record<string, { id: string; name: string; bosun?: true }>;
const namedFile = () => join(configDir(), "named.json");
export const namedFor = (cwd: string) => readJson<NamedFile>(namedFile(), {})[cwd];
/** BOARD_AGENT in the session's environment: that named agent, wherever the session starts (as registered, if it was). */
export function namedByEnv(env: NodeJS.ProcessEnv = process.env): { id: string; name: string; bosun?: true } | undefined {
  const id = env.BOARD_AGENT;
  if (!id) return undefined;
  return Object.values(readJson<NamedFile>(namedFile(), {})).find((named) => named.id === id) ?? { id, name: id };
}
export function saveNamed(cwd: string, named: { id: string; name: string; bosun?: true } | undefined) {
  const all = readJson<NamedFile>(namedFile(), {});
  if (named) all[cwd] = named;
  else delete all[cwd];
  writeJson(namedFile(), all);
}

const safe = (session: string) => session.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
const joinedFile = (session: string) => join(configDir(), "joined", `${safe(session)}.json`);
const pluginFile = (session: string) => join(configDir(), "plugins", `${safe(session)}.json`);

/**
 * A session the Board CLI (@agentbase/board) runs, which appos leaves alone so no session registers twice or runs two
 * streams: a named agent's (BOARD_AGENT, or a folder a standing agent registered in), which stays on the Board CLI
 * until named agents come to appos (docs/appos-cli.md, section 4), and one the Board CLI's `board agent` started
 * (BOARD_LAUNCH without APPOS_LAUNCH, which `appos agent` sets beside it).
 */
export const boardCliSession = (env: NodeJS.ProcessEnv, cwd: string) => !!env.BOARD_AGENT || (!!env.BOARD_LAUNCH && env.APPOS_LAUNCH !== "1") || !!namedFor(cwd);

/**
 * Why a session joins by itself, with no `board connect`: every session does under appos ("appos"), but a Board CLI
 * session's (boardCliSession). APPOS_DORMANT=1 keeps the Board CLI's own rule, for its tests: `board agent` started
 * it, BOARD_AGENT names it, or its folder's standing agent.
 */
export function autoJoin(env: NodeJS.ProcessEnv, cwd: string): "appos" | "launch" | "agent" | "folder" | undefined {
  if (env.APPOS_DORMANT !== "1") return boardCliSession(env, cwd) ? undefined : "appos";
  if (env.BOARD_LAUNCH) return "launch";
  if (env.BOARD_AGENT) return "agent";
  if (namedFor(cwd)) return "folder";
  return undefined;
}

/** This session joined: `board connect`, the skill, or a registration. Kept across its resumes, until `board leave`. */
export const markJoined = (session: string) => writeJson(joinedFile(session), { at: Date.now() });
export const dropJoined = (session: string) => rmSync(joinedFile(session), { force: true });

/**
 * Whether the session is on the board (undefined: dormant), and why: it joined (`board connect`, the skill, a
 * registration), it joins by itself (autoJoin), or it registered here already and hasn't said goodbye.
 */
export function joinedOf(session: string, env: NodeJS.ProcessEnv, cwd: string): "joined" | "appos" | "launch" | "agent" | "folder" | "registered" | undefined {
  if (env.APPOS_DORMANT !== "1" && boardCliSession(env, cwd)) return undefined;
  try {
    statSync(joinedFile(session));
    return "joined";
  } catch {}
  const auto = autoJoin(env, cwd);
  if (auto) return auto;
  const state = sessionState(session);
  return state && !state.leftAt ? "registered" : undefined;
}

/** The board plugin in a session, as its SessionStart hook found it. `monitor`: when its monitor starts ("always", "on-skill-invoke:<skill>"). */
export type PluginHere = { at: number; harness: string; monitor?: string };
export const savePlugin = (session: string, here: Omit<PluginHere, "at">) => writeJson(pluginFile(session), { at: Date.now(), ...here });
export const pluginOf = (session: string): PluginHere | undefined => readJson<PluginHere | undefined>(pluginFile(session), undefined);
export const dropPlugin = (session: string) => rmSync(pluginFile(session), { force: true });

/** The monitor that brings a session the board's events: `board-events` in the plugin's monitors.json. */
export const MONITOR_NAME = "appos-events";

/**
 * When the plugin at `root` starts its monitor: "always" (at the session's start, as an older copy of the plugin, or
 * `board agent`'s), or "on-skill-invoke:<skill>" (the installed plugin's: the first time that skill runs, when the
 * plugin has that skill). Undefined: no such monitor there (the Codex plugin, a plugin that can't be read, a monitor
 * that waits for a skill the plugin doesn't have and so never starts).
 */
export function pluginMonitor(root: string): string | undefined {
  try {
    const all = JSON.parse(readFileSync(join(root, "monitors", "monitors.json"), "utf8")) as { name?: string; when?: string }[];
    const monitor = all.find((m) => m.name === MONITOR_NAME);
    if (!monitor) return undefined;
    const skill = joinSkill(monitor.when);
    if (skill && !existsSync(join(root, "skills", skill.slice(skill.indexOf(":") + 1), "SKILL.md"))) return undefined;
    return monitor.when ?? "always";
  } catch {
    return undefined;
  }
}

/** The skill that starts the plugin's monitor ("board:connect"), when it starts with one. */
export const joinSkill = (monitor: string | undefined): string | undefined => (monitor?.startsWith("on-skill-invoke:") ? monitor.slice("on-skill-invoke:".length) : undefined);

/** How long a mark outlives a session that never ended (a crash): it goes at a later session's end. */
export const MARKS_KEPT_MS = 30 * 24 * 3600_000;

/** Marks of sessions long gone (a crash skips SessionEnd): removed, so a machine's thousands of sessions leave none behind. */
export function pruneMarks(now = Date.now()): void {
  for (const dir of ["joined", "plugins"]) {
    const at = join(configDir(), dir);
    let files: string[];
    try {
      files = readdirSync(at);
    } catch {
      continue;
    }
    for (const file of files) {
      try {
        if (now - statSync(join(at, file)).mtimeMs > MARKS_KEPT_MS) rmSync(join(at, file), { force: true });
      } catch {}
    }
  }
}
