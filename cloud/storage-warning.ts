// A live file filling up is told before it refuses writes (worker.ts #storageWarning). The team board reached its
// quota on Nov 24 2026 with nothing said until every write failed.

/** The share of the quota at which a file's owner hears it is filling. */
export const STORAGE_WARN = 0.8;
/** The share it must drop under before they hear it again. */
export const STORAGE_WARN_CLEAR = 0.7;

/** What a new measure of a file's size calls for: "warn" once on reaching STORAGE_WARN, "clear" once back under STORAGE_WARN_CLEAR. */
export function storageWarning(size: number, limit: number, warned: boolean): "warn" | "clear" | null {
  const share = size / limit;
  if (warned) return share < STORAGE_WARN_CLEAR ? "clear" : null;
  return share >= STORAGE_WARN ? "warn" : null;
}
