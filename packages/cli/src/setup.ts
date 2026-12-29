/**
 * `alto setup`, which the first `alto attach` in a terminal offers (offerSetup): the Alto plugin in
 * Claude Code for every session, and the `board` shim.
 *   - The plugin: this package is its own marketplace (`.claude-plugin/marketplace.json`, the plugin in `plugin/`), so
 *     `claude plugin marketplace add <this package>` then `claude plugin install alto@alto --scope user` (its ids before
 *     the Alto rename, appos@appos from marketplace appos, are taken out first: refreshPlugin moves an install). The
 *     marketplace is this package's folder, so Claude Code loads the plugin in place from <package>/plugin: a package
 *     update reaches it at the next session start or /reload-plugins. The plugin is only shims that run `alto hook`
 *     and `alto stream`.
 *   - The shim: a `board` command beside `alto` that runs `alto board …`, so `board …` and the Board's texts keep
 *     working. Only when no `board` is on the PATH (the Board CLI installed, say): a taken name is never replaced.
 *   - The board plugin (board@agentbase), once `board` is this shim: its hooks
 *     run `board hook`, which would then be alto a second time in every session, so setup takes it out of Claude Code.
 *     While the Board CLI is the `board` on the PATH (a named agent's, a checkout's) the plugin is that CLI's and stays:
 *     it is dormant in a session that hasn't joined it, and a session it runs is one alto leaves alone (join.ts
 *     boardCliSession), so no session runs two streams.
 * `setup.json` in the config folder says it ran, or was declined ({ declined: true }), so attach asks once.
 *
 * `alto setup --codex [--codex-home <dir>]` and `alto setup --antigravity` put the same plugin in those harnesses
 * (setupHarness): this package is Codex's marketplace too (`.agents/plugins/marketplace.json`, alto@alto from `plugin/`,
 * its hooks in `plugin/hooks/codex-hooks.json`), and `antigravity-plugin/` is Antigravity's. Every hook runs
 * `alto hook <Event> --harness <harness>` through the plugin's `run.sh`, so what a hook does changes with this package
 * and the hooks themselves never do: Codex asks a person to trust each hook (its hash), and setup trusts them once
 * (codex.ts installCodex), as Codex's /hooks would, and only from this package: Codex holding an `alto` marketplace
 * from another source is refused, with the command that removes it.
 *
 * Before any of it, the first alto command on a machine that ran the Board CLI copies its config folder (migrateConfig).
 * The first after the Alto rename moves its folder from ~/.config/appos to ~/.config/alto, a link staying at the old path.
 */
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { onPath } from "./proc.ts";
import { configDir, readJson, writeJson } from "./config.ts";
import { CLI_DIR } from "./update.ts";
import { AntigravityError, installAntigravity } from "./antigravity.ts";
import { CodexError, installCodex } from "./codex.ts";

const configHome = () => process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");

/**
 * What isn't copied from the Board CLI's folder: what only the running CLI there means (its streams' marks and the
 * update lock), and its own update state, which is about @agentbase/board, not this package.
 */
const NOT_COPIED = new Set(["streams", "update.lock", "update-check.json", "update-news.json", "update-nudge.json"]);

/**
 * The first alto command on a machine copies the Board CLI's config folder (`~/.config/board`) to its own: the
 * boards attached, the sign-in's app tokens, the sessions. The old
 * folder stays as it was. Only for the default folder (ALTO_CONFIG_DIR unset), and only while alto has none of its
 * own yet; never again after. Undefined when nothing was copied, else the folder copied from. It stays while people
 * switch from the Board CLI installed with npm (README.md, Install): it has no end date.
 */
export function migrateConfig(): string | undefined {
  if (process.env.ALTO_CONFIG_DIR) return undefined;
  moveConfig();
  const to = configDir();
  const from = join(configHome(), "board");
  // keys/ is Alto's developer keys (dev/commands.mjs), there before this CLI: its folder counts as new without boards.json.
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

/**
 * The folder was ~/.config/appos before the Alto rename: moved to ~/.config/alto, and a link to it put at the old path,
 * which a CLI from before the rename, and its plugin's hooks, still use. Two renames back to back, so a CLI reading the
 * old path between them is unlikely to find nothing; one that fails leaves the old folder in use (config.ts configDir).
 * When both are folders (~/.config/alto made beside an old folder that was still in use), ~/.config/alto is the truth:
 * what only the old one has moves in (mergeInto), every file both have stays in ~/.config/appos-left, and the link
 * takes the old folder's place.
 */
function moveConfig(): void {
  const from = join(configHome(), "appos");
  const to = join(configHome(), "alto");
  try {
    if (!lstatSync(from).isDirectory()) return;
  } catch {
    return;
  }
  const link = join(configHome(), `.alto-link-${process.pid}`);
  if (existsSync(to)) {
    try {
      if (!lstatSync(to).isDirectory() || realpathSync(to) === realpathSync(from)) return;
      mergeInto(from, to);
      const left = readdirSync(from).length > 0;
      if (left) renameSync(from, freePath(join(configHome(), "appos-left")));
      else rmdirSync(from);
      symlinkSync("alto", link);
      renameSync(link, from);
    } catch {
      rmSync(link, { force: true });
    }
    return;
  }
  try {
    symlinkSync("alto", link);
    renameSync(from, to);
    renameSync(link, from);
  } catch {
    rmSync(link, { force: true });
    // The folder moved but no link took its place: put it back, so older CLIs keep finding it.
    if (existsSync(to) && !existsSync(from)) {
      try {
        renameSync(to, from);
      } catch {}
    }
  }
}

/** `path`, or the first of `path-2`, `path-3`, … that doesn't exist. */
const freePath = (path: string): string => {
  let n = 1;
  let at = path;
  while (existsSync(at) || isLink(at)) at = `${path}-${++n}`;
  return at;
};
const isLink = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

/**
 * Moves into folder `to` what only folder `from` has, entry by entry (each a rename, so another alto doing the same at
 * once finds it gone and goes on), folders both have the same way. A file both have stays in `from`: `to`'s is the
 * current one, and an older copy merged in would bring back what was removed since (config.ts: a missing key was).
 */
function mergeInto(from: string, to: string): void {
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    try {
      const there = lstatSync(dst, { throwIfNoEntry: false });
      const here = lstatSync(src);
      if (!there) renameSync(src, dst);
      else if (here.isDirectory() && there.isDirectory()) {
        mergeInto(src, dst);
        if (readdirSync(src).length === 0) rmdirSync(src);
      }
    } catch {}
  }
}

const run = (bin: string, args: string[]): Promise<{ code: number; out: string; err: string }> =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: 120_000 }, (error, out, err) =>
      resolve({ code: error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1) : 0, out: String(out), err: String(err) }),
    );
  });

/** The marketplace and plugin names (the package's .claude-plugin/marketplace.json). */
const MARKETPLACE = "alto";
const PLUGIN_ID = "alto@alto";
/** Their names before the Alto rename, which installs made by a CLI before 0.1.5 have. */
const OLD_MARKETPLACE = "appos";
const OLD_PLUGIN_ID = "appos@appos";

const setupFile = () => join(configDir(), "setup.json");
/** Whether setup ran here, or the person said no to it (setup.json). */
export const setupDone = (): boolean => readJson<object | undefined>(setupFile(), undefined) !== undefined;

/** The plugin version this package ships (plugin/.claude-plugin/plugin.json). */
const shippedPlugin = (): string | undefined => readJson<{ version?: string }>(join(CLI_DIR, "plugin", ".claude-plugin", "plugin.json"), {}).version;

const pluginsDir = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "plugins");

/** The version of the Alto plugin Claude Code installed for the user (under `id`): its cached copy, which its hooks run from. */
function installedPlugin(id = PLUGIN_ID): string | undefined {
  const all = readJson<{ plugins?: Record<string, { scope?: string; version?: string }[]> }>(join(pluginsDir(), "installed_plugins.json"), {});
  const entries = all.plugins?.[id];
  return Array.isArray(entries) ? entries.find((e) => e.scope === "user")?.version : undefined;
}

/** The folder Claude Code reads marketplace `name` from, as it was added. */
function marketplaceDir(name: string): string | undefined {
  const all = readJson<Record<string, { installLocation?: unknown; source?: { path?: unknown } }>>(join(pluginsDir(), "known_marketplaces.json"), {});
  const dir = all[name]?.installLocation ?? all[name]?.source?.path;
  return typeof dir === "string" ? dir : undefined;
}

/**
 * The shell lines that put the plugin in Claude Code from this package, under its ids: the install under the ids before
 * the Alto rename taken out first (its cached copy stays, so a session running it keeps its hooks), and the
 * marketplace added again from this folder (after a move to the alto-cli package, the old one's folder is gone).
 * Run as `sh -c <lines> <claude> <this package's folder>`.
 */
const INSTALL_LINES = [
  `"$0" plugin uninstall ${OLD_PLUGIN_ID} --scope user`,
  `"$0" plugin marketplace remove ${OLD_MARKETPLACE}`,
  `"$0" plugin marketplace remove ${MARKETPLACE}`,
  `"$0" plugin marketplace add "$1"`,
  `"$0" plugin install ${PLUGIN_ID} --scope user`,
].join("; ");

const REFRESH_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * Claude Code runs the plugin from a cached copy of the version it installed, which a package update doesn't change.
 * When this package ships another version, the next command (alto.ts besideCommand) has Claude Code read the marketplace
 * again and update the plugin, in the background, at most once a day for that version. So a CLI that renames a command
 * (appos to alto, AUI-1052) updates the hooks that call it; sessions pick the new copy up when they start.
 * The same for an install under the plugin's ids before the Alto rename (appos@appos), or of a marketplace in another
 * folder (the appos-cli package's, before the move to alto-cli): put in again from this package (INSTALL_LINES).
 */
export function refreshPlugin(now = Date.now()): void {
  if (!setupDone()) return;
  const shipped = shippedPlugin();
  const installed = installedPlugin();
  const moved = installedPlugin(OLD_PLUGIN_ID) !== undefined || (installed !== undefined && marketplaceDir(MARKETPLACE) !== CLI_DIR);
  if (!shipped || (!moved && (!installed || shipped === installed))) return;
  const want = moved ? `move:${CLI_DIR}` : shipped;
  const mark = join(configDir(), "plugin-refresh.json");
  const last = readJson<{ version?: string; at?: number }>(mark, {});
  if (last.version === want && now - (last.at ?? 0) < REFRESH_EVERY_MS) return;
  const claude = process.env.BOARD_CLAUDE || onPath("claude");
  if (!claude) return;
  writeJson(mark, { version: want, at: now });
  const script = moved ? INSTALL_LINES : `"$0" plugin marketplace update ${MARKETPLACE}; "$0" plugin update ${PLUGIN_ID} --scope user`;
  spawn("/bin/sh", ["-c", script, claude, CLI_DIR], { detached: true, stdio: "ignore" }).unref();
}

/**
 * The appos-cli package's folder beside this one, once this CLI is the alto-cli package (self-update.ts moved it here):
 * removed at this CLI's first command, as npm would (its `alto` command is this package's now). Never throws.
 */
export function retireOldPackage(): void {
  try {
    if (basename(CLI_DIR) !== "alto-cli") return;
    const old = join(dirname(CLI_DIR), "appos-cli");
    if (readJson<{ name?: string }>(join(old, "package.json"), {}).name !== "appos-cli") return;
    rmSync(old, { recursive: true, force: true });
  } catch {
    // Left for the next command.
  }
}

/** The shim's text: runs `alto board …`, and says so when alto is gone (npm doesn't remove a file it didn't install). */
const SHIM = `#!/bin/sh
# The board command of the Alto CLI (alto setup): the Board's commands, as alto board runs them.
command -v alto >/dev/null 2>&1 || { echo "board: the Alto CLI isn't installed any more (this is its board shim). Remove $0, or install it again." >&2; exit 127; }
exec alto board "$@"
`;
/** The marker line of the shim before the CLI was alto (AUI-1052): such a shim is this CLI's too, and is rewritten. */
const OLD_SHIM_MARK = "# The board command of the appOS CLI (" + "appos setup): the Board's commands, as " + "appos board runs them.";

/** Whether a file is a board shim alto wrote: this text, or an older one with the same header line. */
function isShim(file: string): boolean {
  try {
    const mark = readFileSync(file, "utf8").split("\n")[1];
    return mark === SHIM.split("\n")[1] || mark === OLD_SHIM_MARK;
  } catch {
    return false;
  }
}

/**
 * Where the shim goes: the folder of the `alto` the PATH finds, when that is this CLI (npm's link, or a script that
 * runs it) and the folder is writable. Undefined otherwise.
 */
function shimDir(): string | undefined {
  const argv1 = process.argv[1];
  const alto = onPath("alto");
  if (!alto) return undefined;
  const dir = dirname(alto);
  try {
    if (argv1 && realpathSync(alto) !== realpathSync(argv1) && !realpathSync(alto).startsWith(CLI_DIR) && !wraps(alto, argv1)) return undefined;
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
    // This CLI's own shim from an earlier setup (an appos one included): brought up to this text.
    if (readFileSync(taken, "utf8") !== SHIM) writeFileSync(taken, SHIM, { mode: 0o755 });
    return { shim: taken, note: `The board command (${taken}) is alto's: it runs alto board.` };
  }
  if (taken) return { note: `board is taken here (${taken}), so alto adds no board command: use alto board <command>.` };
  const dir = shimDir();
  if (!dir) return { note: "No folder for a board command beside alto on the PATH: use alto board <command>." };
  const file = join(dir, "board");
  if (existsSync(file)) return { note: `${file} exists and isn't a command: left as it is. Use alto board <command>.` };
  writeFileSync(file, SHIM, { mode: 0o755 });
  return { shim: file, note: `Added the board command (${file}): it runs alto board.` };
}

/**
 * A board shim of this CLI's that still runs appos (written before AUI-1052, which dropped that command): rewritten to
 * run alto. Called with every command, as refreshPlugin is; never throws.
 */
export function refreshShim(): void {
  try {
    const board = onPath("board");
    if (board && isShim(board) && readFileSync(board, "utf8") !== SHIM) writeFileSync(board, SHIM, { mode: 0o755 });
  } catch {
    // Left as it is: alto setup rewrites it.
  }
}

/** The Board CLI's plugin, which alto's takes the place of. */
const BOARD_PLUGIN_ID = "board@agentbase";

/** Whether `board` on the PATH is this CLI's shim (or there is none): the board plugin's hooks would run alto then. */
function boardIsAlto(): boolean {
  const board = onPath("board");
  return !board || isShim(board);
}

/** Takes the board plugin out of Claude Code (user scope), where it is: a note when it did, else undefined. */
async function removeBoardPlugin(): Promise<string | undefined> {
  const claude = process.env.BOARD_CLAUDE || onPath("claude");
  if (!claude) return undefined;
  const removed = await run(claude, ["plugin", "uninstall", BOARD_PLUGIN_ID, "--scope", "user"]);
  return removed.code === 0 ? `Took the board plugin out of Claude Code: the Alto plugin does its work, and board is alto's command now.` : undefined;
}

/** Puts the Alto plugin in Claude Code for every session (user scope). */
async function installPlugin(): Promise<{ ok: boolean; note: string }> {
  const claude = process.env.BOARD_CLAUDE || onPath("claude");
  if (!claude) return { ok: false, note: `Claude Code isn't on the PATH, so its plugin isn't installed. After installing Claude Code, run: alto setup` };
  // Its install under the ids before the Alto rename, and a marketplace of this name in another folder, out first.
  if (installedPlugin(OLD_PLUGIN_ID) !== undefined) await run(claude, ["plugin", "uninstall", OLD_PLUGIN_ID, "--scope", "user"]);
  if (marketplaceDir(OLD_MARKETPLACE) !== undefined) await run(claude, ["plugin", "marketplace", "remove", OLD_MARKETPLACE]);
  const elsewhere = marketplaceDir(MARKETPLACE);
  if (elsewhere !== undefined && elsewhere !== CLI_DIR) await run(claude, ["plugin", "marketplace", "remove", MARKETPLACE]);
  const added = await run(claude, ["plugin", "marketplace", "add", CLI_DIR]);
  // Added already (a reinstall, an update): read it again from this package.
  if (added.code !== 0) await run(claude, ["plugin", "marketplace", "update", MARKETPLACE]);
  const installed = await run(claude, ["plugin", "install", PLUGIN_ID, "--scope", "user"]);
  if (installed.code !== 0) {
    const why = (installed.err || installed.out).split("\n").find((l) => l.trim())?.trim() ?? `exit ${installed.code}`;
    return { ok: false, note: `Installing the Alto plugin in Claude Code failed: ${why.slice(0, 200)}. Try: claude plugin install ${PLUGIN_ID}` };
  }
  return { ok: true, note: "The Alto plugin is in Claude Code for every session: sessions you start from now on follow your attached boards. In a session already running, /reload-plugins loads its hooks." };
}

/**
 * The command the plugin's hooks and monitor run, `alto`, as the PATH finds it: a note when there is none, or when it
 * isn't this CLI (another one first on the PATH: an older install, a checkout's script linked by hand); else undefined.
 */
function otherAlto(): string | undefined {
  const argv1 = process.argv[1];
  const found = onPath("alto");
  if (!found) {
    if (argv1 && basename(argv1) === "alto") return `alto isn't on the PATH, so the plugin's hooks and monitor won't find it. This CLI runs as ${argv1}: put ${dirname(argv1)} on the PATH, or a script on it named alto that runs ${argv1}.`;
    return "alto isn't on the PATH, so the plugin's hooks and monitor won't find it: put the folder npm installs global commands in on the PATH.";
  }
  if (!argv1) return undefined;
  try {
    const self = realpathSync(found) === realpathSync(argv1) || realpathSync(found).startsWith(CLI_DIR) || wraps(found, argv1);
    if (!self) return `Another alto comes first on your PATH (${found}), so the plugin's hooks and monitor would run it, not this CLI (${argv1}). Remove it, or put ${dirname(argv1)} before it.`;
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Whether `file` is a small script that runs this CLI: its `exec` names a path ($HOME spelled out) that resolves to
 * this CLI's own file, as `argv1` does. Naming a folder isn't enough: another program can live in npm's bin folder.
 */
function wraps(file: string, argv1: string): boolean {
  try {
    if (statSync(file).size > 4096) return false;
    const text = readFileSync(file, "utf8");
    const self = realpathSync(argv1);
    for (const m of text.matchAll(/\bexec\s+(?:"([^"]+)"|(\S+))/g)) {
      const target = (m[1] ?? m[2]!).replaceAll("${HOME}", homedir()).replaceAll("$HOME", homedir()).replace(/^~(?=\/)/, homedir());
      if (existsSync(target) && realpathSync(target) === self) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** `alto setup`: the plugin and the shim; notes each. */
export async function setup(options: { plugin?: boolean; shim?: boolean } = {}): Promise<{ notes: string[] }> {
  const notes: string[] = [];
  const other = options.plugin === false ? undefined : otherAlto();
  if (other) notes.push(other);
  const plugin = options.plugin === false ? undefined : await installPlugin();
  if (plugin) notes.push(plugin.note);
  const shim = options.shim === false ? undefined : installShim();
  if (shim) notes.push(shim.note);
  const removed = plugin?.ok && boardIsAlto() ? await removeBoardPlugin() : undefined;
  if (removed) notes.push(removed);
  writeJson(setupFile(), {});
  return { notes };
}

/** What a first attach says where nobody can be asked, and after a no: the one line that installs both. */
const SETUP_LATER = "To install the Alto plugin in Claude Code and the board command: alto setup";

/**
 * After the first `alto attach` here: asks once, in a terminal, whether to run setup, and keeps the answer. Nothing is
 * installed, or taken out of Claude Code, without that yes; `alto setup` is one too, at any time. With no terminal, or
 * when the question is broken off, it only says how to install them, and a later attach asks. Whoever has the plugin
 * already isn't asked: it stays, and is kept up to date (refreshPlugin).
 */
export async function offerSetup(say: (line: string) => void, tty = Boolean(process.stdin.isTTY && process.stdout.isTTY)): Promise<void> {
  if (setupDone()) return;
  if (installedPlugin() !== undefined || installedPlugin(OLD_PLUGIN_ID) !== undefined) return writeJson(setupFile(), {});
  if (!tty) return say(SETUP_LATER);
  const p = await import("@clack/prompts");
  // Only what setup would do here: a board command of another CLI's keeps its name, and then its plugin stays too.
  const free = boardIsAlto();
  const replaces = free && installedPlugin(BOARD_PLUGIN_ID) !== undefined ? " It replaces the board plugin you have." : "";
  const yes = await p.confirm({
    message: [
      free ? "Install these on this computer too?" : "Install this on this computer too?",
      `Alto plugin for Claude Code: every session follows the boards you attach.${replaces}`,
      ...(free ? ["board command: board <command> is short for alto board <command>."] : []),
    ].join("\n"),
  });
  if (p.isCancel(yes)) return say(SETUP_LATER);
  if (!yes) {
    writeJson(setupFile(), { declined: true });
    return say(`Nothing installed, and alto won't ask again. ${SETUP_LATER}`);
  }
  for (const note of (await setup()).notes) say(note);
}

/**
 * `alto setup --codex | --antigravity`: the Alto plugin in that harness, on, its hooks trusted (Codex), from this
 * package's folder. Its notes, or the harness's refusal as an error.
 */
export async function setupHarness(harness: "codex" | "antigravity", options: { codexHome?: string } = {}): Promise<{ notes: string[] }> {
  const notes: string[] = [];
  if (harness === "codex") {
    const done = await installCodex({ root: CLI_DIR, plugin: "alto@alto", ...(options.codexHome && { home: options.codexHome }) });
    notes.push(`The Alto plugin is in Codex (${done.codexHome}), on, its ${done.trusted.length} hooks trusted: ${done.trusted.join(", ")}. Codex sessions follow your boards from their start.`);
    return { notes };
  }
  const done = await installAntigravity({ root: join(CLI_DIR, "antigravity-plugin"), plugin: "alto" });
  notes.push(`The Alto plugin is in Antigravity${done.path ? ` (${done.path})` : ""}, on: its conversations follow your boards from their start.`);
  return { notes };
}

export { AntigravityError, CodexError };
