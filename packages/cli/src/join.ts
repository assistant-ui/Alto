/**
 * Whether a session follows the attached inboxes. With the alto plugin every session does, from its start (autoJoin says
 * "alto"), but one the Board CLI runs (boardCliSession). `joined/<session>.json` in the CLI's own config directory, keyed
 * by the harness's session id, says since when and why: by itself, or by choice (`alto connect`, a registration of its
 * own). A session that said goodbye (`alto leave`) is quiet until it registers again.
 *
 * `plugins/<session>.json`: that the plugin's hooks run in the session (its SessionStart says so), the harness, and when
 * the plugin's monitor starts (its monitors.json `when`), as the session loaded it at its start. Claude Code reads a
 * plugin's monitors and skills once, as the session starts, so a later hook reads this, never the plugin's files again:
 * they may be a newer copy by then (AUI-498). `alto connect` reads it to say how the session hears the inbox.
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { configDir, readJson, writeJson } from "./config.ts";
import { skillOf } from "./connect.ts";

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
/** `alto inbox rename`: every entry of the named agent `id` is called `name` now; with none, one of its own. */
export function renameNamed(id: string, name: string) {
  const all = readJson<NamedFile>(namedFile(), {});
  const mine = Object.keys(all).filter((k) => all[k]!.id === id);
  for (const k of mine) all[k] = { ...all[k]!, name };
  if (!mine.length) all[`agent:${id}`] = { id, name };
  writeJson(namedFile(), all);
}

const safe = (session: string) => session.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
const joinedFile = (session: string) => join(configDir(), "joined", `${safe(session)}.json`);
const pluginFile = (session: string) => join(configDir(), "plugins", `${safe(session)}.json`);

/**
 * A named agent's session that whoever starts it gave to the Alto CLI: ALTO_AGENT names the same agent as BOARD_AGENT.
 * Its hooks register and act for that agent, and it hears every inbox attached here, from its start.
 */
const altosNamed = (env: NodeJS.ProcessEnv) => !!env.BOARD_AGENT && env.ALTO_AGENT === env.BOARD_AGENT;

/**
 * A session the Board CLI runs, which the Alto CLI leaves alone so no session registers twice or runs two streams: a
 * named agent's that wasn't given to this one (altosNamed; BOARD_AGENT or BOARD_JOIN=on, or a folder a standing agent
 * registered in), and one the Board CLI's `board agent` started (BOARD_LAUNCH without ALTO_LAUNCH, which `alto agent`
 * sets beside it, agent.ts).
 */
export const boardCliSession = (env: NodeJS.ProcessEnv, cwd: string) => !altosNamed(env) && (!!env.BOARD_AGENT || env.BOARD_JOIN === "on" || (!!env.BOARD_LAUNCH && env.ALTO_LAUNCH !== "1") || !!namedFor(cwd));

/** Whether a session joins by itself, with no `alto connect`: every one, but a Board CLI session's. */
export const autoJoin = (env: NodeJS.ProcessEnv, cwd: string): "alto" | undefined => (boardCliSession(env, cwd) ? undefined : "alto");

/** Why a session joined: by choice (`alto inbox connect`, the skill, a register command of its own), or autoJoin's reason. */
type JoinedBy = "choice" | NonNullable<ReturnType<typeof autoJoin>>;
type Mark = { at: number; by?: JoinedBy };

/** This session joined, and why. A choice stays until `alto inbox leave`: joining by itself later never replaces it. */
export function markJoined(session: string, by: JoinedBy): void {
  if (by !== "choice" && readJson<Mark | undefined>(joinedFile(session), undefined)?.by === "choice") return;
  writeJson(joinedFile(session), { at: Date.now(), by } satisfies Mark);
}
export const dropJoined = (session: string) => rmSync(joinedFile(session), { force: true });

/**
 * Whether the session is on the inbox, and why: it joined by choice, or by itself (undefined: a Board CLI session's,
 * asked at each hook). `here`: where the session is now; its folder is the one it started in (startedIn).
 */
export function joinedOf(session: string, env: NodeJS.ProcessEnv, here: string): "joined" | "alto" | undefined {
  if (boardCliSession(env, startedIn(session, here))) return undefined;
  return readJson<Mark | undefined>(joinedFile(session), undefined)?.by === "choice" ? "joined" : "alto";
}

/**
 * The inbox plugin in a session, as its SessionStart hook found it. `monitor`: when its monitor starts ("always",
 * "on-skill-invoke:<skill>"). `cwd`: the folder the session started in.
 */
export type PluginHere = { at: number; harness: string; monitor?: string; cwd?: string };
export const savePlugin = (session: string, here: Omit<PluginHere, "at">) => writeJson(pluginFile(session), { at: Date.now(), ...here });
export const pluginOf = (session: string): PluginHere | undefined => readJson<PluginHere | undefined>(pluginFile(session), undefined);
export const dropPlugin = (session: string) => rmSync(pluginFile(session), { force: true });

/**
 * The folder a session is asked about for a standing agent's (autoJoin's "folder"): the one it started in, as its
 * SessionStart noted it, else where it is now (a session the plugin's hooks never started: `alto inbox codex`, `alto inbox
 * antigravity listen`). A cd moves no join (AUI-767): a standing agent's session in a subfolder is still that agent, and
 * one that moves into a standing agent's folder doesn't become it.
 */
export const startedIn = (session: string, here: string): string => pluginOf(session)?.cwd ?? here;

/** The monitor that brings a session the inbox's events, by its names in the plugin's monitors.json: `alto-events`, or `appos-events` in a copy installed before the Alto rename. */
export const monitorNames = (): readonly string[] => ["alto-events", "appos-events"];

/**
 * When the plugin at `root` starts its monitor: "always" (at the session's start, as an older copy of the plugin, or
 * `alto inbox agent`'s), or "on-skill-invoke:<skill>" (the installed plugin's: the first time that skill runs, when the
 * plugin has that skill). Undefined: no such monitor there (the Codex plugin, a plugin that can't be read, a monitor
 * that waits for a skill the plugin doesn't have and so never starts).
 */
export function pluginMonitor(root: string): string | undefined {
  try {
    const all = JSON.parse(readFileSync(join(root, "monitors", "monitors.json"), "utf8")) as { name?: string; when?: string }[];
    const monitor = all.find((m) => m.name !== undefined && monitorNames().includes(m.name));
    if (!monitor) return undefined;
    const skill = skillOf(monitor.when);
    if (skill && !existsSync(join(root, "skills", skill.slice(skill.indexOf(":") + 1), "SKILL.md"))) return undefined;
    return monitor.when ?? "always";
  } catch {
    return undefined;
  }
}


/** How long a mark outlives a session that never ended (a crash): it goes at a later session's end. */
export const MARKS_KEPT_MS = 30 * 24 * 3600_000;

/**
 * Marks of sessions long gone (a crash skips SessionEnd): removed, so a machine's thousands of sessions leave none behind.
 * The same for a lane's position and a session's state unwritten that long (config.ts).
 */
export function pruneMarks(now = Date.now()): void {
  for (const dir of ["joined", "plugins", "positions", "sessions"]) {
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
