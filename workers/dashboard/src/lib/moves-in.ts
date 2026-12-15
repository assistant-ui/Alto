// Which installed apps' device files the shell moves to a host (files.ts moveToHost).
import type { InstalledApp } from "./apps";

/**
 * The apps whose device files move to a host, each with its first released build that moves in what its frame kept
 * for the file. An older build still installed on a device would open the moved file empty, so its files stay until
 * it updates. Any other app with LiveWorkers may keep what a device file is somewhere the move doesn't reach (a home
 * app's home file), so its files stay until it is checked and added here.
 */
export const MOVES_IN: ReadonlyMap<string, number> = new Map([
  ["did:web:appos.assistant-ui.workers.dev:apps:markdown", 60],
  ["did:web:appos.assistant-ui.workers.dev:apps:frame", 20],
  ["did:web:appos.assistant-ui.workers.dev:apps:braindump", 2],
  ["did:key:z6MkphCSiNbuFPvgykkCGAQa2tnw7MqWx3P9y7Y2h7dWER6E", 60], // PR Summaries
  ["did:key:z6MkvtRyWNF8kyho8pikh4n4vaAnPxyFMHjymGKNYgdYjXFx", 75], // Riff
  ["did:web:appos.assistant-ui.workers.dev:apps:codestorage", 105],
  ["did:web:simonfarshid.com:apps:draw", 56],
]);

/** True when the shell moves `app`'s device files: it is on MOVES_IN, and the build installed here is new enough. */
export function movesIn(app: Pick<InstalledApp, "bundleId" | "build">): boolean {
  const min = MOVES_IN.get(app.bundleId);
  return min !== undefined && app.build !== undefined && app.build >= min;
}
