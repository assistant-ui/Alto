/**
 * Whether a session follows the attached inboxes. With the alto plugin every session does, from its start (autoJoin says
 * "alto"), but one it leaves alone (leftAlone). `joined/<session>.json` in the CLI's own config directory, keyed
 * by the harness's session id, says since when and why: by itself, or by choice (`alto connect`, a registration of its
 * own). A session that said goodbye (`alto leave`) is quiet until it registers again.
 *
 * `plugins/<session>.json`: that the plugin's hooks run in the session (its SessionStart says so), the harness, and
 * whether the plugin has a monitor, as the session loaded it at its start. Claude Code reads a plugin's monitors once, as
 * the session starts, so a later hook reads this, never the plugin's files again:
 * they may be a newer copy by then (AUI-498). `alto connect` reads it to say how the session hears the inbox.
 */
import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { configDir, keepJson, readJson, writeJson } from "./config.ts";

type Named = { id: string; name: string; bosun?: true };
const namedFile = () => join(configDir(), "named.json");
/**
 * The named agents registered here, each under `agent:<id>`: the name its sessions keep. Which session is one of them is
 * said by its environment (namedByEnv) or by itself (markedAs), never by its folder. Entries used to be kept by folder;
 * those are kept by the agent's id from the first read on.
 */
function namedAgents(): Record<string, Named> {
  const all = readJson<Record<string, Named>>(namedFile(), {});
  if (Object.keys(all).every((key) => key.startsWith("agent:"))) return all;
  const byId: Record<string, Named> = {};
  for (const named of Object.values(all)) byId[`agent:${named.id}`] = { ...byId[`agent:${named.id}`], ...named };
  keepJson(namedFile(), byId);
  return byId;
}
/** BOARD_AGENT in the session's environment: that named agent, wherever the session starts (as registered, if it was). */
export function namedByEnv(env: NodeJS.ProcessEnv = process.env): Named | undefined {
  return env.BOARD_AGENT ? namedOf(env.BOARD_AGENT) : undefined;
}
const namedOf = (id: string): Named => namedAgents()[`agent:${id}`] ?? { id, name: id };
/** The name a named agent has here already. */
export const registeredName = (id: string): string | undefined => namedAgents()[`agent:${id}`]?.name;
/** `alto inbox agent register --named <id>`: the agent as registered. */
export const saveNamed = (named: Named) => writeJson(namedFile(), { ...namedAgents(), [`agent:${named.id}`]: named });
/** `alto inbox rename`: the named agent `id` is called `name` now. */
export const renameNamed = (id: string, name: string) => saveNamed({ ...namedAgents()[`agent:${id}`], id, name });

const safe = (session: string) => session.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
const joinedFile = (session: string) => join(configDir(), "joined", `${safe(session)}.json`);
const pluginFile = (session: string) => join(configDir(), "plugins", `${safe(session)}.json`);

/**
 * A named agent's session that whoever starts it gave to the Alto CLI: ALTO_AGENT names the same agent as BOARD_AGENT.
 * Its hooks register and act for that agent, and it hears every inbox attached here, from its start.
 */
const altosNamed = (env: NodeJS.ProcessEnv) => !!env.BOARD_AGENT && env.ALTO_AGENT === env.BOARD_AGENT;

/**
 * A named agent's session that wasn't given to this CLI (altosNamed): one of an agent's own helpers, which acts under its
 * name (BOARD_AGENT) and must not take its events. It is left alone, so the agent doesn't hear through its helpers'
 * streams too.
 */
export const leftAlone = (env: NodeJS.ProcessEnv) => !altosNamed(env) && !!env.BOARD_AGENT;

/** Whether a session joins by itself, with no `alto connect`: every one, but one left alone. */
export const autoJoin = (env: NodeJS.ProcessEnv): "alto" | undefined => (leftAlone(env) ? undefined : "alto");

/** Why a session joined: by choice (`alto inbox connect`, the skill, a register command of its own), or autoJoin's reason. */
type JoinedBy = "choice" | NonNullable<ReturnType<typeof autoJoin>>;
/** `as`: the named agent it registered as by hand (`alto inbox agent register --named <id>`), which it is again when it is resumed. */
type Mark = { at: number; by?: JoinedBy; as?: string };
const markOf = (session: string) => readJson<Mark | undefined>(joinedFile(session), undefined);

/** This session joined, and why. A choice stays until `alto inbox leave`, or MARKS_KEPT_MS after its last start: joining by itself later never replaces it. */
export function markJoined(session: string, by: JoinedBy, named?: string): void {
  const was = markOf(session);
  const as = named ?? was?.as;
  writeJson(joinedFile(session), { at: Date.now(), by: was?.by === "choice" ? "choice" : by, ...(as && { as }) } satisfies Mark);
}
/** The named agent a session registered as by hand, before it ended and was resumed. */
export function markedAs(session: string): Named | undefined {
  const as = markOf(session)?.as;
  return as ? namedOf(as) : undefined;
}
export const dropJoined = (session: string) => rmSync(joinedFile(session), { force: true });

/**
 * Whether the session is on the inbox, and why: it joined by choice, or by itself (undefined: it is left alone,
 * asked at each hook).
 */
export function joinedOf(session: string, env: NodeJS.ProcessEnv): "joined" | "alto" | undefined {
  if (leftAlone(env)) return undefined;
  return markOf(session)?.by === "choice" ? "joined" : "alto";
}

/**
 * The inbox plugin in a session, as its SessionStart hook found it. `monitor`: it has one, which starts with the session.
 */
export type PluginHere = { at: number; harness: string; monitor?: true };
export const savePlugin = (session: string, here: Omit<PluginHere, "at">) => writeJson(pluginFile(session), { at: Date.now(), ...here });
export const pluginOf = (session: string): PluginHere | undefined => readJson<PluginHere | undefined>(pluginFile(session), undefined);
export const dropPlugin = (session: string) => rmSync(pluginFile(session), { force: true });

/** The monitor that brings a session the inbox's events, by its names in the plugin's monitors.json: `alto-events`, or `appos-events` in a copy installed before the Alto rename. */
export const monitorNames = (): readonly string[] => ["alto-events", "appos-events"];

/** Whether the plugin at `root` has a monitor for the inbox's events (the Codex plugin has none). */
export function pluginMonitor(root: string): boolean {
  try {
    const all = JSON.parse(readFileSync(join(root, "monitors", "monitors.json"), "utf8")) as { name?: string }[];
    return all.some((m) => m.name !== undefined && monitorNames().includes(m.name));
  } catch {
    return false;
  }
}

/** How long a mark outlives its session's last start: it goes at a later session's end. A session registered with --named is that agent no longer then (markedAs). */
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
