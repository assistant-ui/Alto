// The check every bundle passes before this origin stores it, and again
// before it is served:
//   1. a valid integrity block (version 2b), every signature valid;
//   2. if the manifest has appos.did, it equals the webBundleId;
//   3. the webBundleId is a DID whose current keys include a signer, and
//      that signer is pinned here or endorsed by a pinned key (identity.ts);
//   4. label(DID) === this origin's label;
//   5. the build (or, for apps without builds, the dot-version) is not
//      lower than the highest this origin ran, and for an update higher
//      than the one stored now (release.ts has the ordering).
// The parent (appOS) only delivers bytes; it cannot skip any of this.
//
// Shared by the sandbox (boot page, service worker) and the cloud worker
// (cloud/), which runs these same checks before it stores or runs an app's
// backend. WebCrypto only, no IndexedDB.
import { checkIdentity, labelForId, publisherUnreachable, type VerifiedIdentity } from "./identity.ts";
import { isSigned, isWebBundle, parseSignedBundle, verifySignatures, type SignedBundle } from "./integrity.ts";
import { type BootManifestInfo } from "./boot-manifest.ts";
import { readManifest, type ManifestInfo } from "./manifest.ts";
import { hex, parseHead, verifyHead, wholeHead, type RangeHead } from "./range.ts";
import {
  asRelease,
  compareReleases,
  maxRelease,
  releaseError,
  releaseLabel,
  releaseLess,
  type Release,
} from "./release.ts";

export async function sha512Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface VerifiedBundle {
  /** The .wbn inside the signed bundle. */
  inner: Uint8Array;
  identity: VerifiedIdentity;
  /** SHA-512 of the inner .wbn, hex. */
  bundleHash: string;
  /** The manifest version ("0" if none): display text when `build` is set. */
  version: string;
  /** appos.build, if the bundle has one. */
  build?: number;
  /** max(this release, previous highest) — see release.ts. */
  highest: Release;
  /** The manifest, as read from the verified bundle. */
  manifest: ManifestInfo;
}

export class VerifyError extends Error {
  readonly code: string;
  constructor(message: string, code = "verify") {
    super(message);
    this.code = code;
  }
}

/** Checks 1, 2 and 4 on bytes alone. Returns the parts the rest needs. */
async function checkBytes(bytes: Uint8Array, label: string | undefined) {
  if (!isSigned(bytes)) {
    throw new VerifyError(
      isWebBundle(bytes)
        ? "This app is not signed. appOS runs only signed bundles (.swbn)."
        : "This is not an app bundle.",
    );
  }
  const signed = parseSignedBundle(bytes);
  const signers = await verifySignatures(signed);
  const manifest = readManifest(signed.bundle);
  await checkOrigin(signed, manifest, label);
  return { signed, signers, manifest, bundleHash: await sha512Hex(signed.bundle) };
}

/** Checks 2 and 4: appos.did matches, and the bundle belongs on this origin. */
async function checkOrigin(signed: SignedBundle, manifest: BootManifestInfo, label: string | undefined) {
  if (manifest.did !== undefined && manifest.did !== signed.webBundleId) {
    throw new VerifyError(`The app's manifest says it is ${manifest.did}, but it is signed as ${signed.webBundleId}.`);
  }
  // The origin comes only from the verified webBundleId.
  if (!label || (await labelForId(signed.webBundleId).catch(() => "")) !== label) {
    throw new VerifyError(
      label
        ? `This bundle is signed as ${signed.webBundleId}, which does not run on this origin (${label}).`
        : "This origin does not belong to any app.",
    );
  }
}

export interface VerifyOptions {
  previous?: VerifiedIdentity;
  /** The highest release this origin ran (a bare string: a version, as older stores kept it). */
  highest?: Release | string;
  takeover?: boolean;
  /** An update: the release must be higher than this one. */
  newerThan?: Release | string;
  fetcher?: (url: string) => Promise<Response>;
}

export async function verifyBundle(bytes: Uint8Array, label: string | undefined, options: VerifyOptions = {}): Promise<VerifiedBundle> {
  const { signed, signers, manifest, bundleHash } = await checkBytes(bytes, label);
  const checked = await checkRelease(signed, signers, manifest, label, options);
  return { inner: signed.bundle, bundleHash, ...checked };
}

/** Checks 3 and 5: the release may run here, and the DID's keys include a signer. */
async function checkRelease<M extends BootManifestInfo>(
  signed: SignedBundle,
  signers: string[],
  manifest: M,
  label: string | undefined,
  { previous, highest, takeover, newerThan, fetcher }: VerifyOptions,
) {
  if (manifest.buildError) throw new VerifyError(manifest.buildError);
  const version = manifest.version ?? "0";
  const release: Release = { version, ...(manifest.build !== undefined ? { build: manifest.build } : {}) };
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
  const identity = await checkIdentity(signed.webBundleId, signers, label, { previous, takeover, fetcher });
  // A pinned key might have been revoked. Only the exact stored copy (verifyStoredHead) can reopen offline.
  if (identity.offline) throw new VerifyError(publisherUnreachable(signed.webBundleId), "publisher-unavailable");
  return {
    identity,
    version,
    ...(release.build !== undefined ? { build: release.build } : {}),
    highest: top ? maxRelease(top, release) : release,
    manifest,
  };
}

/**
 * Re-checks a stored .swbn before it is served: signatures, the SHA-512 it
 * is stored under, appos.did and the label. (The DID's keys are re-checked
 * separately, on a timer, because that needs the network.) Resolves with
 * the inner bundle that checked out.
 */
export async function verifyStored(
  swbn: Uint8Array | undefined,
  bundleHash: string,
  label: string | undefined,
  identity: VerifiedIdentity,
): Promise<Uint8Array> {
  if (!swbn) throw new VerifyError("The stored app is missing its signed bundle.");
  const { signed, signers, bundleHash: actual } = await checkBytes(swbn, label);
  if (actual !== bundleHash) throw new VerifyError("The stored app does not match the hash it was stored under.");
  if (signed.webBundleId !== identity.id || !signers.some((s) => identity.pinnedKeys.includes(s))) {
    throw new VerifyError("The stored app no longer matches its verified identity.");
  }
  return signed.bundle;
}

/** A bundle loaded from its URL by range reads (range.ts), checked like an install. */
export interface VerifiedRange<M extends BootManifestInfo = BootManifestInfo> extends Omit<VerifiedBundle, "inner" | "manifest"> {
  head: RangeHead;
  manifest: M;
}

/**
 * The install checks for a bundle read by ranges: every signature over the
 * head (with the .wbn hash its signed list carries), appos.did, the origin's
 * label, the release against the highest this origin ran, and the DID's keys.
 * `manifest` is read from files already checked against the list; the list's
 * own release must be the manifest's, so the version that orders updates is
 * the one that was signed.
 */
export async function verifyRangeHead<M extends BootManifestInfo>(head: RangeHead, manifest: M, label: string | undefined, options: VerifyOptions = {}): Promise<VerifiedRange<M>> {
  const signers = await verifyHead(head);
  await checkOrigin(head.signed, manifest, label);
  const { list } = head;
  if ((manifest.version ?? "0") !== list.version || manifest.build !== list.build) {
    throw new VerifyError("The bundle's signed file list names a different version than its manifest.");
  }
  const checked = await checkRelease(head.signed, signers, manifest, label, options);
  return { head, bundleHash: hex(list.wbn), ...checked };
}

/**
 * Re-checks a stored range head before the service worker serves from it:
 * its signatures (no network), the label, and that it is still the
 * identity that was verified. The DID's keys are re-checked on a timer, as
 * for stored bundles.
 */
export async function verifyStoredHead(
  block: Uint8Array | undefined,
  label: string | undefined,
  identity: VerifiedIdentity,
  /** The whole .swbn, kept for a bundle signed without a file list: the list comes from it (wholeHead). */
  swbn?: Uint8Array,
): Promise<RangeHead> {
  if (!block) throw new VerifyError("The stored app is missing its signed head.");
  const head = swbn ? await wholeHead(swbn) : parseHead(block);
  const signers = await verifyHead(head);
  if (!label || (await labelForId(head.signed.webBundleId).catch(() => "")) !== label) {
    throw new VerifyError(`This bundle is signed as ${head.signed.webBundleId}, which does not run on this origin (${label}).`);
  }
  if (head.signed.webBundleId !== identity.id || !signers.some((s) => identity.pinnedKeys.includes(s))) {
    throw new VerifyError("The stored app no longer matches its verified identity.");
  }
  return head;
}

/** What the parent is told about a verified app. */
export function identitySummary(identity: VerifiedIdentity) {
  const { id, method, keysChanged, sources, offline, verifiedAt, signers } = identity;
  return { id, method, keysChanged, sources, offline: offline ?? false, verifiedAt, signers };
}
