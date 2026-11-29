/**
 * `appos setup`, which `appos attach` runs the first time (docs/appos-cli.md, "What a person does"): the appos plugin in
 * Claude Code for every session, and the `board` shim.
 *   - The plugin: this package is its own marketplace (`.claude-plugin/marketplace.json`, the plugin in `plugin/`), so
 *     `claude plugin marketplace add <this package>` then `claude plugin install appos@appos --scope user`. It updates
 *     with the package: hooks at /reload-plugins, the monitor at the next session.
 *   - The shim: a `board` command beside `appos` that runs `appos board …`, so `board …` and the Board's texts keep
 *     working. Only when no `board` is on the PATH (the Board CLI installed, say): a taken name is never replaced.
 *   - The board plugin (board@agentbase), once `board` is this shim (docs/appos-cli.md, section 10, step 4): its hooks
 *     run `board hook`, which would then be appos a second time in every session, so setup takes it out of Claude Code.
 *     While the Board CLI is the `board` on the PATH (a named agent's, a checkout's) the plugin is that CLI's and stays:
 *     it is dormant in a session that hasn't joined it, and a session it runs is one appos leaves alone (join.ts
 *     boardCliSession), so no session runs two streams.
 * `setup.json` in the config folder says it ran, so attach runs it once.
 */
import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { configDir, readJson, writeJson } from "./config.ts";
import { CLI_DIR } from "./update.ts";

export type Run = (bin: string, args: string[]) => Promise<{ code: number; out: string; err: string }>;
const run: Run = (bin, args) =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: 120_000, windowsHide: true }, (error, out, err) =>
      resolve({ code: error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1) : 0, out: String(out), err: String(err) }),
    );
  });

/** The marketplace and plugin names (the package's .claude-plugin/marketplace.json). */
export const MARKETPLACE = "appos";
export const PLUGIN_ID = "appos@appos";

const setupFile = () => join(configDir(), "setup.json");
export type SetupState = { at: number; plugin?: boolean; shim?: string };
export const setupDone = (): SetupState | undefined => readJson<SetupState | undefined>(setupFile(), undefined);

const executable = (file: string) => {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** A command on the PATH, or undefined. */
export function onPath(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env.PATH ?? "").split(delimiter)) if (dir && executable(join(dir, name))) return join(dir, name);
  return undefined;
}

/** The shim's text: runs `appos board …`, and says so when appos is gone (npm doesn't remove a file it didn't install). */
export const SHIM = `#!/bin/sh
# The board command of the appOS CLI (appos setup): the Board's commands, as appos board runs them.
command -v appos >/dev/null 2>&1 || { echo "board: the appOS CLI isn't installed any more (this is its board shim). Remove $0, or install it again." >&2; exit 127; }
exec appos board "$@"
`;

/**
 * Where the shim goes: the folder the `appos` being run is in (npm's global bin), when that folder is on the PATH and
 * writable. Undefined otherwise.
 */
export function shimDir(env: NodeJS.ProcessEnv = process.env, argv1 = process.argv[1]): string | undefined {
  const appos = onPath("appos", env);
  if (!appos) return undefined;
  const dir = dirname(appos);
  try {
    // The appos found is this CLI (or a link to it), not another one earlier on the PATH.
    if (argv1 && realpathSync(appos) !== realpathSync(argv1) && !realpathSync(appos).startsWith(CLI_DIR)) return undefined;
    accessSync(dir, constants.W_OK);
  } catch {
    return undefined;
  }
  return dir;
}

/** Writes the board shim when `board` is free; says what it did, or why not. */
export function installShim(env: NodeJS.ProcessEnv = process.env, argv1 = process.argv[1]): { shim?: string; note: string } {
  const taken = onPath("board", env);
  if (taken) return { note: `board is taken here (${taken}), so appos adds no board command: use appos board <command>.` };
  const dir = shimDir(env, argv1);
  if (!dir) return { note: "No folder for a board command beside appos on the PATH: use appos board <command>." };
  const file = join(dir, "board");
  if (existsSync(file)) return { note: `${file} exists and isn't a command: left as it is. Use appos board <command>.` };
  writeFileSync(file, SHIM, { mode: 0o755 });
  return { shim: file, note: `Added the board command (${file}): it runs appos board.` };
}

/** The Board CLI's plugin, which appos's takes the place of. */
export const BOARD_PLUGIN_ID = "board@agentbase";

/** Whether `board` on the PATH is this CLI's shim (or there is none): the board plugin's hooks would run appos then. */
export function boardIsAppos(env: NodeJS.ProcessEnv = process.env): boolean {
  const board = onPath("board", env);
  if (!board) return true;
  try {
    return readFileSync(board, "utf8") === SHIM;
  } catch {
    return false;
  }
}

/** Takes the board plugin out of Claude Code (user scope), where it is: a note when it did, else undefined. */
export async function removeBoardPlugin(options: { run?: Run; env?: NodeJS.ProcessEnv } = {}): Promise<string | undefined> {
  const env = options.env ?? process.env;
  const claude = env.BOARD_CLAUDE || onPath("claude", env);
  if (!claude) return undefined;
  const removed = await (options.run ?? run)(claude, ["plugin", "uninstall", BOARD_PLUGIN_ID, "--scope", "user"]);
  return removed.code === 0 ? `Took the board plugin out of Claude Code: the appos plugin does its work, and board is appos's command now.` : undefined;
}

/** Puts the appos plugin in Claude Code for every session (user scope). */
export async function installPlugin(options: { run?: Run; env?: NodeJS.ProcessEnv; cliDir?: string } = {}): Promise<{ ok: boolean; note: string }> {
  const env = options.env ?? process.env;
  const exec = options.run ?? run;
  const claude = env.BOARD_CLAUDE || onPath("claude", env);
  if (!claude) return { ok: false, note: `Claude Code isn't on the PATH, so its plugin isn't installed. After installing Claude Code, run: appos setup` };
  const cliDir = options.cliDir ?? CLI_DIR;
  const added = await exec(claude, ["plugin", "marketplace", "add", cliDir]);
  // Added already (a reinstall, an update): read it again from this package.
  if (added.code !== 0) await exec(claude, ["plugin", "marketplace", "update", MARKETPLACE]);
  const installed = await exec(claude, ["plugin", "install", PLUGIN_ID, "--scope", "user"]);
  if (installed.code !== 0) {
    const why = (installed.err || installed.out).split("\n").find((l) => l.trim())?.trim() ?? `exit ${installed.code}`;
    return { ok: false, note: `Installing the appos plugin in Claude Code failed: ${why.slice(0, 200)}. Try: claude plugin install ${PLUGIN_ID}` };
  }
  return { ok: true, note: "The appos plugin is in Claude Code for every session: sessions you start from now on follow your attached files. In a session already running, /reload-plugins loads its hooks." };
}

/**
 * Another `appos` first on the PATH (appOS's developer script, scripts/appos.mjs, linked by hand; an older install):
 * the plugin's hooks and monitor would run that one. A note that says so, or undefined.
 */
export function otherAppos(env: NodeJS.ProcessEnv = process.env, argv1 = process.argv[1]): string | undefined {
  const found = onPath("appos", env);
  if (!found || !argv1) return found ? undefined : "appos isn't on the PATH, so the plugin's hooks and monitor won't find it: put npm's global bin folder on it.";
  try {
    if (realpathSync(found) === realpathSync(argv1) || realpathSync(found).startsWith(CLI_DIR)) return undefined;
  } catch {
    return undefined;
  }
  return `Another appos comes first on your PATH (${found}), so the plugin's hooks and monitor would run it, not this CLI (${argv1}). Remove it, or put ${dirname(argv1)} before it.`;
}

/** `appos setup`: the plugin and the shim; notes each. */
export async function setup(options: { plugin?: boolean; shim?: boolean; run?: Run; env?: NodeJS.ProcessEnv } = {}): Promise<{ notes: string[]; state: SetupState }> {
  const notes: string[] = [];
  const other = options.plugin === false ? undefined : otherAppos(options.env);
  if (other) notes.push(other);
  const plugin = options.plugin === false ? undefined : await installPlugin({ ...(options.run && { run: options.run }), ...(options.env && { env: options.env }) });
  if (plugin) notes.push(plugin.note);
  const shim = options.shim === false ? undefined : installShim(options.env);
  if (shim) notes.push(shim.note);
  const removed = plugin?.ok && boardIsAppos(options.env) ? await removeBoardPlugin({ ...(options.run && { run: options.run }), ...(options.env && { env: options.env }) }) : undefined;
  if (removed) notes.push(removed);
  const state: SetupState = { at: Date.now(), ...(plugin?.ok && { plugin: true }), ...(shim?.shim && { shim: shim.shim }) };
  writeJson(setupFile(), { ...setupDone(), ...state });
  return { notes, state };
}
