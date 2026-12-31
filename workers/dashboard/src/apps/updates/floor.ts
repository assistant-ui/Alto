import { type InstalledApp } from "../records/model";
import { hostClient, loadHosts } from "../../runtime/live-workers/saved-hosts";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { latestCloudBundleOrThrow } from "../install/cloud-bundles";
import { appHash } from "../bundles/bytes";
import { feedUrl, releaseOf, type CheckResult } from "./feed";
import { checkForUpdate } from "./check";
import { hostNotNewer, installCloudBuild, installHostBuild } from "./other-builds";
import { updateNow } from "./now";

/**
 * A build that lets an app below its DID document's floor open again (AppView's TooOld), from every source the shell
 * updates it from: its feed, the host of the file it opens (appForHostFile), the cloud's copy (installCloudBuild).
 * "found" with the one to install; "updated" when a feed check installed one already; "none" only when every source
 * answered and none has a build at or above `floor` (any newer build when the floor is unknown); "unknown" when one
 * couldn't be asked (offline, a feed or host down, another window's check took over) and none was found.
 */
export type FloorUpdate = { status: "found"; install: () => Promise<CheckResult> } | { status: "updated" | "none" | "unknown" };

export async function updateToFloor(app: InstalledApp, floor: number | undefined, actor?: string): Promise<FloorUpdate> {
  const have = releaseOf(app).build ?? 0;
  const reaches = (build?: number) => (build ?? 0) > have && (floor === undefined || (build ?? 0) >= floor);
  const none: FloorUpdate = { status: "none" };
  const unknown: FloorUpdate = { status: "unknown" };
  const fromFeed = async (): Promise<FloorUpdate> => {
    if (!feedUrl(app)) return none;
    const r = await checkForUpdate(app.id, { manual: true }).catch((): CheckResult => ({ status: "failed", error: "" }));
    if (r.status === "updated") return { status: "updated" };
    if (r.status === "failed" || r.status === "skipped") return unknown;
    if ((r.status === "available" || r.status === "ready" || r.status === "held") && reaches(r.build)) return { status: "found", install: () => updateNow(app.id) };
    return none;
  };
  const fromCloud = async (): Promise<FloorUpdate> => {
    try {
      const latest = await latestCloudBundleOrThrow(app.bundleId);
      if (!latest || latest.hash === app.bundleHash || !reaches(latest.build)) return none;
      return { status: "found", install: () => installCloudBuild(app.id, latest.hash) };
    } catch {
      return unknown;
    }
  };
  const fromHost = async (): Promise<FloorUpdate> => {
    const ref = actor ? parseLiveWorkerId(actor) : undefined;
    if (!ref || ref.host === CLOUD) return none;
    try {
      const saved = (await loadHosts()).hosts.find((h) => h.id === ref.host);
      if (!saved) return none;
      const named = (await hostClient(saved).files()).find((f) => f.id === actor)?.app;
      const bundle = named?.did === app.bundleId ? named.bundle : undefined;
      // The build here, as appForHostFile knows it: a whole install keeps its bytes, not bundleHash.
      const own = await appHash(app).catch(() => undefined);
      // The host names its build by URL, not number: installHostBuild reads it, and installs only a newer one. One it
      // found no newer is none.
      if (!bundle || (own && bundle.endsWith(`/${own}`)) || hostNotNewer.has(`${app.id} ${bundle}`)) return none;
      return { status: "found", install: () => installHostBuild(app.id, bundle, () => true) };
    } catch {
      return unknown;
    }
  };
  const all = await Promise.all([fromFeed(), fromCloud(), fromHost()]);
  return (
    all.find((r) => r.status === "updated") ?? all.find((r) => r.status === "found") ?? all.find((r) => r.status === "unknown") ?? none
  );
}
