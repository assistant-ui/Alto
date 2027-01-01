// Tic-tac-toe's page: the person (X) against their agent (O), live. The game and its commands are the file's Statewire
// host's, over cloudTransport; the agent's O shows the moment it plays. The person brings their
// agent in from Alto: tapping an agent pinned to Alto's top bar opens this file in its session, and it hears each move.
// Nothing is kept here. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): the board on the ground,
// the controls floating over it.
import "./styles.css";
import { ArrowReloadHorizontalIcon, TicTacToeIcon } from "@hugeicons/core-free-icons";
import type { LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { Bar, Icon, IconButton, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { useState } from "react";
import { useStatewire, type Statewire } from "statewire";
import { showApp } from "../../shared/show-app";
import { again, play, type State } from "../shared/game";
import type { Commands } from "../backend/src/host";


/** The person's X shows as it is played, and a new game at once; the file answers with the agent's O. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  const next = command.method === "play" ? play(draft, "X", ...command.params) : command.method === "reset" ? again(draft, command.params[0]) : undefined;
  if (next && !("refused" in next)) Object.assign(draft, next);
}

/** What the game says now, in the bar. */
function status(state: State): string {
  if (state.winner === "X") return "You won";
  if (state.winner === "O") return "Your agent won";
  if (state.winner === "draw") return "A draw";
  return state.turn === "X" ? "Your move" : "Your agent's move";
}

function Game({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, getState, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canPlay = useCanWrite(worker);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const run = (work: Promise<unknown>) => void work.catch((e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]));
  if (!state)
    return (
      <>
        <Waiting connection={connection} worker={worker} what="the game" />
        <AppBar />
      </>
    );
  const started = state.cells.some(Boolean);
  // X moves first, often before an agent is there to answer: how to bring one stays until one has played.
  const agentPlayed = state.cells.includes("O") || Object.values(state.score).some(Boolean);
  return (
    <>
      <main className="page">
        <div className="game">
          <div className="board" role="grid" aria-label="Board">
            {state.cells.map((mark, i) => (
              <button
                key={i}
                type="button"
                className={`cell${state.line?.includes(i) ? " is-line" : ""}`}
                data-mark={mark ?? undefined}
                aria-label={mark ? `Cell ${i + 1}: ${mark}` : `Cell ${i + 1}: free`}
                disabled={!canPlay || !!mark || state.turn !== "X"}
                onClick={() => run(commands.play(i, getState()?.cells))}
              >
                {mark}
              </button>
            ))}
          </div>
          <p className="quiet score">
            You {state.score.X} · Your agent {state.score.O} · Draws {state.score.draw}
          </p>
          {(!started || (canPlay && !agentPlayed)) && <p className="quiet">You are X and move first. Bring your agent in from Alto's top bar: tap an agent pinned there, and it plays O.</p>}
        </div>
      </main>
      <AppBar status={status(state)} viewOnly={!canPlay} onNew={canPlay && (started || state.winner) ? () => run(commands.reset(getState()?.cells)) : undefined} />
      <Toasts connection={connection} canEdit={canPlay} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

function AppBar({ status, viewOnly, onNew }: { status?: string; viewOnly?: boolean; onNew?: () => void }) {
  return (
    <Bar
      left={
        <>
          <h1 className="pill is-words">
            <Icon name={TicTacToeIcon} />
            <span><AppName /></span>
          </h1>
          {status && (
            <p className="pill is-words" aria-live="polite">
              <span>{status}</span>
            </p>
          )}
        </>
      }
      right={
        <>
          {viewOnly && (
            <p className="pill is-words">
              <span>View only</span>
            </p>
          )}
          {onNew && (
            <div className="pill">
              <IconButton icon={ArrowReloadHorizontalIcon} label="New game" onClick={onNew} />
            </div>
          )}
        </>
      }
    />
  );
}

showApp(
  "TicTacToe",
  "Open Tic-tac-toe from Alto's Home.",
  (worker) => <Game worker={worker} />,
  (why) => (
    <>
      <AppBar />
      <div className="alone" role="alert">{why}</div>
    </>
  ),
);
