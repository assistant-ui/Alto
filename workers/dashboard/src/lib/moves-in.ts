// Which installed apps' device files the shell moves to a host (files.ts moveToHost).
import type { InstalledApp } from "./apps";

/**
 * Our apps' builds released before appos.movesIn, each with its first build that moves in what its frame kept for a
 * file: they move in but don't say so. An older build still installed would open the moved file empty, so its files
 * stay until it updates. This list can go once each app here has released a build with appos.movesIn: a device still
 * on an older one then just keeps its files, as any app without the flag does.
 */
const MOVED_IN_BEFORE_FLAG: ReadonlyMap<string, number> = new Map([
  ["did:web:appos.assistant-ui.workers.dev:apps:markdown", 60],
  ["did:web:appos.assistant-ui.workers.dev:apps:frame", 20],
  ["did:web:appos.assistant-ui.workers.dev:apps:braindump", 2],
  ["did:key:z6MkphCSiNbuFPvgykkCGAQa2tnw7MqWx3P9y7Y2h7dWER6E", 60], // PR Summaries
  ["did:key:z6MkvtRyWNF8kyho8pikh4n4vaAnPxyFMHjymGKNYgdYjXFx", 75], // Riff
  ["did:web:appos.assistant-ui.workers.dev:apps:codestorage", 105],
  ["did:web:simonfarshid.com:apps:draw", 56],
]);

/**
 * True when the shell moves `app`'s device files: the build installed here says it moves in what its frame kept for
 * them (appos.movesIn). Any other app may keep what a device file is somewhere the move doesn't reach (a home app's
 * home file), so its files stay on the device.
 */
export function movesIn(app: Pick<InstalledApp, "bundleId" | "build" | "movesIn">): boolean {
  if (app.movesIn) return true;
  const min = MOVED_IN_BEFORE_FLAG.get(app.bundleId);
  return min !== undefined && app.build !== undefined && app.build >= min;
}
