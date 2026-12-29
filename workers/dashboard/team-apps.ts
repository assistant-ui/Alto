import { firstPartyDids, newApp } from "./app-moves.ts";

/**
 * App folders offered to the team alone (store.ts isTeam): Mail and Calendar, until Google has verified them, and Indexical for now. The catalog leaves
 * them out for anyone else (worker.ts storeFile), the explore page for everyone (explore/store-apps.ts), and nobody
 * else can add one by link (src/apps/install/install-hosted.ts installFromUrl) or make a first file of one in the cloud (workers/cloud/apps/store/offers.ts).
 * Whoever has a file of one keeps it as it was: its feed, DID document and builds stay public, so its updates still come.
 */
export const TEAM_ONLY_DIRS: ReadonlySet<string> = new Set(["mail", "calendar", "indexical"]);

/** Whether the app with this DID, or another it has had, is offered to the team alone. */
export function isTeamOnly(did: string): boolean {
  const dir = newApp(firstPartyDids(did)[0]!);
  return dir !== undefined && TEAM_ONLY_DIRS.has(dir);
}
