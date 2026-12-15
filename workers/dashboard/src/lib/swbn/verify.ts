// The check every bundle passes before this origin stores it, and again
// before it is served:
//   1. a valid integrity block (version 2b), every signature valid;
//   2. if the manifest has appos.did, it equals the webBundleId;
//   3. the webBundleId is a DID whose current keys include a signer, and for
//      a did:plc that signer is pinned here or endorsed by a pinned key
//      (identity.ts; a did:web pins nothing);
//   4. the DID runs on this origin: each caller checks that before it asks
//      (the sandbox's labelFor);
//   5. the build (none is 0) is not
//      lower than the highest this origin ran, and for an update higher
//      than the one stored now (release.ts has the ordering).
// The parent (appOS) only delivers bytes; it cannot skip any of this.
//
// Shared by the sandbox (boot page, service worker) and the cloud worker
// (cloud/), which runs these same checks before it stores or runs an app's
// backend. WebCrypto only, no IndexedDB.
import { checkIdentity, type VerifiedIdentity } from "./identity.ts";
import { innerBundle, isSigned, isWebBundle, parseSignedBundle, verifySignatures, type SignedBundle } from "./integrity.ts";
import { type BootManifestInfo } from "./boot-manifest.ts";
import { readManifest, type ManifestInfo } from "./manifest.ts";
import { parseHead, verifyHead, wholeHead, type RangeHead } from "./range.ts";
import { hex, sha512, sha512Hex } from "./digest.ts";
import {
  asRelease,
  compareReleases,
  maxRelease,
  releaseError,
  releaseLabel,
  releaseLess,
  type Release,
} from "./release.ts";

const hashes = new WeakMap<ArrayBuffer, Promise<string>>();
/** SHA-512 of a signed bundle's inner .wbn, hex: what the cloud and share links call its hash. Kept per buffer. */
export function bundleHash(swbn: ArrayBuffer): Promise<string> {
  let h = hashes.get(swbn);
  if (!h) {
    h = sha512Hex(innerBundle(new Uint8Array(swbn)));
    hashes.set(swbn, h);
  }
  return h;
}

export interface VerifiedBundle {
  /** The .wbn inside the signed bundle. */
  inner: Uint8Array;
  identity: VerifiedIdentity;
  /** SHA-512 of the inner .wbn, hex. */
  bundleHash: string;
  /** The manifest's version ("0" if none: display text when it has a build) and appos.build, if it has one. */
  release: Release & { version: string };
  /** max(this release, previous highest) — see release.ts. */
  highest: Release;
  /** The manifest, as read from the verified bundle. */
  manifest: ManifestInfo;
}

/**
 * What a VerifyError is: a bundle that fails its checks, an update no newer than what runs, a build this copy won't run
 * again (release.ts ranRefuses), or one below the floor its DID document sets now (identity.ts buildFloorFromDidDocument).
 */
export type VerifyCode = "verify" | "not-newer" | "rollback" | "same-build" | "below-floor";

export class VerifyError extends Error {
  readonly code: VerifyCode;
  constructor(message: string, code: VerifyCode = "verify") {
    super(message);
    this.code = code;
  }
}

/** Check 2: appos.did matches. */
function checkDid(signed: SignedBundle, manifest: BootManifestInfo) {
  if (manifest.did !== undefined && manifest.did !== signed.webBundleId) {
    throw new VerifyError(`The app's manifest says it is ${manifest.did}, but it is signed as ${signed.webBundleId}.`);
  }
}

interface VerifyOptions {
  previous?: VerifiedIdentity;
  /** The highest release this origin ran. */
  highest?: Release;
  takeover?: boolean;
  /** An update: the release must be higher than this one. */
  newerThan?: Release;
  fetcher?: (url: string) => Promise<Response>;
}

export async function verifyBundle(bytes: Uint8Array, options: VerifyOptions = {}): Promise<VerifiedBundle> {
  if (!isSigned(bytes)) {
    throw new VerifyError(isWebBundle(bytes) ? "This app is not signed. appOS runs only signed bundles (.swbn)." : "This is not an app bundle.");
  }
  const signed = parseSignedBundle(bytes);
  // One SHA-512 of the .wbn: the signatures sign it, and it is the bundle's hash.
  const wbnHash = await sha512(signed.bundle);
  const signers = await verifySignatures(signed, wbnHash);
  const manifest = readManifest(signed.bundle);
  checkDid(signed, manifest);
  const checked = await checkRelease(signed, signers, manifest, options);
  return { inner: signed.bundle, bundleHash: hex(wbnHash), ...checked };
}

/** Checks 3 and 5: the release may run here, and the DID's keys include a signer. */
async function checkRelease<M extends BootManifestInfo>(
  signed: SignedBundle,
  signers: string[],
  manifest: M,
  { previous, highest, takeover, newerThan, fetcher }: VerifyOptions,
) {
  if (manifest.buildError) throw new VerifyError(manifest.buildError);
  const version = manifest.version ?? "0";
  const release: Release & { version: string } = { version, ...(manifest.build !== undefined ? { build: manifest.build } : {}) };
  const problem = releaseError(release);
  if (problem) throw new VerifyError(problem);
  const top = highest === undefined ? undefined : asRelease(highest);
  if (top && releaseLess(release, top)) {
    throw new VerifyError(
      `This is ${releaseLabel(release)}, older than ${releaseLabel(top)}, which already ran here. Downgrades are refused.`,
      "rollback",
    );
  }
  const floor = newerThan === undefined ? undefined : asRelease(newerThan);
  if (floor && compareReleases(release, floor) <= 0) {
    throw new VerifyError(
      `This is ${releaseLabel(release)}, not newer than ${releaseLabel(floor)}, which is installed.`,
      "not-newer",
    );
  }
  // Every update resolves the DID again, so removed keys stop working.
  const identity = await checkIdentity(signed.webBundleId, signers, { previous, takeover, fetcher });
  return {
    identity,
    release,
    highest: top ? maxRelease(top, release) : release,
    manifest,
  };
}

/** A bundle loaded from its URL by range reads (range.ts), checked like an install. */
interface VerifiedRange<M extends BootManifestInfo = BootManifestInfo> extends Omit<VerifiedBundle, "inner" | "manifest"> {
  head: RangeHead;
  manifest: M;
}

/**
 * The install checks for a bundle read by ranges: every signature over the
 * head (with the .wbn hash its signed list carries), appos.did, the release against the highest this origin ran, and the DID's keys.
 * `manifest` is read from files already checked against the list; the list's
 * own release must be the manifest's, so the version that orders updates is
 * the one that was signed.
 */
export async function verifyRangeHead<M extends BootManifestInfo>(head: RangeHead, manifest: M, options: VerifyOptions = {}): Promise<VerifiedRange<M>> {
  const signers = await verifyHead(head);
  checkDid(head.signed, manifest);
  const { list } = head;
  if ((manifest.version ?? "0") !== list.version || manifest.build !== list.build) {
    throw new VerifyError("The bundle's signed file list names a different version than its manifest.");
  }
  const checked = await checkRelease(head.signed, signers, manifest, options);
  return { head, bundleHash: hex(list.wbn), ...checked };
}

/**
 * Re-checks a stored range head before the service worker serves from it:
 * its signatures (no network), and that it is still the identity that was
 * verified (the caller has checked that the identity runs on this origin). The DID's keys are re-checked on a timer, as
 * for stored bundles.
 */
export async function verifyStoredHead(
  block: Uint8Array | undefined,
  identity: VerifiedIdentity,
  /** The whole .swbn, kept for a bundle signed without a file list: the list comes from it (wholeHead). */
  swbn?: Uint8Array,
): Promise<RangeHead> {
  if (!block) throw new VerifyError("The stored app is missing its signed head.");
  const head = swbn ? await wholeHead(swbn) : parseHead(block);
  const signers = await verifyHead(head);
  if (head.signed.webBundleId !== identity.id || !signers.some((s) => identity.pinnedKeys.includes(s))) {
    throw new VerifyError("The stored app no longer matches its verified identity.");
  }
  return head;
}

/** What the parent is told about a verified app. */
export function identitySummary(identity: VerifiedIdentity) {
  const { id, method, keysChanged, verifiedAt, signers } = identity;
  return { id, method, keysChanged, verifiedAt, signers };
}
