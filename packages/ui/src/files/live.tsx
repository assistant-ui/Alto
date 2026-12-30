import * as React from "react"
import { RotateCcw } from "lucide-react"
import { alto, type LiveWorker } from "@alto-os/sdk"

import { Button } from "../controls/button"
import { cn } from "../controls/cn"
import { useWhyStopped } from "../kit/waiting"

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
  const said = connection.status === "stopped" ? (why ?? connection.message) : (connection.message ?? connection.lastError)
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-10 text-center">
      <p>{stopped ? failed : "Can't reach this file. Trying again…"}</p>
      {said && <p className="text-meta text-muted-foreground">{said}</p>}
      <Button className="mt-1" variant="outline" size="sm" onClick={() => connection.reconnect()}>
        <RotateCcw />
        Try again
      </Button>
    </div>
  )
}

/**
 * Once the file's state came: one line while the connection is down, since what's shown may be stale. `unsaved` adds
 * that changes made now wait in this tab.
 */
function Offline({ connection, unsaved, className }: { connection: Connection; unsaved?: boolean; className?: string }) {
  if (!connection.degraded) return null
  const stopped = connection.status === "stopped"
  // Its host says this person is no longer on the file (cloudTransport names it): nothing connects again.
  const noAccess = connection.status === "stopped" && connection.code === "not-member"
  return (
    <p role="status" className={cn("flex items-center gap-2 text-meta text-muted-foreground", className)}>
      <span className="min-w-0 flex-1">
        {noAccess ? "You don't have access to this file. What's here stays until you leave." : stopped ? (unsaved ? "Disconnected. Changes aren't saved." : "Disconnected.") : connection.code === "guest-fast" ? "Changes are paused for a moment. Keep this tab open so they save." : connection.code === "guest-pages" ? "Open in too many tabs. Close one, and this one goes on." : unsaved ? "Offline. Keep this tab open so changes save." : "Offline, reconnecting…"}
      </span>
      {stopped && !noAccess && (
        <Button variant="outline" size="xs" onClick={() => connection.reconnect()}>
          Try again
        </Button>
      )}
    </p>
  )
}

export { canWrite, Offline, useCanWrite, Waiting }
