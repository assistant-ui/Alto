// Types of the appOS host kit (host/kit.ts, built by `pnpm host:kit`).
// Kept by hand next to the source; tests/unit/host-kit.test.ts checks that
// every name here is exported by the built module and the other way round.

// --- Identity (src/lib/swbn/identity.ts)
export declare function didKeyFor(raw: Uint8Array): string;
export declare function labelForId(id: string): Promise<string>;
export declare function parseDid(id: unknown): { method: "key" | "web" | "plc"; id: string } | undefined;

// --- Bundles (cloud/deploy.ts)
export interface Release {
  version?: string;
  build?: number;
}
export interface VerifiedIdentity {
  id: string;
  method: "key" | "web" | "plc";
  signers: string[];
  keys: string[];
  pinnedKeys: string[];
  keysChanged: boolean;
  sources: string[];
  verifiedAt: number;
  offline?: boolean;
  handle?: string;
}
export interface OpenWebInfo {
  maxBody: number;
}
/** What verifyDeploy makes of a bundle (cloud/deploy.ts Deployed; tests/unit/host-kit.test.ts checks they match). */
export interface Deployed {
  did: string;
  label: string;
  /** SHA-512 of the inner .wbn, hex. */
  bundleHash: string;
  version: string;
  build?: number;
  highest: Release | string;
  identity: VerifiedIdentity;
  /** appos.actors, if the app has LiveWorkers. */
  backend?: { main: string; classes: string[] };
  /** appos.server, if the app has one. */
  server?: { main: string; routes: string[]; codeHash: string };
  update?: string;
  /** appos.network: "none", the hosts listed, or "public" (any public host). */
  network: "none" | "public" | string[];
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
  /** appos.github: the user's GitHub through env.appos.github, with these scopes. A host without the service ignores it. */
  github?: { scopes: ("read" | "write")[] };
  /** appos.atproto: the user's Atmosphere account through env.appos.atproto, within this ceiling. Kit 18. A host without the service ignores it. */
  atproto?: { collections: string[]; blobs: string[]; rpc: { lxm: string[]; aud: string }[]; spaces?: { type: string; collections: string[] }[] };
  /** SHA-256 of the actor module, hex ("" without LiveWorkers). */
  codeHash: string;
  deployedAt: number;
}
export declare const MAX_BUNDLE_BYTES: number;
export declare class DeployError extends Error {
  readonly code: string;
  readonly status: number;
}
/**
 * The cloud's deploy checks: signatures, appos.did, label, the DID's keys
 * (pinned over `previous`), no downgrade, and the actor module's text. A host
 * also refuses an app whose network is "public" (DeployError "network-public"):
 * only the cloud runs those.
 */
export declare function verifyDeploy(
  bytes: Uint8Array,
  previous: Deployed | undefined,
  options?: { fetcher?: (url: string) => Promise<Response>; now?: number },
): Promise<{ record: Deployed; code: string; serverCode?: string; swbn: Uint8Array }>;
export declare function releaseOf(d: { version: string; build?: number }): Release;
export declare function releaseLess(a: Release | string | undefined, b: Release | string | undefined): boolean;

// --- The actor wrapper (cloud/runtime.ts)
export declare const RUNTIME_VERSION: string;
export declare const RESERVED_METHODS: string[];
/** "appos.js" (the wrapper, exporting each class) and "app.js" (the app's module). */
export declare function backendModules(code: string, classes: string[]): Record<string, { js: string }>;

// --- Actors (src/lib/actors/model.ts, hosts.ts)
export declare const ROLES: readonly ["owner", "editor", "viewer"];
export type Role = "owner" | "editor" | "viewer";
export interface Claims {
  app: string;
  user: string;
  roles: Role[];
}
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
}
export interface LiveWorkerHostRequest {
  method: string;
  path: string;
  headers: Headers;
  body?: ArrayBuffer;
  signal?: AbortSignal;
}
export interface HostedApp {
  did: string;
  bundle?: ArrayBuffer;
}
export interface LiveWorkerHost {
  readonly id: string;
  create(app: HostedApp, name: string, opts?: { home?: boolean }): Promise<{ id: string }>;
  list(app: HostedApp): Promise<LiveWorkerEntry[]>;
  files(): Promise<HostFile[]>;
  /** The person's agents signed in to the host by device login, with what each may do and did. Kit 17. */
  logins(): Promise<HostLogin[]>;
  /** Ends one of them at once. Kit 17. */
  endLogin(id: string): Promise<void>;
  fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response>;
}
/** One of the person's agents signed in to a host (src/lib/live-workers/host-client.ts). */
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
export interface AppRef {
  did: string;
  name?: string;
  src: string;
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
  opts?: { home?: boolean; host?: string; headers?: Headers; signal?: AbortSignal },
): Promise<Response>;

// --- The shell's host client (src/lib/live-workers/host-client.ts)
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
}
export declare class LiveWorkerHostClient implements LiveWorkerHost {
  /** The host's name in actor ids: its URL's host. */
  readonly id: string;
  constructor(config: { url: string; token: string; key: CryptoKeyPair }, deps?: { fetch?: typeof fetch });
  readonly origin: string;
  create(app: HostedApp, name: string, opts?: { home?: boolean }): Promise<{ id: string }>;
  list(app: HostedApp): Promise<LiveWorkerEntry[]>;
  files(): Promise<HostFile[]>;
  /** The person's agents signed in to the host by device login, with what each may do and did. Kit 17. */
  logins(): Promise<HostLogin[]>;
  /** Ends one of them at once. Kit 17. */
  endLogin(id: string): Promise<void>;
  fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response>;
}
/** One of the person's agents signed in to a host (src/lib/live-workers/host-client.ts). */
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
  key: { type: "ed25519" | "ecdsa-p256"; raw: Uint8Array };
  sign(data: Uint8Array): Promise<Uint8Array>;
}
export declare function webCryptoSigner(privateKey: CryptoKey, publicRaw: Uint8Array): Signer;
export declare function signBundle(bytes: Uint8Array, webBundleId: string, signers: Signer[]): Promise<Uint8Array>;
export declare function innerBundle(bytes: Uint8Array): Uint8Array;
export declare function sha512Hex(bytes: Uint8Array): Promise<string>;
export declare function packFiles(files: { path: string; body: Uint8Array | string }[]): Uint8Array;

// --- Schedules (cloud/schedules.ts): env.appos.schedule() and onSchedule(), the same on every host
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
  run(deliver: Deliver | undefined): Promise<void>;
  clear(): void;
}

// --- Auth (cloud/auth.ts): the adapter a host plugs in
export interface Person {
  id: string;
  name?: string;
  image?: string;
}
export interface AuthAdapter {
  verify(accessToken: string): Promise<Person | null>;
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
/** What an agent may do on a host itself, outside any app's files: each scope, and how the approve page describes it (cloud/auth.ts). Kit 17. */
export declare const AGENT_SCOPES: {
  readonly "apps:list": string;
  readonly "files:create": string;
};
export type AgentScope = keyof typeof AGENT_SCOPES;
/** The host actions a device grant's `scope` asks for; null when it names one this host doesn't know. */
export declare function agentScopes(scope: string | null | undefined): AgentScope[] | null;
/** A device login on a host with one account: one of its agents, for one app or for host actions (`scopes`), never both (cloud/auth.ts). */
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
  handle(request: Request): Promise<Response | null>;
  pending(userCode: string): Promise<{ deviceName?: string; app?: string; scopes?: AgentScope[]; expiresAt: number } | null>;
  approve(userCode: string, grant: { agent: string; app: string } | { agent: string; scopes: AgentScope[] }): Promise<boolean>;
  logins(): Promise<Login[]>;
  revoke(id: string): Promise<boolean>;
  revokeAll(): Promise<void>;
}
export declare function accountsAuth(config: { issuer: string; audience: string }): AuthAdapter;
export declare function singleUserAuth(options: SingleUserOptions): SingleUserAuth;

// --- App tokens (cloud/token.ts) and the checks a request passes (cloud/routing.ts)
export interface AppTokenClaims {
  iss: string;
  sub: string;
  aud: string;
  lbl: string;
  scope: string;
  iat: number;
  exp: number;
  jti: string;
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

// --- The webhook relay, a personal host's end (cloud/relay-client.ts)
export interface RelayDelivery {
  seq: number;
  at: number;
  headers: [string, string][];
  body: Uint8Array;
}
export declare const RELAY_LIMITS: { readonly bodyBytes: number; readonly waiting: number; readonly keepMs: number; readonly perMinute: number; readonly waitS: number };
export declare function relayClient(options: { cloud: string; token: () => Promise<string | null>; fetch?: typeof fetch }): {
  /** A new relay: `url` is what env.appos.webhookUrl() answers. */
  register(): Promise<{ id: string; url: string; pull: string }>;
  once(relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, waitS?: number): Promise<number>;
  run(relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, signal?: AbortSignal): Promise<void>;
  remove(relay: { id: string }): Promise<void>;
};

// --- Blobs (cloud/blobs.ts): env.appos.blobs, the same on every host
export type BlobExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];
/** Where the bytes go: named objects, written whole, scoped by the host to one actor. */
export interface BlobObjects {
  put(name: string, bytes: Uint8Array): Promise<void>;
  get(name: string): Promise<Uint8Array | null>;
  delete(names: string[]): Promise<void>;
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
  constructor(runtime: { exec: BlobExec; objects: BlobObjects; now?: () => number; most?: number; base?: number });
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

// --- env.appos.atproto (docs/host-contract.md, "Atmosphere accounts"). Kit 19.

/** One person's storage: synchronous and durable, theirs alone. */
export interface AtprotoStore {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): void;
}
export interface Sealed {
  iv: string;
  ct: string;
}
/** A private ES256 JWK with a kid: a confidential client's assertion key. */
export type AtprotoClientKey = JsonWebKey & { kid: string; alg: "ES256" };
/**
 * The host as an atproto OAuth client: confidential (an https origin the internet reaches, its own key, metadata it
 * serves with atprotoClientMetadata) or loopback (a redirect to 127.0.0.1, no key, sessions of at most two weeks).
 */
export type AtprotoClientConfig = { kind: "confidential"; key: AtprotoClientKey; origin: string; redirectOrigins: string[] } | { kind: "loopback"; redirectUri: string };
export interface AtprotoHost {
  store: AtprotoStore;
  seal(plain: string): Promise<Sealed>;
  open(sealed: Sealed): Promise<string>;
  /** Absent: the service is "not-configured". */
  client?: AtprotoClientConfig;
  /** The PLC directory and DNS-over-HTTPS resolver: ATPROTO_PLC and ATPROTO_DOH. */
  plc: string;
  doh: string;
  fetch?: typeof fetch;
  /** Which apps may use spaces (a pilot): for the rest, the spaces they declare don't count. Absent: none. */
  spacesPilot?: (app: string) => boolean;
}
export interface AtprotoLink {
  did: string;
  handle?: string;
}
export interface AtprotoConnected {
  did: string;
  handle?: string;
  at: number;
  scope: string;
}
/** An app's ceiling: appos.atproto as the manifest declares it. */
export interface AtprotoInfo {
  collections: string[];
  blobs: string[];
  rpc: { lxm: string[]; aud: string }[];
  /** Space types and their collections: a pilot a host turns on per app (spacesPilot). */
  spaces?: { type: string; collections: string[] }[];
}
export interface AtprotoPolicy extends AtprotoInfo {
  allowed: boolean;
}
export interface AtprotoSummary {
  configured: boolean;
  linked: AtprotoLink | null;
  connected: AtprotoConnected | null;
  apps: Record<string, AtprotoPolicy>;
}
export interface AtprotoCaller {
  app: string;
  declared: AtprotoInfo | undefined;
}
export interface AtprotoAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}
export interface AtprotoWho {
  did: string;
  handle?: string;
}
export type AtprotoRefusalCode = "bad-request" | "not-configured" | "not-connected" | "not-declared" | "ask" | "denied" | "scope" | "more-scope" | "reconnect" | "too-large" | "unavailable" | "no-caller";
export type AtprotoRefused = { refused: AtprotoRefusalCode; message: string };
export type AtprotoResult = { ok: AtprotoAnswer } | { whoami: AtprotoWho } | AtprotoRefused;
/** whoami, or an XRPC request { method, path: "/xrpc/<nsid>?…", headers, body } as env.appos.atproto sends it. */
export type AtprotoCall = { whoami: true } | Record<string, unknown>;
/** One person's Atmosphere account: what platform.atproto(ticket, request) answers with, for the ticket's person. */
export declare class AtprotoAccountCore {
  constructor(host: AtprotoHost);
  summary(): AtprotoSummary;
  /** The account the person's sign-in links, if the host's sign-in names one (accounts' atproto_did); else null. */
  link(user: string, linked: AtprotoLink | null): void;
  startConnect(user: string, redirectUri: string, opts?: { identifier?: string; add?: AtprotoInfo; app?: string }): Promise<{ url: string } | AtprotoRefused>;
  finishConnect(user: string, params: URLSearchParams): Promise<AtprotoWho | AtprotoRefused>;
  disconnect(): Promise<{ revoked: boolean }>;
  setPolicies(user: string, patch: Record<string, AtprotoPolicy | null>): void;
  call(caller: AtprotoCaller, request: AtprotoCall): Promise<AtprotoResult>;
}
/** How long a sign-in started in Settings may take to come back. */
export declare const ATPROTO_CONNECT_TTL_MS: number;
/** A confidential client's metadata document for `scope`, to serve at <origin>/atproto-client/<scope>.json. */
export declare function atprotoClientMetadata(config: Extract<AtprotoClientConfig, { kind: "confidential" }>, scope: string): Record<string, unknown>;
/** The scope a client metadata path carries, or undefined when it isn't one appOS asks for. */
export declare function scopeOfClientPath(pathname: string): string | undefined;
/** A decision as a shell sends it: { allowed, …ceiling }; null forgets it; undefined is no decision. */
export declare function parseAtprotoPolicy(v: unknown): AtprotoPolicy | null | undefined;
export declare const ATPROTO_CALLBACK_PATH: string;
export declare const ATPROTO_CLIENT_PREFIX: string;
export declare const ATPROTO_PLC: string;
export declare const ATPROTO_DOH: string;
export declare const ATPROTO_REFUSALS: Record<AtprotoRefusalCode, string>;

export declare const KIT_VERSION: number;
