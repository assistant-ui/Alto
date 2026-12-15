// A copy of assistant-ui/board packages/cli/src/proc.ts at fd6ca09ed085161bfa55d93c9b5ed2eff49f67b8: change it there, then pnpm -C packages/appos-cli sync:board.
/** Small process helpers the CLI's commands share: is a file a program, find one on the PATH, run one, is a pid alive. */
import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";

/** Whether `path` is a file this user may run. */
export const executable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** `name` in the first folder of `PATH` that has it as a program. */
export function onPath(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env.PATH ?? "").split(delimiter)) if (dir && executable(join(dir, name))) return join(dir, name);
  return undefined;
}

export type Ran = { code: number; out: string; err: string };

/** Runs a program to its end with no input, answering its exit code and output (127: it couldn't start). */
export function run(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<Ran> {
  return new Promise((done) => {
    const child = spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (error) => done({ code: 127, out, err: error.message }));
    child.on("close", (code) => done({ code: code ?? 1, out, err }));
  });
}

/** Whether a process runs with this pid (one of another user's counts: it is there, only not ours to signal). */
export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};
