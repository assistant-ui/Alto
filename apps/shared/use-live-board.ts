import type { cloudTransport } from "@alto-os/sdk/statewire";
import { draftOptions, useBegun, useQueue, type Sent } from "alto-ui/begun";
import { useCanWrite } from "alto-ui/live";
import { useMoveSend } from "alto-ui/move-in";
import { useState } from "react";
import { useStatewire, type Statewire, type StatewireClient } from "statewire";
import { unstable_keepUnsent } from "../../packages/sdk/src/statewire/keep-unsent";
import type { LiveBoardFile } from "./board-file";

/** The note of a kept change that was refused: beside useBegun's own (alto-ui/begun). */
const REFUSED = 5;

export function useLiveBoard<S, C extends Statewire.Commands>(
  { worker, begun, file, left }: LiveBoardFile,
  options: {
    transport: (...args: Parameters<typeof cloudTransport>) => StatewireClient.Options<S | undefined, C>["transport"];
    initialState: S | undefined;
    queue: Parameters<typeof useQueue<S>>[1];
    optimistic: StatewireClient.Options<S | undefined, C>["optimistic"];
    whole(state: S): Sent[];
  },
) {
  // The commands made on this page, by Statewire's id: any other that ends here was kept by a page before it (unstable_keepUnsent).
  const [made] = useState(() => new Set<string>());
  const [refused, setRefused] = useState<string>();
  const [transport] = useState(() =>
    options.transport(worker, begun?.options ?? draftOptions(file, worker) ?? { onFlush: ({ commands, reason }) => void (reason === "enqueue" && commands.forEach(({ id }) => made.add(id))) }),
  );
  const queue = useQueue<S>(file, options.queue);
  const { state, getState, commands, invoke, outbox, connection: line, setContext } = useStatewire<S | undefined, C>({
    transport,
    optimistic: options.optimistic,
    // What the file didn't answer before this page's reload or end, the next page sends. A draft made without an account keeps its own (alto-ui/begun).
    ...(!file && {
      storage: { session: unstable_keepUnsent(worker) },
      onCommandChange: ({ id, status, failure }) => {
        if (status === "settled" && failure?.fate === "rejected" && !(id && made.has(id))) setRefused(failure.message ?? "");
      },
    }),
    ...(options.initialState !== undefined && { initialState: options.initialState }),
    ...(queue.queue && { materialize: queue.queue.materialize, materializeKey: queue.queue.turn }),
  });
  const sendMove = useMoveSend({ invoke, outbox, connection: line });
  const canEdit = useCanWrite(worker);
  const live = useBegun<S, typeof commands>({
    begun,
    queue,
    connection: line,
    commands,
    invoke,
    canEdit,
    restore: left ?? [],
    worker,
    getState,
    whole() {
      const current = getState();
      return current === undefined ? [] : options.whole(current);
    },
  });
  return {
    ...live,
    ...(refused !== undefined && { note: { id: REFUSED, problem: true, text: "A change you made before you left couldn't be saved.", detail: refused } }),
    onCloseNote: (id: number) => (id === REFUSED ? setRefused(undefined) : live.onCloseNote(id)),
    state,
    getState,
    sendMove,
    canEdit,
    line,
    setContext,
  };
}
