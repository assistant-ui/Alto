/**
 * The developer commands (docs/appos-cli.md, section 10, step 10): `appos push`, `appos dev`, `appos publish` and the rest
 * are appOS's scripts/appos.mjs, so one `appos` does both. This runs that script with the same arguments: the one in
 * the appOS checkout the command runs in (its own build of the tools, as `node scripts/appos.mjs` there), else the copy
 * this package ships (dev-tool/appos.mjs: the same script built into one file with no dependencies at pack time, as
 * /__appos/cli.mjs serves it), which works anywhere.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The script's commands. */
export const DEV_COMMANDS = new Set(["push", "dev", "sign", "pack", "publish", "promote", "prune", "keygen", "origin", "secrets", "git-credential", "git-setup"]);

const SHIPPED = resolve(dirname(fileURLToPath(import.meta.url)), "../dev-tool/appos.mjs");

/** The script to run from `cwd`: the enclosing appOS checkout's, else the shipped copy; undefined when there is neither. */
export function devTool(cwd = process.cwd(), shipped = SHIPPED): string | undefined {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const script = join(dir, "scripts/appos.mjs");
    if (existsSync(script)) {
      try {
        if ((JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string }).name === "appos") return script;
      } catch {
        // Not the appOS repo's package.json: keep looking up.
      }
    }
    if (dirname(dir) === dir) break;
  }
  return existsSync(shipped) ? shipped : undefined;
}

/** Runs it with the command and its arguments, its output as its own; its exit code. */
export async function runDevTool(argv: string[], io: { err: (text: string) => void }, given?: string | null): Promise<number> {
  // null: there is none (a test's way to say so); undefined: find it.
  const script = given === undefined ? devTool() : given;
  if (!script) {
    io.err("appos: this install has no developer tool. Run it from an appOS checkout (node scripts/appos.mjs), or reinstall the appOS CLI.");
    return 1;
  }
  const child = spawn(process.execPath, [script, ...argv], { stdio: "inherit" });
  return new Promise((done) => {
    child.on("error", (error) => (io.err(`appos: ${error.message}`), done(1)));
    child.on("exit", (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}
