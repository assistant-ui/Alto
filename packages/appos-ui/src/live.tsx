import * as React from "react"
import { appos, type LiveWorker } from "@assistant-ui/appos"

// A LiveWorker file's page: whether the person may change it.

/** Whether these roles may change a LiveWorker: its owner or an editor (as the backend's canWrite in @assistant-ui/appos/statewire). A viewer only reads. */
const canWrite = (roles: readonly string[]): boolean => roles.includes("owner") || roles.includes("editor")

/** Whether the signed-in person may change this LiveWorker, following role changes while the page is open. */
function useCanWrite(worker: Pick<LiveWorker, "id" | "roles">): boolean {
  const [can, setCan] = React.useState(() => canWrite(worker.roles))
  React.useEffect(() => {
    setCan(canWrite(worker.roles))
    return appos.onAccess(({ actor, role }) => actor === worker.id && setCan(!!role && canWrite([role])))
  }, [worker])
  return can
}

export { canWrite, useCanWrite }
