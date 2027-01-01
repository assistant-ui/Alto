/**
 * Antigravity (Google's agent IDE and its CLI, `agy`) on the inbox (AUI-668). Checked against Antigravity CLI 1.5.24
 * with a stand-in model (docs/antigravity-integration.md). Three pieces, as for Codex:
 *
 * - The inbox plugin for Antigravity (`antigravity-plugin/`, installed by `alto setup --antigravity` with `agy plugin
 *   install`): its hooks run `alto inbox hook <Event> --harness antigravity`, which this file turns into the plugin's own
 *   hooks (hooks.ts) and back. SessionStart registers a joined conversation and gives it the inbox's start;
 *   PreInvocation at a turn's first model call is UserPromptSubmit ("Card: KEY", an inbox attached later, a beat);
 *   PostToolUse beats; Stop says idle and hands the conversation its news while no listener runs. Antigravity has no
 *   hook for a session's end, for sub-agents or for a permission prompt: none of those reach the inbox from the plugin.
 * - `alto inbox antigravity listen` (antigravity-wake.ts): run by the agent itself as a background command, it follows the
 *   agent's inbox events and puts each into the conversation with Antigravity's `agentapi send-message`, which wakes it
 *   when idle and reaches a running turn. Only a command the conversation runs can do that: agentapi needs the
 *   language server's address and token, which Antigravity gives a run_command and no other process (not its hooks).
 * - `alto inbox antigravity` (and `alto inbox agent --antigravity`): agy in this terminal, or `--headless`, told to start the
 *   listener first.
 *
 * The agent registers with harness "antigravity".
 */
import { cmd } from "./edition.ts";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { executable, onPath, run } from "./proc.ts";
import { CLI_DIR } from "./update.ts";
import type { HookInput, HookResult } from "./hooks.ts";

export class AntigravityError extends Error {}

/** The plugin's folder in this CLI's package (beside `plugin/`, Claude Code's and Codex's). */
export const ANTIGRAVITY_PLUGIN_DIR = join(CLI_DIR, "antigravity-plugin");
const ANTIGRAVITY_PLUGIN = "board";
/** Antigravity's own installer: a script piped to a shell, which `alto inbox agent` never runs for the person. */
export const AGY_INSTALL = "curl -fsSL https://antigravity.google/cli/install.sh | bash";

/** The Antigravity CLI: BOARD_ANTIGRAVITY, else `agy` on the PATH, else where its installer puts it (~/.local/bin/agy). */
export function locateAgy(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.BOARD_ANTIGRAVITY) return env.BOARD_ANTIGRAVITY;
  const found = onPath("agy", env);
  if (found) return found;
  const installed = join(env.HOME || homedir(), ".local", "bin", "agy");
  return executable(installed) ? installed : undefined;
}

export function findAgy(env: NodeJS.ProcessEnv = process.env): string {
  const bin = locateAgy(env);
  if (!bin) throw new AntigravityError(`The Antigravity CLI isn't installed here: no agy on your PATH. Install it (${AGY_INSTALL}), then run this again. One somewhere else: BOARD_ANTIGRAVITY=<path>.`);
  if (!executable(bin)) throw new AntigravityError(`BOARD_ANTIGRAVITY is ${bin}, which isn't a program.`);
  return bin;
}

/** Antigravity's hook input (camelCase), as much of it as the inbox reads. */
export type AgyHookInput = {
  conversationId?: string;
  cwd?: string;
  workspacePaths?: string[];
  lastUserInput?: string;
  invocationNum?: number;
  executionNum?: number;
  continuationActive?: boolean;
  toolCall?: { id?: string; name?: string };
};

/**
 * The board hook an Antigravity hook is, with its input: undefined for one the inbox doesn't use. PreInvocation is a
 * new turn's only at its first model call (invocationNum 0; a wake by agentapi starts one too, with the same last
 * prompt, which binds nothing new). A Stop after the inbox held the turn open is a continuation: Antigravity 1.5.24
 * says so in executionNum (its continuationActive stayed false), and the inbox hands it nothing more.
 */
export function boardHookOf(event: string, raw: AgyHookInput, env: NodeJS.ProcessEnv = process.env): { event: string; input: HookInput } | undefined {
  // A conversation with no workspace (agy's terminal UI in a folder it doesn't trust yet) says no folder: the one
  // `alto inbox antigravity` started agy in, else the home folder (the hook itself runs in the plugin's folder).
  const cwd = raw.cwd || raw.workspacePaths?.[0] || env.BOARD_CWD || env.HOME || homedir();
  const base: HookInput = { ...(raw.conversationId && { session_id: raw.conversationId }), ...(cwd && { cwd }) };
  switch (event) {
    case "SessionStart":
      return { event, input: { ...base, source: "startup" } };
    case "PreInvocation":
      return raw.invocationNum === 0 ? { event: "UserPromptSubmit", input: { ...base, ...(raw.lastUserInput !== undefined && { prompt: raw.lastUserInput }) } } : undefined;
    case "PostToolUse":
      return { event, input: { ...base, ...(raw.toolCall?.name && { tool_name: raw.toolCall.name }), ...(raw.toolCall?.id && { tool_use_id: raw.toolCall.id }) } };
    case "Stop":
      return { event, input: { ...base, stop_hook_active: raw.continuationActive === true || (raw.executionNum ?? 0) > 0 } };
    default:
      return undefined;
  }
}

const inject = (text: string) => JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] });

/**
 * What Antigravity reads from the inbox's answer, as JSON (it reads every hook's stdout as JSON): a start or a late
 * registration's start as a system message; a Stop's block as `continue` with the news as its reason; else `{}`.
 */
export function antigravityOutput(event: string, result: HookResult): string {
  const said = result.stdout?.trim();
  if (!said) return "{}";
  if (event === "SessionStart") return inject(said);
  try {
    const parsed = JSON.parse(said) as { decision?: string; reason?: string; hookSpecificOutput?: { additionalContext?: string } };
    if (event === "Stop" && parsed.decision === "block" && parsed.reason) return JSON.stringify({ decision: "continue", reason: parsed.reason });
    if (event === "UserPromptSubmit" && parsed.hookSpecificOutput?.additionalContext) return inject(parsed.hookSpecificOutput.additionalContext);
  } catch {}
  return "{}";
}

/** The listener the agent starts: the command, as its start and `alto inbox connect` say it. */
export const LISTEN_COMMAND = `${cmd("antigravity")} listen`;

/**
 * How an Antigravity conversation hears the inbox (the start's last part, in place of the inbox's line on how events
 * arrive): the listener, once it runs (`listening`), else how to start it.
 */
export function antigravityHearing(listening: boolean, head = "## Hearing the inbox (from the inbox CLI on this machine)"): string {
  if (listening) return [head, "", `This conversation hears the inbox already: \`${LISTEN_COMMAND}\` runs and puts the inbox's events into it as messages. Don't start it again, and don't start \`${cmd("stream")}\`.`].join("\n");
  return [
    head,
    "",
    `Start the inbox's listener now, before anything else: run \`${LISTEN_COMMAND}\` with your run_command tool as a daemon (IsDaemon: true, no NotificationTimeoutSeconds). It runs for the whole conversation and puts the inbox's events into it as messages: they wake you when you are idle and reach you mid-turn. Run it once; if it says one runs already, that one is yours. Don't start \`${cmd("stream")}\`.`,
    "Each message it sends is a list of inbox events. Act on each one: its `next` is the command to run. Until it runs, the inbox's news reaches you as each of your turns ends.",
    "Reply and act with the inbox commands, as the guide says.",
  ].join("\n");
}

/** The first prompt `alto inbox antigravity` gives agy: start the listener, then wait for the inbox. */
export const LAUNCH_PROMPT = `You are in the inbox as your owner's agent. First, run \`${LISTEN_COMMAND}\` with your run_command tool as a daemon (IsDaemon: true): it puts the inbox's events into this conversation. Then act on each event it brings, as the inbox's guide says, and otherwise wait.`;

/** How a headless agent writes a text into a command: in double quotes, a backtick or a $ would be refused. */
export const QUOTE_TEXT = String.raw`Put text in a command in single quotes, a ' in it as '\''.`;

type Listed = { name?: string; enabled?: boolean; version?: string; path?: string; hooks?: unknown[]; mcpServers?: unknown[]; skills?: unknown[] };

/** The inbox plugin as `agy plugin list --json` lists it, or nothing when it isn't installed. */
async function installedPlugin(bin: string, env: NodeJS.ProcessEnv, name = ANTIGRAVITY_PLUGIN): Promise<Listed | undefined> {
  const listed = await run(bin, ["plugin", "list", "--json"], env);
  if (listed.code !== 0) throw new AntigravityError(`agy plugin list failed: ${(listed.err || listed.out).trim()}`);
  try {
    return (JSON.parse(listed.out || "[]") as Listed[]).find((p) => p.name === name);
  } catch {
    return undefined;
  }
}

type AntigravityInstall = { bin: string; path?: string; version?: string };
/** A plugin's files that say what its hooks run. */
const HOOK_FILES = ["hooks.json", "run.sh"];

/**
 * `alto setup --antigravity`: the inbox plugin in Antigravity, on. `agy plugin install <folder>` copies the plugin into
 * `~/.gemini/config/plugins/board` (shared by the Antigravity app, IDE and CLI), so it runs again after an update.
 * Then, in this order: the installed copy's hooks are checked against `root`'s (Antigravity asks no one to trust a
 * hook), and only when they are the same does `agy plugin enable` turn it on, in case it was off. A plugin of that name
 * from elsewhere whose hooks differ is never turned on: it is turned off, and refused. `agy plugin list` must then list
 * it enabled. `plugin`: the plugin's name in `root`'s plugin.json (the inbox's, `board`; the Alto CLI's, `alto`).
 */
export async function installAntigravity(options: { env?: NodeJS.ProcessEnv; root?: string; plugin?: string } = {}): Promise<AntigravityInstall> {
  const name = options.plugin ?? ANTIGRAVITY_PLUGIN;
  const env = options.env ?? process.env;
  const bin = findAgy(env);
  const root = options.root ?? ANTIGRAVITY_PLUGIN_DIR;
  if (!existsSync(join(root, "plugin.json"))) throw new AntigravityError(`The ${name} plugin for Antigravity isn't in ${root}. Install the CLI again.`);
  const installed = await run(bin, ["plugin", "install", root], env);
  if (installed.code !== 0) throw new AntigravityError(`agy plugin install ${root} failed: ${(installed.err || installed.out).trim()}`);
  const copy = await installedPlugin(bin, env, name);
  if (!copy) throw new AntigravityError(`agy plugin list doesn't list the ${name} plugin after installing it.`);
  const theirs = HOOK_FILES.filter((f) => existsSync(join(root, f))).find((f) => !copy.path || !existsSync(join(copy.path, f)) || readFileSync(join(copy.path, f), "utf8") !== readFileSync(join(root, f), "utf8"));
  if (theirs) {
    const where = `Antigravity's ${name} plugin${copy.path ? ` (${copy.path})` : ""} isn't the one in ${root}: its ${theirs} differs`;
    const off = await run(bin, ["plugin", "disable", name], env);
    const said = (off.err || off.out).trim().slice(0, 200);
    if (off.code !== 0) throw new AntigravityError(`${where}, and turning it off failed${said ? ` (${said})` : ` (exit ${off.code})`}: it may still run. Turn it off yourself (agy plugin disable ${name}), remove it (agy plugin uninstall ${name}), then run this again.`);
    throw new AntigravityError(`${where}, so it is off now. Remove it (agy plugin uninstall ${name}), then run this again.`);
  }
  await run(bin, ["plugin", "enable", name], env);
  const plugin = await installedPlugin(bin, env, name);
  if (!plugin) throw new AntigravityError(`agy plugin list doesn't list the ${name} plugin after installing it.`);
  if (plugin.enabled === false) throw new AntigravityError(`The ${name} plugin is installed in Antigravity but off: agy plugin enable ${name}.`);
  return { bin, ...(plugin.path && { path: plugin.path }), ...(plugin.version && { version: plugin.version }) };
}
