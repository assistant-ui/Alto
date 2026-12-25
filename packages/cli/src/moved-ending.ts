// A copy of assistant-ui/board packages/cli/src/moved-ending.ts at 67a5e37a013e565fe6685d819126d3165e07e692: change it there, then pnpm -C packages/cli sync:board.
/**
 * A move to another board ends as Same as the new card (wiki finish-outcomes-review-2026-11-29, the owner approved
 * Nov 30): in the week it reviewed, 24 cards an agent filed again on another board and ended here went in as No longer
 * actionable, Cancelled or Untracked, each with the new key in its why ("Moved to the assistant-ui board as AUI-48").
 *
 * So an agent's ending (`board finish`, `board move KEY drop|completed`) whose why says the work went to a task of another
 * board attached here (REFILED: "moved to …", "filed … as …", "lives on as …", "→ …"), as anything but Done or Same as,
 * is refused before it reaches the board, with the Same as that fits. A key only mentioned in passing ("Scratch check
 * for AUI-576", AUI-576) is no move, and passes. Only this
 * machine knows which prefixes are boards (OB-12, HC-81 are not), so the check is the CLI's, not the board's. A person's
 * ending is theirs, and `board move KEY --to <PREFIX>` moves the task whole: no ending at all, its key a forward.
 */
import { cmd } from "./edition.ts";
import { flag, type Args } from "./args.ts";
import { TASK_KEY_PATTERN } from "./protocol.ts";
import { ENDING_WORDS, endingKind } from "./text.ts";

const KEYS = /\b([A-Za-z][A-Za-z0-9]{1,9})-(\d+)\b/g;
/**
 * The words before a key that say the work went there, in the same clause and at most a few words back: moved (not
 * "moved on"), filed or refiled, lives on, continues or continued, tracked, or an arrow.
 */
const REFILED = /(?:→|->|\b(?:moved|moves|moving)\b(?! on\b)|\b(?:re-?)?fil(?:ed|ing)\b|\blives on\b|\bcontinu(?:es|ed)\b|\btracked\b)[^.;!?\n→]{0,40}$/i;
const word = (said: string) => said.trim().toLowerCase().replace(/-/g, "_");

/** Why this agent's ending is refused as a move that isn't Same as, or undefined. `boards`: the attached prefixes. */
export function movedEndingRefusal(command: string, args: Args, boards: readonly string[]): string | undefined {
  const key = args._[0]?.toUpperCase();
  if (!key || !TASK_KEY_PATTERN.test(key)) return undefined;
  const drop = command === "move" && (args._[1] === "drop" || args._[1] === "completed");
  if (command !== "finish" && !drop) return undefined;
  // Same as named (--of) is the ending this asks for, whatever else is said.
  if (flag(args, "of") !== undefined) return undefined;
  let said: string | undefined;
  let why: string | undefined;
  if (drop) {
    said = flag(args, "kind");
    why = flag(args, "why") ?? flag(args, "note");
  } else {
    // As the board reads a finish (apps/board/src/actor/cli.ts): `--reason <ending> --note <why>`, or `--reason <why>`.
    const reason = flag(args, "reason");
    const note = flag(args, "note");
    const named = reason && ENDING_WORDS.has(word(reason)) ? word(reason) : undefined;
    said = flag(args, "kind") ?? named;
    why = (named ? note : (reason ?? note)) ?? (args._.slice(1).join(" ") || undefined);
  }
  const kind = said && endingKind(word(said));
  if (kind === "done" || kind === "same_as" || !why) return undefined;
  const own = key.slice(0, key.lastIndexOf("-"));
  const other = [...why.matchAll(KEYS)]
    .filter((m) => REFILED.test(why!.slice(0, m.index)))
    .map((m) => `${m[1]!.toUpperCase()}-${m[2]}`)
    .find((k) => {
      const prefix = k.slice(0, k.lastIndexOf("-"));
      return prefix !== own && boards.includes(prefix);
    });
  if (!other) return undefined;
  return `${key} lives on as ${other}, a card on another board: a move to another board ends as Same as the new card. ${drop ? `${cmd("move")} ${key} drop` : `${cmd("finish")} ${key}`} --kind same-as --of ${other} --note '<why>'`;
}
