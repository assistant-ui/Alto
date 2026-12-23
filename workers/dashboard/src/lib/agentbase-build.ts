// Agentbase for Mac, as its release job publishes it (harness-sdk's apps/agentbase-desktop/scripts/publish.mjs;
// worker.ts agentbaseDownload): the newest build's zip, and the manifest that says there is one.
import { useEffect, useState } from "react";

export const AGENTBASE_ZIP = "/agentbase/Agentbase-mac.zip";
const AGENTBASE_MANIFEST = "/agentbase/Agentbase-mac.json";

export interface AgentbaseBuild {
  size: number;
  /** Apple has checked it: macOS opens it without the Open Anyway step. */
  notarized: boolean;
}

/** The published build, by its manifest: undefined while it's read, null when there is none. */
export function useAgentbaseBuild(): AgentbaseBuild | null | undefined {
  const [build, setBuild] = useState<AgentbaseBuild | null>();
  useEffect(() => {
    let dead = false;
    void fetch(AGENTBASE_MANIFEST, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (m: { size?: unknown; notarized?: unknown } | null) => !dead && setBuild(m && typeof m.size === "number" ? { size: m.size, notarized: m.notarized === true } : null),
        () => !dead && setBuild(null),
      );
    return () => void (dead = true);
  }, []);
  return build;
}
