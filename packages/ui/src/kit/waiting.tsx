import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { useEffect, useState } from "react";
import type { Connection } from "./toasts";

/**
 * Why a stream that stopped didn't open its file. The stream says only its status, so the file's own answer (info)
 * says why: deleted, not shared with them, its host away. A stop is reported to Alto, but for a file that was deleted.
 */
export function useWhyStopped(worker: Pick<LiveWorker, "info">, connection: { degraded: boolean; status?: string; reason?: string; code?: string; message?: string }): string | undefined {
  const stopped = connection.degraded && connection.status === "stopped";
  const [why, setWhy] = useState<string>();
  useEffect(() => {
    setWhy(undefined);
    if (!stopped) return;
    let live = true;
    // Fixed words alone: a file's own backend may have written the code and the message.
    const stream = [connection.code, connection.message, connection.reason].find((word) => word && /^(?:[a-z][a-z-]{1,39}|HTTP \d{3})$/.test(word));
    worker.info().then(
      () => alto.reportError("didnt-load", stream),
      (e: unknown) => {
        // A file deleted while its page was open says so, and is no error.
        if (!(e instanceof CloudError && e.code === "no-actor")) alto.reportError("didnt-load", e);
        if (live) setWhy(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [stopped, worker]);
  return why;
}

/** Before the file's state comes: that it is on its way, or why it can't come. `what`: the file, as a person calls it ("deck"). */
export function Waiting({ worker, connection, what }: { worker: Pick<LiveWorker, "info">; connection: Connection; what: string }) {
  const stopped = connection.degraded && connection.status === "stopped";
  const why = useWhyStopped(worker, connection);
  // A newer page took this one's place on a draft made without an account (cloudTransport names it).
  const elsewhere = stopped && connection.code === "guest-displaced";
  if (!connection.degraded)
    return (
      <div className="alone" role="status">
        <span className="spin" />
        <span className="sr-only">Opening the {what}</span>
      </div>
    );
  return (
    <div className="alone" role="alert">
      {/* A draft made without an account takes a few pages at once (cloudTransport names the answer): this one is one too many. */}
      <p>{elsewhere ? `This ${what} is open in another tab.` : stopped ? (why ?? `The ${what} didn't open.`) : connection.code === "guest-pages" ? `This ${what} is open in too many tabs. Close one, and it opens here.` : connection.code === "no-sockets" ? "This network allows no live connection. Trying again..." : connection.code === "host-no-sockets" ? "No live connection opens here. If you run this file's host, update altod on that computer. Otherwise this network may not allow one. Trying again..." : `Can't reach this ${what}. Trying again...`}</p>
      <button type="button" className="outline-btn" onClick={() => connection.reconnect()}>
        {elsewhere ? "Go on here" : "Try again"}
      </button>
    </div>
  );
}
