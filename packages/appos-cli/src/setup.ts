/**
 * `appos setup`, which `appos attach` runs the first time: the appos plugin in
 * Claude Code for every session, and the `board` shim.
 *   - The plugin: this package is its own marketplace (`.claude-plugin/marketplace.json`, the plugin in `plugin/`), so
 *     `claude plugin marketplace add <this package>` then `claude plugin install appos@appos --scope user`. The
 *     marketplace is this package's folder, so Claude Code loads the plugin in place from <package>/plugin: a package
 *     update reaches it at the next session start or /reload-plugins. The plugin is only shims that run `appos hook`
 *     and `appos stream`.
 *   - The shim: a `board` command beside `appos` that runs `appos board …`, so `board …` and the Board's texts keep
 *     working. Only when no `board` is on the PATH (the Board CLI installed, say): a taken name is never replaced.
 *   - The board plugin (board@agentbase), once `board` is this shim: its hooks
 *     run `board hook`, which would then be appos a second time in every session, so setup takes it out of Claude Code.
 *     While the Board CLI is the `board` on the PATH (a named agent's, a checkout's) the plugin is that CLI's and stays:
 *     it is dormant in a session that hasn't joined it, and a session it runs is one appos leaves alone (join.ts
 *     boardCliSession), so no session runs two streams.
 * `setup.json` in the config folder says it ran, so attach runs it once.
 *
 * Before any of it, the first appos command on a machine that ran the Board CLI copies its config folder (migrateConfig).
 */
import { execFile } from "node:child_process";
import { accessSync, constants, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { onPath } from "./proc.ts";
import { configDir, readJson, writeJson } from "./config.ts";
import { CLI_DIR } from "./update.ts";

const configHome = () => process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");

/**
 * What isn't copied from the Board CLI's folder: what only the running CLI there means (its streams' marks and the
 * update lock), and its own update state, which is about @agentbase/board, not this package.
 */
const NOT_COPIED = new Set(["streams", "update.lock", "update-check.json", "update-news.json", "update-nudge.json"]);

/**
 * The first appos command on a machine copies the Board CLI's config folder (`~/.config/board`) to its own: the
 * boards attached, the sign-in's app tokens, the sessions. The old
 * folder stays as it was. Only for the default folder (APPOS_CONFIG_DIR unset), and only while appos has none of its
 * own yet; never again after. Undefined when nothing was copied, else the folder copied from. It stays while people
 * switch from the Board CLI installed with npm (README.md, Install): it has no end date.
 */
export function migrateConfig(): string | undefined {
  if (process.env.APPOS_CONFIG_DIR) return undefined;
  const to = join(configHome(), "appos");
  const from = join(configHome(), "board");
  // keys/ is appOS's developer keys (dev/commands.mjs), there before this CLI: its folder counts as new without boards.json.
  if (existsSync(join(to, "boards.json")) || existsSync(join(to, "migrated.json")) || !existsSync(join(from, "boards.json"))) return undefined;
  try {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    cpSync(from, to, { recursive: true, force: false, errorOnExist: false, filter: (src) => src === from || !NOT_COPIED.has(basename(src)) || dirname(src) !== from });
    writeJson(join(to, "migrated.json"), {});
    return from;
  } catch {
    return undefined;
  }
}

const run = (bin: string, args: string[]): Promise<{ code: number; out: string; err: string }> =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: 120_000 }, (error, out, err) =>
      resolve({ code: error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1) : 0, out: String(out), err: String(err) }),
    );
  });

/** The marketplace and plugin names (the package's .claude-plugin/marketplace.json). */
const MARKETPLACE = "appos";
const PLUGIN_ID = "appos@appos";

const setupFile = () => join(configDir(), "setup.json");
/** Whether setup ran here (setup.json: a marker). */
export const setupDone = (): boolean => readJson<object | undefined>(setupFile(), undefined) !== undefined;

/** The shim's text: runs `appos board …`, and says so when appos is gone (npm doesn't remove a file it didn't install). */
const SHIM = `#!/bin/sh
# The board command of the appOS CLI (appos setup): the Board's commands, as appos board runs them.
command -v appos >/dev/null 2>&1 || { echo "board: the appOS CLI isn't installed any more (this is its board shim). Remove $0, or install it again." >&2; exit 127; }
exec appos board "$@"
`;

/** Whether a file is a board shim appos wrote: this text, or an older one with the same header line. */
function isShim(file: string): boolean {
  try {
    return readFileSync(file, "utf8").split("\n")[1] === SHIM.split("\n")[1];
  } catch {
    return false;
  }
}

/**
 * Where the shim goes: the folder the `appos` being run is in (npm's global bin), when that folder is on the PATH and
 * writable. Undefined otherwise.
 */
function shimDir(): string | undefined {
  const argv1 = process.argv[1];
  const appos = onPath("appos");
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
function installShim(): { shim?: string; note: string } {
  const taken = onPath("board");
  if (taken && isShim(taken)) {
    // appos's own shim from an earlier setup: brought up to this text.
    if (readFileSync(taken, "utf8") !== SHIM) writeFileSync(taken, SHIM, { mode: 0o755 });
    return { shim: taken, note: `The board command (${taken}) is appos's: it runs appos board.` };
  }
  if (taken) return { note: `board is taken here (${taken}), so appos adds no board command: use appos board <command>.` };
  const dir = shimDir();
  if (!dir) return { note: "No folder for a board command beside appos on the PATH: use appos board <command>." };
  const file = join(dir, "board");
  if (existsSync(file)) return { note: `${file} exists and isn't a command: left as it is. Use appos board <command>.` };
  writeFileSync(file, SHIM, { mode: 0o755 });
  return { shim: file, note: `Added the board command (${file}): it runs appos board.` };
}

/** The Board CLI's plugin, which appos's takes the place of. */
const BOARD_PLUGIN_ID = "board@agentbase";

/** Whether `board` on the PATH is this CLI's shim (or there is none): the board plugin's hooks would run appos then. */
function boardIsAppos(): boolean {
  const board = onPath("board");
  return !board || isShim(board);
}

/** Takes the board plugin out of Claude Code (user scope), where it is: a note when it did, else undefined. */
async function removeBoardPlugin(): Promise<string | undefined> {
  const claude = process.env.BOARD_CLAUDE || onPath("claude");
  if (!claude) return undefined;
  const removed = await run(claude, ["plugin", "uninstall", BOARD_PLUGIN_ID, "--scope", "user"]);
  return removed.code === 0 ? `Took the board plugin out of Claude Code: the appos plugin does its work, and board is appos's command now.` : undefined;
}

/** Puts the appos plugin in Claude Code for every session (user scope). */
async function installPlugin(): Promise<{ ok: boolean; note: string }> {
    const claude = process.env.BOARD_CLAUDE || onPath("claude");
  if (!claude) return { ok: false, note: `Claude Code isn't on the PATH, so its plugin isn't installed. After installing Claude Code, run: appos setup` };
  const added = await run(claude, ["plugin", "marketplace", "add", CLI_DIR]);
  // Added already (a reinstall, an update): read it again from this package.
  if (added.code !== 0) await run(claude, ["plugin", "marketplace", "update", MARKETPLACE]);
  const installed = await run(claude, ["plugin", "install", PLUGIN_ID, "--scope", "user"]);
  if (installed.code !== 0) {
    const why = (installed.err || installed.out).split("\n").find((l) => l.trim())?.trim() ?? `exit ${installed.code}`;
    return { ok: false, note: `Installing the appos plugin in Claude Code failed: ${why.slice(0, 200)}. Try: claude plugin install ${PLUGIN_ID}` };
  }
  return { ok: true, note: "The appos plugin is in Claude Code for every session: sessions you start from now on follow your attached boards. In a session already running, /reload-plugins loads its hooks." };
}

/**
 * Another `appos` first on the PATH (appOS's developer script, scripts/appos.mjs, linked by hand; an older install):
 * the plugin's hooks and monitor would run that one. A note that says so, or undefined.
 */
function otherAppos(): string | undefined {
  const argv1 = process.argv[1];
  const found = onPath("appos");
  if (!found || !argv1) return found ? undefined : "appos isn't on the PATH, so the plugin's hooks and monitor won't find it: put npm's global bin folder on it.";
  try {
    if (realpathSync(found) === realpathSync(argv1) || realpathSync(found).startsWith(CLI_DIR)) return undefined;
  } catch {
    return undefined;
  }
  return `Another appos comes first on your PATH (${found}), so the plugin's hooks and monitor would run it, not this CLI (${argv1}). Remove it, or put ${dirname(argv1)} before it.`;
}

/** `appos setup`: the plugin and the shim; notes each. */
export async function setup(options: { plugin?: boolean; shim?: boolean } = {}): Promise<{ notes: string[] }> {
  const notes: string[] = [];
  const other = options.plugin === false ? undefined : otherAppos();
  if (other) notes.push(other);
  const plugin = options.plugin === false ? undefined : await installPlugin();
  if (plugin) notes.push(plugin.note);
  const shim = options.shim === false ? undefined : installShim();
  if (shim) notes.push(shim.note);
  const removed = plugin?.ok && boardIsAppos() ? await removeBoardPlugin() : undefined;
  if (removed) notes.push(removed);
  writeJson(setupFile(), {});
  return { notes };
}
