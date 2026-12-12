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
import { DeployError, verifyDeploy as verifyCloudDeploy } from "../cloud/deploy";
export { DeployError, MAX_BUNDLE_BYTES, releaseLess, releaseOf, type Deployed } from "../cloud/deploy";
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
import { parseSignedBundle } from "../src/lib/swbn/integrity";

/**
 * The DID a signed bundle says it is (its webBundleId), not yet verified: what a host looks up the app's newest kept build
 * by before verifyDeploy checks the bundle over it (a bundle an agent sends, docs/host-contract.md, "Host actions").
 * Throws for bytes that aren't a signed bundle.
 */
export const signedBundleId = (bytes: Uint8Array): string => parseSignedBundle(bytes).webBundleId;
export { sha512Hex } from "../src/lib/swbn/verify";
export { packFiles } from "../src/lib/pack";

// What every appOS host gives a LiveWorker, from one source (docs/host-contract.md): schedules delivered at
// least once over the runtime's one wake primitive, the auth adapter (accounts, or a host's single account),
// app tokens (a CLI's token trade), and the routing checks a CLI's requests pass.
export { SCHEDULE_LIMITS, Schedules, type Deliver, type ScheduleExec, type ScheduleOptions, type ScheduleRuntime } from "../cloud/schedules";
export { AGENT_NAME, AGENT_SCOPES, agentScopes, accountsAuth, singleUserAuth, type AgentScope, type AuthAdapter, type AuthStore, type Login, type Person, type SingleUserAuth, type SingleUserOptions } from "../cloud/auth";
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
export { BLOB_KEY, BLOB_LIMITS, BlobError, Blobs, memoryBlobObjects, type BlobExec, type BlobInfo, type BlobObjects, type BlobRoom } from "../cloud/blobs";
export { fileBlobObjects } from "./file-blobs";

/** Bumped when the kit's API or wire changes; a host may check it. */
export const KIT_VERSION = 17;

/**
 * The cloud's deploy checks, plus one of a host's own: it refuses an app whose backend may reach any public host
 * (appos.network "public"). Only the cloud runs one: its Gateway (cloud/egress.ts) and Cloudflare's network keep it off
 * private addresses, and a host beside a LAN can't promise that, since Node resolves a name again after any check.
 */
export const verifyDeploy: typeof verifyCloudDeploy = async (...args) => {
  const result = await verifyCloudDeploy(...args);
  if (result.record.network === "public") {
    throw new DeployError(
      'This app asks to reach any public host (appos.network "public"), which only appOS\'s cloud runs: a host can\'t keep it off the networks around it. Open it in the appOS cloud.',
      "network-public",
      422,
    );
  }
  return result;
};

// host/appos-host-kit.d.ts is the kit's types as the one file a host vendors beside the built module. TypeScript 7
// can't emit one file, so it's kept by hand, and `pnpm typecheck` holds it to this module: it declares exactly the
// values exported here, and the records a host reads field by field match theirs, field for field and type for type
// (AUI-518: nomOS read record.mcp, which the types left out; appOS#211: HostSignIn.alwaysOn). A mismatch fails below.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Fields<A, B> = { [K in keyof A | keyof B]-?: K extends keyof A ? (K extends keyof B ? Same<A[K], B[K]> : false) : false };
type AllSame<A, B> = false extends Fields<A, B>[keyof Fields<A, B>] ? false : true;
type Holds<T extends true> = T;
type Kit = typeof import("./kit");
type Declared = typeof import("./appos-host-kit");
type _KitTypesMatch = [
  Holds<Same<keyof Declared, keyof Kit>>,
  Holds<AllSame<import("./appos-host-kit").Deployed, import("../cloud/deploy").Deployed>>,
  Holds<AllSame<Awaited<ReturnType<Declared["verifyDeploy"]>>, import("../cloud/deploy").DeployResult>>,
  Holds<AllSame<import("./appos-host-kit").HostSignIn, import("../src/lib/live-workers/host-client").HostSignIn>>,
];
