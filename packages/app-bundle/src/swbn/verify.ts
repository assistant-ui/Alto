// The check every bundle passes before this origin stores it, and again
// before it is served:
//   1. a valid signed bundle (sections.ts), every file matching its hash, every signature valid;
//   2. the manifest's alto.did names the app it is signed as;
//   3. that DID's current keys include a signer (identity.ts);
//   4. the DID runs on this origin: each caller checks that before it asks
//      (the sandbox's labelFor);
//   5. the build (none is 0) is not
//      lower than the highest this origin ran, and for an update higher
//      than the one stored now (release.ts has the ordering).
// The parent (Alto) only delivers bytes; it cannot skip any of this.
//
// Shared by the sandbox (boot page, service worker) and the cloud worker
// (cloud/), which runs these same checks before it stores or runs an app's
// backend. WebCrypto only, no IndexedDB.
import { checkIdentity, type VerifiedIdentity } from "./identity.ts";
import { bytesHash, isSigned, isWebBundle, parseSignedBundle, verifySignatures, type SignedBundle } from "./integrity.ts";
import { type BootManifestInfo } from "./boot-manifest.ts";
import { readManifest, type ManifestInfo } from "./manifest.ts";
import { parseHead, verifyHead, type RangeHead } from "./range.ts";
import { equal, hex, sha256 } from "./digest.ts";
import { VerifyError } from "./verify-error.ts";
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
/** A bundle's hash (integrity.ts bytesHash), kept per buffer. */
export function bundleHash(bytes: ArrayBuffer): Promise<string> {
  let h = hashes.get(bytes);
  if (!h) {
    h = bytesHash(new Uint8Array(bytes));
    hashes.set(bytes, h);
  }
  return h;
}

export { bytesHash };

export interface VerifiedBundle {
  /** The signed bundle's bytes. */
  inner: Uint8Array;
  identity: VerifiedIdentity;
  /** The bundle's hash, hex (bundleHash). */
  bundleHash: string;
  /** The manifest's version ("0" if none: display text when it has a build) and alto.build, if it has one. */
  release: Release & { version: string };
  /** max(this release, previous highest) — see release.ts. */
  highest: Release;
  /** The manifest, as read from the verified bundle. */
  manifest: ManifestInfo;
}

/** Check 2: alto.did matches. */
function checkDid(signed: SignedBundle, manifest: BootManifestInfo) {
  if (manifest.did !== undefined && manifest.did !== signed.did) {
    throw new VerifyError(`The app's manifest says it is ${manifest.did}, but it is signed as ${signed.did}.`);
  }
}

interface VerifyOptions {
  /** The highest release this origin ran. */
  highest?: Release;
  /** An update: the release must be higher than this one. */
  newerThan?: Release;
  fetcher?: (url: string) => Promise<Response>;
}

export async function verifyBundle(bytes: Uint8Array, options: VerifyOptions = {}): Promise<VerifiedBundle> {
  if (!isSigned(bytes)) {
    throw new VerifyError(isWebBundle(bytes) ? "This app is not signed. Alto runs only signed bundles." : "This is not an app bundle.");
  }
  const signed = parseSignedBundle(bytes);
  // The signatures sign the build hash, which lists every response's hash.
  const signers = await verifySignatures(signed);
  await checkFiles(signed);
  const manifest = readManifest(signed.bundle);
  checkDid(signed, manifest);
  const checked = await checkRelease(signed, signers, manifest, options);
  return { inner: signed.bundle, bundleHash: hex(signed.app.buildHash), ...checked };
}

async function checkFiles(signed: SignedBundle) {
  const bytes = signed.bundle;
  const { base, index, sections } = signed.app;
  // Whole, it is exactly its sections and its length: no byte the hashes don't account for. (parseAppBundle checked
  // the table, and that the responses fill their section after their count.)
  const end = sections.get("responses")!.end;
  const trailer = bytes.subarray(end);
  if (trailer.length !== 9 || trailer[0] !== 0x48 || new DataView(trailer.buffer, trailer.byteOffset, 9).getBigUint64(1) !== BigInt(bytes.length)) {
    throw new VerifyError("The bundle's length doesn't match its sections. It may have been changed after signing.");
  }
  for (const e of index) {
    const raw = bytes.subarray(base + e.offset, base + e.offset + e.length);
    if (raw.length !== e.length || !equal(await sha256(raw), e.sha256)) {
      throw new VerifyError("The bundle's files don't match its signed hashes. It may have been changed after signing.");
    }
  }
}

/** Checks 3 and 5: the release may run here, and the DID's keys include a signer. */
async function checkRelease<M extends BootManifestInfo>(
  signed: SignedBundle,
  signers: string[],
  manifest: M,
  { highest, newerThan, fetcher }: VerifyOptions,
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
  const identity = await checkIdentity(signed.did, signers, { fetcher });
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
 * The install checks for a bundle read by ranges: every signature over the head, alto.did, the release against the
 * highest this origin ran, and the DID's keys. `manifest` is read from files already checked against the head's
 * hashes, and must be the one the head read (the list's release), so the version that orders updates is the one that
 * was signed.
 */
export async function verifyRangeHead<M extends BootManifestInfo>(head: RangeHead, manifest: M, options: VerifyOptions = {}): Promise<VerifiedRange<M>> {
  const signers = await verifyHead(head);
  checkDid(head.signed, manifest);
  const { list } = head;
  if ((manifest.version ?? "0") !== list.version || manifest.build !== list.build) {
    throw new VerifyError("The bundle's manifest doesn't match the one its head read.");
  }
  const checked = await checkRelease(head.signed, signers, manifest, options);
  return { head, bundleHash: hex(list.hash), ...checked };
}

/**
 * Re-checks a stored range head before the service worker serves from it:
 * its signatures (no network), and that it is still the identity that was
 * verified (the caller has checked that the identity runs on this origin). The DID's keys are re-checked on a timer, as
 * for stored bundles.
 */
export async function verifyStoredHead(block: Uint8Array | undefined, identity: VerifiedIdentity): Promise<RangeHead> {
  if (!block) throw new VerifyError("The stored app is missing its signed head.");
  const head = parseHead(block);
  const signers = await verifyHead(head);
  if (head.signed.did !== identity.id || !signers.some((s) => identity.keys.includes(s))) {
    throw new VerifyError("The stored app no longer matches its verified identity.");
  }
  return head;
}

/** Recheck a whole stored bundle against its verified identity, offline, and return its build hash. */
export async function verifyStoredBundle(
  bytes: Uint8Array,
  identity: VerifiedIdentity,
): Promise<string> {
  const head = await verifyStoredHead(bytes, identity);
  await checkFiles(head.signed);
  return hex(head.list.hash);
}

/** What the parent is told about a verified app. */
export function identitySummary(identity: VerifiedIdentity) {
  const { id, method, verifiedAt, signers } = identity;
  return { id, method, verifiedAt, signers };
}
