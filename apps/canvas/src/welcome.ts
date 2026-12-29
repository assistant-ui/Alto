// The board a signed-out Home started with until Dec 28, 2026, for whoever has it still: a Canvas file called Welcome,
// under one id (workers/dashboard/src/shell/home/layout.ts WELCOME_FILE), and the first time that file opens in a browser that has nothing
// kept for it, this is the board. It gives someone who has just arrived a few things to try, in the board's own items, so
// every part of it can be moved, changed or removed: after that it is the person's board as any other.
// It is also the first of the boards to start from (templates.ts).
import { addItems, DEFAULTS, itemOf, type Item, type State } from "../shared/board";
import { ABOUT, EARLIER, NOTES, notes, ROW, SIDE, STEP, TITLE, WIDE } from "./welcome-words";

/** The Welcome file's id, as Alto's Home names it. */
export const WELCOME_FILE = "welcome";

/** The Welcome board, as a new one: its words over a row of notes. `draft`: it becomes a draft at the first change to it (welcome-words.ts). */
export function welcome(draft = false): State {
  const raw: unknown[] = [
    { id: "welcome-title", kind: "text", x: 0, w: WIDE, ...TITLE, bold: true },
    { id: "welcome-about", kind: "text", x: 0, w: WIDE, ...ABOUT, color: "gray" },
    ...notes(draft).map((note, i) => ({ id: `welcome-note-${i + 1}`, kind: "note", x: STEP * i, y: ROW, w: SIDE, h: SIDE, ...note })),
    ...NOTES.slice(1).map((_, i) => ({ id: `welcome-arrow-${i + 1}`, kind: "line", x: STEP * i + SIDE, y: ROW + SIDE / 2, w: STEP - SIDE, h: 0, from: `welcome-note-${i + 1}`, to: `welcome-note-${i + 2}`, color: "gray" })),
  ];
  const state: State = { items: [], settings: { ...DEFAULTS } };
  // Each over the one before it in the pile, as a person adding them in this order would leave them.
  addItems(state, raw.flatMap((one, i) => {
    const item = itemOf({ ...(one as object), z: i + 1 });
    return typeof item === "string" ? [] : [item];
  }));
  return state;
}

/** How much taller than it was drawn a page may have made an item for its words (board.tsx onFit). */
const FITTED = 60;
/**
 * Whether a board kept in a browser is the Welcome board as Alto drew it, with nothing done to it: the same items, each
 * where and what it was, but for the height its page gave the words. Those may be an earlier build's (EARLIER).
 */
export function isWelcome(board: State): boolean {
  const now = welcome();
  const same = (a: unknown, b: unknown) => JSON.stringify(Object.entries(a as object).sort()) === JSON.stringify(Object.entries(b as object).sort());
  if (board.items.length !== now.items.length || !same(board.settings, now.settings)) return false;
  return now.items.every((item, i) => {
    const { h, text, ...rest } = board.items[i] as Item & { h: number; text?: string };
    const { h: was, text: says, ...its } = item as typeof rest & { h: number; text?: string };
    return same(rest, its) && h - was >= 0 && h - was < FITTED && (text === says || EARLIER.includes(text ?? ""));
  });
}
