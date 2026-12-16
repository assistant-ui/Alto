// Whether a failed call is worth sending again, for apps' saves.
import { CloudError } from "@assistant-ui/appos";

/**
 * Whether a call that failed with `e` may work if sent again: the network failed (fetch's TypeError, "unreachable",
 * "timeout") or the host had a passing problem (5xx). A refusal (4xx: a viewer's write, a LiveWorker's own error) or a
 * full store (507) fails the same way every time, so the page shows its message and keeps what it couldn't save.
 */
export function isRetryable(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  if (!(e instanceof CloudError)) return false;
  if (e.status) return e.status >= 500 && e.status !== 507;
  return e.code === "unreachable" || e.code === "timeout";
}
