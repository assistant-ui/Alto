import { useState } from "react";
import "./game.css";
import { lineOf, type Cell } from "./win";

const EMPTY: Cell[] = Array(9).fill(undefined);

export function Game() {
  const [cells, setCells] = useState(EMPTY);
  const line = lineOf(cells);
  const played = cells.filter(Boolean).length;
  const next = played % 2 ? "O" : "X";
  const says = line ? `${cells[line[0]!]} wins` : played === 9 ? "A draw" : `${next} to play`;
  return (
    <div className="noughts">
      <p role="status">{says}</p>
      <div className="noughts-board">
        {cells.map((cell, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Square ${i + 1}, ${cell ?? "empty"}${line?.includes(i) ? ", winning line" : ""}`}
            disabled={!!cell || !!line}
            data-mark={cell}
            data-won={line?.includes(i) || undefined}
            onClick={() => setCells(cells.map((was, at) => (at === i ? next : was)))}
          >
            {cell}
          </button>
        ))}
      </div>
      <button type="button" className="muted-btn" disabled={!played} onClick={() => setCells(EMPTY)}>
        New game
      </button>
    </div>
  );
}
