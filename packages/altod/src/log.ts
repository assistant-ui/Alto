import { cutUntrimmed } from "../../protocol/src/cut.ts";

export type FileLog = (id: string, line: string) => void;

/** What this log takes of the lines each file's app prints and its boxes' errors, of each file's schedule errors, and of each app's page errors, in LOG_MS from the first. */
const LOG_BYTES = 256 * 1024;
/** The most of one such line, in characters: what Pinboard's sandbox cuts a printed line to. */
const LOG_LINE = 16_384;
/** The most errors to print in one cause chain, including the original. */
const LOG_ERRORS = 32;
const LOG_MS = 5 * 60_000;

// oxlint-disable-next-line no-control-regex -- control characters are what this finds.
const UNPRINTABLE = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Text an app wrote, safe to print on the owner's terminal: control characters (escape sequences, a newline that would
 * start a forged log line) and bidi overrides shown as escapes.
 */
export function printable(text: string): string {
  return text.replace(UNPRINTABLE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * The lines apps write to altod's log, each after whose it is (`from`). Past LOG_BYTES in LOG_MS the rest of `from`'s
 * are dropped, and one line then says how many: nothing trims the log, and an app may print in a loop.
 */
export function createAppLog(log: (line: string) => void) {
  const recent = new Map<string, { left: number; dropped: number; timer: NodeJS.Timeout }>();
  const end = (from: string) => {
    const { dropped, timer } = recent.get(from)!;
    clearTimeout(timer);
    recent.delete(from);
    if (dropped > 0) log(`${from}: ${dropped} more line${dropped === 1 ? "" : "s"} left out: at most ${LOG_BYTES / 1024} KB is logged in ${LOG_MS / 60_000} minutes.`);
  };
  return {
    line(from: string, line: string) {
      let r = recent.get(from);
      if (!r) recent.set(from, (r = { left: LOG_BYTES, dropped: 0, timer: setTimeout(end, LOG_MS, from).unref() }));
      const text = `${from}: ${line.length > LOG_LINE ? `${cutUntrimmed(line, LOG_LINE)} [cut at ${LOG_LINE} characters]` : line}`;
      if (r.dropped === 0) r.left -= Buffer.byteLength(`[altod] ${printable(text)}\n`);
      if (r.left < 0) r.dropped++;
      else log(text);
    },
    /** Says now what was left out: altod is stopping. */
    close() {
      for (const from of [...recent.keys()]) end(from);
    },
  };
}

/** An error, safe to print: its message, which an app may have written, on one line, and its stack's own lines as they are. */
export function printableError(e: unknown): string {
  const seen = new Set<Error>();
  let result = "";
  try {
    while (e instanceof Error) {
      if (seen.has(e)) return result + "[circular cause]";
      if (seen.size >= LOG_ERRORS) return result + "[further causes omitted]";
      seen.add(e);
      const { message, stack = "", cause } = e;
      const text = stack.includes(message)
        ? stack.replace(message, () => printable(message))
        : printable(`${String(e)} ${stack}`);
      result += text.split("\n").map(printable).join("\n");
      if (cause === undefined) return result;
      result += "\ncaused by ";
      e = cause;
    }
    return result + printable(String(e));
  } catch {
    return result + "[unprintable value]";
  }
}
