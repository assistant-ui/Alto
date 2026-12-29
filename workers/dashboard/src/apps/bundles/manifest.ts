import type { InstalledApp } from "../records/model";
import { innerBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { readManifest, type ManifestInfo } from "../../../../../packages/app-bundle/src/swbn/manifest";

/** The app's signed manifest: kept on the record for an app its host serves, else read from its bundle. */
export function appManifest(app: Pick<InstalledApp, "manifest" | "bundle"> & Partial<Pick<InstalledApp, "network">>): ManifestInfo {
  if (app.manifest) return app.manifest;
  try {
    return readManifest(innerBundle(new Uint8Array(app.bundle)));
  } catch {
    // A bundle this shell can't read (a .swbn, before it moves: updates.ts moveFromSwbn): what its record kept of it, so
    // its next build's hosts are compared with the ones it had, not with none.
    return app.network ? { network: app.network } : {};
  }
}

/** Whether the app's build declares alto.mcp: each of its files serves agents tools and events at /mcp. */
export const servesMcp = (app: InstalledApp): boolean => appManifest(app).mcp === true;
