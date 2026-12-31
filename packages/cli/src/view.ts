import { readFileSync } from "node:fs";
import { Usage, has, type Args } from "./args.ts";
import { cmd } from "./edition.ts";

export const VIEW_HELP = `A .view.json file describes a view in an entry from your owner's agent.
                                       Run ${cmd("views")} to see how to make one.`;

export const isView = (name: string) => /\.view\.json$/i.test(name.trim());

export function viewRefusal(text: string, names: string[]) {
  if (!text.trim() && names.some(isView)) return "The entry's text has to say by itself what the view shows.";
}

export function checkViewSize(name: string, size: number) {
  if (size > 80 * 1024) throw new Usage(`${name} is over 80 KB, the most a view file can be.`);
}

export function viewCheck(name: string, bytes: Buffer) {
  checkViewSize(name, bytes.length);
  try {
    return ["check", "--text", new TextDecoder("utf-8", { fatal: true }).decode(bytes)];
  } catch {
    throw new Usage(`${name} isn't UTF-8 text.`);
  }
}

/** Only this machine can read the path. The board checks the same text it gets for a reply's view. */
export function viewArgs(args: Args, words: string[]) {
  const [sub, path] = args._;
  if (sub !== "check" || path === undefined || args._.length !== 2 || has(args, "help") || has(args, "text")) return words;
  const name = path === "-" ? "stdin" : path;
  let bytes: Buffer;
  try {
    bytes = readFileSync(path === "-" ? 0 : path);
  } catch (error) {
    throw new Usage(`Can't read ${name}: ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : (error as Error).message}.`);
  }
  const flags = Object.entries(args.flags).flatMap(([key, value]) => value === true ? [`--${key}`] : [`--${key}`, value]);
  return [...viewCheck(name, bytes), ...flags];
}
