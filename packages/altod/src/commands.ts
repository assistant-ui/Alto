import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** A POSIX shell can't escape a single quote inside single quotes. Close, escape it, then reopen. */
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** How this altod is run, from any folder: nothing puts an `altod` command on the PATH (README.md). */
export const ALTOD = `node ${quoted(fileURLToPath(new URL("cli.ts", import.meta.url)))}`;

/** A command to paste in any folder. `data` is the folder it was given, or "<copy>", which the reader fills in. */
export function altodCommand(
  command: "init" | 'init --name "Your Name"' | "start" | "passwd" | "devices" | "revoke <device>",
  data?: string,
): string {
  const base = `${ALTOD} ${command}`;
  return data === undefined ? base : `${base} --data ${quoted(data === "<copy>" ? data : resolve(data))}`;
}
