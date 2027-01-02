// For the Tic-tac-toe app (apps/tictactoe). `cells` and `score` are as in its State: nine cells, X the person's.
import { Cancel01Icon, CircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef } from "react";
import { Critter } from "alto-ui/kit";
import { useGiven } from "./given";
import "./widget.css";
import "./tic-tac-toe-widget.css";

export type Mark = "X" | "O";
export type Cells = (Mark | null)[];
export type Score = { X: number; O: number; draw: number };
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const EMPTY: Cells = Array(9).fill(null);
const lineOf = (cells: Cells) => LINES.find(([a, b, c]) => cells[a!] && cells[a!] === cells[b!] && cells[a!] === cells[c!]);
const free = (cells: Cells) => cells.flatMap((cell, i) => (cell ? [] : [i]));
const winnerOf = (cells: Cells, line = lineOf(cells)) => (line ? cells[line[0]!]! : free(cells).length ? undefined : "draw");

/** Good, and not perfect: it wins or blocks when it can, else goes anywhere, so a person has a chance. */
function own(cells: Cells): number {
  const open = free(cells);
  const wins = (mark: Mark) => open.find((i) => lineOf(cells.map((cell, j) => (j === i ? mark : cell))));
  return wins("O") ?? wins("X") ?? open[Math.floor(Math.random() * open.length)]!;
}

/**
 * `onMove`: gives back the cell the other one takes, 0 to 8. `onChange`: the board after each move, and the empty one of a
 * new game, with the score after it. It keeps nothing: `cells` and `score` are drawn as the app gives them.
 */
export default function TicTacToeWidget({ name = "Pip", onMove = async (cells) => own(cells), cells: given, score: givenScore, onChange }: { name?: string; onMove?: (cells: Cells) => Promise<number>; cells?: Cells; score?: Score; onChange?: (cells: Cells, score: Score) => void }) {
  const [cells, setCells] = useGiven(given, onChange, EMPTY);
  const [score, setScore] = useGiven(givenScore, onChange, { X: 0, O: 0, draw: 0 });
  // The score counts with the move that ends a game, so a finished board the app gives isn't counted again.
  const put = (next: Cells) => {
    const won = winnerOf(next);
    const after = won ? { ...score, [won]: score[won] + 1 } : score;
    setCells(() => next);
    setScore(() => after);
    onChange?.(next, after);
  };
  // A move that waited acts on the score and the app as they are by then.
  const latest = useRef(put);
  latest.current = put;
  const line = lineOf(cells);
  const winner = winnerOf(cells, line);
  const marks = 9 - free(cells).length;
  const theirs = !winner && marks % 2 === 1;
  useEffect(() => {
    if (!theirs) return;
    let gone = false;
    const timer = setTimeout(async () => {
      const cell = await onMove(cells).catch(() => own(cells));
      // An answer that names no free cell: one of its own, chosen once.
      const at = cells[cell] === null ? cell : own(cells);
      if (!gone) latest.current(cells.map((was, i) => (i === at ? "O" : was)));
    }, 650);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // Its turn comes once for each board, however often the app gives it.
  }, [cells.join()]);
  return (
    <div className="widget is-card tic-tac-toe-widget">
      <div className="tic-tac-toe-widget-board" role="group" aria-label="Board">
        {cells.map((mark, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Row ${Math.floor(i / 3) + 1}, column ${(i % 3) + 1}: ${mark ?? "empty"}${line?.includes(i) ? ", winning line" : ""}`}
            disabled={!!mark || !!winner || theirs}
            data-mark={mark}
            data-won={line?.includes(i) || undefined}
            onClick={() => put(cells.map((was, j) => (j === i ? "X" : was)))}
          >
            {mark && <HugeiconsIcon icon={mark === "X" ? Cancel01Icon : CircleIcon} size={30} />}
          </button>
        ))}
      </div>
      <div className="tic-tac-toe-widget-side">
        <span data-mood={winner === "O" ? "won" : theirs ? "thinking" : undefined}>
          <Critter name="pip" size={68} asleep={winner === "X"} />
        </span>
        <strong role="status">{winner === "X" ? "You won" : winner === "O" ? `${name} won` : winner ? "A draw" : theirs ? "Thinking" : "Your turn"}</strong>
        {winner ? (
          <button type="button" onClick={() => put(EMPTY)}>
            Play again
          </button>
        ) : (
          <small>
            You {score.X}, {name} {score.O}
          </small>
        )}
      </div>
    </div>
  );
}
