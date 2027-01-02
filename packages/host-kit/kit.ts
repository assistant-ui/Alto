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
import { DeployError, verifyDeploy as verifyCloudDeploy, type DeployResult, type InstanceApi } from "../../workers/cloud/for-hosts/runtime";
export { DeployError, releaseLess, releaseOf, type Deployed } from "../../workers/cloud/for-hosts/runtime";
/** The cap on a signed bundle sent whole, in one request (packages/app-bundle/src/swbn/updates.ts BUNDLE_MAX_BYTES). */
export { BUNDLE_MAX_BYTES as MAX_BUNDLE_BYTES } from "../app-bundle/src/swbn/updates";
export { rangeAnswer } from "../app-bundle/src/swbn/range";
export { verifyStoredBundle } from "../app-bundle/src/swbn/verify";
import { findManifestAt, type ManifestJson } from "../app-bundle/src/swbn/boot-manifest";
import { pathOfUrl, readWbn } from "../app-bundle/src/swbn/wbn";
export { manifestScreens } from "../app-bundle/src/swbn/manifest";
export { addedHosts, hostsText } from "../app-bundle/src/swbn/network";
// Kit 85: which feed an app follows and the newest build one lists, for a host that keeps its files on it.
export { followedFeed } from "../app-bundle/src/swbn/identity";
// Kit 88: what a DID document says of its app, for a host that takes a move (committedMove).
export { keysFromDidDocument, updateFeedsFromDidDocument } from "../app-bundle/src/swbn/identity";
// Kit 90: the lowest build it allows, for a host that puts a file back on an older one.
export { buildFloorFromDidDocument } from "../app-bundle/src/swbn/identity";
export { MANIFEST_MAX_BYTES as MAX_FEED_BYTES, parseUpdateManifest, pickUpdate, type UpdateEntry } from "../app-bundle/src/swbn/updates";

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
export { FILE_STORAGE_BYTES, RESERVED_METHODS, backendModules, noMethod } from "../../workers/cloud/for-hosts/runtime";
export { BOX_PLATFORM, NoMethodError, boxModules, boxPlatform, boxedLiveWorker, type BoxAttach, type BoxCaller, type BoxPlatform, type BoxedLiveWorker } from "./box";
export { CLOUD, ROLES, SIGN_IN_ENDED, liveWorkerId, hostLiveWorkerId, isRole, parseLiveWorkerId, parseHostLiveWorkerId, type LiveWorkerRef, type Role } from "../protocol/src/live-workers";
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
/**
 * Kit 89: the DID an app moved to since `build` was signed, or undefined when it is signed as the app's newest. `dids`: the
 * app's DIDs, the first to the newest (committedMove). A host takes no new build from a DID that moved, as the cloud
 * refuses one (shell-entry.ts movedOut): its key or its domain may be somebody else's by now. So no file moves to such a
 * build, whatever its release, and no file is made on one. A file that runs one already keeps it until the next.
 */
export function movedSince(build: { identity: { id: string } }, dids: readonly string[]): string | undefined {
  const newest = dids.at(-1);
  return build.identity.id === newest ? undefined : newest;
}
export { sha512Hex } from "../app-bundle/src/swbn/digest";
export { packFiles } from "../app-bundle/src/pack";
// Kit 62: the reader of a shell's error reports, the cloud's own: it checks each and takes addresses out of its message.
export { readErrorReports, type ErrorReport } from "../protocol/src/error-reports";

// What every Alto host gives a LiveWorker, from one source: schedules delivered at
// least once over the runtime's one wake primitive, the auth adapter (accounts, or a host's single account),
// app tokens (a CLI's token trade), and the routing checks a CLI's requests pass.
export { NotReached, SCHEDULE_LIMITS, Schedules, type Deliver, type ScheduleExec, type ScheduleOptions, type ScheduleRuntime, type WakeEnd } from "../../workers/cloud/for-hosts/runtime";
export * from "../../workers/cloud/for-hosts/requests";
export { BLOB_KEY, BLOB_LIMITS, BlobError, Blobs, memoryBlobObjects, type BlobExec, type BlobInfo, type BlobLog, type BlobObjects, type BlobRoom } from "../../workers/cloud/for-hosts/runtime";
export { fileBlobObjects } from "./file-blobs";
// The cloud Gateway's egress rule (workers/cloud/runtime/network/egress.ts), for a host that sends a box's fetches itself: pass a
// `lookup` of your own and connect only to the addresses the verdict names, so no second DNS answer is ever used.
// isPrivateAddress is its address rule alone, for the host's own fetches (a shell's client document, a did:web
// document), which may reach Alto's hosts as a box may not.
export { checkEgress, isPrivateAddress, withoutKeys, type EgressVerdict, type Network } from "../../workers/cloud/for-hosts/runtime";
export * from "../../workers/cloud/for-hosts/credentials";
// How verifyDeploy's `fetcher` answers a `/__alto/did?id=<did>` request (no redirects, 64 KB, JSON, the DID's own
// document), over the network fetch a host passes: on Node, one that keeps off private addresses.
export { fetchDidDocument } from "../app-bundle/src/swbn/did-fetch";

export { BROKER_COOKIE, REFRESH_COOKIE, dbatRoute, endBrokerCookie, isDbatPath, syncBrokerCookie, type DbatCloud, type DbatDeps, type DbatSession } from "../../workers/dashboard/worker/dbat/dbat";
export { appPreflight, directAppOrigin, onSandbox, withAppCors } from "../../workers/dashboard/app-direct";
export { shellOnlyCall } from "../protocol/src/shell-calls";
// Kit 91: a box's storage overwrites what an app deletes (box-entry.ts).
// Kit 87: what a screen's token (DbatClaims.screen) lets through, and on which build.
export { BUILD_CHANGED, SCREEN_ONLY, screenRefusal, screenRoute } from "../protocol/src/screen-calls";

// Kit 109: one agent per session, replaced only with the person's consent.
// Kit 110: after a restart a connection's events come at the pace it asks for, not 30 seconds late.
// Agent sessions (kit 33): the session itself (workers/cloud/agents/sessions/session-core.ts SessionCore), as Alto Cloud runs it in a
// Durable Object, over a SessionPlace a host gives it (its own database, alarm, log and connections' egress); its
// agent's sign-in (workers/cloud/files/sharing/agent-grants.ts AgentGrants); and the person's custom connections with their MCP sign-in
// (workers/cloud/integrations/connections/custom.ts), over a CustomPlace (rows, seal, egress). A host's session opens connections
// only unless its place has files. Kit 40: a connection's events/poll nextPollMs paces its polls (at least 1 s).
// Kit 92: a tool call may take ten minutes, through a connection too, and serve() keeps its client waiting.
// Kit 94: a session hears only the events it is subscribed to; one from before is subscribed to all of its files'.
// Kit 98: a caller that only reads, or uses no connection, is held to it (SessionCaller.only).
// Kit 99: a file asked its events again, for an agent that lists or subscribes, is told that it is open already.
// Kit 105, 106: startedBy can record what the start sheet said the file's app may do: read the conversation, write to the agent.
export * from "../../workers/cloud/for-hosts/sessions";
// Kit 95: a file's own tool calls, for a host agents call directly: how long one may run, and its answer kept alive.
// Kit 97: textUpTo and toolCallOf. Look there before writing a helper in altod for what the cloud does too.
export { heldAnswer, rpcAnswerOf, toolCallOf } from "../../workers/cloud/agents/sessions/protocol";
export { textUpTo } from "../protocol/src/text-up-to";
export { AGENT_CALL_MS, MAX_ANSWER } from "../../workers/cloud/integrations/connections/connections";

// Kit 101: a page's live connection to a file that answers plain HTTP, and a refused one that says why.
// Kit 107: it says how large a big state is before sending it, so that a page on a slow line waits for it.
// Kit 108: pages of one file share a big state's bytes (PageSocket.sendPart), and one that finds no room waits its turn.
export { bridgeSocket, isStatewireDial, type Counted, type PageSocket } from "../protocol/src/socket-bridge";
export { hearsWhy, refusalOf } from "../protocol/src/socket-refusal";

/** The web shim apps run on (ALTO_SANDBOXES' default): `{key}` is an app's label. */
export const APP_SANDBOXES = ["https://{key}.apps.auiusercontent.com"] as const;

/**
 * Bumped when the kit's API or wire changes; a host may check it. "Kit N:" in a comment is the version whose code brought
 * what it describes (git log -S on that code), not the one that first wrote it down.
 */
export const KIT_VERSION = 110;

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
// values exported here, each one the kit's export satisfies and names in full (Named: an optional field or argument the
// types leave out), and the records a host reads or implements match theirs, field for field and type for type
// (AUI-518: nomOS read record.mcp, which the types left out; alto#211: HostSignIn.alwaysOn). A mismatch fails below.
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
/** What has no names of its own to compare: plain values and the platform's own objects. */
type Leaf = string | number | boolean | bigint | symbol | null | undefined | void | Request | Response | Headers | URL | Uint8Array | ArrayBuffer | ReadableStream | WebSocket | AbortSignal | Date | RegExp | Error | Map<never, never> | Set<never> | CryptoKey;
/** A list's own places ("0", "1"): none for one of any length. */
type Places<T extends readonly unknown[]> = number extends T["length"] ? never : Exclude<keyof T, keyof unknown[]>;
type Not<B extends boolean> = B extends true ? false : true;
type Every<T> = [T] extends [true] ? true : false;
/**
 * Whether the types name everything the kit has, all the way down: every field of a record, an optional one too, and
 * every argument, an optional last one too. ValuesSatisfy can't see those: a declaration that leaves an optional field
 * out is still satisfied. `ToHost`: the kit hands the value to the host (an answer, what the kit calls the host's
 * function with), so each thing the kit may give needs a declared one with its names; else the host hands it to the kit
 * (an argument, the answer of the host's own function), so each declared thing needs one of the kit's whose names it
 * has all of. The types may know more: fewer kinds of argument, more fields than the kit reads. A name that is never
 * there (what TypeScript adds to the other answers of a function that gives one of several records) doesn't count.
 */
type Named<K, D, ToHost extends boolean, Depth extends 0[] = []> = Depth["length"] extends 8 ? true
  : 0 extends 1 & (K | D) ? true
  : unknown extends K ? true
  : unknown extends D ? true
  : ToHost extends true ? Every<K extends unknown ? (true extends (D extends unknown ? NamedOne<K, D, ToHost, Depth> : never) ? true : false) : never>
  : Every<D extends unknown ? (true extends (K extends unknown ? NamedOne<K, D, ToHost, Depth> : never) ? true : false) : never>;
type NamedOne<K, D, ToHost extends boolean, Depth extends 0[]> = K extends Leaf ? (D extends Leaf ? true : false)
  : D extends Leaf ? false
  : K extends Promise<infer A> ? (D extends Promise<infer B> ? Named<A, B, ToHost, [...Depth, 0]> : false)
  : K extends (...args: infer P) => infer A ? (D extends (...args: infer Q) => infer B ? Every<Named<P, Q, Not<ToHost>, [...Depth, 0]> | Named<A, B, ToHost, [...Depth, 0]>> : false)
  : K extends readonly unknown[] ? (D extends readonly unknown[] ? ([Places<K>] extends [never] ? Named<K[number], D[number], ToHost, [...Depth, 0]> : number extends D["length"] ? Named<K[number], D[number], ToHost, [...Depth, 0]> : Every<{ [P in Places<K>]: P extends keyof D ? Named<K[P], D[P], ToHost, [...Depth, 0]> : false }[Places<K>]>) : false)
  : Every<{ [P in keyof K]-?: [K[P]] extends [undefined] ? true : P extends keyof D ? Named<K[P], D[P], ToHost, [...Depth, 0]> : false }[keyof K]>;
/** A class: what making one takes, and the members both declare (the types may leave a method out, never a name of one they have). */
type NamedValue<K, D> = K extends abstract new (...args: infer P) => infer I ? (D extends abstract new (...args: infer Q) => infer J ? Every<Named<P, Q, false> | Named<Pick<I, keyof I & keyof J>, Pick<J, keyof I & keyof J>, true>> : false) : Named<K, D, true>;
type Unnamed = { [K in keyof Kit & keyof Declared]: NamedValue<Kit[K], Declared[K]> extends true ? never : K }[keyof Kit & keyof Declared];
/** The host answers each call as InstanceApi does. An unknown answer is unconstrained, and blobPart can also return a Uint8Array. */
type AnswersMatch = {
  [Call in keyof BoxAnswers]: unknown extends BoxAnswers[Call] ? true
    : Same<Awaited<ReturnType<InstanceApi[Call]>> | (Call extends "blobPart" ? Uint8Array : never), BoxAnswers[Call]>;
}[keyof BoxAnswers];
export type _KitTypesMatch = [
  Holds<false extends AnswersMatch ? false : true>,
  Holds<Same<keyof Declared, keyof Kit>>,
  Holds<false extends ValuesSatisfy ? false : true>,
  Holds<false extends FieldsMatch ? false : true>,
  Holds<[Unnamed] extends [never] ? true : false>,
  Holds<AllSame<import("./alto-host-kit").LiveWorkerEntry, import("../../workers/dashboard/src/runtime/live-workers/hosts").LiveWorkerEntry>>,
  Holds<AllSame<import("./alto-host-kit").AppRef, import("../../workers/dashboard/src/runtime/live-workers/hosts").AppRef>>,
  Holds<AllSame<import("./alto-host-kit").HostedApp, import("../../workers/dashboard/src/runtime/live-workers/hosts").HostedApp>>,
  Holds<AllSame<import("./alto-host-kit").LiveWorkerHost, import("../../workers/dashboard/src/runtime/live-workers/hosts").LiveWorkerHost>>,
  Holds<AllSame<import("./alto-host-kit").HostLogin, import("../../workers/dashboard/src/runtime/live-workers/host-client").HostLogin>>,
  Holds<AllSame<import("./alto-host-kit").Person, import("./kit").Person>>,
  Holds<AllSame<import("./alto-host-kit").Deployed, import("./kit").Deployed>>,
  Holds<AllSame<Awaited<ReturnType<Declared["verifyDeploy"]>>, DeployResult>>,
  Holds<AllSame<import("./alto-host-kit").HostSignIn, import("../../workers/dashboard/src/runtime/live-workers/host-client").HostSignIn>>,
  Holds<AllSame<import("./alto-host-kit").BoxAttach, import("./box").BoxAttach>>,
  Holds<AllSame<import("./alto-host-kit").BoxCaller, import("./box").BoxCaller>>,
  Holds<AllSame<import("./alto-host-kit").BoxedLiveWorker, import("./box").BoxedLiveWorker>>,
  Holds<AllSame<import("./alto-host-kit").BoxPlatform, import("./box").BoxPlatform>>,
  Holds<AllSame<import("./alto-host-kit").SessionPlace, import("./kit").SessionPlace>>,
  Holds<AllSame<import("./alto-host-kit").OpenFile, import("./kit").OpenFile>>,
  Holds<AllSame<import("./alto-host-kit").CallRow, import("./kit").CallRow>>,
  Holds<AllSame<import("./alto-host-kit").AgentGrant, import("./kit").AgentGrant>>,
  Holds<AllSame<import("./alto-host-kit").CustomPlace, import("./kit").CustomPlace>>,
  Holds<AllSame<import("./alto-host-kit").CustomSummary, import("./kit").CustomSummary>>,
];
