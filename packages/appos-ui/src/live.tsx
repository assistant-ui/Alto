import * as React from "react"
import { LoaderCircle, RotateCcw } from "lucide-react"
import { appos, canWrite, type LiveWorker } from "@assistant-ui/appos"

import { Button } from "./button"
import { cn } from "./cn"

// A LiveWorker file's page: whether the person may change it, and how its live connection is. Pages pass Statewire's
// `connection` (useStatewire's); the shape here is the part they read, so this module needs no Statewire of its own.

/** Whether the signed-in person may change this LiveWorker, following role changes while the page is open. */
function useCanWrite(worker: Pick<LiveWorker, "id" | "roles">): boolean {
  const [can, setCan] = React.useState(() => canWrite(worker.roles))
  React.useEffect(() => {
    setCan(canWrite(worker.roles))
    return appos.onAccess(({ actor, role }) => actor === worker.id && setCan(!!role && canWrite([role])))
  }, [worker])
  return can
}

type Connection = { reconnect: () => void } & (
  | { degraded: false }
  | { degraded: true; status: "retrying"; message?: string; lastError?: string }
  | { degraded: true; status: "stopped"; message?: string }
)

/**
 * Before the file's state comes: that it's on its way, or why it can't come, and Try again. A stream that stopped says
 * only its HTTP status, so the file's own answer (info) says why: deleted, not shared with you, its host away. A stop is
 * reported to appOS with the words shown.
 */
function Waiting({ connection, worker, loading, failed }: { connection: Connection; worker: Pick<LiveWorker, "info">; loading: string; failed: string }) {
  const stopped = connection.degraded && connection.status === "stopped"
  const [why, setWhy] = React.useState<string>()
  React.useEffect(() => {
    setWhy(undefined)
    if (!stopped) return
    let live = true
    const stream = connection.message
    worker.info().then(
      () => appos.reportError("didnt-load", stream),
      (e: unknown) => {
        appos.reportError("didnt-load", e)
        if (live) setWhy(e instanceof Error ? e.message : String(e))
      },
    )
    return () => {
      live = false
    }
  }, [stopped, worker])
  if (!connection.degraded) {
    return (
      <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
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
  return (
    <p role="status" className={cn("flex items-center gap-2 text-meta text-muted-foreground", className)}>
      <span className="min-w-0 flex-1">
        {stopped ? (unsaved ? "Disconnected. Changes aren't saved." : "Disconnected.") : unsaved ? "Offline. Keep this tab open so changes save." : "Offline, reconnecting…"}
      </span>
      {stopped && (
        <Button variant="outline" size="xs" onClick={() => connection.reconnect()}>
          Try again
        </Button>
      )}
    </p>
  )
}

export { Offline, useCanWrite, Waiting }
