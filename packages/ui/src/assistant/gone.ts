// What the assistant takes away of what people wrote: in one change, and in an answer's many that each lose little. Then the person is asked.
import type { OfferedTool } from "../../../sdk/src/experimental-assistant";
import { hunksOf } from "../text/line-hunks";
import type { Change, OwnTool } from "./assistant";
import { misfit } from "./tool-input";

/** How many words one answer may take away before that. */
const MOST = 100;
const words = new Intl.Segmenter(undefined, { granularity: "word" });

export function wordList(text: string): string[] {
  const list: string[] = [];
  for (const part of words.segment(text)) if (part.isWordLike) list.push(part.segment);
  return list;
}

/** A text's lines, or its words where one of the two is a single line. */
const piecesOf = (text: string, single: boolean): string[] => (single ? wordList(text) : text.split("\n").filter((l) => l.trim()));
/** Whether words somebody wrote (a file, a block, a title) are lost, from what is there to what will be: all of it, more than half its length, or more than half of its lines. */
export function losing(was: string | undefined, now: string | undefined): boolean {
  if (was === undefined || was === now) return false;
  if (now === undefined || now.length < was.length / 2) return true;
  const single = !was.trim().includes("\n") || !now.trim().includes("\n");
  const old = piecesOf(was, single);
  const left = new Map<string, number>();
  for (const one of piecesOf(now, single)) left.set(one, (left.get(one) ?? 0) + 1);
  let gone = 0;
  for (const one of old) left.get(one) ? left.set(one, left.get(one)! - 1) : gone++;
  return gone > old.length / 2;
}

type Lines = NonNullable<Change["lines"]>;
/** What differs between two texts, for the person to be asked: only lines that are the same are left out, so every line that goes or comes is in it. */
export function apart(was: string | undefined, now: string | undefined): Lines {
  if (was === now) return [];
  if (was === undefined || now === undefined || !(was + now).includes("\n")) return [{ was, now }];
  const [a, b] = [was.split("\n"), now.split("\n")];
  return hunksOf(a, b).map(({ from, to, fromB, toB }) => ({ ...(from < to && { was: a.slice(from, to).join("\n") }), ...(fromB < toB && { now: b.slice(fromB, toB).join("\n") }) }));
}
/** The same of a file, with its path over the first of them. */
export function fileLines(path: string, was: string | undefined, now: string | undefined): Lines {
  const headed = (text: string | undefined, whole: string | undefined) => (text === undefined ? undefined : whole ? `${path}\n${text}` : `${path} (empty)`);
  return apart(was, now).map((one, i) => (i ? one : { was: headed(one.was, was), now: headed(one.now, now) }));
}

/** How many words of what is there a change takes away: what all its lines have before it, and none of them after. A line that moved is still there. */
function goneIn(lines: Lines = []): number {
  const left = new Map<string, number>();
  for (const { now = "" } of lines) for (const word of wordList(now)) left.set(word, (left.get(word) ?? 0) + 1);
  return lines.flatMap(({ was = "" }) => wordList(was)).filter((word) => !left.get(word) || !left.set(word, left.get(word)! - 1)).length;
}

/**
 * An app's own tools (tooling) as Alto's assistant is offered them: `offered(tool)` has what a tool takes and does, and `loses` from what it
 * says of its changes. All of one offer by the same `offered`, as an answer's small losses add up over them.
 */
export function offering(): (tool: Pick<OwnTool, "inputSchema" | "execute" | "change">) => Pick<OfferedTool, "inputSchema" | "execute" | "loses"> {
  /** The words an answer took away since the person was asked. */
  let gone = { turn: "", words: 0 };
  /** What it is once a call was made, by the call's input: one that fails, or that the person says no to, leaves nothing. */
  const after = new WeakMap<object, typeof gone>();
  return ({ inputSchema, execute, change }) => ({
    inputSchema: inputSchema as Record<string, unknown>,
    ...(change && {
      loses(input, { turn }) {
        if (gone.turn !== turn) gone = { turn, words: 0 };
        // What its schema refuses isn't asked about.
        const made = misfit(inputSchema, input) || typeof input !== "object" || !input ? undefined : change(input);
        if (!made) return undefined;
        const { title, loses } = made;
        const words = gone.words + goneIn(made.lines);
        // What stays is said once.
        const lines = made.lines?.map((one) => (one.was === one.now ? { now: one.now } : one));
        const many = words > MOST;
        // Asked, it counts from there again.
        after.set(input, { turn, words: loses || many ? 0 : words });
        return loses ? { title, lines } : many ? { title: `${title}. That makes ${words} words taken away bit by bit`, lines } : undefined;
      },
    }),
    async execute(input, { turn, signal }) {
      const answer = await execute(input, { turn, signal });
      // One that ends after the next answer began counts for nothing in that.
      if (gone.turn === turn) gone = after.get(input) ?? gone;
      return answer;
    },
  });
}
