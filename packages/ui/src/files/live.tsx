import * as React from "react"
import { RotateCcw } from "lucide-react"
import { alto, type LiveWorker } from "@alto-os/sdk"

import { Button } from "../controls/button"
import { socketWaiting, useWhyStopped } from "../kit/waiting"

// A LiveWorker file's page: whether the person may change it, and how its live connection is. Pages pass Statewire's
// `connection` (useStatewire's); the shape here is the part they read, so this module needs no Statewire of its own.

/** Whether these roles may change a LiveWorker: its owner or an editor (as the backend's canWrite in @alto-os/sdk/statewire). A viewer only reads. */
const canWrite = (roles: readonly string[]): boolean => roles.includes("owner") || roles.includes("editor")

/**
 * Whether the signed-in person may change this LiveWorker, following role changes while the page is open. No worker (a
 * file on this device, or shared by link) has no roles: it's theirs to change.
 */
function useCanWrite(worker?: Pick<LiveWorker, "id" | "roles">): boolean {
  // The role last heard, and for which worker: a new worker's own roles count from its first render.
  const [heard, setHeard] = React.useState<{ worker: object; can: boolean }>()
  React.useEffect(() => worker && alto.onAccess(({ actor, role }) => actor === worker.id && setHeard({ worker, can: !!role && canWrite([role]) })), [worker])
  return !worker || (heard?.worker === worker ? heard.can : canWrite(worker.roles))
}

type Connection = { reconnect: () => void } & (
  | { degraded: false }
  | { degraded: true; status: "retrying"; code?: string; message?: string; lastError?: string }
  | { degraded: true; status: "stopped"; code?: string; message?: string }
)

/**
 * Before the file's state comes: that it's on its way (a quiet line, no spinner), or why it can't come, and Try again. A stream that stopped says
 * only its HTTP status, so the file's own answer (info) says why: deleted, not shared with you, its host away (useWhyStopped).
 */
function Waiting({ connection, worker, loading, failed }: { connection: Connection; worker: Pick<LiveWorker, "info">; loading: string; failed: string }) {
  const stopped = connection.degraded && connection.status === "stopped"
  const why = useWhyStopped(worker, connection)
  if (!connection.degraded) {
    return (
      <p role="status" className="py-10 text-center text-muted-foreground">
        {loading}
      </p>
    )
  }
  const blocked = socketWaiting(connection)
  const said = connection.status === "stopped" ? (why ?? connection.message) : (connection.message ?? connection.lastError)
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-10 text-center">
      <p>{stopped ? failed : (blocked ?? "Can't reach this file. Trying again…")}</p>
      {!blocked && said && <p className="text-meta text-muted-foreground">{said}</p>}
      <Button className="mt-1" variant="outline" size="sm" onClick={() => connection.reconnect()}>
        <RotateCcw />
        Try again
      </Button>
    </div>
  )
}

export { canWrite, useCanWrite, Waiting }
