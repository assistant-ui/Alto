import * as React from "react"
import { appos, canWrite, type LiveWorker } from "@assistant-ui/appos"

// A LiveWorker file's page: whether the person may change it.

/**
 * Whether the signed-in person may change this LiveWorker, following role changes while the page is open. No worker (a
 * file on this device, or shared by link) has no roles: it's theirs to change.
 */
function useCanWrite(worker?: Pick<LiveWorker, "id" | "roles">): boolean {
  // The role last heard, and for which worker: a new worker's own roles count from its first render.
  const [heard, setHeard] = React.useState<{ worker: object; can: boolean }>()
  React.useEffect(() => worker && appos.onAccess(({ actor, role }) => actor === worker.id && setHeard({ worker, can: !!role && canWrite([role]) })), [worker])
  return !worker || (heard?.worker === worker ? heard.can : canWrite(worker.roles))
}

export { useCanWrite }
