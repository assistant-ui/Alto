// Apps their host serves (AUI-745): the App Store, the Alto cloud and personal hosts keep signed bundles and answer
// GET and Range for them, so the shell opens an app there without keeping it whole. Its record keeps the bundle's URL,
// hash and signed manifest. The sandbox streams the bundle on cold open, checks each file against the signed head,
// and caches every verified file so the app opens offline once it has run.
import { verifyRangeHead } from "../../../../../packages/app-bundle/src/swbn/verify";
import { VerifyError } from "../../../../../packages/app-bundle/src/swbn/verify-error";
import { isStorePath } from "../../../store";
import { DEV_ORIGINS } from "../updates/dev-origins";
import { prefetchDid } from "../../../../../packages/app-bundle/src/swbn/did-fetch";
import { parseDid, type Trust } from "../../../../../packages/app-bundle/src/swbn/identity";
import { checkUpdateUrl, type UpdateEntry } from "../../../../../packages/app-bundle/src/swbn/updates";
import type { KeptPart } from "../../../../../packages/app-bundle/src/swbn/range";
import { OPENING_MS, hostSilent, readBundleAt, type BundleAt } from "../../../../../packages/shell/src/read-hosted";
import { askHost } from "./bytes";
import { quotedName } from "../../../../../packages/protocol/src/shown-name";

/**
 * Whether an app's sandbox can read a bundle at `url` itself: https on a public host (or a dev server's), and not in
 * one of the App Store's members-only folders, which answer only the signed-in shell (their feeds list each build at
 * its public address by hash instead).
 */
export function servedFrom(url: string): boolean {
  const u = checkUpdateUrl(url, DEV_ORIGINS);
  return typeof u !== "string" && !isStorePath(u.pathname);
}

/**
 * Reads the head, manifest, name, and icon of the signed bundle at `url` (readBundleAt), then checks the head as its
 * sandbox checks it (verifyRangeHead): every signature, alto.did, and a signer among the keys its DID lists. The
 * sandbox checks it all again (the DID's keys, rollback) before anything runs. `until`: the end of the opening it is
 * part of, which its own wait doesn't outlast.
 */
export async function readHosted(url: string, didHint?: string, { trust, until }: { trust?: Trust; until?: AbortSignal } = {}): Promise<BundleAt> {
  const fetcher = prefetchDid(didHint);
  // An update host may be unreachable even when the device appears online. Keep the current version usable.
  // A first one is waited for longer: there is nothing to open without it.
  const signal = until ?? AbortSignal.timeout(trust ? 15_000 : OPENING_MS);
  const read = await readBundleAt(url, {
    fetcher: (_, init) => askHost(url, { ...init, signal }),
  }).catch((error: unknown) => {
    throw signal.aborted && !trust ? hostSilent(error) : error;
  });
  if (!parseDid(read.did)) throw new Error(`${quotedName(read.did, 200)} is not a supported DID (did:key, did:web or did:plc).`);
  await verifyRangeHead(read.head, read.manifest, { fetcher });
  return read;
}

/** A build got from `url` is the app `did` names and the build `hash` names, when they are given: else the one error. */
export function checkExpectedBuild(url: string, want: { did?: string; hash?: string }, got: { did: string; hash: string | undefined }): void {
  if (want.did && got.did !== want.did) throw new VerifyError(`${url} doesn't hold the expected app.`);
  if (want.hash && want.hash !== got.hash) throw new VerifyError("The bundle does not match the published hash.");
}

/** What a feed says of one of its builds: where it is and, from most, which it is. */
export type FeedBuild = Pick<UpdateEntry, "src" | "hash">;

/**
 * The build a feed names, read at its host before the person is asked about it or anything is kept. Throws when another
 * app is there, or another build than the feed's. Undefined for one Alto would have to download whole (servedFrom).
 */
export async function readBuild(build: FeedBuild, did: string): Promise<BundleAt | undefined> {
  if (!servedFrom(build.src)) return undefined;
  const read = await readHosted(build.src, did);
  checkExpectedBuild(build.src, { did, hash: build.hash }, read);
  return read;
}

/** What was read of a build as it was added, by its hash, for its first launch soon after (takeRead). */
const lately = new Map<string, KeptPart[]>();
export function keepRead({ hash, parts }: BundleAt) {
  lately.set(hash, parts);
  setTimeout(() => lately.get(hash) === parts && lately.delete(hash), 60_000);
}
/** Hands a build's read bytes over once: its sandbox checks them as it would its own read of them (loadRange). */
export function takeRead(hash: string | undefined): KeptPart[] | undefined {
  const parts = hash === undefined ? undefined : lately.get(hash);
  if (hash !== undefined) lately.delete(hash);
  return parts;
}
