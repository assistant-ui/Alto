// Types of the appOS host kit (packages/host-kit/kit.ts, built by `pnpm host:kit`).
// Kept by hand next to the source (TypeScript 7 can't emit one file); the end
// of packages/host-kit/kit.ts holds it to the module at `pnpm typecheck`.

// --- Identity (workers/dashboard/src/lib/swbn/identity.ts)
export declare function didKeyFor(raw: Uint8Array): string;
export declare function labelForId(id: string): Promise<string>;
export declare function parseDid(id: unknown): { method: "key" | "web" | "plc"; id: string } | undefined;

// --- Bundles (workers/cloud/deploy.ts)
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
}
export interface OpenWebInfo {
  maxBody: number;
}
/** What verifyDeploy makes of a bundle (workers/cloud/deploy.ts Deployed; keep them matching). */
export interface Deployed {
  did: string;
  label: string;
  /** SHA-512 of the inner .wbn, hex. */
  bundleHash: string;
  version: string;
  build?: number;
  /** appos.minimumBuild: no server below it runs once this build is stored. */
  minimumBuild?: number;
  /** Kit 19: a Release only (a bare version string from before builds is gone). */
  highest: Release;
  identity: VerifiedIdentity;
  /** appos.actors, if the app has LiveWorkers. */
  backend?: { main: string; classes: string[] };
  /** appos.server, if the app has one. */
  server?: { main: string; routes: string[]; codeHash: string };
  update?: string;
  /** appos.heritage: the apps this one says it was forked from. Credit only. */
  heritage?: { did: string; name?: string; version?: string; build?: number; forked?: string }[];
  /** appos.network: the hosts listed, or "public" (any public host). */
  network: "public" | string[];
  /** appos.openWeb: its files' owners may open one to the open web, with this largest body. */
  openWeb?: OpenWebInfo;
  /** appos.mcp: each file serves MCP at its address + /mcp, the LiveWorker's onMcp. */
  mcp?: true;
  /** appos.storage: its files' owners may give a file more room for blobs (the host's own prompt; Blobs.setRoom). */
  storage?: true;
  /** appos.home: the app has a home file, its first class's. Kit 17; a build kept before reads as none. */
  home?: true;
  /** appos.embeddable: the pages of the app other apps may show inside theirs (appos.embed), by path. */
  embeddable?: string[];
  /**
   * appos.connections: the person's accounts at other services through env.appos.connections (their GitHub with these
   * scopes; their Atmosphere account, to publish records of these collections; servers they choose). A host without
   * the service ignores it.
   */
  connections?: { google?: { scopes: string[] }; github?: { scopes: ("read" | "write")[] }; atproto?: { scopes: string[] }; custom?: true };
  /** appos.apis: the appOS APIs the build may use; absent means every API. */
  apis?: ("ai" | "microphone" | "notifications" | "files" | "install" | "sign-in")[];
  /** appos.roles: the OS roles the build can fill. */
  roles?: "ai-gateway"[];
  /** SHA-256 of the actor module, hex ("" without LiveWorkers). */
  codeHash: string;
  deployedAt: number;
}
export declare const MAX_BUNDLE_BYTES: number;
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
  constructor(message: string, code?: string, status?: number);
}
/**
 * The cloud's deploy checks: signatures, appos.did, label, the DID's keys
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
): Promise<{ record: Deployed; code: string; serverCode?: string; swbn: Uint8Array }>;
export declare function releaseOf(d: { version: string; build?: number }): Release;
export declare function releaseLess(a: Release | undefined, b: Release | undefined): boolean;

// --- The actor wrapper (workers/cloud/runtime.ts)
export declare const RESERVED_METHODS: string[];
/**
 * "appos.js" (the wrapper, exporting each class, and the main module), "appos-prims.js" (the built-ins it imports) and
 * "app.js" (the app's module): load every module it returns. `storageBytes`: the storage limit, past which a write
 * that grows the facet's SQLite throws storage-full. With or without it, the app's storage has no
 * onNextSessionRestoreBookmark: a facet's restore rewinds its supervisor's storage too.
 */
export declare function backendModules(
  code: string,
  classes: string[],
  options?: {
    /** The host attaches the facet (__apposAttach) before every call; one that reaches it unattached is refused (the cloud's). */
    attachFirst?: boolean;
    storageBytes?: number;
  },
): Record<string, { js: string }>;
/**
 * A host call's rpc answer for a method the class doesn't have or that can't be called (before any app code runs): its
 * message, to answer 404 `no-method`; undefined for any other answer.
 */
export declare function noMethod(answer: unknown): string | undefined;

// --- A LiveWorker in a box (packages/host-kit/box.ts)
/** What a boxed LiveWorker is, as the cloud attaches a facet: env.appos's identity, instance, version and origins. */
export interface BoxAttach {
  app: string;
  owner: string;
  version: string;
  instance: { className: string; name: string; owner: string };
  origins: readonly string[];
  /**
   * Whether env.appos.host is there: true if the platform's hostCall(name, payload, ticket) answers the host's JSON,
   * "answers" if it answers { ok } or { refused: { code, message } }, as the cloud's does.
   */
  hostCalls?: true | "answers";
}
/**
 * Who an RPC is for, as the host verified them: what a fetch's x-appos-user, x-appos-roles and x-appos-ticket say.
 * `ticket` (16 to 64 of A-Z, a-z, 0-9, _ and -) is the host's handle on the caller, which env.appos hands back with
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
/** A boxed LiveWorker as its host calls it. Every answer comes from the box, so it's the app's word. */
export interface BoxedLiveWorker {
  /** A request for the LiveWorker's fetch(), with the host's x-appos-* headers on it. An x-appos-call on it is dropped. */
  fetch(request: Request): Promise<Response>;
  /**
   * The class's method, for the caller: liveWorker.call(method, ...args). Throws what the method threw, or NoMethodError
   * for a method the class doesn't have or that can't be called.
   */
  rpc(method: string, args: readonly unknown[], caller: BoxCaller): Promise<unknown>;
  /** The class's onUpgrade(from, to), once the host runs a new version of the backend. */
  upgrade(from: string, to: string): Promise<unknown>;
}
/**
 * The modules, for a box, that run `className` out of `code` (a verified bundle's backend module), with `mainModule`
 * the one to start. The box runs Node 22.18 or later, which loads TypeScript, and starts in its own folder, where the
 * LiveWorker's storage is kept (liveworker.sqlite).
 */
export declare function boxModules(code: string, className: string): { modules: Record<string, string>; mainModule: string };
/**
 * The host's calls into a box that runs boxModules, through `fetch`, the box's own (a sandbox's box.fetch). The box is
 * attached with `attach` before the first call, and again after an attach that failed.
 */
export declare function boxedLiveWorker(fetch: (request: Request) => Promise<Response>, attach: BoxAttach): BoxedLiveWorker;
/** The name of the binding (a box's `env.<name>.fetch`, answered by the host) that boxPlatform answers. */
export declare const BOX_PLATFORM: "APPOS_PLATFORM";
/**
 * The platform a host gives one boxed LiveWorker: env.appos's calls, by name, answered for that LiveWorker alone, as
 * the cloud's InstanceApi answers a facet's. Each takes what env.appos passes and answers JSON, bytes or dates; what it
 * throws reaches the app with its message. A call left out is one the app can't make on this host: blobs, people,
 * sealKey, signUrl, oauthClient, removeNotification, connections and hostCall are then absent, as env.appos documents,
 * and the others say "unsupported". Bytes come as an ArrayBuffer or a Uint8Array (any other view as a Uint8Array).
 *
 * The box makes these calls itself. env.appos's own checks run in the box beside the app's code, which can skip them,
 * so check every argument as the cloud's InstanceApi does: a blob's key and size, a schedule's time, a notification.
 */
export type BoxPlatform = { [call: string]: ((...args: never[]) => unknown) | undefined };
/**
 * The binding a host gives a box as BOX_PLATFORM: it answers the box's env.appos calls with `platform`'s. The box is
 * the app's code, so every call is taken as untrusted: only env.appos's calls that `platform` has, with arguments
 * that are JSON, bytes or dates, at most 4 MiB of them.
 */
export declare function boxPlatform(platform: BoxPlatform): (request: Request) => Promise<Response>;

// --- Egress (workers/cloud/egress.ts): the cloud Gateway's rule for what a LiveWorker may fetch
/** appos.network: the hosts listed, or "public" (any public host). */
export type Network = "public" | readonly string[];
/** checkEgress's answer: the addresses to connect to, or the refusal the app gets (its status and message). */
export type EgressVerdict =
  | { ok: true; addresses: string[] }
  | { ok: false; status: number; reason: "not-listed" | "not-https" | "platform" | "private-address" | "unresolved"; message: string };
/**
 * Whether app code may send this request, as the cloud's Gateway asks before each one: https on 443 only, to a host
 * `network` lists (or any for "public"), never an IP literal, a private or special-use name, or appOS's own hosts, and
 * every address the name resolves to public. `lookup` defaults to DNS over HTTPS; a host on Node passes its own and
 * connects only to the addresses an ok verdict names, so a name that changes its answer (DNS rebinding) can't reach
 * another address.
 */
export declare function checkEgress(url: URL, network: Network, lookup?: (host: string) => Promise<string[]>): Promise<EgressVerdict>;
/**
 * True for an address that isn't on the public internet (or isn't an address at all): loopback, private, link-local,
 * CGNAT and Tailscale, multicast, reserved, and IPv6 forms of them. checkEgress's address rule, for a host's own
 * fetches (a shell's client document, a did:web document), which may reach appOS's own hosts as a box may not.
 */
export declare function isPrivateAddress(addr: string): boolean;
/**
 * The answer to a `/__appos/did?id=<did>` request, what verifyDeploy's `fetcher` is asked: the did:web or did:plc
 * document, fetched over `fetcher` with no redirects, 64 KB and 5 s at most, served as JSON and for that DID; 200 with
 * it, 404 for none, 422 for another DID's, 400 for an unsupported DID, 502 when the publisher couldn't be asked.
 * A host on Node passes a fetch that keeps off private addresses (isPrivateAddress).
 */
export declare function fetchDidDocument(url: URL, fetcher?: (input: string, init?: RequestInit) => Promise<Response>): Promise<Response>;

// --- Actors (workers/dashboard/src/lib/live-workers/model.ts, hosts.ts)
export declare const ROLES: readonly ["owner", "editor", "viewer"];
export type Role = "owner" | "editor" | "viewer";
export interface LiveWorkerRef {
  host: string;
  name: string;
  key: string;
}
/** "cloud": the appOS cloud's name in actor ids. Other hosts are named by their URL's host. */
export declare const CLOUD: "cloud";
/** "<host>-<Class>-<key>", as apps see it. */
export declare function liveWorkerId(ref: LiveWorkerRef): string;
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
  folder?: string;
  path?: string;
  updated?: number;
}
export interface LiveWorkerHostRequest {
  method: string;
  path: string;
  headers: Headers;
  body?: ArrayBuffer;
  signal?: AbortSignal;
}
/** An app its host serves: its hash, and its bytes once a host asks for them (workers/dashboard/src/lib/cloud.ts). */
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
/** An error in an app's pages, filed to its host (workers/dashboard/src/lib/error-reports.ts). */
export interface ErrorReport {
  code: string;
  message: string;
  route?: string;
  count: number;
}
export interface LiveWorkerHost {
  readonly id: string;
  readonly alwaysOn?: boolean;
  readonly localNetwork?: boolean;
  create(app: HostedApp, name: string, opts?: { home?: boolean | "if-free" }): Promise<{ id: string }>;
  list(app: HostedApp): Promise<LiveWorkerEntry[]>;
  files(): Promise<HostFile[]>;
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
}
export interface CloudSide {
  fetch(path: string, init: { method: string; headers?: Headers; body?: ArrayBuffer; signal?: AbortSignal }): Promise<Response>;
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
  opts?: { home?: boolean | "if-free"; host?: string; headers?: Headers; signal?: AbortSignal; title?: string; folder?: string },
): Promise<Response>;

// --- The shell's host client (workers/dashboard/src/lib/live-workers/host-client.ts)
export declare const HOST_API: "/appos-host/v1";
export declare const DISCOVERY_PATH: "/.well-known/oauth-authorization-server";
export declare const APP_HEADER: "x-appos-app";
export declare function hostOrigin(raw: unknown): string | undefined;
export declare function isHostToken(t: unknown): t is string;
export declare function newAuthorization(): Promise<{ verifier: string; challenge: string; state: string }>;
export interface HostSignIn {
  origin: string;
  authorizationEndpoint: string;
  iss: boolean;
  /** It says it's always on (appos_always_on): New counts it as a server. */
  alwaysOn: boolean;
  /** It says it's on the person's own network (appos_local_network): its apps' frames get the local network. */
  localNetwork: boolean;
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
  p: { clientId: string; redirectUri: string; challenge: string; state: string; loginHint?: string },
): string;
export declare function hostAccount(raw: unknown): HostAccount | undefined;
export declare function newDpopKey(): Promise<CryptoKeyPair>;
export declare function dpopProof(key: CryptoKeyPair, method: string, url: string, accessToken?: string): Promise<string>;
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
  create(app: HostedApp, name: string, opts?: { home?: boolean | "if-free" }): Promise<{ id: string }>;
  list(app: HostedApp): Promise<LiveWorkerEntry[]>;
  files(): Promise<HostFile[]>;
  /** The person's agents signed in to the host by device login, with what each may do and did. Kit 17. */
  logins(): Promise<HostLogin[]>;
  /** Ends one of them at once. Kit 17. */
  endLogin(id: string): Promise<void>;
  fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response>;
  errorReports(app: HostedApp, reports: ErrorReport[]): Promise<void>;
  prepareErrorReports(batches?: number): void;
}
/** One of the person's agents signed in to a host (workers/dashboard/src/lib/live-workers/host-client.ts). */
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
  key: { type: "ed25519"; raw: Uint8Array };
  sign(data: Uint8Array): Promise<Uint8Array>;
}
export declare function webCryptoSigner(privateKey: CryptoKey, publicRaw: Uint8Array): Signer;
export declare function signBundle(bytes: Uint8Array, webBundleId: string, signers: Signer[]): Promise<Uint8Array>;
export declare function innerBundle(bytes: Uint8Array): Uint8Array;
/** A signed bundle's hash, hex, as verifyDeploy's record names it: an appOS bundle's build hash, a .swbn's SHA-512 of its .wbn. */
export declare function bytesHash(bytes: Uint8Array): Promise<string>;
/** A bundle's hash as bytesHash writes it: 64 hex digits (an appOS bundle) or 128 (a .swbn). */
export declare const BUNDLE_HASH: RegExp;
export declare function sha512Hex(bytes: Uint8Array): Promise<string>;
export declare function packFiles(files: { path: string; body: Uint8Array | string }[]): Uint8Array;

// --- Schedules (workers/cloud/schedules.ts): env.appos.schedule() and onSchedule(), the same on every host
export type ScheduleExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];
export interface ScheduleRuntime {
  /** The supervisor's own SQLite, never the app's. */
  exec: ScheduleExec;
  /** Wake `run()` at `at` (ms), at least once, replacing any earlier wake; null: none needed. */
  setAlarm(at: number | null): Promise<void> | void;
  now?(): number;
  log?(event: string, fields: Record<string, unknown>): void;
}
export type Deliver = (id: string, data: unknown, info: { attempt: number }) => Promise<unknown>;
export declare const SCHEDULE_LIMITS: { readonly pending: number; readonly dataBytes: number; readonly aheadMs: number; readonly attempts: number; readonly retryMs: number; readonly retryMaxMs: number; readonly batch: number; readonly keyChars: number };
export interface ScheduleOptions {
  /** Replaces any pending schedule of this actor with the same key. */
  key?: string;
}
export declare class Schedules {
  constructor(runtime: ScheduleRuntime);
  /** The schedule being delivered isn't pending: it doesn't count toward the cap and no key replaces it. */
  schedule(at: unknown, data: unknown, options?: unknown): Promise<string>;
  cancel(id: unknown): Promise<boolean>;
  arm(): Promise<void>;
  /** The runtime's wake. `deliver` undefined: the actor can't run now; its schedules wait. */
  run(deliver: Deliver | undefined, canRun?: () => boolean): Promise<void>;
  clear(): void;
}

// --- Auth (workers/cloud/auth.ts): the adapter a host plugs in
export interface Person {
  id: string;
  name?: string;
  image?: string;
  /** The handle to claim on their first sign-in: the email's local part made URL-safe, never the email. */
  handle?: string;
  /** Whether they are an App Store member, given the extra members' emails. Only accounts' sign-ins say. */
  member?(extraMembers: string): boolean;
  /** A browser's sign-in (accounts' token names its web session); a device login's (a CLI's) isn't. Only accounts' sign-ins say. */
  web?: boolean;
}
export interface AuthAdapter {
  verify(accessToken: string): Promise<Person | null>;
  /** The person a request's Authorization names, Bearer or DPoP: a DPoP-bound token stands only with its proof. */
  verifyRequest?(request: Request): Promise<Person | null>;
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
/** What an agent may do on a host itself, outside any app's files: each scope, and how the approve page describes it (workers/cloud/auth.ts). Kit 17. */
export declare const AGENT_SCOPES: {
  readonly "apps:list": string;
  readonly "files:create": string;
};
export type AgentScope = keyof typeof AGENT_SCOPES;
/** The host actions a device grant's `scope` asks for; null when it names one this host doesn't know. */
export declare function agentScopes(scope: string | null | undefined): AgentScope[] | null;
/** A device login on a host with one account: one of its agents, for one app or for host actions (`scopes`), never both (workers/cloud/auth.ts). */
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
  verify(accessToken: string): Promise<(Person & { login: Login }) | null>;
  verifyRequest(request: Request): Promise<(Person & { login: Login }) | null>;
  handle(request: Request): Promise<Response | null>;
  pending(userCode: string): Promise<{ deviceName?: string; app?: string; scopes?: AgentScope[]; expiresAt: number } | null>;
  approve(userCode: string, grant: { agent: string; app: string } | { agent: string; scopes: AgentScope[] }): Promise<boolean>;
  logins(): Promise<Login[]>;
  revoke(id: string): Promise<boolean>;
  revokeAll(): Promise<void>;
}
export declare function accountsAuth(config: { issuer: string; audience: string | string[] }): AuthAdapter;
/** A host with one account's sign-in. It changes its store's logins one at a time within itself: make one for the store and keep it. */
export declare function singleUserAuth(options: SingleUserOptions): SingleUserAuth;

// --- App tokens (workers/cloud/token.ts) and the checks a request passes (workers/cloud/routing.ts)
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
  claims: { sub: string; aud: string; lbl: string; name?: string; img?: string; via?: "cli"; sid?: string },
  now?: number,
): Promise<{ token: string; claims: AppTokenClaims }>;
export declare function verifyAppToken(token: string, keys: VerifyingKey[], now?: number): Promise<AppTokenClaims>;
export declare function bearerOf(request: Request): string | undefined;
export declare function checkShell(request: Request, claims: { aud: string; lbl: string; via?: string }, shellOrigins: readonly string[]): Promise<string>;
/** The app DID in an actor's CLI URL, <host>/api/cloud/cli/app/<DID>/actor/<id>[/…]. */
export declare function cliUrlApp(raw: string): string | undefined;

// --- The webhook relay, a personal host's end (workers/cloud/relay-client.ts)
export interface RelayDelivery {
  seq: number;
  at: number;
  headers: [string, string][];
  body: Uint8Array;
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
  /** A new relay: `url` is what env.appos.webhookUrl() answers. */
  register(): Promise<{ id: string; url: string; pull: string }>;
  /** One round: hands each delivery over in order, acknowledges what was handled or dropped and puts aside what threw. Returns how many were handled. */
  once(relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, waitS?: number, signal?: AbortSignal): Promise<number>;
  /** Pulls until `signal` aborts. An expired relay is replaced by a new one handed to `onReplaced` (keep it: its url is the webhook URL now); without it, run ends. */
  run(relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, signal?: AbortSignal, onReplaced?: (relay: { id: string; url: string; pull: string }) => void | Promise<void>): Promise<void>;
  remove(relay: { id: string }): Promise<void>;
};

// --- Blobs (workers/cloud/blobs.ts): env.appos.blobs, the same on every host
export type BlobExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];
/** Where the bytes go: named objects, written whole, scoped by the host to one actor. */
export interface BlobObjects {
  put(name: string, bytes: Uint8Array): Promise<void>;
  get(name: string): Promise<Uint8Array | null>;
  delete(names: string[]): Promise<void>;
  /** Optional: moves bytes kept in an older layout, given every blob the index holds; run before the store's first use. */
  migrate?(blobs: { key: string; parts: number; size: number }[]): Promise<void>;
}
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
   * most room in bytes this host gives one actor when its owner allows it (absent: none past the 1 GB each has).
   */
  constructor(runtime: { exec: BlobExec; objects: BlobObjects; now?: () => number; most?: number });
  /** The room the actor has now: its owner's grant within `most`, or 1 GB. `_info` answers it as `storage`. */
  room(): BlobRoom;
  /** The owner's answer, from the host's `_storage` route: throws BlobError "host-limit" past `most`; nothing is deleted. */
  setRoom(bytes: number): BlobRoom;
  put(key: unknown, bytes: Uint8Array, options?: { type?: unknown; append?: unknown }): Promise<BlobInfo>;
  head(key: unknown): BlobInfo | null;
  part(key: unknown, n: unknown): Promise<Uint8Array | null>;
  delete(key: unknown): Promise<boolean>;
  /** A page of at most `limit` (1,000), oldest first; `after` is the last blob of the page before. */
  list(options?: { after?: unknown; limit?: unknown }): BlobInfo[];
  clear(): Promise<void>;
}
export declare function memoryBlobObjects(): BlobObjects & { names(): string[] };
/** Blob objects as plain files under `dir` (one folder per actor). Node only. */
export declare function fileBlobObjects(dir: string): BlobObjects;

/** The DID a signed bundle says it is, not yet verified: what a host finds the app's newest kept build by before verifyDeploy. Kit 17. */
export declare function signedBundleId(bytes: Uint8Array): string;

// --- DBAT (workers/cloud/dbat-record.ts, workers/dashboard/dbat.ts, app-direct.ts): a host's broker and app tokens. Kit 21; sessions checked at each mint, kit 22.
export declare const DBAT_TOKEN_TYPE: "appos-dbat+jwt";
/** A token's lifetime (s): at most 10 minutes. */
export declare const DBAT_TOKEN_S: number;
/** The record's tables, as SQL a host runs once (its migrations). */
export declare const DBAT_TABLES: readonly string[];
export interface DbatSql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}
export type MintError = "no_refresh" | "login_required" | "consent_required" | "wrong_origin" | "invalid_request";
/** Who asks the broker: an app (its DID, proved by its chain on `origin`) or a shell (its CIMD URL, on `origin`). */
export type Requester = { did: string; chain: string; origin: string; shell: string } | { client_id: string; origin: string };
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
export declare function mintFor(
  store: (sub: string) => DbatStoreLike,
  key: SigningKey,
  input: { via: "refresh" | "broker"; cookie: string; requester: Requester; issuer: string; ownShell: boolean },
  now?: number,
): Promise<MintResult>;
export interface DbatClaims {
  iss: string;
  aud: string;
  sub: string;
  origin: string;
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
  /** This host's name as its pages show it (the broker's button, the sign-in's question): "appOS" by default. */
  hostName?: string;
  loginUrl?: (back: string) => string;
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
/** The backend calls only appOS's shell makes, never an app's own token. */
export declare const shellOnlyCall: (path: string, method: string) => boolean;
export declare const APP_SANDBOXES: readonly ["https://{key}.apps.auiusercontent.com"];

export declare const KIT_VERSION: number;

// --- Host-owned sign-in (workers/cloud/oauth-signin.ts). Kit 23.
/** How long a sign-in waits for its code, from its start. */
export declare const OAUTH_FLOW_MS: number;
/** The flow cookie: which flow this browser started (set at /start, read at /callback). */
export declare const FLOW_COOKIE: string;
/** An app's description of a provider (OAuthClient in @assistant-ui/appos), checked. */
export interface OAuthDefinition {
  authorize: string;
  token: string;
  revoke?: string;
  scopes: string[];
  params: Record<string, string>;
  clientId: string;
  clientSecret?: string;
}
/** A client the owner gave, bound to the token URL and authorize origin it was given for. */
export interface KeptClient {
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
/** The definition a call carries, checked; a string says what's wrong. */
export declare function oauthDefinition(raw: unknown): OAuthDefinition | string;
/** Why the app may not use this definition (its token and revoke hosts are https and in appos.network), or undefined. */
export declare function networkRefusal(def: OAuthDefinition, network: "public" | readonly string[] | undefined): string | undefined;
export declare const keptClient: (def: OAuthDefinition, client: { id: string; secret?: string }) => KeptClient;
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
