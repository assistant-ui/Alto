// The appOS host kit: what a host (01-spec/08-live-workers.md,
// "Hosts") needs from appOS, as one self-contained ES module for Node.
// `pnpm host:kit` builds it into dist-host/; a host vendors that file (nomOS
// keeps it in apps/web/server/appos-host/kit.js), so the checks run as the
// cloud runs them, from one source:
//
//   - bundles: verify a signed bundle and read its LiveWorker module out of it,
//     with the cloud's own deploy checks (cloud/deploy.ts)
//   - the LiveWorker wrapper: the platform module that gives a class env.appos
//     (cloud/runtime.ts), the same one the cloud loads
//
// It also carries the shell's side (the host client with its PKCE and
// DPoP, and the LiveWorker router) and test helpers (signing bundles), so a host
// can test against the real client.
export { didKeyFor, labelForId, parseDid } from "../src/lib/swbn/identity";
export { DeployError, MAX_BUNDLE_BYTES, releaseLess, releaseOf, verifyDeploy, type Deployed } from "../cloud/deploy";
export { RESERVED_METHODS, RUNTIME_VERSION, backendModules } from "../cloud/runtime";
export { CLOUD, ROLES, liveWorkerId, hostLiveWorkerId, isRole, parseLiveWorkerId, parseHostLiveWorkerId, type LiveWorkerRef, type Claims, type Role } from "../src/lib/live-workers/model";
export { createLiveWorker, registerLiveWorkerHost, routeLiveWorker, setDefaultLiveWorkerHost, type LiveWorkerEntry, type LiveWorkerHost, type CloudSide } from "../src/lib/live-workers/hosts";
export {
  APP_HEADER,
  DISCOVERY_PATH,
  HOST_API,
  LiveWorkerHostClient,
  HostError,
  authorizeUrl,
  discoverHost,
  dpopProof,
  hostAccount,
  hostOrigin,
  isHostToken,
  newAuthorization,
  newDpopKey,
  parseHostInput,
  redeemCode,
  revokeHostToken,
} from "../src/lib/live-workers/host-client";
export { innerBundle, signBundle, webCryptoSigner, type Signer } from "../src/lib/swbn/integrity";
// What a bundle's manifest says, read as a shell reads it: a host that frames an app's page checks appos.embeddable.
export { readManifest, type ManifestInfo } from "../src/lib/swbn/manifest";
export { sha512Hex } from "../src/lib/swbn/verify";
export { packFiles } from "../src/lib/pack";

// What every appOS host gives a LiveWorker, from one source (docs/host-contract.md): schedules delivered at
// least once over the runtime's one wake primitive, the auth adapter (accounts, or a host's single account),
// app tokens (a CLI's token trade), and the routing checks a CLI's requests pass.
export { SCHEDULE_LIMITS, Schedules, type Deliver, type ScheduleExec, type ScheduleOptions, type ScheduleRuntime } from "../cloud/schedules";
export { AGENT_NAME, accountsAuth, singleUserAuth, type AuthAdapter, type AuthStore, type Login, type Person, type SingleUserAuth, type SingleUserOptions } from "../cloud/auth";
export {
  TOKEN_LIFETIME_S,
  TokenError,
  cleanImage,
  cleanName,
  generatePlatformKey,
  importSigningKey,
  importVerifyingKey,
  mintAppToken,
  verifyAppToken,
  type AppTokenClaims,
  type SigningKey,
  type VerifyingKey,
} from "../cloud/token";
export { OriginError, bearerOf, checkShell, cliUrlApp } from "../cloud/routing";
export { RELAY_LIMITS, relayClient, type RelayDelivery } from "../cloud/relay-client";
export { BLOB_KEY, BLOB_LIMITS, BlobError, Blobs, memoryBlobObjects, type BlobExec, type BlobInfo, type BlobObjects } from "../cloud/blobs";
export { fileBlobObjects } from "./file-blobs";

/** Bumped when the kit's API or wire changes; a host may check it. */
export const KIT_VERSION = 13;
