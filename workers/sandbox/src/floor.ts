// The build floor an app's DID document sets on every copy (identity.ts buildFloorFromDidDocument: an AltoUpdates
// entry's minimumBuild), as a copy's origin keeps it: the boot page before it stores or opens a build (boot.ts), the
// service worker as it reads the DID again under a running copy (sw.ts maybeRecheck).
import type { VerifiedIdentity } from "../../../packages/app-bundle/src/swbn/identity.ts";
import { parseBuild, releaseLabel, type Release } from "../../../packages/app-bundle/src/swbn/release.ts";
import { VerifyError } from "../../../packages/app-bundle/src/swbn/verify-error.ts";

/**
 * Keeps the floor of the publisher's document as `identity` read it just now, never one from the parent's Trust (asTrust
 * drops it), in the origin's own record first (`raise`: store.ts raiseFloor), so it holds for every later open and only
 * goes up. Then refuses `release` below it with code "below-floor": the shell moves the app to its newest build
 * (workers/dashboard/src/runtime/sandbox/sandbox.ts).
 */
export async function keepFloor(raise: (floor: number) => Promise<unknown>, identity: VerifiedIdentity, release?: Release): Promise<void> {
  if (identity.floor === undefined) return;
  await raise(identity.floor);
  if (release && (parseBuild(release.build) ?? 0) < identity.floor) {
    throw new VerifyError(`This version (${releaseLabel(release)}) is too old: its publisher now requires build ${identity.floor} or later. It opens again once it updates.`, "below-floor");
  }
}
