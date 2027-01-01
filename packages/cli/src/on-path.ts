import { existsSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { onPath } from "./proc.ts";
import { CLI_DIR } from "./update.ts";

/** The second line of the command named board that `alto setup` put beside alto until January 2027, and of the one from before the Alto rename. */
const BOARD_COMMAND = /^# The board command of the (?:Alto CLI \(alto|appOS CLI \(appos) setup\):/;

/** Removes that command: nothing runs by that name any more. Another program's `board` stays. Called with every command; never throws. */
export function removeBoardCommand(): void {
  try {
    const board = onPath("board");
    if (board && BOARD_COMMAND.test(readFileSync(board, "utf8").split("\n")[1] ?? "")) rmSync(board);
  } catch {
    // Left for the next command.
  }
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
