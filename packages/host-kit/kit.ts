// The Alto host kit: what a host needs from Alto, as one self-contained ES module for Node.
// `pnpm host:kit` builds it into dist-host/; a host vendors that file (nomOS
// keeps it in apps/web/server/alto-host/kit.js), so the checks run as the
// cloud runs them, from one source:
//
//   - bundles: verify a signed bundle and read its LiveWorker module out of it,
//     with the cloud's own deploy checks (workers/cloud/apps/deployment/deploy.ts)
//   - the LiveWorker wrapper: the platform module that gives a class env.alto
//     (workers/cloud/runtime.ts), the same one the cloud loads
//   - a LiveWorker in a box (box.ts): the modules that run the wrapped class in a
//     process the host walls in, with `cloudflare:workers` and its storage on
//     SQLite, and the host's calls into it over the box's fetch
//
// It also carries the shell's side (the host client with its PKCE and
// DPoP, and the LiveWorker router) and test helpers (signing bundles), so a host
// can test against the real client.
export { didKeyFor, labelForId, parseDid } from "../app-bundle/src/swbn/identity";
import { verifyMove } from "../app-bundle/src/swbn/identity";
import { DeployError, verifyDeploy as verifyCloudDeploy } from "../../workers/cloud/apps/deployment/deploy";
export { DeployError, releaseLess, releaseOf, type Deployed } from "../../workers/cloud/apps/deployment/deploy";
/** The cap on a signed bundle sent whole, in one request (packages/app-bundle/src/swbn/updates.ts BUNDLE_MAX_BYTES). */
export { BUNDLE_MAX_BYTES as MAX_BUNDLE_BYTES } from "../app-bundle/src/swbn/updates";
export { rangeAnswer } from "../app-bundle/src/swbn/range";
export { verifyStoredBundle } from "../app-bundle/src/swbn/verify";
import { findManifestAt, type ManifestJson } from "../app-bundle/src/swbn/boot-manifest";
import { pathOfUrl, readWbn } from "../app-bundle/src/swbn/wbn";

/** Kit 41: the file at `path` in a bundle verifyStoredBundle checked (its LiveWorker module, say), or undefined. */
export function bundleFile(bytes: Uint8Array, path: string): Uint8Array | undefined {
  const res = readWbn(bytes).byPath.get(pathOfUrl(`/${path}`));
  return res?.status === 200 ? res.body : undefined;
}

/** Kit 47: the manifest of a bundle verifyStoredBundle checked, found as that check finds it, or undefined. */
export function bundleManifest(bytes: Uint8Array): ManifestJson | undefined {
  const { primary, byPath } = readWbn(bytes);
  const text = (path: string) => {
    const res = byPath.get(path);
    return res?.status === 200 ? new TextDecoder().decode(res.body) : undefined;
  };
  return findManifestAt(text, primary !== undefined ? pathOfUrl(primary) : byPath.has("/") ? "/" : "/index.html")?.manifest;
}
export { FILE_STORAGE_BYTES, RESERVED_METHODS, backendModules, noMethod } from "../../workers/cloud/runtime";
export { BOX_PLATFORM, NoMethodError, boxModules, boxPlatform, boxedLiveWorker, type BoxAttach, type BoxCaller, type BoxPlatform, type BoxedLiveWorker } from "./box";
export { CLOUD, ROLES, SIGN_IN_ENDED, liveWorkerId, hostLiveWorkerId, isRole, parseLiveWorkerId, parseHostLiveWorkerId, type LiveWorkerRef, type Role } from "../../workers/dashboard/src/lib/live-workers/model";
export { createLiveWorker, registerLiveWorkerHost, routeLiveWorker, setDefaultLiveWorkerHost, type LiveWorkerEntry, type LiveWorkerHost, type CloudSide } from "../../workers/dashboard/src/runtime/live-workers/hosts";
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
} from "../../workers/dashboard/src/runtime/live-workers/host-client";
export { BUNDLE_HASH, bytesHash, innerBundle, signBundle, webCryptoSigner, type Signer } from "../app-bundle/src/swbn/integrity";
import { parseSignedBundle } from "../app-bundle/src/swbn/integrity";

/**
 * The DID a signed bundle says it is (its manifest's alto.did), not yet verified: what a host looks up the app's newest kept build
 * by before verifyDeploy checks the bundle over it (a bundle an agent sends).
 * Throws for bytes that aren't a signed bundle.
 */
export const signedBundleId = (bytes: Uint8Array): string => parseSignedBundle(bytes).did;

/**
 * Kit 42 (43: a did:key's op; 44: the op carries `at`, and only a did:key's counts): the DID the app `from` moved to for good, or undefined: Alto's cloud lists the move committed, its 72 hours
 * over (`moves`: GET /api/cloud/did-moves). A committed move is permanent and the old DID's host may be retired, so
 * nothing is read from either DID's document now (checkMove is the pending move's check). `keys`: the old DID's keys
 * the host last verified (a kept build's identity.keys); the entry's proof must verify against them, or, for a did:key,
 * its op (MoveOp) be signed by that did:key, so the host takes the old publisher's word for the move, not the list's
 * alone. A host that keeps the app under `from`
 * takes the new DID's builds for it from then on, its files staying under `from`, as the cloud keeps one storage
 * identity across a move.
 */
export async function committedMove(
  from: string,
  { keys, load = globalThis.fetch.bind(globalThis), moves = "https://alto-os.com/api/cloud/did-moves" }: { keys: readonly string[]; load?: typeof globalThis.fetch; moves?: string },
): Promise<string | undefined> {
  const res = await load(moves, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) return undefined;
  const listed = ((await res.json()) as { moves?: { from?: unknown; to?: unknown; state?: unknown; proof?: unknown; op?: unknown }[] }).moves ?? [];
  const move = listed.find((m) => m.from === from && m.state === "committed" && typeof m.to === "string");
  if (!move) return undefined;
  const to = move.to as string;
  if (!(await verifyMove(from, to, { proof: move.proof, op: move.op }, keys))) return undefined;
  return to;
}
export { sha512Hex } from "../app-bundle/src/swbn/digest";
export { packFiles } from "../app-bundle/src/pack";
// Kit 62: the reader of a shell's error reports, the cloud's own: it checks each and takes addresses out of its message.
export { readErrorReports, type ErrorReport } from "../../workers/dashboard/src/platform/telemetry/error-reports";

// What every Alto host gives a LiveWorker, from one source: schedules delivered at
// least once over the runtime's one wake primitive, the auth adapter (accounts, or a host's single account),
// app tokens (a CLI's token trade), and the routing checks a CLI's requests pass.
export { NotReached, SCHEDULE_LIMITS, Schedules, type Deliver, type ScheduleExec, type ScheduleOptions, type ScheduleRuntime, type WakeEnd } from "../../workers/cloud/runtime/schedules/schedules";
export { AGENT_NAME, AGENT_SCOPES, agentScopes, accountsAuth, singleUserAuth, type AgentScope, type AuthAdapter, type AuthStore, type Login, type Person, type SingleUserAuth, type SingleUserOptions } from "../../workers/cloud/identity/auth/auth";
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
} from "../../workers/cloud/identity/auth/token";
export { OriginError, bearerOf, checkShell, cliUrlApp } from "../../workers/cloud/routing";
export { RELAY_LIMITS, RelayExpired, relayClient, type RelayDelivery } from "../../workers/cloud/agents/relay/relay-client";
export { BLOB_KEY, BLOB_LIMITS, BlobError, Blobs, memoryBlobObjects, type BlobExec, type BlobInfo, type BlobLog, type BlobObjects, type BlobRoom } from "../../workers/cloud/files/storage/blobs";
export { fileBlobObjects } from "./file-blobs";
// The cloud Gateway's egress rule (workers/cloud/runtime/network/egress.ts), for a host that sends a box's fetches itself: pass a
// `lookup` of your own and connect only to the addresses the verdict names, so no second DNS answer is ever used.
// isPrivateAddress is its address rule alone, for the host's own fetches (a shell's client document, a did:web
// document), which may reach Alto's hosts as a box may not.
export { checkEgress, isPrivateAddress, withoutKeys, type EgressVerdict, type Network } from "../../workers/cloud/runtime/network/egress";
// An app's server secrets as its publisher uploads them (workers/cloud/apps/deployment/secrets.ts), checked against its DID document.
export { MAX_UPLOAD_BYTES, SecretsError, verifySecrets } from "../../workers/cloud/apps/deployment/secrets";
// How verifyDeploy's `fetcher` answers a `/__alto/did?id=<did>` request (no redirects, 64 KB, JSON, the DID's own
// document), over the network fetch a host passes: on Node, one that keeps off private addresses.
export { fetchDidDocument } from "../app-bundle/src/swbn/did-fetch";

// DBAT (DID-Bound App Tokens; the spec's Section 4): a host's broker, its record and keys, and the checks on an app's
// own calls to its backend, as Alto cloud runs them. The host signs tokens with a key of its own (never its app-token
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
  parseRefreshCookie,
  verifyDbatToken,
  type DbatClaims,
  type DbatSql,
  type DbatSessionStore,
  type DbatStoreLike,
  type MintResult,
  type Requester,
} from "../../workers/cloud/identity/auth/dbat-record";
export { BROKER_COOKIE, REFRESH_COOKIE, dbatRoute, endBrokerCookie, isDbatPath, syncBrokerCookie, type DbatCloud, type DbatDeps, type DbatSession } from "../../workers/dashboard/dbat";
export { appPreflight, directAppOrigin, onSandbox, withAppCors } from "../../workers/dashboard/app-direct";
export { shellOnlyCall } from "../protocol/src/shell-calls";
export { cookieOf } from "../../workers/cloud/identity/auth/cookies";
// Host-owned sign-in (workers/cloud/identity/oauth/sign-in.ts; kit 23): the provider sends the code to https://<host>/dbcr/<DID>/callback,
// and the host hands it to the file's runtime (env.alto.oauth, the runtime's __altoOAuth), as the cloud does.
export {
  FLOW_COOKIE,
  OAUTH_FLOW_MS,
  backToShell,
  callbackPage,
  clientInput,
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
} from "../../workers/cloud/identity/oauth/sign-in";
// Agent sessions (kit 33): the session itself (workers/cloud/agents/sessions/session-core.ts SessionCore), as Alto Cloud runs it in a
// Durable Object, over a SessionPlace a host gives it (its own database, alarm, log and connections' egress); its
// agents' sign-ins (workers/cloud/files/sharing/agent-grants.ts AgentGrants); and the person's custom connections with their MCP sign-in
// (workers/cloud/integrations/connections/custom.ts), over a CustomPlace (rows, seal, egress). A host's session opens connections
// only unless its place has files. Kit 40: a connection's events/poll nextPollMs paces its polls (at least 1 s).
export { SessionCore, UpstreamError as SessionUpstreamError, type CallRow, type FileToOpen, type OpenFile, type SessionCaller, type SessionConnectionRequest, type SessionPlace, type SessionSql, type SwitchesInput } from "../../workers/cloud/agents/sessions/session-core";
export { SESSION_APP, SESSION_ID, STATIC_SUFFIX as SESSION_STATIC_SUFFIX, aliasFrom, filesBeside, pairOf, type BesideFile, type ToolAccess } from "../../workers/cloud/agents/sessions/protocol";
export { AgentGrants, type AgentGrant, type AgentView, type Kv } from "../../workers/cloud/files/sharing/agent-grants";
export { CustomConnections, type CustomCaller, type CustomInput, type CustomPlace, type Sealed } from "../../workers/cloud/integrations/connections/custom";
export { Refusal as ConnectionRefusal, type ConnectionAnswer, type ConnectionInfo, type ConnectionResult, type CustomSummary, type RefusalCode } from "../../workers/cloud/integrations/connections/connections";

/** The web shim apps run on (ALTO_SANDBOXES' default): `{key}` is an app's label. */
export const APP_SANDBOXES = ["https://{key}.apps.auiusercontent.com"] as const;

/**
 * Bumped when the kit's API or wire changes; a host may check it. "Kit N:" in a comment is the version whose code brought
 * what it describes (git log -S on that code), not the one that first wrote it down.
 */
export const KIT_VERSION = 68;

/**
 * The cloud's deploy checks, plus one of a host's own: it refuses an app whose backend may reach any public host
 * (alto.network "public"). Only the cloud runs one: its Gateway (workers/cloud/runtime/network/egress.ts) and Cloudflare's network keep it off
 * private addresses, and a host beside a LAN can't promise that, since Node resolves a name again after any check.
 */
export const verifyDeploy: typeof verifyCloudDeploy = async (...args) => {
  const result = await verifyCloudDeploy(...args);
  if (result.record.network === "public") {
    throw new DeployError(
      'This app asks to reach any public host (alto.network "public"), which only Alto\'s cloud runs: a host can\'t keep it off the networks around it. Open it in the Alto cloud.',
      "network-public",
      422,
    );
  }
  return result;
};

// packages/host-kit/alto-host-kit.d.ts is the kit's types as the one file a host vendors beside the built module. TypeScript 7
// can't emit one file, so it's kept by hand, and `pnpm typecheck` holds it to this module: it declares exactly the
// values exported here, each one the kit's export satisfies, and the records a host reads or implements match theirs,
// field for field and type for type
// (AUI-518: nomOS read record.mcp, which the types left out; alto#211: HostSignIn.alwaysOn). A mismatch fails below.
import type { AppRunner } from "../../workers/cloud/runtime/runner/app-runner";
import type { BoxAnswers } from "./box";
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Fields<A, B> = { [K in keyof A | keyof B]-?: K extends keyof A ? (K extends keyof B ? Same<A[K], B[K]> : false) : false };
type AllSame<A, B> = false extends Fields<A, B>[keyof Fields<A, B>] ? false : true;
type Holds<T extends true> = T;
type Kit = typeof import("./kit");
type Declared = typeof import("./alto-host-kit");
// Every declared value: what the kit exports is one (its constants' literal types widen to the declared ones).
// A class compares by its public side: a protected member (DbatRecord's sql) makes two declarations of one class never assignable.
type Public<T> = T extends abstract new (...args: infer P) => infer I ? { [K in Exclude<keyof T, "prototype">]: T[K] } & (new (...args: P) => { [K in keyof I]: I[K] }) : T;
type Satisfies<A, B> = [Public<A>] extends [Public<B>] ? true : false;
type ValuesSatisfy = { [K in keyof Kit & keyof Declared]: Satisfies<Kit[K], Declared[K]> }[keyof Kit & keyof Declared];
/** Whether a value is a plain object: no text, number, function, list or pattern. */
type Plain<T> = T extends object ? (T extends ((...args: never[]) => unknown) | (abstract new (...args: never[]) => unknown) | readonly unknown[] | RegExp ? false : true) : false;
/** A constant with fields (SCHEDULE_LIMITS) has the same ones in both: one the types leave out satisfies them all the same. */
type FieldsMatch = { [K in keyof Kit & keyof Declared]: Plain<Kit[K]> extends true ? Same<keyof Kit[K], keyof Declared[K]> : true }[keyof Kit & keyof Declared];
/** What the cloud's AppRunner answers a box's call with. */
type CloudAnswer<Call extends string> = `platform${Capitalize<Call>}` extends infer M extends keyof AppRunner ? (AppRunner[M] extends (...args: never[]) => infer A ? Awaited<A> : never) : never;
/** Each call a box's host answers is the cloud's, and its answer too: one left unknown says nothing, and a blob's part may also come as a Uint8Array. */
type AnswersMatch = {
  [Call in keyof BoxAnswers]: unknown extends BoxAnswers[Call] ? true : Same<Call extends "blobPart" ? Uint8Array | CloudAnswer<Call> : CloudAnswer<Call extends "cancelSchedule" ? "cancel" : Call>, BoxAnswers[Call]>;
}[keyof BoxAnswers];
export type _KitTypesMatch = [
  Holds<false extends AnswersMatch ? false : true>,
  Holds<Same<keyof Declared, keyof Kit>>,
  Holds<false extends ValuesSatisfy ? false : true>,
  Holds<false extends FieldsMatch ? false : true>,
  Holds<AllSame<import("./alto-host-kit").LiveWorkerEntry, import("../../workers/dashboard/src/runtime/live-workers/hosts").LiveWorkerEntry>>,
  Holds<AllSame<import("./alto-host-kit").AppRef, import("../../workers/dashboard/src/runtime/live-workers/hosts").AppRef>>,
  Holds<AllSame<import("./alto-host-kit").HostedApp, import("../../workers/dashboard/src/runtime/live-workers/hosts").HostedApp>>,
  Holds<AllSame<import("./alto-host-kit").LiveWorkerHost, import("../../workers/dashboard/src/runtime/live-workers/hosts").LiveWorkerHost>>,
  Holds<AllSame<import("./alto-host-kit").HostLogin, import("../../workers/dashboard/src/runtime/live-workers/host-client").HostLogin>>,
  Holds<AllSame<import("./alto-host-kit").Person, import("../../workers/cloud/identity/auth/auth").Person>>,
  Holds<AllSame<import("./alto-host-kit").Deployed, import("../../workers/cloud/apps/deployment/deploy").Deployed>>,
  Holds<AllSame<Awaited<ReturnType<Declared["verifyDeploy"]>>, import("../../workers/cloud/apps/deployment/deploy").DeployResult>>,
  Holds<AllSame<import("./alto-host-kit").HostSignIn, import("../../workers/dashboard/src/runtime/live-workers/host-client").HostSignIn>>,
  Holds<AllSame<import("./alto-host-kit").BoxAttach, import("./box").BoxAttach>>,
  Holds<AllSame<import("./alto-host-kit").BoxCaller, import("./box").BoxCaller>>,
  Holds<AllSame<import("./alto-host-kit").BoxedLiveWorker, import("./box").BoxedLiveWorker>>,
  Holds<AllSame<import("./alto-host-kit").BoxPlatform, import("./box").BoxPlatform>>,
  Holds<AllSame<import("./alto-host-kit").SessionPlace, import("../../workers/cloud/agents/sessions/session-core").SessionPlace>>,
  Holds<AllSame<import("./alto-host-kit").OpenFile, import("../../workers/cloud/agents/sessions/session-core").OpenFile>>,
  Holds<AllSame<import("./alto-host-kit").CallRow, import("../../workers/cloud/agents/sessions/session-core").CallRow>>,
  Holds<AllSame<import("./alto-host-kit").AgentGrant, import("../../workers/cloud/files/sharing/agent-grants").AgentGrant>>,
  Holds<AllSame<import("./alto-host-kit").CustomPlace, import("../../workers/cloud/integrations/connections/custom").CustomPlace>>,
  Holds<AllSame<import("./alto-host-kit").CustomSummary, import("../../workers/cloud/integrations/connections/connections").CustomSummary>>,
];
