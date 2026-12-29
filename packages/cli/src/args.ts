// A copy of assistant-ui/board packages/cli/src/args.ts at 5e205fcfc914e44528c2152ccb21d0399c287ca5: change it there, then pnpm -C packages/cli sync:board.
import { cmd } from "./edition.ts";

/**
 * `--flag value`, `--flag=value` and bare `--flag` (true); everything else is a positional. `--` ends the flags. A flag
 * given twice keeps its last value in `flags`; `all` has every value in order (`flags()`: `--review a --review b`).
 */
export type Args = { _: string[]; flags: Record<string, string | true>; all?: [name: string, value: string][] };

export function parseArgs(argv: string[], booleans: readonly string[] = []): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith("--") || arg.length === 2) {
      out._.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
    if (eq > 0) out.flags[name] = arg.slice(eq + 1);
    else if (booleans.includes(name) || i + 1 >= argv.length || argv[i + 1]!.startsWith("--")) out.flags[name] = true;
    else out.flags[name] = argv[++i]!;
    const v = out.flags[name];
    if (typeof v === "string") (out.all ??= []).push([name, v]);
  }
  return out;
}

/** Every value the repeatable flags were given, in the order given, each with its flag's name. */
export const flags = (args: Args, ...names: string[]): [name: string, value: string][] => (args.all ?? []).filter(([n]) => names.includes(n));

export const flag = (args: Args, name: string): string | undefined => (typeof args.flags[name] === "string" ? (args.flags[name] as string) : undefined);
export const has = (args: Args, name: string) => args.flags[name] !== undefined;

export class Usage extends Error {}

/**
 * The flags that take no value, for every command: the CLI's own and the board's (apps/board/src/actor/cli.ts) parse a
 * command line the same way, so `--start Fix the login` is a flag and a title wherever the command runs.
 */
export const BOOLEANS = ["accept", "none", "alone", "all", "json", "mine", "everyone", "urgent", "not-urgent", "start", "backlog", "top", "bosun", "help", "dev", "save", "quiet", "waiting", "force", "multi", "other", "end", "back", "no-session", "headless", "background", "monitor", "running", "clear", "skips-review", "drop", "burn", "when-done"];

/** The flags every command takes. */
const EVERY_COMMAND = ["json", "help"];

/** A help text's lines for a command: each entry whose first line names it, with the lines that go on under it. */
export function usageIn(help: string, name: string): string {
  const entries: string[][] = [];
  for (const line of help.split("\n")) {
    if (/^ {2}board /.test(line)) entries.push([line]);
    else if (/^ {3,}\S/.test(line) && entries.length) entries.at(-1)!.push(line);
    else entries.push([]);
  }
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = (head: RegExp) =>
    entries
      .filter((e) => e.length && head.test(e[0]!.trim()))
      .map((e) => e.join("\n"))
      .join("\n");
  // Else a command after a bare `|` on another's line (`board login … | logout …`).
  return found(new RegExp(`(^|\\| )board ${escaped}( |$)`)) || found(new RegExp(`\\| ${escaped}( |$)`));
}

/**
 * Refuses a flag the command `name` doesn't take (`known`, and EVERY_COMMAND's), with its `usage`: dropped without a
 * word, it lost what the caller asked for while the command said it worked.
 */
export function refuseUnknownFlags(name: string, args: Args, known: readonly string[], usage: string): void {
  const unknown = Object.keys(args.flags).filter((f) => !known.includes(f) && !EVERY_COMMAND.includes(f));
  if (!unknown.length) return;
  const takes = [...known, ...EVERY_COMMAND].map((f) => `--${f}`).join(", ");
  throw new Usage(`${cmd(name)} doesn't take ${unknown.map((f) => `--${f}`).join(", ")}. It takes: ${takes}.${usage ? `\n${usage}` : ""}\nSee: ${cmd("help")}`);
}
