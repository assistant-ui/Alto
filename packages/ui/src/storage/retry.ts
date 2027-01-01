import { CloudError } from "@alto-os/sdk"

// Whether a save that failed may work if sent again, for the apps' save notes.

/**
 * Whether a call that failed with `e` may work if sent again: the network failed (fetch's TypeError, "unreachable",
 * "timeout", or "network", the shell's word for a call through it that stopped on its way), the host had a passing problem (5xx), or the SDK marked it
 * `temporary` (no token for a moment). A refusal (4xx: a viewer's write, a LiveWorker's own error) or a
 * full store (507) fails the same way every time, so the page shows its message and keeps what it couldn't save.
 *
 * What stopped may have been done all the same. So only a call that does the same thing when it comes twice is sent again:
 * a save over a revision, or of something with an id of its own. For any other, say that it isn't clear whether it went through.
 */
function isRetryable(e: unknown): boolean {
  if (e instanceof TypeError) return true
  if (!(e instanceof CloudError)) return false
  if (e.status) return e.status >= 500 && e.status !== 507
  return e.temporary || ["unreachable", "timeout", "network"].includes(e.code)
}

export { isRetryable }
