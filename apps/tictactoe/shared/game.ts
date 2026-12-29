// What a game of tic-tac-toe is, for its host (../backend/src/host.ts) and its page (../src/main.tsx) alike. Plain, so the page
// takes it without the host's code. The person plays X, from the page; their agent plays O, through the file's tools.
// X starts each game.
import { asSeen, markOf } from "alto-ui/as-seen";

export type Mark = "X" | "O";
/** The nine cells, row by row from the top left: 0 1 2 / 3 4 5 / 6 7 8. */
export type Cells = (Mark | null)[];
export type State = {
  cells: Cells;
  /** Whose move it is; null once the game is over. */
  turn: Mark | null;
  /** Who won, "draw", or null while it goes on. */
  winner: Mark | "draw" | null;
  /** The three cells that won it. */
  line: number[] | null;
  /** Games so far on this file, by how they ended. */
  score: { X: number; O: number; draw: number };
};

const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export const fresh = (score: State["score"] = { X: 0, O: 0, draw: 0 }): State => ({ cells: Array(9).fill(null), turn: "X", winner: null, line: null, score });

const isAs = (state: State, saw: unknown) => !Array.isArray(saw) || asSeen(markOf(state.cells), markOf(saw));

/** A new game after this one; undefined where the cells aren't the ones somebody `saw` any more, so it goes on. */
export const again = (state: State, saw?: unknown): State | undefined => (isAs(state, saw) ? fresh(state.score) : undefined);

/** The game after `mark` takes `cell`, or why it can't. `saw`: the cells as they were for whoever takes it (again). */
export function play(state: State, mark: Mark, cell: unknown, saw?: unknown): State | { refused: string; code: string } {
  if (!isAs(state, saw)) return { refused: "Someone has made a move since, so yours isn't made.", code: "changed" };
  if (state.winner) return { refused: "The game is over. Start a new one.", code: "over" };
  if (state.turn !== mark) return { refused: `It's ${state.turn}'s move.`, code: "not-your-turn" };
  if (typeof cell !== "number" || !Number.isInteger(cell) || cell < 0 || cell > 8) return { refused: "A cell is 0 to 8, row by row from the top left.", code: "bad-cell" };
  if (state.cells[cell]) return { refused: `Cell ${cell} is taken.`, code: "taken" };
  const cells = state.cells.slice();
  cells[cell] = mark;
  const line = LINES.find((l) => l.every((i) => cells[i] === mark)) ?? null;
  const winner = line ? mark : cells.every(Boolean) ? "draw" : null;
  const score = winner ? { ...state.score, [winner]: state.score[winner] + 1 } : state.score;
  return { cells, turn: winner ? null : mark === "X" ? "O" : "X", winner, line, score };
}

/** The board as three lines of text, for an agent: X, O, or the cell's number where it is free. */
export const drawn = (cells: Cells) => [0, 3, 6].map((r) => [0, 1, 2].map((c) => cells[r + c] ?? String(r + c)).join(" ")).join("\n");
