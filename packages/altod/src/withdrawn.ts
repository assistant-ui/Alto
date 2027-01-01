// A build its publisher withdrew is neither kept nor put under a file: one below the lowest build its DID document allows, or
// signed with a key the document no longer lists. Nor is one put under a file that is below what a build kept here states
// (alto.minimumBuild), as in the cloud (workers/cloud/apps/store/app-builds.ts serverCode). That one is still kept: a device
// that is behind may run it, and a file's newer build answers its page.
import { DeployError, releaseOf } from "./kit.ts";
import type { BuildRow, Store } from "./store.ts";
import { releaseLabel } from "../../app-bundle/src/swbn/release.ts";

export class Withdrawn extends DeployError {
  constructor(build: Pick<BuildRow, "record">, why: string) {
    super(`Version ${releaseLabel(releaseOf(build.record))} of the app is withdrawn: ${why}.`, "withdrawn", 409);
  }
}

declare const ALLOWED: unique symbol;
/** A build a file may be put on: its publisher was asked (moved.ts allow, the only one that makes it). What moves a file to another build takes no other (store.ts moveTo, beginUpdate). */
export type Allowed = BuildRow & { readonly [ALLOWED]: true };

/** Throws when a build is below `lowest`. */
export function checkFloor(record: BuildRow["record"], lowest = 0) {
  if ((record.build ?? 0) < lowest) throw new Withdrawn({ record }, `its publisher allows none below build ${lowest}`);
}

/** The lowest build that the builds of the same DID kept here state, those signed with one of `keys`, which the DID lists. */
export const statedFloor = (store: Store, { did, record }: BuildRow, keys: readonly string[]): number =>
  Math.max(0, ...store.builds(did).map(({ record: kept }) => (kept.identity.id === record.identity.id && kept.identity.signers.some((k) => keys.includes(k)) ? (kept.minimumBuild ?? 0) : 0)));
