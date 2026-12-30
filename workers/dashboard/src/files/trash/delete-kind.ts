import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import type { HomeFile } from "../listing/entries";

/** What Delete does to a file: "trash" (the cloud), "delete" (for good: another host, this device), or "remove" (only from Files here). */
export function deleteKind(f: HomeFile): "trash" | "delete" | "remove" {
  if (!f.liveWorker || f.workspace) return "delete";
  if (f.role && f.role !== "owner") return "remove";
  // Without an account there is no Trash.
  if (f.liveFile?.guest) return "delete";
  return f.host === CLOUD ? "trash" : "delete";
}
