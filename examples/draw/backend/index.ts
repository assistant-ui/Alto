// The Draw backend: one Statewire host per board (a LiveWorker), whose state is
// the strokes, stored in the LiveWorker's own SQLite (live-worker.ts).
// Built to dist/backend.js and declared in the manifest's appos.actors.
import { resource } from "@assistant-ui/tap";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { StatewireLiveWorker, durable } from "./live-worker";
import { MAX_STROKES, validStroke, type BoardState, type Stroke } from "../src/board";

// Every attach is authorized (appOSStatewireOptions), so the caller's identity, the user's id, is always there.
type Ctx = { caller: { auth: string | undefined } };
const userOf = (ctx: Ctx) => ctx.caller.auth!;

const BoardHost = resource((restored: unknown) => {
  const [state] = useStatewireState<BoardState>(() => {
    const r = restored as BoardState | undefined;
    // Live strokes don't outlive a restart.
    return r ? { strokes: r.strokes, live: {} } : { strokes: [], live: {} };
  });
  const commands = useStatewireCommands({
    draw(this: Ctx, stroke: Stroke) {
      if (!validStroke(stroke)) throw new StatewireReject("Not a stroke.");
      state.live[stroke.id] = { ...stroke, by: userOf(this) };
    },
    commit(this: Ctx, stroke: Stroke) {
      if (!validStroke(stroke)) throw new StatewireReject("Not a stroke.");
      delete state.live[stroke.id];
      if (state.strokes.some((s) => s.id === stroke.id)) return;
      if (state.strokes.length >= MAX_STROKES) throw new StatewireReject("This board is full. Clear it to keep drawing.");
      state.strokes.push({ ...stroke, by: userOf(this) });
    },
    undo(this: Ctx) {
      const me = userOf(this);
      for (let i = state.strokes.length - 1; i >= 0; i--) {
        if (state.strokes[i].by === me) {
          state.strokes.splice(i, 1);
          return;
        }
      }
    },
    clear() {
      state.strokes = [];
      state.live = {};
    },
  });
  return durable(state, commands);
});

export class Board extends StatewireLiveWorker((restored) => BoardHost(restored)) {
  /** Runs once when a newer version of this backend takes over the LiveWorker. */
  onUpgrade(from: string, to: string) {
    console.log(`Draw backend upgraded ${from} -> ${to}`);
  }
}
