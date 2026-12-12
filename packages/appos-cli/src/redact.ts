// A copy of assistant-ui/board packages/cli/src/redact.ts at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * `board redact <message id> --text-file <path | ->` (AUI-374): a secret pasted into a message by mistake, out of every
 * copy the board (or the workspace, for a session's message) keeps. The secret is read from a file or stdin, never the
 * command line (argv is in the shell's history and every process listing), and is never printed: what comes back is
 * where, and how many copies went.
 *
 * Where the message is: each place is asked first with no text (`check`), the workspace first (a session's message),
 * then each attached board; the secret goes only to the place that has the message, never to the others.
 * `--board <PREFIX>` asks that board alone; `--board INBOX` the workspace alone.
 */
import { readFileSync } from "node:fs";
import { Usage } from "./args.ts";
import { NONE, type Attached } from "./boards.ts";
import { Refused } from "./client.ts";
import { INBOX_LANE } from "./inbox.ts";
import type { WorkspaceClient } from "./workspace.ts";

/** The shortest and longest secret a board takes out (board-threads lib/redact.ts MIN_SECRET, MAX_SECRET). */
const MIN_SECRET = 8;
const MAX_SECRET = 4096;

/** A place a message may be: a board (message.redact) or the workspace (session.redact). */
export type RedactPlace =
  | { kind: "board"; prefix: string; client: Pick<Attached["client"], "command"> }
  | { kind: "workspace"; prefix: typeof INBOX_LANE; client: Pick<WorkspaceClient, "sessionCommand"> };

export type Redacted = { place: string; message: string; task?: string; session?: string; messages: number; copies: number };

/**
 * The secret, from `path` (`-`: stdin): one trailing line break dropped (a file's, an `echo`'s). Checked for length
 * here so a wrong file is refused before anything is sent; the board checks again.
 */
export function readSecret(path: string, read: (path: string | 0) => string = (p) => readFileSync(p, "utf8")): string {
  let text: string;
  try {
    text = read(path === "-" ? 0 : path);
  } catch (error) {
    throw new Usage(`Can't read ${path === "-" ? "stdin" : path}: ${(error as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : (error as Error).message}.`);
  }
  const secret = text.replace(/\r?\n$/, "");
  if (secret.trim().length < MIN_SECRET) throw new Usage(`The text to take out is ${secret.trim().length ? "shorter than" : "empty, not"} ${MIN_SECRET} characters: a secret is at least that long. Nothing was sent.`);
  if (secret.length > MAX_SECRET) throw new Usage(`The text to take out is longer than ${MAX_SECRET} characters. Nothing was sent.`);
  return secret;
}

/** The places to ask, in order, for `--board` (or none) over what is attached here. */
export function redactPlaces(wanted: string | undefined, boards: Attached[], workspace: WorkspaceClient | undefined): RedactPlace[] {
  const own: RedactPlace | undefined = workspace && { kind: "workspace", prefix: INBOX_LANE, client: workspace };
  const upper = wanted?.toUpperCase();
  if (upper === INBOX_LANE) {
    if (!own) throw new Usage("No workspace of yours is attached here. Run: board workspace attach <url>");
    return [own];
  }
  const asBoard = (b: Attached): RedactPlace => ({ kind: "board", prefix: b.prefix, client: b.client });
  if (upper) {
    const found = boards.find((b) => b.prefix === upper);
    if (!found) throw new Usage(`No attached board has the prefix ${upper}. Attached: ${[...boards.map((b) => b.prefix), ...(own ? [`${INBOX_LANE} (your workspace)`] : [])].join(", ") || "none"}.`);
    return [asBoard(found)];
  }
  if (!own && !boards.length) throw new Usage(NONE);
  return [...(own ? [own] : []), ...boards.map(asBoard)];
}

/** Not there: no such message (or a workspace or board from before redact, which doesn't know the command). */
const notThere = (error: unknown) =>
  error instanceof Refused && (error.code === "not_found" || error.code === "no-message" || error.code === "not-found" || (error.code === "invalid" && /Not a board command/.test(error.message)) || error.code === "unknown-command");

/** Where the message is: the first place whose check finds it. */
async function locate(id: string, places: RedactPlace[]): Promise<{ place: RedactPlace; task?: string; session?: string }> {
  const failed: { prefix: string; error: unknown }[] = [];
  for (const place of places) {
    try {
      if (place.kind === "workspace") {
        const r = await place.client.sessionCommand("session.redact", { id, check: true });
        return { place, ...(r.message?.session && { session: r.message.session }) };
      }
      const { value } = await place.client.command<{ message: string; task: string }>("message.redact", { message: id, check: true });
      return { place, task: value.task };
    } catch (error) {
      if (places.length === 1 && !notThere(error)) throw error;
      if (!notThere(error)) failed.push({ prefix: place.prefix, error });
    }
  }
  const where = places.map((p) => (p.kind === "workspace" ? "your workspace" : p.prefix)).join(", ");
  if (failed.length) throw new Error(`No message ${id} found in ${where}; ${failed.map((f) => `${f.prefix} couldn't be asked (${f.error instanceof Error ? f.error.message : String(f.error)})`).join("; ")}. Nothing was sent.`);
  throw new Refused({ code: "not_found", status: 404, message: `No message ${id} in ${where}. Nothing was sent. (A board from before board redact can't take one out yet.)` });
}

/** Takes the secret out where the message is; the answer names the place and the counts, never the secret. */
export async function redact(id: string, secret: string, places: RedactPlace[]): Promise<Redacted> {
  const { place, task, session } = await locate(id, places);
  if (place.kind === "workspace") {
    const r = await place.client.sessionCommand("session.redact", { id, text: secret });
    return { place: INBOX_LANE, message: r.message?.id ?? id, ...((r.message?.session ?? session) && { session: r.message?.session ?? session }), messages: r.redacted?.messages ?? 0, copies: r.redacted?.copies ?? 0 };
  }
  const { value } = await place.client.command<{ message: string; task: string; messages: number; copies: number }>("message.redact", { message: id, text: secret });
  return { place: place.prefix, message: value.message, task: value.task ?? task, messages: value.messages, copies: value.copies };
}

/** The line `board redact` prints. */
export function redactedText(r: Redacted): string {
  const where = r.place === INBOX_LANE ? `your session's thread${r.session ? ` (${r.session})` : ""}` : `${r.task ?? "the board"} on ${r.place}`;
  return `Took the secret out of ${r.message} in ${where}: ${r.messages === 1 ? "1 message" : `${r.messages} messages`}, ${r.copies === 1 ? "1 copy" : `${r.copies} copies`} in all now read [redacted].`;
}
