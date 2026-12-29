import { alto, type LiveWorker } from "@alto-os/sdk";
import { useEffect, useState } from "react";
import type { Connection } from "./toasts";

/** Before the file's state comes: that it is on its way, or why it can't come. `what`: the file, as a person calls it ("deck"). */
export function Waiting({ worker, connection, what }: { worker: Pick<LiveWorker, "info">; connection: Connection; what: string }) {
  const stopped = connection.degraded && connection.status === "stopped";
  const [why, setWhy] = useState<string>();
  useEffect(() => {
    if (!stopped) return setWhy(undefined);
    // The stream says only its status: the file's own answer says why (it is deleted, or not shared with them).
    worker.info().then(
      () => alto.reportError("didnt-load", connection.message),
      (e: unknown) => setWhy(e instanceof Error ? e.message : String(e)),
    );
  }, [stopped, worker]);
  if (!connection.degraded)
    return (
      <div className="alone" role="status">
        <span className="spin" />
        <span className="sr-only">Opening the {what}</span>
      </div>
    );
  return (
    <div className="alone" role="alert">
      <p>{stopped ? (why ?? `The ${what} didn't open.`) : `Can't reach this ${what}. Trying again...`}</p>
      <button type="button" className="outline-btn" onClick={() => connection.reconnect()}>
        Try again
      </button>
    </div>
  );
}
