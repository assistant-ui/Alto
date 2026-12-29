export type Mark = "X" | "O";
export type Cell = Mark | undefined;

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

/** The three in a row, once there are. */
export const lineOf = (cells: Cell[]) => LINES.find(([a, b, c]) => cells[a!] && cells[a!] === cells[b!] && cells[a!] === cells[c!]);
