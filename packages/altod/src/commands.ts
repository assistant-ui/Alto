import { extname, join, resolve } from "node:path";

/** A POSIX shell can't escape a single quote inside single quotes. Close, escape it, then reopen. */
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** How this altod is run, from any folder: from a checkout, or one project's node_modules, no `altod` command is on the PATH (README.md). */
export const ALTOD = `node ${quoted(join(import.meta.dirname, `cli${extname(import.meta.filename)}`))}`;

/** A command to paste in any folder. */
export function altodCommand(
  command: "init" | 'init --name "Your Name"' | "start" | "passwd" | "devices" | "revoke <device>",
  data?: string,
): string {
  const base = `${ALTOD} ${command}`;
  return data === undefined ? base : `${base} --data ${quoted(resolve(data))}`;
}
