// Types of the Alto host kit (packages/host-kit/kit.ts, built by `pnpm host:kit`).
// Kept by hand next to the source (TypeScript 7 can't emit one file); the end
// of packages/host-kit/kit.ts holds it to the module at `pnpm typecheck`.

// --- Identity (packages/app-bundle/src/swbn/identity.ts)
export declare function didKeyFor(raw: Uint8Array): string;
export declare function labelForId(id: string): Promise<string>;
export declare function parseDid(
  id: unknown,
): { method: "key"; id: string; key: { type: "p384" | "ed25519"; raw: Uint8Array } } | { method: "web"; id: string; host: string; path: string[]; url: string } | { method: "plc"; id: string; url: string } | undefined;

// --- Bundles (workers/cloud/apps/deployment/deploy.ts)
export interface Release {
  version?: string;
  build?: number;
}
export interface VerifiedIdentity {
  id: string;
  method: "key" | "web" | "plc";
  signers: string[];
  keys: string[];
  verifiedAt: number;
  /** The DID document's build floor as read at verifiedAt, when it sets one. */
  floor?: number;
  /** The update feeds the DID document lists, as read at verifiedAt. */
  feeds?: string[];
}
export interface OpenWebInfo {
  maxBody: number;
}
/** What verifyDeploy makes of a bundle (workers/cloud/apps/deployment/deploy.ts Deployed; keep them matching). */
export interface Deployed {
  did: string;
  label: string;
  /** The bundle's hash, hex, as bytesHash gives it. */
  bundleHash: string;
  version: string;
  build?: number;
  /** alto.minimumBuild: no server below it runs once this build is stored. */
  minimumBuild?: number;
  /** Kit 19: a Release only (a bare version string from before builds is gone). */
  highest: Release;
  identity: VerifiedIdentity;
  /** alto.actors, if the app has LiveWorkers. */
  backend?: { main: string; classes: string[] };
  /** alto.server, if the app has one. */
  server?: { main: string; routes: string[]; codeHash: string };
  update?: string;
  /** alto.heritage: the apps this one says it was forked from. Credit only. */
  heritage?: { did: string; name?: string; version?: string; build?: number; forked?: string }[];
  /** alto.network: the hosts listed, or "public" (any public host). */
  network: "public" | string[];
  /** alto.openWeb: its files' owners may open one to the open web, with this largest body. */
  openWeb?: OpenWebInfo;
  /** alto.mcp: each file serves MCP at its address + /mcp, the LiveWorker's onMcp. */
  mcp?: true;
  /** alto.storage: its files' owners may give a file more room for blobs (the host's own prompt; Blobs.setRoom). */
  storage?: true;
  /** alto.home: the app has a home file, its first class's. Kit 17; a build kept before reads as none. */
  home?: true;
  /** alto.embeddable: the pages of the app other apps may show inside theirs (alto.embed), by path. */
  embeddable?: string[];
  /** Kit 80: alto.screens: the methods each registered screen lists in `calls`. A screen that lists none is left out. */
  screens?: { type: string; action: string; calls: string[] }[];
  /**
   * alto.connections: the person's accounts at other services through env.alto.connections (their GitHub with these
   * scopes; their Atmosphere account, to publish records of these collections; servers they choose). A host without
   * the service ignores it.
   */
  connections?: { github?: { scopes: ("read" | "write")[] }; atproto?: { scopes: string[] }; custom?: true };
  /** If alto.apis is absent, the build may use every API except "notifications", "agents" and "drafts". */
  apis?: ("ai" | "microphone" | "notifications" | "agents" | "drafts" | "files" | "install" | "sign-in" | "file-fetch")[];
  /** alto.roles: the OS roles the build can fill. */
  roles?: ("ai-gateway" | "assistant" | "store")[];
  /** SHA-256 of the actor module, hex ("" without LiveWorkers). */
  codeHash: string;
  deployedAt: number;
}
export declare const MAX_BUNDLE_BYTES: number;
/** Kit 37: recheck the signatures and files offline. Compare the returned hash with the kept build's. */
export declare function verifyStoredBundle(
  bytes: Uint8Array,
  identity: VerifiedIdentity,
): Promise<string>;
/** Kit 84: the hosts an update may reach (Deployed.network) that the installed build may not: "public" for any public host; empty when it isn't wider. */
export declare function addedHosts(installed: "public" | string[] | undefined, next: "public" | string[] | undefined): string[];
/** Kit 85: addedHosts as a sentence names them. */
export declare function hostsText(hosts: string[]): string;
/** Kit 85: the feed an app's files follow: its DID document's, else the bundle's own alto.update. `identity`: a kept build's. */
export declare function followedFeed(did: string, identity: Pick<VerifiedIdentity, "id" | "feeds"> | undefined, bundleFeed: string | undefined): string | undefined;
/** Kit 89: the DID an app moved to since `build` was signed (`dids`: the app's, first to newest), or undefined. Move no file to such a build, and make none on it. */
export declare function movedSince(build: { identity: { id: string } }, dids: readonly string[]): string | undefined;
/** Kit 88: the keys a DID's document lists, for committedMove. */
export declare function keysFromDidDocument(doc: unknown, did: string): string[];
/** Kit 90: the lowest build a DID's document allows (`minimumBuild` of its updates entries), or undefined. */
export declare function buildFloorFromDidDocument(doc: unknown, did: string): number | undefined;
/** Kit 88: the update feeds a DID's document names: the first is the one its app follows. */
export declare function updateFeedsFromDidDocument(doc: unknown, did: string): string[];
/** Kit 85: a build a feed lists, at an https address. */
export interface UpdateEntry {
  version: string;
  build?: number;
  src: string;
  hash?: string;
}
export declare const MAX_FEED_BYTES: number;
/** Kit 85: what a feed read from `base` lists. Throws when it isn't one. */
export declare function parseUpdateManifest(json: unknown, base: string, devOrigins?: readonly string[]): UpdateEntry[];
/** Kit 85: the newest of them above `current`, or of them all. */
export declare function pickUpdate(entries: UpdateEntry[], current: Release | undefined): UpdateEntry | undefined;
/** Kit 41: the file at `path` in a bundle verifyStoredBundle checked (its LiveWorker module, say), or undefined. */
export declare function bundleFile(bytes: Uint8Array, path: string): Uint8Array | undefined;
/** Kit 47: the manifest of a bundle verifyStoredBundle checked, found as that check finds it, or undefined. */
export declare function bundleManifest(bytes: Uint8Array): Record<string, unknown> | undefined;
/** Kit 83: the screens a bundle's manifest (bundleManifest) declares for other apps, alto.screens, checked; undefined for none. */
export declare function manifestScreens(
  manifest: unknown,
): { path: string; title: string; calls?: string[]; type?: string; action?: string; input?: string; output?: string }[] | undefined;
/** Sets the response's range headers. A selected range ends at the first byte to exclude. */
export declare function rangeAnswer(
  rangeHeader: string | null,
  status: number,
  size: number,
  headers: Headers,
): {
  status: number;
  body: boolean;
  range?: { start: number; end: number };
};
export declare class DeployError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code?: string, status?: number, options?: ErrorOptions);
}
/**
 * The cloud's deploy checks: signatures, alto.did, label, the DID's keys
 * (as its DID lists them now), no downgrade over `previous`, and the actor module's text. A host
 * also refuses an app whose network is "public" (DeployError "network-public"):
 * only the cloud runs those.
 */
export declare function verifyDeploy(
  bytes: Uint8Array,
  previous: Deployed | undefined,
  options?: {
    fetcher?: (url: string) => Promise<Response>;
    now?: number;
    /** Keep a build without a backend too (the cloud's Mint builds). */
    frontendOnly?: boolean;
  },
): Promise<{ record: Deployed; code: string; serverCode?: string; bundle: Uint8Array }>;
export declare function releaseOf(d: { version: string; build?: number }): Release;
export declare function releaseLess(a: Release | undefined, b: Release | undefined): boolean;

// --- The actor wrapper (workers/cloud/runtime.ts)
export declare const RESERVED_METHODS: string[];
/** What a file's own SQLite may hold in Alto's cloud, in bytes: a `storageBytes` to take. */
export declare const FILE_STORAGE_BYTES: number;
/**
 * "alto.js" (the wrapper, exporting each class, and the main module), "alto-prims.js" (the built-ins it imports) and
 * "app.js" (the app's module): load every module it returns. `storageBytes`: the storage limit, past which a write
 * that grows the facet's SQLite throws storage-full. With or without it, the app's storage has no
 * onNextSessionRestoreBookmark: a facet's restore rewinds its supervisor's storage too.
 */
export declare function backendModules(
  code: string,
  classes: string[],
  options?: {
    /** The host attaches the facet (__altoAttach) before every call; one that reaches it unattached is refused (the cloud's). */
    attachFirst?: boolean;
    /** Kit 48: the host passes each of the app's requests through withoutKeys, so its fetch() may be marked for it. */
    dropsKeys?: boolean;
    storageBytes?: number;
  },
): Record<string, { js: string }>;
/**
 * A host call's rpc answer for a method the class doesn't have or that can't be called (before any app code runs): its
 * message, to answer 404 `no-method`; undefined for any other answer.
 */
export declare function noMethod(answer: unknown): string | undefined;

// --- A LiveWorker in a box (packages/host-kit/box.ts)
/** What a boxed LiveWorker is, as the cloud attaches a facet: env.alto's identity, instance, version and origins. */
export interface BoxAttach {
  app: string;
  owner: string;
  version: string;
  instance: { className: string; name: string; owner: string };
  origins: readonly string[];
  /**
   * Whether env.alto.host is there: true if the platform's hostCall(name, payload, ticket) answers the host's JSON,
   * "answers" if it answers { ok } or { refused: { code, message } }, as the cloud's does.
   */
  hostCalls?: true | "answers";
}
/**
 * Who an RPC is for, as the host verified them: what a fetch's x-alto-user, x-alto-roles and x-alto-ticket say.
 * `ticket` (16 to 64 of A-Z, a-z, 0-9, _ and -) is the host's handle on the caller, which env.alto hands back with
 * their connections and hostCall calls. The app's code can read it, as it can read all the host sends the box, so make
 * one good only for this LiveWorker's platform calls while the caller's call runs.
 */
export interface BoxCaller {
  user: string;
  roles: readonly string[];
  via?: string;
  agent?: string;
  ticket?: string;
}
/** boxedLiveWorker's rpc for a method the class doesn't have or that can't be called: answer it 404 `no-method`. */
export declare class NoMethodError extends Error {}
/**
 * A boxed LiveWorker as its host calls it. Every answer comes from the box, so it's the app's word. Every call but
 * fetch takes at most 32 MiB of JSON for an answer, and throws the box's own error if the box ends while it answers.
 */
export interface BoxedLiveWorker {
  /** A request for the LiveWorker's fetch(), with the host's x-alto-* headers on it. An x-alto-call on it is dropped. */
  fetch(request: Request): Promise<Response>;
  /**
   * The class's method, for the caller: liveWorker.call(method, ...args). Throws what the method threw, or NoMethodError
   * for a method the class doesn't have or that can't be called.
   */
  rpc(method: string, args: readonly unknown[], caller: BoxCaller): Promise<unknown>;
  /**
   * The class's onUpgrade(from, to), when the host runs a new version of the backend: at least once, since a host
   * stopped between the hook and its record of it runs it again. Make each step safe to repeat.
   */
  upgrade(from: string, to: string): Promise<unknown>;
  /**
   * Kit 46: the class's onSchedule(data, { id, attempt }), as the owner: what a host's Schedules delivers. Throws what it
   * threw. Kit 67: answers NotReached when the box couldn't be attached, so it was never called: pass that on to Schedules.
   */
  scheduled(id: string, data: unknown, info: { attempt: number }): Promise<void | NotReached>;
}
/**
 * The modules, for a box, that run `className` out of `code` (a verified bundle's backend module), with `mainModule`
 * the one to start. The box runs Node 22.18 or later, which loads TypeScript, and starts in its own folder, where the
 * LiveWorker's storage is kept (liveworker.sqlite). Kit 45: `storageBytes`, its storage quota, as backendModules takes
 * it; none without it. Kit 48: `dropsKeys`, as backendModules takes it. The quota is checked in the box, beside the app's code, which can write its folder's files past it.
 * Kit 61: cloud-request.ts is one of them. A host whose box runs a main module of its own imports it there, before the app's
 * code, in place of a Request of its own making.
 * Kit 103: in durable-sql.ts, pass writeTurns(db) to durableStorage(db, turns, { cache: true }) to reuse prepared statements.
 * Each cache keeps up to 1,000 statements and evicts the least recently used one first.
 * Call turns.end() before a WAL checkpoint, which must run outside a transaction. It commits the open turn synchronously,
 * throws inside transactionSync, and leaves the next write to start a new turn. Await turns.kept() before sending an answer.
 */
export declare function boxModules(code: string, className: string, options?: { dropsKeys?: boolean; storageBytes?: number }): { modules: Record<string, string>; mainModule: string };
/**
 * The host's calls into a box that runs boxModules, through `fetch`, the box's own (a sandbox's box.fetch). The box is
 * attached with `attach` before the first call, and again after an attach that failed. Kit 60: `pieceMs` (30 s), how long
 * the box may take for the next piece of an answer it began, before that call fails; no less than a call into it may run.
 * The whole answer gets four times that.
 */
export declare function boxedLiveWorker(fetch: (request: Request) => Promise<Response>, attach: BoxAttach, options?: { pieceMs?: number }): BoxedLiveWorker;
/** The name of the binding (a box's `env.<name>.fetch`, answered by the host) that boxPlatform answers. */
export declare const BOX_PLATFORM: "ALTO_PLATFORM";
/**
 * The platform a host gives one boxed LiveWorker: env.alto's calls, by name, answered for that LiveWorker alone, as
 * the cloud's InstanceApi answers a facet's. Each takes what env.alto passes and answers JSON, bytes or dates; what it
 * throws reaches the app with its message. A call left out is one the app can't make on this host: blobs, people,
 * sealKey, signUrl, oauthToken, removeNotification, connections and hostCall are then absent, as env.alto documents,
 * and the others say "unsupported". Kit 75: oauthToken(def) is env.alto.oauth(def).token(), which a host answers from the
 * sign-ins it keeps itself (keptSignIns' token); oauthKeep(rows) takes over the ones a runtime before that kept in the file's
 * own storage, and answers true once they are kept. oauthClient is gone: no client reaches a box. Bytes come as an ArrayBuffer or a Uint8Array (any other view as a Uint8Array).
 *
 * The box makes these calls itself. env.alto's own checks run in the box beside the app's code, which can skip them,
 * so check every argument as the cloud's InstanceApi does: a blob's key and size, a schedule's time, a notification.
 */
export type BoxPlatform = { [Call in keyof BoxAnswers]?: (...args: never[]) => BoxAnswers[Call] | Promise<BoxAnswers[Call]> };
/** What each call answers, as the cloud's does: `members` and `roles` leave the owner out. */
type BoxAnswers = {
  profiles: { id: string; role: Role; name?: string; image?: string }[];
  people: { id: string; role: Role | null; name?: string; image?: string }[];
  members: { owner: string; members: string[]; roles: Record<string, Exclude<Role, "owner">> };
  webhookUrl: string;
  signUrl: string | undefined;
  sealKey: string | undefined;
  oauthToken: { token?: string } | { refused: string };
  oauthKeep: true;
  schedule: string;
  cancelSchedule: boolean;
  notify: boolean;
  removeNotification: boolean;
  connections: unknown;
  hostCall: unknown;
  blobPut: BlobInfo;
  blobHead: BlobInfo | null;
  blobPart: ArrayBuffer | Uint8Array | null;
  blobDelete: boolean;
  blobList: BlobInfo[];
};
/**
 * The binding a host gives a box as BOX_PLATFORM: it answers the box's env.alto calls with `platform`'s. The box is
 * the app's code, so every call is taken as untrusted: only env.alto's calls that `platform` has, with arguments
 * that are JSON, bytes or dates, at most 4 MiB of them. Kit 59: a call and its answer carry bytes as they are. A host
 * whose box runs a main module of its own makes these calls with `ask` from boxModules' box-wire.ts, never by hand.
 */
export declare function boxPlatform(platform: BoxPlatform): (request: Request) => Promise<Response>;

// --- Egress (workers/cloud/runtime/network/egress.ts): the cloud Gateway's rule for what a LiveWorker may fetch
/** alto.network: the hosts listed, or "public" (any public host). */
export type Network = "public" | readonly string[];
/** checkEgress's answer: the addresses to connect to, or the refusal the app gets (its status and message). */
export type EgressVerdict =
  | { ok: true; addresses: string[] }
  | { ok: false; status: number; reason: "not-listed" | "not-https" | "platform" | "private-address" | "unresolved"; message: string };
/**
 * Whether app code may send this request, as the cloud's Gateway asks before each one: https on 443 only, to a host
 * `network` lists (or any for "public"), never an IP literal, a private or special-use name, or Alto's own hosts, and
 * every address the name resolves to public. `lookup` defaults to DNS over HTTPS; a host on Node passes its own and
 * connects only to the addresses an ok verdict names, so a name that changes its answer (DNS rebinding) can't reach
 * another address.
 */
export declare function checkEgress(url: URL, network: Network, lookup?: (host: string) => Promise<string[]>): Promise<EgressVerdict>;
/**
 * Kit 48: the headers of a request from an app run with `dropsKeys`, as they go out to `url`: without the platform's mark
 * and, once a redirect has left the origin the app called, with only what can't carry a key (accept, content-type, range
 * and the like; before kit 49, without a fixed list of six key headers).
 */
export declare function withoutKeys(headers: Headers, url: URL): Headers;
/** Kit 50: the largest upload verifySecrets takes, in bytes as sent. */
export declare const MAX_UPLOAD_BYTES: number;
/** Kit 50: why an upload was refused, with the status to answer. */
export declare class SecretsError extends Error {
  readonly status: number;
  constructor(message: string, status?: number);
}
/** Kit 50: an app's server secrets as its publisher sent them for `did` (a Cloud upload's body), checked against a key its DID document lists now. */
export declare function verifySecrets(body: unknown, did: string, options?: { fetcher?: (url: string) => Promise<Response> }): Promise<{ secrets: Record<string, string>; iat: number }>;
/**
 * True for an address that isn't on the public internet (or isn't an address at all): loopback, private, link-local,
 * CGNAT and Tailscale, multicast, reserved, and IPv6 forms of them. checkEgress's address rule, for a host's own
 * fetches (a shell's client document, a did:web document), which may reach Alto's own hosts as a box may not.
 */
export declare function isPrivateAddress(addr: string): boolean;
/**
 * The answer to a `/__alto/did?id=<did>` request, what verifyDeploy's `fetcher` is asked: the did:web or did:plc
 * document, fetched over `fetcher` with no redirects, 64 KB and 5 s at most, served as JSON and for that DID; 200 with
 * it, 404 for none, 422 for another DID's, 400 for an unsupported DID, 502 when the publisher couldn't be asked.
 * A host on Node passes a fetch that keeps off private addresses (isPrivateAddress).
 */
export declare function fetchDidDocument(url: URL, fetcher?: (input: string, init?: RequestInit) => Promise<Response>): Promise<Response>;

// --- Actors (packages/protocol/src/live-workers.ts, src/runtime/live-workers/hosts.ts)
export declare const ROLES: readonly ["owner", "editor", "viewer"];
export type Role = "owner" | "editor" | "viewer";
export interface LiveWorkerRef {
  host: string;
  name: string;
  key: string;
}
/** "cloud": the Alto cloud's name in actor ids. Other hosts are named by their URL's host. */
export declare const CLOUD: "cloud";
/** "<host>-<Class>-<key>", as apps see it. */
export declare function liveWorkerId(ref: LiveWorkerRef): string;
/** Kit 53: What a host answers (401) to a shell's sign-in it no longer takes. */
export declare const SIGN_IN_ENDED = "invalid_token";
export declare function parseLiveWorkerId(id: unknown): LiveWorkerRef | undefined;
/** "<Class>-<key>": an id on a host's own wire, without the host. */
export declare function hostLiveWorkerId(ref: Omit<LiveWorkerRef, "host">): string;
export declare function parseHostLiveWorkerId(id: unknown): Omit<LiveWorkerRef, "host"> | undefined;
export declare function isRole(r: unknown): r is Role;
export interface LiveWorkerEntry {
  id: string;
  name: string;
  role: Role;
  url?: string;
  home?: true;
  size?: number;
  openWeb?: true;
  storage?: number;
  shared?: true;
  title?: string;
  /** A starting name on a host where later renames stay on the device. */
  initialTitle?: string;
  folder?: string;
  path?: string;
  draft?: true;
  updated?: number;
}
export interface LiveWorkerHostRequest {
  method: string;
  path: string;
  headers: Headers;
  body?: ArrayBuffer;
  signal?: AbortSignal;
}
/** Hears `true` right before the request that makes a file goes out, `false` when the app's build has to go up first. Throws to send nothing. */
export type Sending = (now: boolean) => void;
/** An app its host serves: its hash, and its bytes once a host asks for them (workers/dashboard/src/apps/install/cloud-bundles.ts). */
export interface LazyBundle {
  hash: string;
  load: () => Promise<ArrayBuffer>;
  url?: string;
}
export interface HostedApp {
  did: string;
  name?: string;
  bundle?: ArrayBuffer;
  hosted?: LazyBundle;
}
/** An error in an app's pages, filed to its host (packages/protocol/src/error-reports.ts). */
export interface ErrorReport {
  code: string;
  message: string;
  route?: string;
  count: number;
}
/** Kit 62: the `{ reports }` a shell posts (parsed), as the cloud reads it: at most 20, only the well-formed ones, with no address's query, fragment or path in a message. Undefined when it isn't such a body. */
export declare function readErrorReports(body: unknown): ErrorReport[] | undefined;
export interface LiveWorkerHost {
  readonly id: string;
  readonly alwaysOn?: boolean;
  readonly localNetwork?: boolean;
  create(app: HostedApp, name: string, opts?: { home?: boolean | "if-free"; title?: string; sending?: Sending }): Promise<{ id: string }>;
  list(app: HostedApp, signal?: AbortSignal): Promise<LiveWorkerEntry[]>;
  files(signal?: AbortSignal): Promise<HostFile[]>;
  askAgain(): void;
  fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response>;
  holdBuild?(app: HostedApp, again: boolean): Promise<string>;
  errorReports?(app: HostedApp, reports: ErrorReport[]): Promise<void>;
  prepareErrorReports?(batches?: number): void;
}
export interface AppRef {
  did: string;
  name?: string;
  src: string;
  bundle?: string;
}
export interface HostFile extends LiveWorkerEntry {
  app: AppRef;
  /** A share link of the user's own file works now (the cloud's list alone). */
  link?: true;
  /** Somebody gave the file its name, not its app's title or Alto's number (the cloud's list alone). */
  named?: true;
}
export interface CloudSide {
  fetch(path: string, init: { method: string; headers?: Headers; body?: ArrayBuffer; signal?: AbortSignal; sending?: Sending }): Promise<Response>;
  signedIn(): Promise<boolean>;
  declared(): Promise<boolean>;
  link(id: string): Promise<string>;
}
export declare function registerLiveWorkerHost(host: LiveWorkerHost): () => void;
export declare function setDefaultLiveWorkerHost(id: string | undefined): void;
export declare function routeLiveWorker(app: HostedApp, req: LiveWorkerHostRequest, cloud: CloudSide): Promise<Response | undefined>;
export declare function createLiveWorker(
  app: HostedApp,
  name: string,
  cloud: CloudSide,
  opts?: { home?: boolean | "if-free"; host?: string; headers?: Headers; signal?: AbortSignal; title?: string; appTitle?: string; folder?: string; draft?: boolean; exact?: boolean; named?: boolean; once?: string; sending?: Sending },
): Promise<Response>;

// --- The shell's host client (workers/dashboard/src/runtime/live-workers/host-client.ts)
export declare const HOST_API: "/alto-host/v1";
export declare const DISCOVERY_PATH: "/.well-known/oauth-authorization-server";
export declare const APP_HEADER: "x-alto-app";
export declare function hostOrigin(raw: unknown): string | undefined;
export declare function isHostToken(t: unknown): t is string;
export declare function newAuthorization(): Promise<{ verifier: string; challenge: string; state: string }>;
export interface HostSignIn {
  origin: string;
  authorizationEndpoint: string;
  iss: boolean;
  /** It says it's always on (alto_always_on): New counts it as a server. */
  alwaysOn: boolean;
  /** It says it's on the person's own network (alto_local_network): its apps' frames get the local network. */
  localNetwork: boolean;
  /** It runs agent sessions (alto_agent_sessions). */
  agentSessions: boolean;
}
export interface HostAccount {
  name?: string;
  email?: string;
  picture?: string;
}
export declare function parseHostInput(raw: string): { origin: string; loginHint?: string } | undefined;
export declare function discoverHost(origin: string, doFetch?: typeof fetch): Promise<HostSignIn>;
export declare function authorizeUrl(
  signIn: HostSignIn,
  p: { clientId: string; redirectUri: string; challenge: string; state: string; loginHint?: string; ownJar?: boolean },
): string;
export declare function hostAccount(raw: unknown): HostAccount | undefined;
export declare function newDpopKey(): Promise<CryptoKeyPair>;
export declare function dpopProof(key: CryptoKeyPair, method: string, url: string, accessToken?: string, now?: number): Promise<string>;
export declare function redeemCode(
  host: string,
  p: { code: string; verifier: string; clientId: string; redirectUri: string; key: CryptoKeyPair },
  doFetch?: typeof fetch,
): Promise<{ token: string; account?: HostAccount }>;
export declare function revokeHostToken(host: string, token: string, key: CryptoKeyPair, doFetch?: typeof fetch): Promise<void>;
export declare class HostError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status?: number);
}
export declare class LiveWorkerHostClient implements LiveWorkerHost {
  /** The host's name in actor ids: its URL's host. */
  readonly id: string;
  alwaysOn: boolean;
  localNetwork: boolean;
  constructor(config: { url: string; token: string; key: CryptoKeyPair }, deps?: { fetch?: typeof fetch });
  readonly origin: string;
  create(app: HostedApp, name: string, opts?: { home?: boolean | "if-free"; title?: string; sending?: Sending }): Promise<{ id: string }>;
  list(app: HostedApp, signal?: AbortSignal): Promise<LiveWorkerEntry[]>;
  files(signal?: AbortSignal): Promise<HostFile[]>;
  askAgain(): void;
  /** The person's agents signed in to the host by device login, with what each may do and did. Kit 17. */
  logins(signal?: AbortSignal): Promise<HostLogin[]>;
  /** Ends one of them at once. Kit 17. */
  endLogin(id: string): Promise<void>;
  fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response>;
  errorReports(app: HostedApp, reports: ErrorReport[]): Promise<void>;
  prepareErrorReports(batches?: number): void;
}
/** One of the person's agents signed in to a host (workers/dashboard/src/runtime/live-workers/host-client.ts). */
export interface HostLogin {
  id: string;
  agent: string;
  app?: string;
  scopes?: string[];
  device?: string;
  at: number;
  used?: number;
  actions: { at: number; action: string; app?: string; file?: string }[];
}

// --- Test helpers: signed bundles
export interface Signer {
  key: { type: "p384" | "ed25519"; raw: Uint8Array };
  sign(data: Uint8Array): Promise<Uint8Array>;
}
export declare function webCryptoSigner(privateKey: CryptoKey, publicRaw: Uint8Array): Signer;
export declare function signBundle(bytes: Uint8Array, did: string, signers: Signer[]): Promise<Uint8Array>;
export declare function innerBundle(bytes: Uint8Array): Uint8Array;
/** A signed bundle's hash, hex, as verifyDeploy's record names it: its build hash (an unsigned one's: its SHA-512). */
export declare function bytesHash(bytes: Uint8Array): Promise<string>;
/** A signed bundle's hash as bytesHash writes it: 64 hex digits. */
export declare const BUNDLE_HASH: RegExp;
export declare function sha512Hex(bytes: Uint8Array): Promise<string>;
export declare function packFiles(files: { path: string; body: Uint8Array | string }[]): Uint8Array;

// --- Schedules (workers/cloud/runtime/schedules/schedules.ts): env.alto.schedule() and onSchedule(), the same on every host
export type ScheduleExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];
export interface ScheduleRuntime {
  /** The supervisor's own SQLite, never the app's. */
  exec: ScheduleExec;
  /** Kit 63: the host passes it. Runs `fn`'s statements as one transaction, all or nothing (a SQLite BEGIN/COMMIT, a Durable Object's transactionSync). */
  atomic(fn: () => void): void;
  /** Wake `run()` at `at` (ms), at least once, replacing any earlier wake; null: none needed. */
  setAlarm(at: number | null): Promise<void> | void;
  /**
   * Kit 66: true on a host that stores its wakes somewhere else than `exec` writes, so that a failure or a crash can keep one
   * and lose the other. The kit then has a wake stored before the row that needs it, and an early wake finds nothing due and
   * sets the next one. Such a host's setAlarm resolves only once the wake is stored, stores them in the order asked, and keeps
   * the wake that called run() until run() has ended. Leave it out where the alarm and the rows are written together (a Durable
   * Object), and on a host that stores no wake and calls arm() at its start.
   */
  alarmApart?: boolean;
  now?(): number;
  log?(event: string, fields: Record<string, unknown>): void;
}
/** Kit 65: the app's code couldn't be started for a schedule, so its handler never ran. `why`: the error. */
export declare class NotReached {
  constructor(why: unknown);
  readonly why: unknown;
}
/** Resolves when onSchedule resolved, throws when it threw, and answers NotReached when it was never called: that is no try of the schedule's. */
export type Deliver = (id: string, data: unknown, info: { attempt: number }) => Promise<void | NotReached>;
export declare const SCHEDULE_LIMITS: { readonly pending: number; readonly dataBytes: number; readonly aheadMs: number; readonly attempts: number; readonly retryMs: number; readonly retryMaxMs: number; readonly batch: number; readonly wakeGapMs: number; readonly keyChars: number };
export interface ScheduleOptions {
  /** Replaces any pending schedule of this actor with the same key. */
  key?: string;
}
/** How a wake ended. "waiting" (the actor can't run or was stopped) and NotReached: what is due waits and no wake is set for it: the host arms or wakes again once it can run. */
export type WakeEnd = "done" | "waiting" | NotReached;
export declare class Schedules {
  constructor(runtime: ScheduleRuntime);
  /** The schedule being delivered isn't pending: it doesn't count toward the cap and no key replaces it. */
  schedule(at: unknown, data: unknown, options?: unknown): Promise<string>;
  cancel(id: unknown): Promise<boolean>;
  arm(): Promise<void>;
  /**
   * The runtime's wake was set or deleted by someone else: the next arm(), schedule() or cancel() sets it whatever it was.
   * run() takes the wake that called it as spent, with none set. So a host that wakes again on its own after a wake that
   * failed, or that ended "waiting" or NotReached, calls forget() then, or cancelling the last schedule leaves that wake
   * set. A host whose wake can be set between its coming and run() calls forget() and then arm() after "done".
   * With alarmApart a cancel never sets or clears the wake, forget() or not: it comes, finds nothing due, and run() sets
   * the next one, if any.
   */
  forget(): void;
  /** The runtime's wake. `deliver` undefined: the actor can't run now; its schedules wait. `canRun`, asked before each delivery and after one that failed: false (the actor was stopped) leaves what is due as it is, on the same try. */
  run(deliver: Deliver | undefined, canRun: () => boolean): Promise<WakeEnd>;
  clear(): void;
}

// --- Auth (workers/cloud/identity/auth/auth.ts): the adapter a host plugs in
export interface Person {
  id: string;
  name?: string;
  image?: string;
  /** The handle to claim on their first sign-in: the email's local part made URL-safe, never the email. */
  handle?: string;
  /** Whether they are an App Store member, given the extra members' emails. Only accounts' sign-ins say. */
  member?(extraMembers: string): boolean;
  /** Whether accounts vouches for who they are: a confirmed email address. Only accounts' sign-ins say. */
  confirmed?: boolean;
  /** A browser's sign-in (accounts' token names its web session); a device login's (a CLI's) isn't. Only accounts' sign-ins say. */
  web?: boolean;
}
export interface AuthAdapter {
  /** The person a request's Authorization names: a DPoP-bound token stands only with its proof. Accounts' unbound ones stand as a bearer. */
  verifyRequest(request: Request): Promise<Person | null>;
  handle?(request: Request): Promise<Response | null>;
}
export interface AuthStore {
  get<T>(key: string): T | undefined | Promise<T | undefined>;
  put(key: string, value: unknown): void | Promise<void>;
}
export interface SingleUserOptions {
  origin: string;
  user: Person;
  store: AuthStore;
  verificationUri?: string;
  now?: () => number;
}
/** An agent's name, as the owner gives it on the approve page (`nom`). */
export declare const AGENT_NAME: RegExp;
/** What an agent may do on a host itself, outside any app's files: each scope, and how the approve page describes it (workers/cloud/identity/auth/auth.ts). Kit 17. */
export declare const AGENT_SCOPES: {
  readonly "apps:list": string;
  readonly "files:create": string;
  /** Kit 34: agent sessions on the host (its /cli/agents calls and a grant on one). */
  readonly "sessions:use": string;
  /** Kit 73: only a grant on a session whose list the login is on; a host that gives it asks that at each of its calls. */
  readonly "sessions:join": string;
};
export type AgentScope = keyof typeof AGENT_SCOPES;
/** The host actions a device grant's `scope` asks for; null when it names one this host doesn't know. */
export declare function agentScopes(scope: string | null | undefined): AgentScope[] | null;
/** A device login on a host with one account: one of its agents, for one app or for host actions (`scopes`), never both (workers/cloud/identity/auth/auth.ts). */
export interface Login {
  id: string;
  agent: string;
  app?: string;
  scopes?: AgentScope[];
  device?: string;
  at: number;
  used?: number;
  expiresAt: number;
}
export interface SingleUserAuth extends AuthAdapter {
  /** `Authorization: DPoP` with its proof alone: every login is bound to its CLI's key. */
  verifyRequest(request: Request): Promise<(Person & { login: Login }) | null>;
  handle(request: Request): Promise<Response | null>;
  pending(userCode: string): Promise<{ deviceName?: string; app?: string; scopes?: AgentScope[]; expiresAt: number } | null>;
  approve(userCode: string, grant: { agent: string; app: string } | { agent: string; scopes: AgentScope[] }): Promise<boolean>;
  logins(): Promise<Login[]>;
  revoke(id: string): Promise<boolean>;
  revokeAll(): Promise<void>;
}
export declare function accountsAuth(config: { issuer: string; audience: string | string[]; fetch?: typeof fetch }): AuthAdapter;
/**
 * A host with one account's sign-in. It changes its store's logins one at a time within itself: make one for the store and keep it.
 * Kit 72: /device/token turns away a code nobody approved, a refresh token no login has and any other grant type before
 * it looks at the request's proof, so a host needs no check of its own in front.
 * Kit 93: it gives a login only to a CLI that proves a key. One kept without a key has ended.
 */
export declare function singleUserAuth(options: SingleUserOptions): SingleUserAuth;

// --- App tokens (workers/cloud/identity/auth/token.ts) and the checks a request passes (workers/cloud/routing.ts)
export interface AppTokenClaims {
  iss: string;
  sub: string;
  aud: string;
  lbl: string;
  iat: number;
  exp: number;
  name?: string;
  img?: string;
  via?: "cli";
  sid?: string;
  /** The key (RFC 7638 thumbprint) the token is bound to: it stands only with that key's DPoP proof (checkShell). */
  cnf?: { jkt: string };
}
export interface SigningKey {
  kid: string;
  privateKey: CryptoKey;
}
export interface VerifyingKey {
  kid: string;
  publicKey: CryptoKey;
}
export declare const TOKEN_LIFETIME_S: number;
export declare class TokenError extends Error {
  code: string;
}
export declare class OriginError extends Error {
  code: string;
}
export declare function cleanName(v: unknown): string | undefined;
export declare function cleanImage(v: unknown): string | undefined;
export declare function generatePlatformKey(): Promise<{ kid: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }>;
export declare function importSigningKey(kid: string, jwk: JsonWebKey): Promise<SigningKey>;
export declare function importVerifyingKey(kid: string, jwk: JsonWebKey): Promise<VerifyingKey>;
export declare function mintAppToken(
  key: SigningKey,
  claims: { sub: string; aud: string; lbl: string; name?: string; img?: string; via?: "cli"; sid?: string; jkt?: string },
  now?: number,
): Promise<{ token: string; claims: AppTokenClaims }>;
export declare function verifyAppToken(token: string, keys: VerifyingKey[], now?: number): Promise<AppTokenClaims>;
export declare function bearerOf(request: Request): string | undefined;
/** `proofJkt`: the key a DPoP proof for this request was signed with, as the caller checked it; a token bound to a key (`cnf`) is refused without its own. */
export declare function checkShell(
  request: Request,
  claims: { aud: string; lbl: string; via?: string; cnf?: { jkt: string } },
  shellOrigins: readonly string[],
  proofJkt?: string | null,
): Promise<string>;
/** The app DID in an actor's CLI URL, <host>/api/cloud/cli/app/<DID>/actor/<id>[/…]. */
export declare function cliUrlApp(raw: string): string | undefined;

// --- The webhook relay, a personal host's end (workers/cloud/agents/relay/relay-client.ts)
export interface RelayDelivery {
  seq: number;
  at: number;
  headers: [string, string][];
  body: Uint8Array;
  /** The query the sender used ('' or '?…'), to put on the URL of the request handed to onWebhook. */
  search?: string;
  /** Its last try: a throw now drops it. */
  last?: boolean;
}
export declare const RELAY_LIMITS: { readonly bodyBytes: number; readonly waiting: number; readonly keepMs: number; readonly retryMaxMs: number; readonly aside: number; readonly perMinute: number; readonly waitS: number; readonly idleMs: number; readonly perAccount: number };
/** A pull's relay expired (nobody pulled it for 30 days): register a new one. */
export declare class RelayExpired extends Error {}
/**
 * `onDelivery` resolving acknowledges a delivery; throwing puts it aside in the cloud and gives it again later (waiting
 * as long as it has waited, up to RELAY_LIMITS.retryMaxMs) while the ones behind it come. A throw on its last try
 * (`last`, before RELAY_LIMITS.keepMs, 3 days, runs out) drops it, logged, and `onDropped` hears of it. Past
 * RELAY_LIMITS.aside put aside at once, the cloud drops the oldest.
 */
export declare function relayClient(options: {
  cloud: string;
  token: () => Promise<string | null>;
  fetch?: typeof fetch;
  onDropped?: (delivery: RelayDelivery, error: unknown) => void | Promise<void>;
}): {
  /** A new relay: `url` is what env.alto.webhookUrl() answers. */
  register(): Promise<{ id: string; url: string; pull: string }>;
  /** One round: hands each delivery over in order, acknowledges what was handled or dropped and puts aside what threw. Returns how many were handled. */
  once(relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, waitS?: number, signal?: AbortSignal): Promise<number>;
  /** Pulls until `signal` aborts. An expired relay is replaced by a new one handed to `onReplaced` (keep it: its url is the webhook URL now); without it, run ends. */
  run(relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, signal?: AbortSignal, onReplaced?: (relay: { id: string; url: string; pull: string }) => void | Promise<void>): Promise<void>;
  remove(relay: { id: string }): Promise<void>;
};

// --- Blobs (workers/cloud/files/storage/blobs.ts): env.alto.blobs, the same on every host
export type BlobExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];
/** Where the bytes go: named objects, written whole, scoped by the host to one actor. */
export interface BlobObjects {
  put(name: string, bytes: Uint8Array): Promise<void>;
  get(name: string): Promise<Uint8Array | null>;
  delete(names: string[]): Promise<void>;
  /**
   * Moves bytes from an older layout before the store's first use. Since kit 74, Blobs passes only blobs whose
   * current first part is `<key>/0`, leaving out replacements that use another name. It passes an empty list when
   * none qualify so the store can still clean up. If `migrate` throws, Blobs retries on the next use.
   */
  migrate?(blobs: { key: string; parts: number; size: number }[]): Promise<void>;
}
/** Trash Blobs couldn't delete (kept for the next sweep): fixed codes and counts, once per sweep. */
export type BlobLog = (event: "blob-trash-kept", fields: { objects: number; error: string }) => void;
export interface BlobInfo {
  key: string;
  size: number;
  type: string;
  parts: number;
  at: number;
}
export declare const BLOB_LIMITS: { readonly partBytes: number; readonly blobBytes: number; readonly totalBytes: number; readonly count: number; readonly page: number };
export declare const BLOB_KEY: RegExp;
export declare class BlobError extends Error {
  readonly code: "bad-key" | "too-big" | "full" | "no-blob" | "bad-part" | "host-limit";
  constructor(code: BlobError["code"], message: string);
}
/** An actor's room for blobs: what it may hold now, and the most its host would give it. */
export interface BlobRoom {
  bytes: number;
  blobs: number;
  most: number;
}
export declare class Blobs {
  /**
   * `exec`: the host's own SQLite for the actor (its index and its room); `objects`: where the bytes go; `most`: the
   * most room in bytes this host gives one actor when its owner allows it (absent: none past the 1 GB each has);
   * `atomic`: runs its statements as one transaction (a SQLite BEGIN/COMMIT, a Durable Object's transactionSync). Kit 64: the host passes it;
   * `log`: where it reports trash it couldn't delete.
   */
  constructor(runtime: { exec: BlobExec; objects: BlobObjects; now?: () => number; most?: number; atomic: (fn: () => void) => void; log?: BlobLog; admit?: (bytes: number, admitted: () => void) => Promise<string | undefined> });
  /** The room the actor has now: its owner's grant within `most`, or 1 GB. `_info` answers it as `storage`. */
  room(): BlobRoom;
  /** The owner's answer, from the host's `_storage` route: throws BlobError "host-limit" past `most`; nothing is deleted. */
  setRoom(bytes: number): BlobRoom;
  put(key: unknown, bytes: Uint8Array, options?: { type?: unknown; append?: unknown }): Promise<BlobInfo>;
  /** Kit 36: forward the key from blobHead and blobPart unchanged. For a stream it carries the version Blobs checks. */
  head(key: unknown): (BlobInfo & { version?: string }) | null;
  part(key: unknown, n: unknown): Promise<Uint8Array | null>;
  delete(key: unknown): Promise<boolean>;
  /** A page of at most `limit` (1,000), oldest first; `after` is the last blob of the page before. */
  list(options?: { after?: unknown; limit?: unknown }): BlobInfo[];
  /** Retry pending deletes when opening a file, even if the app only lists attachments. */
  retryTrashOnOpen(): Promise<void>;
  /** Wait for startup and writes before closing the index. */
  idle(): Promise<void>;
  /** The object that holds part `n` of a blob. */
  partName(info: Pick<BlobInfo, "key" | "at">, n: number): string;
}
export declare function memoryBlobObjects(): BlobObjects & { names(): string[] };
/**
 * Blob objects as plain files under `dir` (one folder per actor). Node only.
 * With Blobs, migrates old key folders only for attachments whose current first part is `<key>/0`.
 */
export declare function fileBlobObjects(dir: string): BlobObjects;

/** The DID a signed bundle says it is, not yet verified: what a host finds the app's newest kept build by before verifyDeploy. Kit 17. */
export declare function signedBundleId(bytes: Uint8Array): string;
/** Kit 42: the DID the app `from` moved to for good (Alto's committed list, its proof checked against `keys`: the old DID's keys last verified; kit 43: or a did:key's op, signed by that did:key; kit 44: an op names when it was signed, `at`), or undefined. */
export declare function committedMove(
  from: string,
  options: { keys: readonly string[]; load?: typeof globalThis.fetch; moves?: string },
): Promise<string | undefined>;

// --- DBAT (workers/cloud/identity/auth/dbat-record.ts, the dashboard Worker's DBAT broker, app-direct.ts): a host's broker and app tokens. Kit 21; sessions checked at each mint, kit 22.
export declare const DBAT_TOKEN_TYPE: "alto-dbat+jwt";
/** A token's lifetime (s): at most 10 minutes. */
export declare const DBAT_TOKEN_S: number;
/** The record's tables, as SQL a host runs once (its migrations). */
export declare const DBAT_TABLES: readonly string[];
export interface DbatSql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}
export type MintError = "no_refresh" | "login_required" | "consent_required" | "wrong_origin" | "invalid_request";
/** Kit 81: a view or locked screen: its type and action, the build its shell opened and its file. */
type ScreenFrame = { type: string; action: string; hash: string; file?: string };
/** Who asks the broker: an app (its DID, proved by its chain on `origin`) or a shell (its CIMD URL, on `origin`). Kit 76: `cap`: the app's frame only shows a file, as its shell told the broker; its token says so (DbatClaims.cap). */
export type Requester = { did: string; chain: string; origin: string; shell: string; cap?: "viewer"; screen?: ScreenFrame } | { client_id: string; origin: string };
export type MintResult = { ok: true; token: string; expires_in: number; refresh: string } | { ok: false; error: MintError };
/** One person's broker cookies, refresh families and approved shells over `sql` (with DBAT_TABLES). Override `approved` for shells the person let in another way. */
export declare class DbatRecord {
  protected readonly sql: DbatSql;
  constructor(sql: DbatSql);
  open(hash: string, sid: string, now?: number): void;
  close(hash: string): void;
  approve(origin: string, now?: number): void;
  approved(origin: string): boolean;
  useRefresh(family: string, hash: string, next: string, shell: string, ownShell: boolean, now?: number): { ok: true } | { ok: false; error: MintError };
  useBroker(hash: string, family: string, next: string, shell: string, ownShell: boolean, now?: number): { ok: true } | { ok: false; error: MintError };
  /** The sign-in a broker cookie (its secret's hash) or a refresh family was made from. */
  sidOf(kind: "broker" | "family", key: string): string | null;
  /** The sign-in ended: its broker cookies and refresh families end. */
  endSession(sid: string): void;
}
export type DbatStoreLike = {
  open(hash: string, sid: string): void | Promise<void>;
  close(hash: string): void | Promise<void>;
  approve(origin: string): void | Promise<void>;
  approved(origin: string): boolean | Promise<boolean>;
  useRefresh(family: string, hash: string, next: string, shell: string, ownShell: boolean): { ok: true } | { ok: false; error: MintError } | Promise<{ ok: true } | { ok: false; error: MintError }>;
  useBroker(hash: string, family: string, next: string, shell: string, ownShell: boolean): { ok: true } | { ok: false; error: MintError } | Promise<{ ok: true } | { ok: false; error: MintError }>;
};
export type DbatSessionStore = DbatStoreLike & {
  sidOf(kind: "broker" | "family", key: string): string | null | Promise<string | null>;
  endSession(sid: string): void | Promise<void>;
};
/** `store` with each mint checking its cookie's sign-in with `live`: one no longer good ends, and the mint is login_required. */
export declare function checkingSessions(store: DbatSessionStore, live: (sid: string) => Promise<boolean>): DbatStoreLike;
export declare function openBroker(store: (sub: string) => DbatStoreLike, sub: string, sid: string, now?: number): Promise<string>;
export declare function closeBroker(store: (sub: string) => DbatStoreLike, value: string): Promise<void>;
/** Kit 54: a refresh cookie's value (`refresh` in a MintResult), read, or undefined for anything else. */
export declare function parseRefreshCookie(v: string | undefined): { sub: string; family: string; secret: string } | undefined;
export declare function mintFor(
  store: (sub: string) => DbatStoreLike,
  key: SigningKey,
  input: { via: "refresh" | "broker"; cookie: string; requester: Requester; issuer: string; ownShell: boolean },
  now?: number,
  subFor?: (sub: string, did: string) => Promise<string | undefined>,
): Promise<MintResult>;
export interface DbatClaims {
  iss: string;
  aud: string;
  sub: string;
  /** `sub` is the person's id in this app alone, never the account's. */
  own?: true;
  origin: string;
  /** Kit 76: it went to a page that only shows a file: run its calls as a viewer's at most; the app's code gets that role, and what it then does is the app's to hold. Unlike x-alto-role-cap, the page can't leave it out. */
  cap?: "viewer";
  /** Kit 81: it went to a view or locked screen of this file and build: take only GET _info and the methods Deployed.screens lists for it. */
  screen?: ScreenFrame;
  scope: "app";
  iat: number;
  exp: number;
}
/** An app's token, checked: the DBAT type, signed by one of `keys`, issued by one of `issuers`, an app's, unexpired. Throws TokenError. */
export declare function verifyDbatToken(token: string, keys: VerifyingKey[], issuers: readonly string[], now?: number): Promise<DbatClaims>;
export declare const BROKER_COOKIE: "__Host-dbat_session";
export declare const REFRESH_COOKIE: "__Host-dbat_refresh";
export interface DbatCloud {
  dbatJwks(): Promise<{ keys: JsonWebKey[] }>;
  dbatOpen(accessToken: string, sid: string, members?: string): Promise<string | undefined>;
  dbatClose(value: string): Promise<void>;
  /** Somebody signed out with this access token: it opens no broker any more. */
  dbatSignOut?(accessToken: string): Promise<void>;
  dbatApprove(accessToken: string, origin: string, members?: string): Promise<boolean>;
  dbatApproved(accessToken: string, origin: string, members?: string): Promise<boolean>;
  /** The sign-in `sid` whose access token this is proved live now (a top-level visit). */
  dbatSeen?(accessToken: string, sid: string, members?: string): Promise<void>;
  /** `current`: the sign-in the request carried in the host's own shell (null: none); undefined in another site's. */
  dbatMint(input: { via: "refresh" | "broker"; cookie: string; requester: Requester; issuer: string; ownShell: boolean; current?: string | null }): Promise<MintResult>;
}
export interface DbatSession {
  accessToken: string;
  sid: string;
}
export interface DbatDeps {
  cloud: DbatCloud;
  /** `unsure`: no session, but not for certain (it couldn't be renewed now): a token then fails retryably, and nothing ends. */
  session(): Promise<{ session: DbatSession | null; setCookies: string[]; refusal?: Response | null; unsure?: boolean }>;
  sandboxes: string[];
  members?: string;
  fetch?: typeof fetch;
  /** This host's name as its pages show it (the broker's button, the sign-in's question): "Alto" by default. */
  hostName?: string;
  loginUrl?: (back: string) => string;
  /** Someone without an account whose browser has drafts, in this host's own shell alone. A host without them has none. */
  guest?: {
    value: string | undefined;
    mint(guest: string, requester: Requester, issuer: string): Promise<{ ok: true; token: string; expires_in: number; set?: string } | { ok: false; error: "login_required" }>;
  };
}
export declare const isDbatPath: (p: string) => boolean;
/** The broker's routes (/.well-known/openid-configuration, /.well-known/jwks.json, /dbat/*), or null for any other path. */
export declare function dbatRoute(request: Request, deps: DbatDeps): Promise<Response | null>;
/** The broker cookie next to the sign-in on a top-level or same-origin request: the cookies to set. */
export declare function syncBrokerCookie(request: Request, session: DbatSession | null, cloud: DbatCloud, members?: string): Promise<string[]>;
export declare function endBrokerCookie(request: Request, cloud: DbatCloud): Promise<string[]>;
export declare function onSandbox(origin: string, templates: readonly string[]): boolean;
export declare function directAppOrigin(request: Request, templates: readonly string[]): string | undefined;
export declare function appPreflight(request: Request, templates: readonly string[]): Response;
export declare function withAppCors(res: Response, origin: string): Response;
/** The backend calls only Alto's shell makes, never an app's own token. */
export declare const shellOnlyCall: (path: string, method: string) => boolean;
/** Kit 87: what a screen's token (DbatClaims.screen) may ask of its file: GET /actor/<file>/_info or POST /actor/<file>/_rpc, without a query or an upgrade; undefined for anything else (answer 403 screen-call, SCREEN_ONLY). */
export declare function screenRoute(file: string | undefined, method: string, path: string): "info" | "rpc" | undefined;
/** Kit 87: why the build about to run `method` for a screen opened with the build `hash` doesn't: it is another build (BUILD_CHANGED), or lists no such method for it. Ask after the last wait before the call. */
export declare function screenRefusal(build: { bundleHash: string; screens?: { type: string; action: string; calls: string[] }[] }, hash: string, screen: { type: string; action: string; method: string }): { error: string; message: string; status: number } | undefined;
export declare const BUILD_CHANGED: { error: string; message: string; status: number };
export declare const SCREEN_ONLY: string;
export declare const APP_SANDBOXES: readonly ["https://{key}.apps.auiusercontent.com"];

export declare const KIT_VERSION: number;

/** Kit 101: an open WebSocket, as `ws` and Pinboard hand one over. */
export interface PageSocket {
  send(data: string): void;
  /**
   * Kit 108: sends one piece of a text message, the last with `fin`, so that pages that open the same file share its bytes:
   * (bytes, fin) => ws.send(bytes, { binary: false, fin }). Nobody writes to `bytes`. Without it each page's message is made
   * whole.
   */
  sendPart?(bytes: Uint8Array, fin: boolean): void;
  close(code?: number, reason?: string): void;
  /** What a page that takes nothing makes the host hold: counted, and waited for. */
  readonly bufferedAmount: number;
  /** Ends it at once. Without it, `closed` must still come soon after close(). */
  terminate?(): void;
}
/** Kit 101: whether a request is a page's dial to a file's Statewire (…/sw/ws). Complete it with the subprotocol "statewire.v1". */
export declare const isStatewireDial: (request: Request) => boolean;
/**
 * Kit 101: serves `socket`, which the page opened with `dial`, from the file's HTTP answers: `send` makes a request (the file's
 * /sw/stream and /sw/frames, with `token` as its bearer) as the host's own door takes one, with all its checks. Check `dial` the
 * same way before the socket opens. `counted`: the app its token is for and the file, by the host's own names; what all sockets
 * hold is limited for the host and for an app. Gives back what the socket's messages and its end go to: call `closed` once the
 * socket is gone, whoever closed it, as it counts until then. Kit 107: a page that asks for it (statewire-packet-size) hears the
 * size of each packet above 64 KiB before the packet.
 */
export declare function bridgeSocket(socket: PageSocket, dial: Request, token: string | undefined, counted: { app: string; file: string }, send: (request: Request) => Promise<Response>): { message(data: unknown): void; closed(): void };
/** Kit 101: whether a dial that is refused can be told why on its socket; any other is refused as plain HTTP. */
export declare const hearsWhy: (request: Request) => boolean;
/** Kit 101: a refusal as what goes on such a socket (subprotocol "statewire.v1"), and the code to close it with. */
export declare function refusalOf(res: Response): Promise<{ packet: string; close: number }>;

/** Kit 95: how long an agent's tool call may run, in ms. */
export declare const AGENT_CALL_MS: number;
/** Kit 95: the most bytes of an answer that is read whole before it is passed on. */
export declare const MAX_ANSWER: number;
/**
 * Kit 95: `answer`, to an agent's MCP `message`. A tool call's that isn't there after ten seconds goes on as an event stream
 * with progress, where the client `accept`s one. When `answer` fails, the client hears that the call may have gone through, and
 * `lost` the error.
 */
export declare function heldAnswer(message: string | null, accept: string | null, answer: Promise<Response>, lost: (e: unknown) => void): Promise<Response>;
/** Kit 97: an answer's text of at most `max` bytes, undefined past that. Throws once `signal` aborts. Either cancels the answer. */
export declare function textUpTo(res: Response, max: number, signal?: AbortSignal): Promise<string | undefined>;
/** Kit 97: the MCP message in `text` when it calls a tool and wants an answer. */
export declare function toolCallOf(text: string | null): { id: string | number; params?: { _meta?: { progressToken?: unknown } } } | undefined;
/** Kit 95: the JSON-RPC answer with `id` in an MCP server's response body, JSON or an event stream. */
export declare function rpcAnswerOf(text: string, contentType: string | null, id: number | string): { result?: unknown; error?: { code?: number; message?: string } } | undefined;

// --- Host-owned sign-in (workers/cloud/identity/oauth/sign-in.ts). Kit 23.
/** How long a sign-in waits for its code, from its start. */
export declare const OAUTH_FLOW_MS: number;
/** The flow cookie: which flow this browser started (set at /start, read at /callback). */
export declare const FLOW_COOKIE: string;
/** An app's description of a provider (OAuthClient in @alto-os/sdk), checked. */
export interface OAuthDefinition {
  authorize: string;
  token: string;
  revoke?: string;
  scopes: string[];
  params: Record<string, string>;
  clientId: string;
  clientSecret?: string;
  /** Kit 86: which of the file's sign-ins with this client, each kept apart. Keep it in a definition you change. */
  account?: string;
}
/** A client the owner gave, bound to the token URL and authorize origin it was given for. */
export interface KeptClient {
  /** Kit 102: new each time a client is given where none was. Kept with the client; a sign-in counts only with the one it was made with. */
  generation?: string;
  id: string;
  secret?: string;
  token: string;
  authorize: string;
}
export interface Flow {
  owner: string;
  state: string;
  url: string;
  at: number;
  started?: true;
  back?: { to: string; state: string };
}
export interface FlowStore {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): void;
}
/** The definition a call carries, checked; a string says what's wrong. Kit 75: a `revoke` on another origin than `token`'s is left out, and a token URL is at most 400 characters. */
export declare function oauthDefinition(raw: unknown): OAuthDefinition | string;
/** Why the app may not use this definition (its token and revoke hosts are https and in alto.network), or undefined. */
export declare function networkRefusal(def: OAuthDefinition, network: "public" | readonly string[] | undefined): string | undefined;
/** Kit 102: `was`, the client kept until now: the same one with another secret keeps its sign-ins. */
export declare const keptClient: (def: OAuthDefinition, client: { id: string; secret?: string }, was?: KeptClient) => KeptClient;
export declare function clientInput(def: OAuthDefinition, raw: unknown): { id: string; secret?: string } | string;
/** The host's redirect URI for an app: `${host}/dbcr/${did}/callback`. */
export declare const redirectUriFor: (host: string, did: string) => string;
export declare function dbcrRoute(pathname: string): { app: string; route: "start" | "callback" } | undefined;
/** "<LiveWorker id>.<random>": a flow's or a state's, naming the file. */
export declare const oauthFileRef: (file: string, nonce: string) => string;
export declare function parseOauthFileRef(raw: unknown): { file: string; nonce: string } | undefined;
export declare const oauthNonce: () => string;
export declare const oauthErrorCode: (raw: unknown) => string;
export declare function shellReturn(q: URLSearchParams, shells: readonly string[]): { to: string; state: string } | undefined;
export declare function backToShell(back: { to: string; state: string }, outcome: string): Response;
export declare function keepFlow(kv: FlowStore, flowNonce: string, flow: Flow, stateNonce: string): void;
export declare function startFlow(kv: FlowStore, flowNonce: string, user: string | undefined, back: Flow["back"]): { url: string } | { refused: string };
export declare function takeFlow(kv: FlowStore, stateNonce: string, cookie: string | undefined, user: string | undefined): { flow: Flow; flowNonce: string } | { refused: string; back?: Flow["back"] };
export declare const flowCookie: (value: string | null) => string;
export declare function cookieOf(header: string | null, name: string): string | undefined;
/** A page for the person when there is no shell to send them back to. */
export declare function callbackPage(outcome: string): Response;
// Kit 75: the host holds a file's sign-ins itself (workers/cloud/identity/oauth/kept-sign-ins.ts), outside the app's backend,
// which gets an access token through the platform call oauthToken and nothing else. The runtime's __altoOAuth is gone.
/** A sealed row and when it was written. */
export interface SignInRow {
  value: string;
  at: number;
}
export interface SignInHost {
  /** The rows, where the app's code can't read or write them. `names`: those that start with `prefix`, in order. */
  rows: { get(name: string): SignInRow | undefined; put(name: string, row: SignInRow): void; delete(name: string): void; names(prefix: string): string[] };
  /** The host's AES-GCM key for these rows alone: never the app's sealing key. */
  key(): Promise<CryptoKey>;
  /** The app's configuration values (its publisher's secrets), by name. */
  config(): Promise<Record<string, string>>;
  /** The client the file's owner gave this host under the config name `name`. */
  ownClient(name: string): Promise<KeptClient | undefined>;
  /**
   * A request to the provider, by the app's network rules. Pass `init` to fetch as it is: its `redirect: "manual"` keeps
   * the body (the client's secret, the tokens) from going on to where a 307 or 308 points; an answer that is a redirect
   * counts as a refusal. `signal` ends it after 15 s; 64 KB of its answer are read.
   */
  fetch(url: string, init: { method: "POST"; redirect: "manual"; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<Response>;
}
/** A row as a runtime before kit 75 kept it in the file's own storage, sealed with the app's sealing key. */
export interface OldSignInRow {
  name: string;
  value: string;
  at: number;
}
export interface KeptSignIns {
  /**
   * Pass the answer on to the page whole. Kit 80: error "refused": the provider doesn't take the app's client. `kept`: the
   * file still has a sign-in whose renewal was refused so; the page then offers to forget it (op "sign-out"). Kit 86:
   * `account`: the definition's, which the page takes as the host keeping several. Add the redirect URI to "needs-client"
   * without leaving it out.
   */
  state(def: unknown): Promise<{ status: "needs-client"; account?: string } | { status: "signed-in"; account?: string } | { status: "signed-out"; account?: string; own: boolean; error?: string; kept?: true }>;
  start(def: unknown, input: { state: string; redirectUri: string }): Promise<{ url: string } | { error: "needs-client" }>;
  /** The flow kept the definition it started with. */
  finish(input: { state: string; code?: string; error?: string }): Promise<{ ok: true } | { error: string }>;
  /** Kit 79: whether a sign-in at this token URL was kept, with any client. It may have run out since: state() tells. */
  keptAt(token: string): boolean;
  signOut(def: unknown): Promise<void>;
  /** Kit 86: op "forget-client": every sign-in with the definition's client goes, whatever its account. */
  signOutClient(def: unknown): Promise<void>;
  /** As the file is deleted: each sign-in ended where its row says; a row goes only once its provider said so. */
  signOutAll(): Promise<{ ended: number; failed: number }>;
  /** The platform call oauthToken's answer: a fresh access token, none while not signed in, or what token() throws in the app. */
  token(def: unknown): Promise<{ token?: string } | { refused: string }>;
  /** The platform call oauthKeep: `rows` from the file's own storage, sealed with the app's sealing key `oldKey` (base64url). */
  adopt(rows: unknown, oldKey: string | undefined): Promise<void>;
}
export declare function keptSignIns(host: SignInHost): KeptSignIns;

// --- Agent sessions (workers/cloud/agents/sessions/session-core.ts, files/sharing/agent-grants.ts, integrations/connections/custom.ts). Kit 33.
/** The `app` a session's OAuth codes, refresh tokens and access tokens name (never a DID). */
export declare const SESSION_APP: "agent-session";
/** A session's id: "as_" and 16 random bytes. */
export declare const SESSION_ID: RegExp;
/** Kit 52: the alias a session gives a file or connection by its name when none is asked for. */
export declare function aliasFrom(name: string): string;
/** Kit 57: what a page sent as setPair's pair; undefined when it is none. */
export declare function pairOf(v: unknown): { host: string; id: string; as?: string } | null | undefined;
/** Kit 53: a file another one lists as belonging with it: its id, on whichever host, and the name it goes by there. */
export interface BesideFile {
  id: string;
  name: string;
}
/** Kit 53: the files the one behind `post` (its MCP server, as an agent's call that names no session) lists beside itself. Only a proposal. Throws when it doesn't answer. */
export declare function filesBeside(lw: string, post: (message: unknown, signal: AbortSignal) => Promise<Response>): Promise<BesideFile[]>;
/** The session's MCP server for clients that read the tool list only once: its URL + this. Same grants and tokens. */
export declare const SESSION_STATIC_SUFFIX: "/static";

/** Synchronous key-value rows, as a Durable Object's ctx.storage.kv. */
export interface Kv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): boolean;
  list<T>(options: { prefix: string }): Iterable<[string, T]>;
}

/** One agent's sign-in to a file or a session: kept as hashes, never its tokens. */
export interface AgentGrant {
  id: string;
  user: string;
  client: string;
  name: string;
  kind: "cimd" | "dcr" | "appos";
  via: "mcp" | "cli" | "git";
  role: Role;
  resource: string;
  device?: string;
  at: number;
  used?: number;
  code?: { hash: string; challenge: string; redirect: string; expiresAt: number; device?: true };
  codeUsed?: string;
  /** The one agent the person agreed to replace at redemption. */
  replaces?: string;
  refresh?: { hash: string; expiresAt: number };
  spent?: { hash: string; until: number }[];
}
export type AgentView = Pick<AgentGrant, "id" | "user" | "client" | "name" | "kind" | "via" | "role" | "resource" | "device" | "at" | "used">;
type GrantRefusal = { error: string; description: string; revoked?: AgentGrant };
/** Agents' grants over one Kv ("agent:<id>" rows): consent, redeem, refresh (rotating; a spent token revokes), check, revoke. */
export declare class AgentGrants {
  /** Kit 109: a session keeps five waiting codes and never makes room by ending an agent. */
  constructor(kv: Kv, session?: boolean);
  list(): AgentView[];
  get(id: string): AgentGrant | undefined;
  consent(
    input: Omit<AgentGrant, "id" | "at" | "used" | "code" | "codeUsed" | "refresh" | "spent"> & ({ challenge: string; redirect: string } | { deviceCode: { hash: string; expiresAt: number } }),
  ): Promise<{ grant: string; secret: string; evicted: AgentGrant[] }>;
  /** Kit 109: beforeWrite may refuse the checked grant synchronously just before redemption. */
  redeem(input: { grant: string; secret: string; client: string; redirect?: unknown; verifier?: unknown; device?: true; resource?: string; roleOf: (user: string) => Role | null; beforeWrite?: (grant: AgentGrant) => GrantRefusal | undefined }): Promise<{ grant: AgentGrant; role: Role; refresh: string } | GrantRefusal>;
  userOf(id: string, secret: string, client: string): Promise<string | undefined>;
  refresh(input: { grant: string; secret: string; client: string; resource?: string; roleOf: (user: string) => Role | null }): Promise<{ grant: AgentGrant; role: Role; refresh: string } | GrantRefusal>;
  check(id: string, user: string, client: string, resource: string): AgentGrant | undefined;
  revokeWith(id: string, client: string, proof: { secret: string } | { verified: true }): Promise<AgentGrant | undefined>;
  revoke(id: string): AgentGrant | undefined;
  revokeUser(user: string): AgentGrant[];
}

/** A Durable Object's SQLite as the session uses it (ctx.storage.sql; on Node, node:sqlite as durable-sql.ts runs it). */
export interface SessionSql {
  exec(query: string, ...bindings: unknown[]): { one(): Record<string, unknown>; toArray(): Record<string, unknown>[] };
}
/** One request through a connection, which the place sends with the connection's key or sign-in added. */
export interface SessionConnectionRequest {
  method: "POST";
  url: string;
  headers: Record<string, string>;
  body: string;
}
/** A connection's answer, as an app gets it. */
export interface ConnectionAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}
/** A file or connection open in a session. */
export interface OpenFile {
  kind?: "connection";
  connection?: string;
  url?: string;
  readOnly?: true;
  off?: string[];
  selected?: string[];
  alias: string;
  app: string;
  lw: string;
  name: string;
  role: Role;
  viewing?: true;
  own?: true;
  by?: string;
  /** Its server lists more tools than a session takes: `tools` are the first of them. */
  moreTools?: true;
  /** What its app says of using its tools (its MCP server's `instructions`). */
  about?: string;
  unasked?: true;
  with?: string;
  touched?: true;
  aud: string;
  at: number;
  tools: { name: string; title?: unknown; description?: string; inputSchema?: unknown; outputSchema?: unknown; annotations?: Record<string, unknown>; _meta?: Record<string, unknown> }[];
  events: { name: string; description?: string; payloadSchema?: unknown }[];
  /** Kit 94: the events of it the session hears. One opened before has every event it listed. */
  subscriptions: Subscription[];
}
/** Kit 94: one event of an open file the session hears: by the file's own name for it in OpenFile, as <alias>.<event> in the view. */
export interface Subscription {
  event: string;
  /** It came with the file as it was opened, by its app's word: the event type's `_meta["alto/onOpen"]`. */
  onOpen?: true;
}
/** Kit 70: without `viewing`. From kit 69 the session keeps every file opened as a viewer to the tools that say readOnlyHint, by its role: a host that still sent the field drops it. */
export interface FileToOpen {
  alias: string;
  app: string;
  lw: string;
  name: string;
  role: Role;
  aud: string;
}
/** Where a session runs: its storage, alarm, log, its owner's connections and, where it has them, Alto files. */
export interface SessionPlace {
  /** Kit 68. Set this only when the host forwards access on open and on PATCH. */
  toolAccess?: true;
  kv: Kv;
  sql: SessionSql;
  alarm: { get(): Promise<number | null>; set(at: number): Promise<void> };
  log(event: string, fields: Record<string, unknown>): void;
  connections: {
    list(owner: string): Promise<{ id: string; label: string; url?: string }[]>;
    /** Kit 77: `by`: the agent whose call it is; none for the session's own, such as reading its tools and events. Kit 78: with the `session` it is in. Ask whether it is still connected right before the request goes out. */
    call(owner: string, connection: string, request: SessionConnectionRequest, by?: { session: string; grant: string }): Promise<{ ok: ConnectionAnswer } | { refused: string; message: string }>;
  };
  /** Absent: the session opens connections only. */
  files?: {
    upstream(f: OpenFile, message: unknown, session: { id: string; owner: string; by?: { grant: string; client: string; name: string } }, signal?: AbortSignal, sending?: () => void): Promise<Response>;
    available(owner: string, max: number): Promise<{ file: string; name: string }[]>;
    toOpen(path: string, role: Role, owner: string, origin: string): Promise<FileToOpen | undefined>;
    /**
     * Tells a file the session had open that it ended (its app's onSessionEnded). Asked once: the session keeps no file
     * from then on, so keep the event with the file before trying, and deliver it, also after a restart, until the app
     * took it. Absent: nothing is told.
     */
    ended?(f: OpenFile, session: { id: string; owner: string }): Promise<void>;
    /** Tells the file that started the session that its agent ended a turn. Absent: nothing is told. */
    turnEnded?(f: OpenFile, session: { id: string; owner: string }, turn: { turn: string; at: number; status: "completed" | "failed" | "interrupted" }): Promise<void>;
    /** Kit 73: Alto Cloud's alone, for a session whose agent also uses one on another host. A host leaves both out. */
    alone?(f: OpenFile, owner: string): Promise<boolean>;
    leave?(session: { id: string; owner: string }): Promise<void>;
  };
}
/** Who calls the session's MCP server: the token's person, grant, client and expiry (s), as the host checked it. */
export interface SessionCaller {
  user: string;
  grant: string;
  client: string;
  exp: number;
  /**
   * Kit 98: less than an agent of the person's otherwise may: `files` uses no connection, neither its tools nor its events,
   * `reads` besides only what says readOnlyHint, of the session's own tools and the files'. The place says so at every call,
   * and opens no connection beside such a caller: what the session is subscribed to already, its agent hears.
   */
  only?: "files" | "reads";
}
/** One relayed call, as the session's log keeps it. */
export interface CallRow {
  id: number;
  at: number;
  file: string;
  tool: string;
  by: { name: string; grant: string };
  ok: boolean;
  ms: number;
  detail: string;
}
type SessionRefusal = { error: string; message: string; status: number };
type TokenAnswer = { user: string; role: Role; via: "mcp" | "cli" | "git"; resource: string; refresh: string } | { error: string; description: string };
/** Kit 68. A list permits only the selected names. An empty list grants no tools. */
export type ToolAccess = "all" | "readOnly" | string[];
/** The unchecked body of a change to the switches on a file or connection. */
export type SwitchesInput = { refresh?: unknown } & (
  | { access: unknown; was: unknown; readOnly?: never; off?: never }
  | ({ access?: never; readOnly?: unknown } & ({ off: unknown; was: unknown } | { off?: never; was?: never }))
);
/** One agent session, as Alto Cloud runs it: its methods are the Durable Object's, its MCP server is serve(). */
export declare class SessionCore {
  constructor(place: SessionPlace);
  /** Kit 109: hosted reserves the session for the agent Alto runs. agentsOpen false: agents open no files until the person turns it on. Absent, a place with files lets them. */
  create(input: { id: string; owner: string; name: string; origin: string; url: string; agentsOpen?: boolean; hosted?: boolean; startedBy?: { app: string; lw: string; conversation?: true; writes?: true } }): boolean;
  view(user: string): {
    id: string;
    name: string;
    at: number;
    url: string;
    ended?: number;
    why?: "restarted";
    trashed?: number;
    agentsOpen: boolean;
    hosted?: true;
    /** Kit 68. The host supports choosing tools when opening a file or connection. */
    toolAccess?: true;
    startedBy?: { app: string; lw: string; conversation?: true; writes?: true };
    pinned?: number;
    pair?: { host: string; id: string; as?: string };
    logCount: number;
    files: {
      alias: string;
      name: string;
      app: string;
      lw: string;
      role: Role;
      aud: string;
      at: number;
      kind?: "connection";
      connection?: string;
      url?: string;
      by?: string;
      own?: true;
      with?: string;
      lists?: true;
      readOnly: boolean;
      viewing?: true;
      off: string[];
      selected?: string[];
      tools: string[];
      moreTools?: true;
      /** What is wrong with its tools as its server describes them, a line a tool: they are listed without the faulty parts. */
      toolFaults: string[];
      readOnlyTools: string[];
      events: string[];
      subscriptions: Subscription[];
    }[];
    agents: { id: string; name: string; kind: "cimd" | "dcr" | "appos"; device?: string; at: number; used: number | undefined; connected: boolean }[];
  } | null;
  /** handle: the person's, whom session.file.opened names as who opened it. Kit 53: `with`: a file of its app open here, by its id, which lists it: it closes with that one. Kit 52: `suggested`: nobody asked for this alias (aliasFrom made it), so the first free one of it opens: <alias>, <alias>-2, … */
  openFile(user: string, input: FileToOpen & { suggested?: boolean; with?: string; access?: ToolAccess }, handle?: string): Promise<{ file: OpenFile } | SessionRefusal>;
  openConnection(user: string, input: { alias?: string; connection: string; access?: ToolAccess }): Promise<{ file: OpenFile } | SessionRefusal>;
  /** With it go the files opened with it. Kit 55: `unlessLimited`: "limited", and nothing closed, when any of them has switches set. */
  closeFile(user: string, alias: string): boolean;
  closeFile(user: string, alias: string, unlessLimited: boolean): boolean | "limited";
  /**
   * Kit 68. Send access (ToolAccess) with was ({ at, readOnly, off, selected? } from view). Only names that changed
   * in a selection change here. A stale mode change is refused (409 "old-page"). A refresh alone keeps the switches.
   * Older pages can still send readOnly or off with was (the previous off list) outside selected mode.
   */
  setSwitches(user: string, alias: string, input: SwitchesInput): Promise<boolean | SessionRefusal>;
  /** Kit 94: the person ends a subscription. Agents make and end them by the session's own tools (events.subscribe). `event`: <alias>.<event>. False: there is none. */
  unsubscribe(user: string, event: string): boolean;
  rename(user: string, name: string): boolean;
  setAgentsOpen(user: string, on: boolean): boolean;
  /** Kit 57: the session on another of the person's servers that goes with this one ("cloud" or a host's name), or none. Only for their own Alto, never a CLI. */
  setPair(user: string, pair: { host: string; id: string; as?: string } | null): boolean;
  /** Pinned to Alto's top bar, or not. */
  setPinned(user: string, on: boolean): boolean;
  log(user: string, before?: number, after?: number): CallRow[] | null;
  disconnect(user: string, grant: string): boolean;
  end(user: string, keep?: boolean, why?: "restarted"): Promise<boolean>;
  /** Kit 109: one agent per session. Answer has-agent with HTTP 409 and its message. */
  cliGrant(user: string, device: string | undefined): Promise<{ grant: string; refresh: string } | { error: "has-agent"; message: string } | null>;
  /** Kit 109: replaces names the grant shown to the person, only with their explicit consent. It ends at redemption. */
  platformAgentConsent(
    input: { user: string; client: string; name: string; kind: "cimd" | "dcr" | "appos"; via: "mcp" | "cli" | "git"; resource: string; device?: string; replaces?: string } & ({ redirect: string; challenge: string } | { deviceCode: { hash: string; expiresAt: number } }),
  ): Promise<{ grant: string; secret: string; role: Role } | { error: string; description: string }>;
  platformAgentRedeem(input: { grant: string; secret: string; client: string; redirect?: unknown; verifier?: unknown; device?: true; resource?: string }): Promise<TokenAnswer>;
  platformAgentRefresh(input: { grant: string; secret: string; client: string; resource?: string }): Promise<TokenAnswer>;
  platformAgentUser(input: { grant: string; secret: string; client: string }): Promise<string | undefined>;
  platformAgentRevoke(grant: string, client: string, proof: { secret: string } | { verified: true }): Promise<boolean>;
  platformAgentOf(input: { user: string; grant: string }): Promise<(AgentView & { file: string }) | null>;
  platformAgentEnd(input: { user: string; grant: string }): Promise<boolean>;
  alarm(): Promise<void>;
  /** Kit 92: a tool call's answer that takes longer than 10 s goes out as an event stream, with MCP's progress until it is there. */
  serve(request: Request, caller: SessionCaller): Promise<Response>;
}
/** What a place's files.upstream throws when a file can't be reached: its message goes to the agent or the person. */
export declare class SessionUpstreamError extends Error {
  readonly code?: number;
  readonly refused?: true;
  constructor(message: string, code?: number, refused?: true);
}

// Custom connections
export type RefusalCode = "bad-request" | "not-configured" | "not-connected" | "not-declared" | "ask" | "denied" | "scope" | "reconnect" | "too-large" | "unavailable" | "no-caller" | "not-found" | "host";
/** A call Alto won't make; a CustomPlace's egress throws one ("host") for an address it won't reach. */
export declare class ConnectionRefusal extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode, message: string, options?: ErrorOptions);
}
export type ConnectionResult = { ok: ConnectionAnswer } | { refused: RefusalCode; message: string };
export interface ConnectionInfo {
  id: string;
  provider: string;
  label: string;
  scopes: string[];
  url?: string;
}
export interface CustomSummary {
  id: string;
  label: string;
  url: string;
  auth: "none" | "key" | "oauth";
  app: string;
  liveWorker?: string;
  at: number;
  uses?: Record<string, { name?: string; calls: number; last: number }>;
  former?: number;
  signedOut?: true;
}
export interface Sealed {
  iv: string;
  ct: string;
}
/** Where a person's custom connections are kept (their rows, sealed), and where their traffic may go. */
export interface CustomPlace {
  kv: Kv;
  seal(bound: string, plain: string): Promise<Sealed>;
  open(bound: string, sealed: Sealed): Promise<string>;
  configured(): boolean;
  /** Never follows a redirect; throws ConnectionRefusal "host" for an address it won't reach. */
  egress(url: URL, init: RequestInit): Promise<Response>;
  /** Kit 78: whether an agent (CustomCaller) is still connected to its session, asked where its call waited for the connection's sign-in. Absent: egress asks. */
  connected?(agent: { session: string; grant: string }): Promise<boolean>;
}
export interface CustomCaller {
  app: string;
  declared: { custom?: boolean } | undefined;
  liveWorker?: string;
  by?: { id: string; name?: string };
  /** Kit 78: an agent session's: the agent whose call it is. */
  agent?: { session: string; grant: string };
}
export interface CustomInput {
  app: string;
  liveWorker?: string;
  url: string;
  label?: string;
}
type CustomRefused = { refused: RefusalCode; message: string };
/** A person's custom connections: a key or MCP's OAuth sign-in (start, then finish with the code), and calls through them. */
export declare class CustomConnections {
  constructor(place: CustomPlace);
  summaries(): CustomSummary[];
  probe(url: string): Promise<{ oauth: boolean; signIn?: string } | CustomRefused>;
  add(input: CustomInput, key?: string): Promise<CustomSummary | CustomRefused>;
  start(input: CustomInput, redirectUri: string, signIn?: string): Promise<{ url: string } | CustomRefused>;
  /** Kit 50: a new sign-in for connection `id` of `app`, where it was signed in before; finish puts it in the old one's place, and the connection keeps its id. */
  renew(id: string, app: string, redirectUri: string): Promise<{ url: string } | CustomRefused>;
  finish(code: string, state: string, iss?: string): Promise<CustomSummary | CustomRefused>;
  /** Kit 82: ends a sign-in that was started, unfinished: what comes back for its state finds nothing. False: there was none. */
  cancel(state: string): boolean;
  remove(id: string, app?: string, liveWorker?: string): Promise<{ removed: boolean; app?: string; liveWorker?: string; ended?: boolean }>;
  memberLeft(id: string, user: string): void;
  call(caller: CustomCaller, id: unknown, request: unknown): Promise<ConnectionResult>;
  list(caller: CustomCaller): ConnectionInfo[];
}
