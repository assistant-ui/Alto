// A copy of assistant-ui/board packages/cli/src/stdin-text.ts at f361c8d0b25938bc2726bf98ccf9bdd89d774b7c: change it there, then pnpm -C packages/cli sync:board.
/**
 * `-` in place of a text is that text read from stdin: `board note KEY - < note.txt`, `board step done KEY 2 --result -`,
 * `board reply KEY -`, `board session say -`. So a long text, or one with quotes, never has to pass through a shell's
 * quoting. One trailing line break is dropped (a file's, an `echo`'s). Empty stdin is refused before anything is sent:
 * a pipe that carried nothing (the command before it failed) never writes an empty note or a "-".
 *
 * Only an argument that is `-` alone, before any `--`; at most one. A file flag's `-` (`--set-file -`, `--text-file -`,
 * `--file -`, the Alto CLI's `--<any text>-file -`) is left to its command, which reads stdin itself.
 */
import { cmd } from "./edition.ts";
import { readFileSync } from "node:fs";
import { Usage } from "./args.ts";

/** The flags whose value names a file (`-`: stdin), read by their own command. */
const FILE_FLAG = /^--([\w-]+-)?file$/;

/** Said when `-` was given and nothing came on stdin. */
export const EMPTY_STDIN = `Nothing came on stdin: - reads the text from stdin (${cmd("note")} KEY - < note.txt). Nothing was written.`;

export function textFromStdin(argv: string[], read: () => string = () => readFileSync(0, "utf8")): string[] {
  const end = argv.indexOf("--");
  const at = argv.flatMap((arg, i) => (arg === "-" && (end < 0 || i < end) && !FILE_FLAG.test(argv[i - 1] ?? "") ? [i] : []));
  if (!at.length) return argv;
  if (at.length > 1) throw new Usage("Only one text can come from stdin: give - once. Nothing was written.");
  let text: string;
  try {
    text = read();
  } catch (error) {
    throw new Usage(`Can't read stdin: ${(error as Error).message}. Nothing was written.`);
  }
  if (!text.trim()) throw new Usage(EMPTY_STDIN);
  return argv.with(at[0]!, text.replace(/\r?\n$/, ""));
}
