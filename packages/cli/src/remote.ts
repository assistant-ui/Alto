// A copy of assistant-ui/board packages/cli/src/remote.ts at 5e205fcfc914e44528c2152ccb21d0399c287ca5: change it there, then pnpm -C packages/cli sync:board.
/**
 * A command this CLI doesn't have, run by the board it is for (AUI-437): the board's own commands
 * (apps/board/src/actor/cli.ts) through `POST <board url>/cli { command, args, cwd }`, with this CLI's sign-in for that
 * board and its agent and session (BoardClient.cli: the board runs it as them, as its API does). This file prints the
 * answer as it comes: application/x-ndjson, `{"out": text}` to stdout, `{"err": text}` to stderr, then `{"exit": n}`,
 * the exit code. It holds no list of the board's commands: a board that doesn't have one answers 404, and the command is
 * unknown here as before. One line asks something of this machine (Effects): `{"session": {"attach": key, "id"?}}`, a
 * task the board just filed into your session (your workspace is attached here, not to the board).
 *
 * Named no board with several attached, a command goes to each (runAcross, `across`): a board runs one that lists
 * across boards and refuses one for a single board before anything runs (409 one-board).
 *
 * The board's text is printed as text, never as terminal control: escape sequences and control characters (but tab and
 * newline) are dropped, and a line over MAX_LINE is left out with a note. A command carries one Idempotency-Key, by which
 * the board keys the writes it makes: sent again while its outcome is unknown (BoardClient.cli, runOnBoard), it writes
 * nothing twice. Nothing resumes: an answer that still ends before its exit code exits 75 (EX_TEMPFAIL).
 */
import { clip } from "./text.ts";
import { Refused, type BoardClient } from "./client.ts";

type Out = { out: (text: string) => void; err: (text: string) => void };

/** The longest line of the board's answer that is printed, in characters (a board's JSON fits in it many times). */
export const MAX_LINE = 8 * 1024 * 1024;
/** The exit code of an answer cut before the command ended (sysexits' EX_TEMPFAIL: try again). */
export const CUT = 75;

// Escape sequences: CSI (ESC [ … final byte), OSC (ESC ] … BEL or ESC \), DCS, SOS, PM and APC strings (ESC P, X, ^
// or _ … ESC \), and the two-character ones. Then what is left of control characters: C0 but tab and newline, DEL,
// and C1 (U+0080 to U+009F, among them the one-character CSI).
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]?|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[PX^_][^\x1b]*(?:\x1b\\)?|[ -/]*[0-~]?)/g;
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** Text from the board as it may be printed: no escape sequences, no control characters but tab and newline. */
export const printable = (text: string): string => text.replace(ESCAPES, "").replace(CONTROLS, "");
/** What a refusal or an error says, on one line, so that it reads as one thing said. Long enough for the board's longest. */
export const saidLine = (text: string, max = 600): string => printable(clip(text, max));

/** What a board's answer may ask of this machine: a task it filed, into your session (`id`: the one named). */
export type Effects = { attach?: (key: string, session?: string) => Promise<void> };

/** Prints one answer of POST /cli as it comes; answers its exit code (CUT, and says so, when it ended before giving one). */
export async function printAnswer(body: AsyncIterable<Uint8Array>, io: Out, effects: Effects = {}): Promise<number> {
  const exit = await readAnswer(body, io, effects);
  if (exit !== undefined) return exit;
  io.err(CUT_LINE);
  return CUT;
}

const CUT_LINE = "board: the board's answer ended before the command did, so it may or may not have run. Check, then run it again if it didn't.";

/** Prints one answer of POST /cli as it comes; answers its exit code, or undefined when it ended before giving one. */
async function readAnswer(body: AsyncIterable<Uint8Array>, io: Out, effects: Effects): Promise<number | undefined> {
  const decoder = new TextDecoder();
  let exit: number | undefined;
  let line = "";
  let over = false;
  const tooLong = () => io.err(`board: the board sent a line over ${MAX_LINE} characters; it is left out.`);
  const take = async (text: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    const said = parsed as { out?: unknown; err?: unknown; exit?: unknown; session?: unknown };
    if (typeof said.out === "string") io.out(printable(said.out));
    if (typeof said.err === "string") io.err(printable(said.err));
    const session = said.session as { attach?: unknown; id?: unknown } | undefined;
    if (session && typeof session === "object" && typeof session.attach === "string" && session.attach.length <= 40) {
      const id = typeof session.id === "string" && session.id.length <= 200 ? session.id : undefined;
      await effects.attach?.(session.attach, id).catch(() => {});
    }
    if (typeof said.exit === "number" && Number.isInteger(said.exit)) exit = Math.min(Math.max(said.exit, 0), 255);
  };
  /** A line's last part came: the line is taken, unless it was too long. */
  const end = async (part: string) => {
    const [whole, skipped] = [line + part, over];
    [line, over] = ["", false];
    if (skipped) return;
    if (whole.length > MAX_LINE) return tooLong();
    await take(whole);
  };
  /** More of a line that hasn't ended. */
  const more = (part: string) => {
    if (over) return;
    if (line.length + part.length > MAX_LINE) {
      over = true;
      line = "";
      tooLong();
    } else line += part;
  };
  try {
    for await (const chunk of body) {
      let text = decoder.decode(chunk, { stream: true });
      for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n")) {
        await end(text.slice(0, at));
        text = text.slice(at + 1);
      }
      more(text);
    }
    await end(decoder.decode());
  } catch {
    // The connection went: the answer was cut, unless it had ended.
  }
  return exit;
}

/** How many times a command whose answer was cut before it said anything is sent again, under its one key. */
const CUT_TRIES = 2;

/**
 * Runs `command` on the board, as `client`'s sign-in and identity; undefined when the board has no such command. One
 * `Idempotency-Key` for the whole run: an answer cut before it said anything (the board restarted under the command) is
 * asked for again under it, CUT_TRIES times, and the board writes nothing a second time. One cut after it printed
 * something is not asked again (its lines would print twice): it exits CUT, as before.
 */
export async function runOnBoard(client: BoardClient, command: string, args: string[], io: Out, options: { cwd?: string; effects?: Effects } = {}): Promise<number | undefined> {
  const key = crypto.randomUUID();
  for (let tries = 0; ; tries++) {
    const response = await client.cli(command, args, options.cwd ?? process.cwd(), { key });
    if (!response) return undefined;
    let said = false;
    const heard: Out = { out: (text) => ((said = true), io.out(text)), err: (text) => ((said = true), io.err(text)) };
    const attach = options.effects?.attach;
    const effects: Effects = attach ? { attach: (task, session) => ((said = true), attach(task, session)) } : {};
    const exit = await readAnswer(response.body as unknown as AsyncIterable<Uint8Array>, heard, effects);
    if (exit !== undefined) return exit;
    if (said || tries >= CUT_TRIES) {
      io.err(CUT_LINE);
      return CUT;
    }
  }
}

/**
 * A board answered that the command is for one board (sent to each, none named): the caller sends it to the board of
 * the task `key` it names (the board knows where its command names one), or says to name a board.
 */
export class OneBoard extends Error {
  readonly key?: string;
  constructor(key?: string) {
    super("for one board");
    if (key) this.key = key;
  }
}

/** An attached board, for runAcross. */
type AcrossBoard = { prefix: string; name: string; client: BoardClient };
type Said = { out: string } | { err: string };
type Answer = { board: AcrossBoard } & ({ said: Said[]; exit: number; join: string | null } | { missing: true } | { error: unknown });

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** One board's JSON into the others': arrays joined, the first board's value for anything else. */
function mergeInto(into: Record<string, unknown>, value: Record<string, unknown>) {
  for (const [k, v] of Object.entries(value)) {
    const had = into[k];
    if (Array.isArray(had) && Array.isArray(v)) into[k] = [...had, ...v];
    else if (!(k in into)) into[k] = v;
  }
}
const objectOf = (text: string): Record<string, unknown> | undefined => {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * A command that names no board, with several attached: on each (`across`), at once. A board runs it if it lists across
 * boards (board tasks), else refuses it before anything runs (409 one-board): then OneBoard, with the task key the
 * command names when it names one (data.key), and nothing ran anywhere. The answers print in the order the boards are
 * attached, each one's stdout a blank line after the last; a board that can't be read says why in its place ("<name>
 * (<PREFIX>): not read. <why>") and the others still print. With --json, the boards' JSON objects are one (their arrays
 * joined) and a board not read is in its `unread`. A board whose answer says `x-board-across: lines` has its lines
 * printed one after another instead, its --json objects each on its line (a board not read: `{"board", "error"}` in its
 * place). Exits 0 when any board's command did, else 1, or 2 when every board refused it; a usage mistake, the same on every board, is said once.
 * Undefined when no board has it.
 */
export async function runAcross(boards: AcrossBoard[], command: string, args: string[], io: Out, options: { json?: boolean; cwd?: string } = {}): Promise<number | undefined> {
  const cwd = options.cwd ?? process.cwd();
  const answers: Answer[] = await Promise.all(
    boards.map(async (board): Promise<Answer> => {
      try {
        const response = await board.client.cli(command, args, cwd, { across: true });
        if (!response) return { board, missing: true };
        const said: Said[] = [];
        const exit = await printAnswer(response.body as unknown as AsyncIterable<Uint8Array>, { out: (t) => said.push({ out: t }), err: (t) => said.push({ err: t }) });
        return { board, said, exit, join: response.headers.get("x-board-across") };
      } catch (error) {
        return { board, error };
      }
    }),
  );
  const oneBoard = answers.flatMap((a) => ("error" in a && a.error instanceof Refused && a.error.code === "one-board" ? [a.error] : []));
  if (oneBoard.length) {
    const key = oneBoard.map((e) => e.data?.key).find((k): k is string => typeof k === "string" && k.length <= 40);
    throw new OneBoard(key);
  }
  if (answers.every((a) => "missing" in a)) return undefined;
  const replay = (said: Said[]) => said.forEach((l) => ("out" in l ? io.out(l.out) : io.err(l.err)));
  const ran = answers.flatMap((a) => ("said" in a ? [a] : []));
  // Every board refused it alike (a usage error, which each says the same): said once. A refusal is the caller's too (2).
  const refused = ran.length === answers.length && ran.every((a) => a.exit === 2);
  if (refused && ran.every((a) => JSON.stringify(a.said) === JSON.stringify(ran[0]!.said))) {
    replay(ran[0]!.said);
    return 2;
  }
  const why = (a: Answer): string => {
    if ("missing" in a) return `It has no command ${command}.`;
    if ("error" in a) return messageOf(a.error);
    const lines = a.said.map((l) => ("out" in l ? l.out : l.err));
    return lines.map((l) => objectOf(l)?.message).find((m): m is string => typeof m === "string") ?? lines.join(" ");
  };
  const ok = answers.some((a) => "said" in a && a.exit === 0);
  // Each board's lines one after another, as the command printed them for each board in turn.
  if (ran.some((a) => a.join === "lines")) {
    for (const a of answers) {
      if ("said" in a) replay(a.said);
      else if (options.json) io.out(JSON.stringify({ board: a.board.prefix, error: why(a) }));
      else io.out(`${a.board.name} (${a.board.prefix}): not read. ${why(a)}`);
    }
    return ok ? 0 : refused ? 2 : 1;
  }
  if (options.json) {
    const merged: Record<string, unknown> = {};
    const unread: { board: string; error: string }[] = [];
    for (const a of answers) {
      if (!("said" in a) || a.exit !== 0) {
        unread.push({ board: a.board.prefix, error: why(a) });
        continue;
      }
      for (const l of a.said) {
        if ("err" in l) io.err(l.err);
        else {
          const value = objectOf(l.out);
          if (value) mergeInto(merged, value);
          else io.out(l.out);
        }
      }
    }
    io.out(JSON.stringify({ ...merged, ...(unread.length && { unread }) }));
    return ok ? 0 : refused ? 2 : 1;
  }
  let printed = false;
  const out = (text: string, first: boolean) => {
    if (first && printed) io.out("");
    printed = true;
    io.out(text);
  };
  for (const a of answers) {
    if (!("said" in a)) {
      out(`${a.board.name} (${a.board.prefix}): not read. ${why(a)}`, true);
      continue;
    }
    let first = true;
    for (const l of a.said) {
      if ("err" in l) io.err(l.err);
      else {
        out(l.out, first);
        first = false;
      }
    }
  }
  return ok ? 0 : refused ? 2 : 1;
}
