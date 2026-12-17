// The appOS host kit: what a host (apps/examples/gallery/docs/01-spec/08-live-workers.md,
// "Hosts") needs from appOS, as one self-contained ES module for Node.
// `pnpm host:kit` builds it into dist-host/; a host vendors that file (nomOS
// keeps it in apps/web/server/appos-host/kit.js), so the checks run as the
// cloud runs them, from one source:
//
//   - bundles: verify a signed bundle and read its LiveWorker module out of it,
//     with the cloud's own deploy checks (workers/cloud/deploy.ts)
//   - the LiveWorker wrapper: the platform module that gives a class env.appos
//     (workers/cloud/runtime.ts), the same one the cloud loads
//   - a LiveWorker in a box (box.ts): the modules that run the wrapped class in a
//     process the host walls in, with `cloudflare:workers` and its storage on
//     SQLite, and the host's calls into it over the box's fetch
//
// It also carries the shell's side (the host client with its PKCE and
// DPoP, and the LiveWorker router) and test helpers (signing bundles), so a host
// can test against the real client.
export { didKeyFor, labelForId, parseDid } from "../../workers/dashboard/src/lib/swbn/identity";
import { DeployError, verifyDeploy as verifyCloudDeploy } from "../../workers/cloud/deploy";
export { DeployError, releaseLess, releaseOf, type Deployed } from "../../workers/cloud/deploy";
/** The cap on a signed bundle sent whole, in one request (workers/dashboard/src/lib/swbn/updates.ts BUNDLE_MAX_BYTES). */
export { BUNDLE_MAX_BYTES as MAX_BUNDLE_BYTES } from "../../workers/dashboard/src/lib/swbn/updates";
export { rangeAnswer } from "../../workers/dashboard/src/lib/swbn/range";
export { RESERVED_METHODS, backendModules, noMethod } from "../../workers/cloud/runtime";
export { BOX_PLATFORM, NoMethodError, boxModules, boxPlatform, boxedLiveWorker, type BoxAttach, type BoxCaller, type BoxPlatform, type BoxedLiveWorker } from "./box";
export { CLOUD, ROLES, liveWorkerId, hostLiveWorkerId, isRole, parseLiveWorkerId, parseHostLiveWorkerId, type LiveWorkerRef, type Role } from "../../workers/dashboard/src/lib/live-workers/model";
export { createLiveWorker, registerLiveWorkerHost, routeLiveWorker, setDefaultLiveWorkerHost, type LiveWorkerEntry, type LiveWorkerHost, type CloudSide } from "../../workers/dashboard/src/lib/live-workers/hosts";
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
} from "../../workers/dashboard/src/lib/live-workers/host-client";
export { BUNDLE_HASH, bytesHash, innerBundle, signBundle, webCryptoSigner, type Signer } from "../../workers/dashboard/src/lib/swbn/integrity";
import { parseSignedBundle } from "../../workers/dashboard/src/lib/swbn/integrity";

/**
 * The DID a signed bundle says it is (its webBundleId), not yet verified: what a host looks up the app's newest kept build
 * by before verifyDeploy checks the bundle over it (a bundle an agent sends).
 * Throws for bytes that aren't a signed bundle.
 */
export const signedBundleId = (bytes: Uint8Array): string => parseSignedBundle(bytes).webBundleId;
export { sha512Hex } from "../../workers/dashboard/src/lib/swbn/digest";
export { packFiles } from "../../workers/dashboard/src/lib/pack";

// What every appOS host gives a LiveWorker, from one source: schedules delivered at
// least once over the runtime's one wake primitive, the auth adapter (accounts, or a host's single account),
// app tokens (a CLI's token trade), and the routing checks a CLI's requests pass.
export { SCHEDULE_LIMITS, Schedules, type Deliver, type ScheduleExec, type ScheduleOptions, type ScheduleRuntime } from "../../workers/cloud/schedules";
export { AGENT_NAME, AGENT_SCOPES, agentScopes, accountsAuth, singleUserAuth, type AgentScope, type AuthAdapter, type AuthStore, type Login, type Person, type SingleUserAuth, type SingleUserOptions } from "../../workers/cloud/auth";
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
} from "../../workers/cloud/token";
export { OriginError, bearerOf, checkShell, cliUrlApp } from "../../workers/cloud/routing";
export { RELAY_LIMITS, RelayExpired, relayClient, type RelayDelivery } from "../../workers/cloud/relay-client";
export { BLOB_KEY, BLOB_LIMITS, BlobError, Blobs, memoryBlobObjects, type BlobExec, type BlobInfo, type BlobObjects, type BlobRoom } from "../../workers/cloud/blobs";
export { fileBlobObjects } from "./file-blobs";
// The cloud Gateway's egress rule (workers/cloud/egress.ts), for a host that sends a box's fetches itself: pass a
// `lookup` of your own and connect only to the addresses the verdict names, so no second DNS answer is ever used.
// isPrivateAddress is its address rule alone, for the host's own fetches (a shell's client document, a did:web
// document), which may reach appOS's hosts as a box may not.
export { checkEgress, isPrivateAddress, type EgressVerdict, type Network } from "../../workers/cloud/egress";
// How verifyDeploy's `fetcher` answers a `/__appos/did?id=<did>` request (no redirects, 64 KB, JSON, the DID's own
// document), over the network fetch a host passes: on Node, one that keeps off private addresses.
export { fetchDidDocument } from "../../workers/dashboard/src/lib/swbn/did-fetch";

// DBAT (DID-Bound App Tokens; the spec's Section 4): a host's broker, its record and keys, and the checks on an app's
// own calls to its backend, as appOS cloud runs them. The host signs tokens with a key of its own (never its app-token
// key), keeps a record per person over its SQLite (DbatRecord on DBAT_TABLES), serves dbatRoute, puts the broker cookie
// next to its sign-in on its own pages (syncBrokerCookie, endBrokerCookie), and checks an app's token at
// /api/cloud/app/v1 (verifyDbatToken, the request's Origin against the token's, CORS for the web shims' origins).
export {
  DBAT_TABLES,
  DBAT_TOKEN_S,
  DBAT_TOKEN_TYPE,
  DbatRecord,
  checkingSessions,
  closeBroker,
  mintFor,
  openBroker,
  verifyDbatToken,
  type DbatClaims,
  type DbatSql,
  type DbatSessionStore,
  type DbatStoreLike,
  type MintResult,
  type Requester,
} from "../../workers/cloud/dbat-record";
export { BROKER_COOKIE, REFRESH_COOKIE, dbatRoute, endBrokerCookie, isDbatPath, syncBrokerCookie, type DbatCloud, type DbatDeps, type DbatSession } from "../../workers/dashboard/dbat";
export { appPreflight, directAppOrigin, onSandbox, withAppCors } from "../../workers/dashboard/app-direct";
export { shellOnlyCall } from "../../workers/dashboard/src/lib/shell-calls";
// Host-owned sign-in (workers/cloud/oauth-signin.ts; kit 23): the provider sends the code to https://<host>/dbcr/<DID>/callback,
// and the host hands it to the file's runtime (env.appos.oauth, the runtime's __apposOAuth), as the cloud does.
export {
  FLOW_COOKIE,
  OAUTH_FLOW_MS,
  backToShell,
  callbackPage,
  clientInput,
  cookieOf,
  dbcrRoute,
  errorCode as oauthErrorCode,
  fileRef as oauthFileRef,
  flowCookie,
  keepFlow,
  keptClient,
  networkRefusal,
  newNonce as oauthNonce,
  oauthDefinition,
  parseFileRef as parseOauthFileRef,
  redirectUriFor,
  shellReturn,
  startFlow,
  takeFlow,
  type Flow,
  type FlowStore,
  type KeptClient,
  type OAuthDefinition,
} from "../../workers/cloud/oauth-signin";
/** The web shim apps run on (APPOS_SANDBOXES' default): `{key}` is an app's label. */
export const APP_SANDBOXES = ["https://{key}.apps.auiusercontent.com"] as const;

/** Bumped when the kit's API or wire changes; a host may check it. */
export const KIT_VERSION = 32;

/**
 * The cloud's deploy checks, plus one of a host's own: it refuses an app whose backend may reach any public host
 * (appos.network "public"). Only the cloud runs one: its Gateway (workers/cloud/egress.ts) and Cloudflare's network keep it off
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

// packages/host-kit/appos-host-kit.d.ts is the kit's types as the one file a host vendors beside the built module. TypeScript 7
// can't emit one file, so it's kept by hand, and `pnpm typecheck` holds it to this module: it declares exactly the
// values exported here, each one the kit's export satisfies, and the records a host reads or implements match theirs,
// field for field and type for type
// (AUI-518: nomOS read record.mcp, which the types left out; appOS#211: HostSignIn.alwaysOn). A mismatch fails below.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Fields<A, B> = { [K in keyof A | keyof B]-?: K extends keyof A ? (K extends keyof B ? Same<A[K], B[K]> : false) : false };
type AllSame<A, B> = false extends Fields<A, B>[keyof Fields<A, B>] ? false : true;
type Holds<T extends true> = T;
type Kit = typeof import("./kit");
type Declared = typeof import("./appos-host-kit");
// Every declared value: what the kit exports is one (its constants' literal types widen to the declared ones).
// A class compares by its public side: a protected member (DbatRecord's sql) makes two declarations of one class never assignable.
type Public<T> = T extends abstract new (...args: infer P) => infer I ? { [K in Exclude<keyof T, "prototype">]: T[K] } & (new (...args: P) => { [K in keyof I]: I[K] }) : T;
type Satisfies<A, B> = [Public<A>] extends [Public<B>] ? true : false;
type ValuesSatisfy = { [K in keyof Kit & keyof Declared]: Satisfies<Kit[K], Declared[K]> }[keyof Kit & keyof Declared];
export type _KitTypesMatch = [
  Holds<Same<keyof Declared, keyof Kit>>,
  Holds<false extends ValuesSatisfy ? false : true>,
  Holds<AllSame<import("./appos-host-kit").LiveWorkerEntry, import("../../workers/dashboard/src/lib/live-workers/hosts").LiveWorkerEntry>>,
  Holds<AllSame<import("./appos-host-kit").AppRef, import("../../workers/dashboard/src/lib/live-workers/hosts").AppRef>>,
  Holds<AllSame<import("./appos-host-kit").HostedApp, import("../../workers/dashboard/src/lib/live-workers/hosts").HostedApp>>,
  Holds<AllSame<import("./appos-host-kit").LiveWorkerHost, import("../../workers/dashboard/src/lib/live-workers/hosts").LiveWorkerHost>>,
  Holds<AllSame<import("./appos-host-kit").HostLogin, import("../../workers/dashboard/src/lib/live-workers/host-client").HostLogin>>,
  Holds<AllSame<import("./appos-host-kit").Person, import("../../workers/cloud/auth").Person>>,
  Holds<AllSame<import("./appos-host-kit").Deployed, import("../../workers/cloud/deploy").Deployed>>,
  Holds<AllSame<Awaited<ReturnType<Declared["verifyDeploy"]>>, import("../../workers/cloud/deploy").DeployResult>>,
  Holds<AllSame<import("./appos-host-kit").HostSignIn, import("../../workers/dashboard/src/lib/live-workers/host-client").HostSignIn>>,
  Holds<AllSame<import("./appos-host-kit").BoxAttach, import("./box").BoxAttach>>,
  Holds<AllSame<import("./appos-host-kit").BoxCaller, import("./box").BoxCaller>>,
  Holds<AllSame<import("./appos-host-kit").BoxedLiveWorker, import("./box").BoxedLiveWorker>>,
  Holds<AllSame<import("./appos-host-kit").BoxPlatform, import("./box").BoxPlatform>>,
];
