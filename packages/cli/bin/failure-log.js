// A CLI's failures, for whoever watches this machine (nomOS Server reads ~/.local/state/<tool>/cli-errors.log as error
// cases), mint's from the repository (its own files are anywhere in it): one line each, its time, the command's name (its first words, never its arguments or values) and what
// happened: the exit code, or a crash's error class and the file it came from. Never throws.
//
// Alto's CLIs share one exit-code rule: 0 done, 1 failed (logged), 2 the caller's mistake (a usage error, signed out,
// a refusal of what was asked: not logged). A 5xx or 429 answer is a failure (1), never the caller's mistake. pnpm land (packages/land) writes its failed lands to land-failures.log the same way.
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

/** The command's name: up to two leading words that look like subcommands. */
export function commandName(tool, argv) {
  const words = [];
  for (const a of argv) {
    if (words.length === 2 || !/^[a-z][a-z0-9-]{0,30}$/.test(a)) break;
    words.push(a);
  }
  return [tool, ...words].join(" ");
}

/**
 * A crash as a line says it: the error's class, and the file of its first frame inside the CLI's own package (`root`:
 * its folder, or the one file a bundled CLI is), relative to it: never a dependency's, wherever the CLI is installed
 * (an npm install's is under node_modules too). The home folder, wherever it still shows, is ~: a line never carries
 * the person's name.
 */
export function crashText(error, root) {
  const name = error instanceof Error ? error.name || "Error" : typeof error;
  let frame;
  // A root above the home folder (/Users, /) would name the home folder: no frame then.
  const home = process.env.HOME || homedir();
  const lines = root && !(home && `${home}/`.startsWith(`${root.replace(/\/$/, "")}/`)) && error instanceof Error ? (error.stack ?? "").split("\n") : [];
  for (const line of lines) {
    const path = /(?:\(|at |@)(?:file:\/\/)?(\/[^\s()]+?)(?::\d+){1,2}\)?$/.exec(line.trim())?.[1];
    const rest = path === root ? basename(root) : path?.startsWith(`${root}/`) ? path.slice(root.length + 1) : undefined;
    if (rest && !rest.includes("node_modules/")) {
      frame = rest;
      break;
    }
  }
  return withoutHome(`crashed: ${name}${frame ? ` at ${frame}` : ""}`);
}

/** `text` with the home folder as ~. */
export function withoutHome(text, home = process.env.HOME || homedir()) {
  return home && home !== "/" ? text.split(home).join("~") : text;
}

/** Whether failures are logged: not under tests (NOMOS_NO_REPORT=1, which nomOS's test runner sets; node --test's NODE_TEST_CONTEXT, NODE_ENV=test, VITEST). */
export const reporting = (env = process.env) => !env.NOMOS_NO_REPORT && !env.NODE_TEST_CONTEXT && env.NODE_ENV !== "test" && !env.VITEST;

/** One line, with its time, in `<state>/<tool>/<file>`; never throws (nowhere to write: the failure is the command's own to say). */
export function appendFailure(tool, file, line) {
  if (!reporting()) return;
  try {
    const dir = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), tool);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, file), `${new Date().toISOString()} ${withoutHome(line)}\n`);
  } catch {}
}

export function logFailure(tool, argv, what) {
  appendFailure(tool, "cli-errors.log", `${commandName(tool, argv)}: ${what}`);
}
