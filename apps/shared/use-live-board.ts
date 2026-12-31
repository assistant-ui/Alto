import type { cloudTransport } from "@alto-os/sdk/statewire";
import { draftOptions, useBegun, useQueue, type Sent } from "alto-ui/begun";
import { useCanWrite } from "alto-ui/live";
import { useMoveSend } from "alto-ui/move-in";
import { useState } from "react";
import { useStatewire, type Statewire, type StatewireClient } from "statewire";
import type { LiveBoardFile } from "./board-file";
import { notKept, useKeepUnsent } from "./use-keep-unsent";

export function useLiveBoard<S, C extends Statewire.Commands>(
  { worker, begun, file, left }: LiveBoardFile,
  options: {
    transport: (...args: Parameters<typeof cloudTransport>) => StatewireClient.Options<S | undefined, C>["transport"];
    initialState: S | undefined;
    queue: Parameters<typeof useQueue<S>>[1];
    optimistic: StatewireClient.Options<S | undefined, C>["optimistic"];
    whole(state: S): Sent[];
    lost: Parameters<typeof useKeepUnsent<C>>[1];
  },
) {
  const kept = useKeepUnsent<C>(worker, options.lost);
  const [transport] = useState(() => options.transport(worker, begun?.options ?? draftOptions(file, worker) ?? { onFlush: kept.onFlush }));
  const queue = useQueue<S>(file, options.queue);
  const { state, getState, commands, invoke, outbox, connection: line, setContext } = useStatewire<S | undefined, C>({
    transport,
    optimistic: options.optimistic,
    // A draft made without an account keeps its own (alto-ui/begun).
    ...(!file && kept.keeps),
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
    kept: kept.toasts,
    /** For what no page after this one sends (notKept). A draft has none. */
    unkept: file ? undefined : notKept<typeof commands>(invoke),
    onCloseNote: (id: number) => (live.onCloseNote(id), kept.close(id)),
    state,
    getState,
    sendMove,
    canEdit,
    line,
    setContext,
  };
}
