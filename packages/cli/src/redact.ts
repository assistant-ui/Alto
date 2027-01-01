/**
 * `alto inbox redact <message id> --text-file <path | ->` (AUI-374): a secret pasted into a message by mistake, out of every
 * copy the inbox (or the workspace, for a session's message) keeps. The secret is read from a file or stdin, never the
 * command line (argv is in the shell's history and every process listing), and is never printed: what comes back is
 * where, and how many copies went.
 *
 * The caller names the inbox: `--board <PREFIX>` (one attached here or linked in the workspace), `--board TRIAGE` the
 * workspace, for a session's message. A name that can mean more than one is refused (places.ts placesNamed). It is never searched for: any inbox could say that it has the message, and would
 * get the secret. Which one it is, is said before the secret is read, and it is asked with no text first (`check`), so a
 * wrong name sends the secret nowhere.
 */
import { readFileSync } from "node:fs";
import { Usage } from "./args.ts";
import type { Attached } from "./boards.ts";
import { Refused, type OnWait } from "./client.ts";
import { TRIAGE_LANE } from "./triage.ts";
import { placesNamed, type Linked } from "./places.ts";
import type { WorkspaceClient } from "./workspace.ts";

/** The shortest and longest secret an inbox takes out (board-threads lib/redact.ts MIN_SECRET, MAX_SECRET). */
const MIN_SECRET = 8;
const MAX_SECRET = 4096;

/** A place a message may be: an inbox (message.redact) or the workspace (session.redact). */
type RedactPlace =
  | { kind: "board"; prefix: string; host: string; client: Pick<Attached["client"], "command"> }
  | { kind: "workspace"; prefix: typeof TRIAGE_LANE; client: Pick<WorkspaceClient, "sessionCommand"> };

export type Redacted = { place: string; workspace?: true; message: string; task?: string; session?: string; messages: number; copies: number };

/**
 * The secret, from `path` (`-`: stdin): one trailing line break dropped (a file's, an `echo`'s). Checked for length
 * here so a wrong file is refused before anything is sent; the inbox checks again.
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

/** Not there: no such message (an inbox's not_found, a workspace's no-message). */
const notThere = (error: unknown) => error instanceof Refused && (error.code === "not_found" || error.code === "no-message");

/** Takes the secret (`read`) out of the message in the inbox `wanted` names, which it says first (`say`); the answer gives the counts, never the secret. */
export async function redact(onWait: OnWait, id: string, read: () => string, wanted: string, workspace: WorkspaceClient | undefined, linked: Linked, say: (line: string) => void): Promise<Redacted> {
  const own: RedactPlace | undefined = workspace && { kind: "workspace", prefix: TRIAGE_LANE, client: workspace };
  const { places: [place] } = await placesNamed(onWait, wanted, own, (b): RedactPlace => ({ kind: "board", prefix: b.prefix, host: new URL(b.entry.url).host, client: b.client }), linked, { strict: true });
  const where = place!.kind === "workspace" ? "your workspace" : `${place!.prefix} (${place!.host})`;
  say(`The secret goes to ${where}, for its message ${id}.`);
  const secret = read();
  const absent = (error: unknown) => {
    throw notThere(error) ? new Refused({ code: "not_found", status: 404, message: `No message ${id} in ${where}. The secret wasn't sent.` }) : error;
  };
  if (place!.kind === "workspace") {
    const { client } = place!;
    await client.sessionCommand("session.redact", { id, check: true }).catch(absent);
    const r = await client.sessionCommand("session.redact", { id, text: secret });
    return { place: TRIAGE_LANE, workspace: true, message: r.message?.id ?? id, ...(r.message?.session && { session: r.message.session }), messages: r.redacted?.messages ?? 0, copies: r.redacted?.copies ?? 0 };
  }
  const { client, prefix } = place!;
  await client.command("message.redact", { message: id, check: true }).catch(absent);
  const { value } = await client.command<{ message: string; task: string; messages: number; copies: number }>("message.redact", { message: id, text: secret });
  return { place: prefix, message: value.message, task: value.task, messages: value.messages, copies: value.copies };
}

/** The line `alto inbox redact` prints. */
export function redactedText(r: Redacted): string {
  const where = r.workspace ? `your session's thread${r.session ? ` (${r.session})` : ""}` : `${r.task ?? "the inbox"} on ${r.place}`;
  return `Took the secret out of ${r.message} in ${where}: ${r.messages === 1 ? "1 message" : `${r.messages} messages`}, ${r.copies === 1 ? "1 copy" : `${r.copies} copies`} in all now read [redacted].`;
}
