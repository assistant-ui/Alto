import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { onPath } from "./proc.ts";
import { CLI_DIR } from "./update.ts";

/** The shim's text: runs `alto board …`, and says so when alto is gone (npm doesn't remove a file it didn't install). */
const SHIM = `#!/bin/sh
# The board command of the Alto CLI (alto setup): the Board's commands, as alto board runs them.
command -v alto >/dev/null 2>&1 || { echo "board: the Alto CLI isn't installed any more (this is its board shim). Remove $0, or install it again." >&2; exit 127; }
exec alto board "$@"
`;
/** The marker line of the shim before the CLI was alto (AUI-1052): such a shim is this CLI's too, and is rewritten. */
const OLD_SHIM_MARK = "# The board command of the appOS CLI (" + "appos setup): the Board's commands, as " + "appos board runs them.";

/** Whether a file is an inbox shim alto wrote: this text, or an older one with the same header line. */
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
    if (argv1 && !runsThisCli(alto, argv1)) return undefined;
    accessSync(dir, constants.W_OK);
  } catch {
    return undefined;
  }
  return dir;
}

/** Writes the inbox shim when `board` is free; says what it did, or why not. */
export function installShim(): { shim?: string; note: string } {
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
 * An inbox shim of this CLI's that still runs appos (written before AUI-1052, which dropped that command): rewritten to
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

/** Whether `board` on the PATH is this CLI's shim (or there is none): the board plugin's hooks would run alto then. */
export function boardIsAlto(): boolean {
  const board = onPath("board");
  return !board || isShim(board);
}

/**
 * The command the plugin's hooks and monitor run, `alto`, as the PATH finds it: a note when there is none, or when it
 * isn't this CLI (another one first on the PATH: an older install, a checkout's script linked by hand); else undefined.
 */
export function otherAlto(): string | undefined {
  const argv1 = process.argv[1];
  const found = onPath("alto");
  if (!found) {
    if (argv1 && basename(argv1) === "alto") return `alto isn't on the PATH, so the plugin's hooks and monitor won't find it. This CLI runs as ${argv1}: put ${dirname(argv1)} on the PATH, or a script on it named alto that runs ${argv1}.`;
    return "alto isn't on the PATH, so the plugin's hooks and monitor won't find it: put the folder npm installs global commands in on the PATH.";
  }
  if (!argv1) return undefined;
  try {
    if (!runsThisCli(found, argv1)) return `Another alto comes first on your PATH (${found}), so the plugin's hooks and monitor would run it, not this CLI (${argv1}). Remove it, or put ${dirname(argv1)} before it.`;
  } catch {
    return undefined;
  }
  return undefined;
}

function runsThisCli(file: string, argv1: string): boolean {
  return realpathSync(file) === realpathSync(argv1) || realpathSync(file).startsWith(CLI_DIR) || wraps(file, argv1);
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
