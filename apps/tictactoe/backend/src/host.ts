// Tic-tac-toe's Statewire host: the game's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (ticTacToeHost). The game lives in the file's SQLite
// (Store); the state is what the page shows, read from there when the host is built and kept in step by each command.
//
//   State     { cells, turn, winner, line, score }
//   Commands  play(cell)      the page's: the person's X
//             move(cell)      an agent's O (the tool below)
//             reset()         a new game, X first; the score stays
//   Tools     board {}                     anyone on the file: the game, drawn, and whose move it is
//             move { cell }                owner, editor: O takes a cell, 0 to 8, on O's move
//             new_game {}                  owner, editor: a new game, X first
//             wait_for_events { names?, cursor? }   statewire's: waits for `moved` or `new_game`
//   Events    moved      a move, X's or O's, with the board after it
//             new_game   a new game started
//
// The person plays X from the page and their agent O, so an agent hears X's move (moved) and answers with move. Its
// events live in the file's SQLite too (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker
// restarts or upgrades. A command names its caller (`by`), so the MCP session that moved doesn't hear its own move back.
// Hooks come from "react", which this package's build and `pnpm app:stub` read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { again, drawn, fresh, play, type Mark, type State } from "../../shared/game";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

export type { State };
export type Commands = {
  /** `seen`, here and in reset: the cells the page showed when it was pressed; a board that changed since stays. */
  play(cell: number, seen?: (Mark | null)[]): State;
  move(cell: number): State;
  /** A new game. */
  reset(seen?: (Mark | null)[]): State;
};

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The game, one row in the file's SQLite. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS game (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL)`);
  }

  get(): State {
    const [row] = this.#sql(`SELECT state FROM game WHERE id = 1`);
    return row ? (JSON.parse(String(row.state)) as State) : fresh();
  }

  put(state: State): void {
    this.#sql(`INSERT INTO game (id, state) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET state = excluded.state`, JSON.stringify(state));
  }
}

/** The file as the host reads and writes it. TicTacToe gives it. */
interface GameFile {
  game: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  atomic: Atomic;
}

const MOVED = {
  type: "object",
  properties: {
    player: { type: "string", enum: ["X", "O"], description: "X is the person, O their agent." },
    cell: { type: "integer", description: "The cell taken, 0 to 8, row by row from the top left." },
    cells: { type: "array", description: "The nine cells after it, row by row: X, O, or null where free." },
    board: { type: "string", description: "The board after it, drawn: X, O, or a free cell's number." },
    turn: { description: "Whose move it is now, X or O; null once the game is over." },
    winner: { description: "X, O or draw once the game is over; null while it goes on." },
  },
  required: ["player", "cell", "cells", "board", "turn", "winner"],
} as const;

/** What an agent reads of the game: the board drawn, and what is next. */
function seen(state: State) {
  const next = state.winner ? (state.winner === "draw" ? "A draw. new_game starts another." : `${state.winner} won. new_game starts another.`) : state.turn === "O" ? "Your move (O): call move with a free cell." : "The person's move (X): wait for moved.";
  return { board: drawn(state.cells), cells: state.cells, turn: state.turn, winner: state.winner, score: state.score, next };
}

const GameHost = resource((file: GameFile) => {
  const [state, ctl] = useStatewireState<State>(() => file.game.get());
  const moved = useMcpEvent({ description: "A move, the person's (X) or an agent's (O), with the board after it.", payload: MOVED });
  const newGame = useMcpEvent({ description: "A new game started: X, the person, moves first.", payload: { type: "object", properties: {} } });
  const { emit: emitMoved } = moved;
  const { emit: emitNew } = newGame;
  useEffect(() => file.events.attach({ moved: emitMoved, new_game: emitNew }), [file, emitMoved, emitNew]);

  /** The game after it changed: kept, and shown. */
  const keep = (next: State) => {
    file.game.put(next);
    Object.assign(state, next);
    return next;
  };
  const take = (ctx: StatewireHost.Ctx, mark: Mark, cell: number, seen?: unknown) => {
    if (!canWrite(ctx)) throw new StatewireReject("Only the game's owner and editors play.", { code: "forbidden" });
    const next = play(state, mark, cell, seen);
    if ("refused" in next) throw new StatewireReject(next.refused, { code: next.code });
    keep(next);
    file.events.emit("moved", { player: mark, cell, cells: next.cells, board: drawn(next.cells), turn: next.turn, winner: next.winner }, ctx.caller);
    return next;
  };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    play(cell: number, seen?: (Mark | null)[]) {
      return take(this, "X", cell, seen);
    },
    move(cell: number) {
      return take(this, "O", cell);
    },
    reset(seen?: (Mark | null)[]) {
      if (!canWrite(this)) throw new StatewireReject("Only the game's owner and editors start a game.", { code: "forbidden" });
      const next = again(state, seen);
      if (!next) throw new StatewireReject("Someone has made a move since, so the game stays.", { code: "changed" });
      keep(next);
      file.events.emit("new_game", {}, this.caller);
      return state;
    },
  }));

  const mcp = useMcpServer({
    name: "tictactoe",
    instructions:
      "A game of tic-tac-toe between the person, who plays X on the page, and you, O. board shows the game and whose move it is. On your move, call move with a free cell, 0 to 8, row by row from the top left; play to win. Then wait for moved, the person's next move. new_game starts another game, X first.",
    tools: {
      board: tool({
        description: "The game: the board drawn (X, O, or a free cell's number), the cells, whose move it is, the winner and the score.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => seen(state),
      }),
      move: tool({
        description: "Plays O on a free cell, 0 to 8 (row by row from the top left: 0 1 2 / 3 4 5 / 6 7 8), on O's move. Answers the game after it.",
        parameters: { type: "object", properties: { cell: { type: "integer", minimum: 0, maximum: 8 } }, required: ["cell"], additionalProperties: false },
        execute: async ({ cell }, { caller }) => seen(await commands.as(caller).move(cell)),
      }),
      new_game: tool({
        description: "Starts a new game: an empty board, X (the person) first. The score stays.",
        parameters: { type: "object", properties: {}, additionalProperties: false },
        execute: async (_args, { caller }) => seen(await commands.as(caller).reset()),
      }),
    },
    events: { moved, new_game: newGame },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const ticTacToeHost = (file: GameFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => GameHost(file), env, sql);
