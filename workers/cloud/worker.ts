// Alto cloud: runs app backends that signed bundles carry, one supervised
// instance per LiveWorker, each with its own SQLite.
//
// The worker has no public route. Two callers reach it over service bindings:
//   AppEntry    the dashboard worker, for an app's requests: /api/cloud/app/* (the backend handle, with the app's
//               token), a CLI's /api/cloud/cli/app/* (as /v1/<rest>), and a file's address (as /v1/at/…). No app
//               origin has a path to it.
//   ShellEntry  the dashboard worker, for the rest of /api/cloud/* (token minting, bundle upload, notifications,
//               the drive, relays, Mint), with the person's assistant-ui access token when signed in.
//   TownEntry   alto.town's Worker (workers/town), for what people published there: public, and it only reads (town.ts).
//
// Durable Objects (wrangler.jsonc's migrations):
//   AppRunner       the supervisor of one instance; the app's class runs inside it as a facet (Worker Loader +
//                   ctx.facets) with its own SQLite
//   AppStore        one per app DID: verified bundles by hash, LiveWorker quotas
//   KeyStore        one: the platform key that signs app tokens
//   Inbox           one per user: notifications apps sent them, the apps they have files of, their profile
//   Drive           one per user: their folders, and the name and folder of each file they own (drive.ts)
//   Directory       one: handles, each person's unique name here, and their latest sign-in's membership, email
//                   included, for members-only checks (handles.ts); the Discord gate's links (discord.ts)
//   Workspace       one per user: their webhook relays' count, which files they let an agent into, their agent
//                   sessions and Agentbase hosts, and which app holds each of their OS roles (roles.ts)
//   AiAccount       one per user: their AI key (encrypted) and each app's spend limit (ai-account.ts)
//   GithubAccount   one per user: their connections (ConnectionsAccount, connections-account.ts)
//   LiveFile        one per live file: no owner, the link is the key; text + live sync (livefile.ts)
//   FileQuota       one per client IP: how many live files it made lately (livefile.ts)
//   HookRelay       one per webhook relay: deliveries waiting for a personal host (relay.ts)
//   SignInRenewals  one: sign-in renewals in flight, and installed apps' sign-in hand-offs (renewals.ts)
//   OAuthClients    one: registered OAuth clients and their rate limits (oauth-clients.ts)
//   MintStore       one per Mint store (mint.ts)
//   AgentSession    one per agent session: its agents' grants, its open files and its lane (agent-session.ts)
//   AgentbaseHost   one per Agentbase host, a person's machine that runs agents for them: its socket and its
//                   sessions' state (agentbase.ts)
//   AgentTrace      one per agent session on an Agentbase host: its agent's log as raw chunks (agentbase.ts)
import type { EndedWhy } from "./agent-sessions";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { type Membership } from "./auth";
import { fetchDidDocument, readCapped } from "../dashboard/src/lib/swbn/did-fetch";
import { isPlatformHeader, isProxyHeader } from "../dashboard/src/lib/cloud-headers";
import { isStorePath } from "../dashboard/store";
import { MANIFEST_MAX_BYTES, checkUpdateUrl, parseUpdateManifest, type UpdateEntry } from "../dashboard/src/lib/swbn/updates";
import { BUNDLES_ORIGIN, BUNDLE_BY_HASH, bundleObject } from "../dashboard/src/lib/bundle-url";
import { type InstanceTarget } from "./routing";
import { checkEgress, withoutKeys, type Network } from "./egress";
import { type GrantRole, type Role } from "../dashboard/src/lib/live-workers/model";
import { OAuthClients } from "./oauth-clients";
import { FileQuota, LiveFile } from "./livefile";
import { type KeptSession, liveSessions } from "./agentbase";
import { HookRelay } from "./relay";
import { RELAY_LIMITS } from "./relay-client";
import { SignInRenewals } from "./renewals";
import { invocationLine, logText, readerGone, routeOf, scheduleLine, type TracedInvocation } from "./invocation-log";
import { readJson } from "./bodies";
import { gatewayResponse, isAltoGatewayCall, refusalResponse, type CallBudget, type Refusal } from "./ai";
import { declares, notDeclared, type Api } from "../dashboard/src/lib/swbn/manifest";
import { AiAccount } from "./ai-account";
import { appRunner, appStore, storageDid, type StorageDid } from "./did-alias";
import type { StoreAbout } from "./app-store";
import { aiByRole } from "./roles";
import { listedHolders, type RoleName, type RolesState } from "../dashboard/src/lib/roles";
import { MintStore, mintOrigin, mintPublic } from "./mint";
import { parseMintPath } from "./mint-core";
import { ownTownFile } from "./town";
import { ConnectionsAccount } from "./connections-account";
import { NO_KEY_MESSAGE, overLimitMessage } from "../dashboard/src/lib/ai-spend";
import { DriveError, ROOT, Tree, type DriveFile, type Folder } from "./drive";
import { HomeRecords, type HomeAnswer, type HomeWrite } from "./home-layout";
import { Directory as HandleDirectory, type About, type Holder, type Standing } from "./handles";
import { DiscordLinks } from "./discord";
import { Closings, type Closing } from "./closing";
import { HandleError } from "../dashboard/src/lib/handles";
import { importUrlKey } from "./signed-url";
import { cleanImage, generatePlatformKey, importSigningKey, importVerifyingKey, type SigningKey, type VerifyingKey } from "./token";
import { fail } from "./answers";
import { FILE_STORAGE_BYTES } from "./runtime";
import { aiKeysSecret } from "./ai-keys";
import { loggedAlarm } from "./alarm-error";
import { allStorageKey, allStorageNotice, storageWarning } from "./storage-warning";
import { AllStorage, PersonStorage, RECOUNT_MS, STORAGE, BUILDS_FULL, YOURS_FULL, amount, fileKey, type StorageKind, type StorageUse } from "./person-storage";
import { forget, wakeBy, type By } from "./decided";
import { MAX_DEVICES, decidePush, pushGone, pushPayload, sendPush, vapidErrorCode, vapidKey, type PushDevice, type PushPolicy } from "./push";

export interface Env {
  LOADER: WorkerLoader;
  /**
   * An R2 bucket: blob storage for LiveWorkers (env.alto.blobs), and the bundles sent in parts while they are checked (AppStore.putParts).
   */
  BLOBS: R2BucketLike;
  /**
   * An R2 bucket of every bundle an AppStore keeps, by hash, served publicly from its custom domain (BUNDLES_ORIGIN).
   * Only AppStore writes it, and only a bundle it verified.
   */
  BUNDLES: R2BucketLike;
  /** The accounts origin whose access tokens the shell presents. */
  AUI_ISSUER: string;
  /** The dashboards' resources (space-separated): each one's origin client id. */
  AUI_AUDIENCE: string;
  /** The cloud's own client at accounts, which asks it about people again (accounts-membership.ts). */
  ACCOUNTS_CLIENT_ID?: string;
  /** The oidc_tokens binding for accounts (wrangler.jsonc): each token proves this Worker as that client. None under wrangler dev. */
  ACCOUNTS_OIDC?: { getToken(): Promise<string> };
  /** The shell origins (space-separated) whose page may use app backends. */
  ALTO_SHELL_ORIGINS: string;
  /**
   * Secret: 32 random bytes (base64) that seal users' AI keys and their connections' credentials
   * (workers/cloud/ai-keys.ts). Replacing it makes both unreadable. APPOS_AI_KEYS_SECRET, its name before the Alto
   * rename, is read while it isn't set (aiKeysSecret).
   */
  ALTO_AI_KEYS_SECRET?: string;
  APPOS_AI_KEYS_SECRET?: string;
  /**
   * Secret, as it lists people: names Alto's team would be known by, space separated. Only the team takes one as its
   * handle (handles.ts). Unset: none is kept back.
   */
  ALTO_TEAM_NAMES?: string;
  /** Alto's GitHub App (workers/cloud/github.ts): client id and secret, Worker secrets. Without them GitHub is off. */
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  /** Alto's GitHub App's slug, for Settings' install link: a Worker secret, so a deploy's vars block leaves it. */
  GITHUB_APP_SLUG?: string;
  /**
   * The dashboard's StoreFiles entrypoint: store-only app folders (workers/dashboard/store.ts) on a shell origin answer 401
   * to the public, so feeds and bundles there, and the builds those feeds list by hash, are read through it.
   */
  STORE_FILES: { fetch(request: Request): Promise<Response> };
  /** Mint: the Mint app's DID, the one app whose LiveWorkers may call env.alto.host.call("mint", …). */
  MINT_APP?: string;
  /**
   * Secret: Alto's VAPID key, a P-256 private key as a JWK, which signs every web push (workers/cloud/push.ts).
   * `node scripts/vapid-key.mjs` makes one. Unset: notices stay in the Inbox and nothing is pushed. APPOS_VAPID_KEY,
   * its name before the Alto rename, is read while it isn't set.
   */
  ALTO_VAPID_KEY?: string;
  APPOS_VAPID_KEY?: string;
  /** Who may connect a computer (agentbase.ts mayAddHost). */
  ALTO_HOST_OWNERS?: string;
  /**
   * Alto's own Discord application, for the Discord gate (discord.ts DiscordEnv): its id, its OAuth client secret, and its bot's token,
   * which checks who is in Alto's server and adds people to it. Unset: nobody can connect, and checks keep what's kept.
   */
  ALTO_DISCORD_CLIENT_ID?: string;
  ALTO_DISCORD_CLIENT_SECRET?: string;
  ALTO_DISCORD_BOT_TOKEN?: string;
}

/** The little of R2 the blob store and the bundles sent in parts use. */
export interface R2BucketLike {
  put(key: string, value: ArrayBuffer | Uint8Array | ReadableStream, options?: { httpMetadata?: Record<string, string>; onlyIf?: Headers }): Promise<unknown>;
  get(key: string, options?: { range: { offset: number; length?: number } }): Promise<{ size: number; httpEtag: string; body: ReadableStream<Uint8Array>; arrayBuffer(): Promise<ArrayBuffer> } | null>;
  head(key: string): Promise<{ size: number } | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options: { prefix: string }): Promise<{ objects: { key: string }[] }>;
  createMultipartUpload(key: string): Promise<R2UploadLike>;
  resumeMultipartUpload(key: string, uploadId: string): R2UploadLike;
}
interface R2UploadLike {
  uploadId: string;
  uploadPart(partNumber: number, value: Uint8Array): Promise<{ etag: string }>;
  complete(parts: { partNumber: number; etag: string }[]): Promise<{ size: number }>;
  abort(): Promise<void>;
}

/**
 * Where a bundle sent in parts is kept in the bucket. LiveWorkers' blobs sit under 64-hex prefixes (r2Objects), so
 * nothing of theirs is under "bundles/" or "restores/" (restore.ts).
 */
export const bundleKey = (did: string, hash: string) => `bundles/${did}/${hash}`;

/**
 * How a bundle is kept in BUNDLES (bundleObject), so its custom domain serves it as the cloud always has. The zone adds
 * what R2 can't keep: Content-Security-Policy and X-Content-Type-Options.
 */
export const BUNDLE_HTTP = { contentType: "application/octet-stream", contentDisposition: "attachment", cacheControl: "public, max-age=31536000, immutable" };

export const shellOrigins = (env: Env) => (env.ALTO_SHELL_ORIGINS ?? "").split(/\s+/).filter(Boolean);

// --- Limits
export const LIMITS = {
  /** Request bodies from app frames. */
  requestBytes: 1024 * 1024,
  /** LiveWorkers one user may own per app. */
  liveWorkersPerUser: 50,
  /** Bundles the cloud keeps per app; a new one past it prunes builds no LiveWorker runs, no App Store feed lists and Mint's production isn't (AppStore.#makeRoom). */
  bundlesPerApp: 50,
  /** Apps ShellEntry GET /actors lists one user's LiveWorkers of (the most recent). */
  appsPerUser: 200,
  /** A facet's SQLite; above it, writes that grow it are refused (runtime.ts sealCtx). */
  storageBytes: FILE_STORAGE_BYTES,
  /**
   * The same while an update runs (a new build's constructor and onUpgrade): room for a full file to copy itself, and
   * storageBytes more. A file an earlier update left bigger has updateSpareBytes above its size (AppRunner #updateRoom).
   */
  updateBytes: 3 * FILE_STORAGE_BYTES,
  updateSpareBytes: 64 * 1024 * 1024,
  /** Per invocation of app code. */
  cpuMs: 5000,
  /** Per request of an app's server. A LiveWorker's facet has FACET_BUDGET (workers/cloud/facet-budget.ts). */
  subRequests: 50,
  /** Notifications per instance per hour. */
  notifyPerHour: 30,
  /** Notifications one app sends one person per hour, from all its files together, and how many of them their Inbox keeps. */
  notifyPerAppHour: 60,
  noticesPerApp: 30,
  /** Schedules one file's app runs an hour, and all of one person's files together: past it they wait for the next hour. */
  schedulesPerFileHour: 1200,
  schedulesPerPersonHour: 6000,
  /** A file tells its owner's Workspace of its runs this many at a time: one that runs fewer an hour never calls it. */
  schedulesTold: 50,
  /** Invites one person sends per hour, across their files: a flood can't push real ones out of an Inbox. */
  invitesPerHour: 30,
  /** New files one person makes per day (UTC), in every app: the per-app cap alone is none for someone who makes apps. */
  newFilesPerDay: 500,
  /** Bytes of builds one person sends the cloud per day (UTC), in every app. */
  buildBytesPerDay: 4 * 1024 ** 3,
  /** Invites one person may have waiting in another's Invited at once: one sender can't fill it. */
  invitesPendingFromOne: 5,
  membersPerLiveWorker: 100,
  /** Access events waiting for an app that doesn't take them (oldest dropped). */
  accessQueue: 200,
  /** Agent sessions' and turns' ends waiting for an app that doesn't take them yet (the oldest dropped, turns first). */
  sessionEventQueue: 50,
  /** Turns a file hears per minute of the agents one person started from it (the rest dropped). */
  turnsPerMinute: 60,
  /** Webhook deliveries per LiveWorker per minute. */
  webhooksPerMinute: 120,
  /** Requests from the open web to one LiveWorker its owner opened. */
  openWebPerMinute: 600,
  /**
   * The most room for blobs the cloud gives one LiveWorker when its owner allows it; every one has BLOB_LIMITS.totalBytes (1 GB) without asking.
   */
  blobRoomBytes: 20 * 1024 ** 3,
  /** Members whose profile a LiveWorker has never seen are looked up at most this often. */
  profileLookupMs: 10 * 60_000,
  // AI has no call caps here: every call runs on the user's own key, under
  // each app's daily spend limit (workers/cloud/ai-account.ts), at most
  // MAX_OUTPUT_TOKENS a call, DEFAULT_OUTPUT_TOKENS unless it asks (workers/cloud/ai.ts).
} as const;

/** Inbox.spend for `user`; true when it can't be counted (an Inbox a deploy behind has no such method for some minutes). */
const spendToday = (exports: any, user: string, what: "newFilesPerDay" | "buildBytesPerDay", n: number): Promise<boolean> =>
  Promise.resolve(exports.Inbox.getByName(user).spend(what, n)).catch(() => true);

/** The refusal when `user` sent more bytes of builds today than LIMITS.buildBytesPerDay with these `bytes`; undefined when they fit, and then they are counted. */
export async function overBuilds(exports: any, user: string, bytes: number): Promise<Response | undefined> {
  const use: StorageUse | undefined = await exports.Workspace.getByName(user).storage(user, "builds").catch(() => undefined);
  if (use?.limit != null && use.used + bytes > use.limit) return fail("quota", BUILDS_FULL, 507);
  if (await spendToday(exports, user, "buildBytesPerDay", bytes)) return undefined;
  log("over-day-limit", { what: "buildBytesPerDay" });
  return fail("quota", `At most ${LIMITS.buildBytesPerDay / 1024 ** 3} GB of builds a day. Try again tomorrow.`, 507);
}

/**
 * The refusal when `user`'s storage is full, or they made LIMITS.newFilesPerDay files today; undefined while they may
 * make one more, and then it is counted.
 */
export async function overFiles(exports: any, user: string): Promise<Response | undefined> {
  const use: StorageUse | undefined = await exports.Workspace.getByName(user).storage(user, "files").catch(() => undefined);
  if (use?.limit != null && use.used >= use.limit) return fail("quota", YOURS_FULL, 507);
  if (await spendToday(exports, user, "newFilesPerDay", 1)) return undefined;
  log("over-day-limit", { what: "newFilesPerDay" });
  return fail("quota", `At most ${LIMITS.newFilesPerDay} new files a day. Try again tomorrow.`, 507);
}

/** What every request without the platform's sign-in gets, unless it reaches a file its owner opened to the web. */
export const signedOut = () => fail("signed-out", "Sign in to Alto to use this app's cloud.", 401);


export function log(event: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({ src: "alto-cloud", event, ...fields }));
}

/**
 * The DID resolver the shared verification code uses (/__alto/did?id=…). Mint's own DID documents (workers/cloud/mint.ts,
 * and alto.town's, town.ts) are read from their store here, not over the internet: the same document the public route serves.
 */
export function didFetcher(env: Env, exports: any) {
  const origin = mintOrigin(env);
  const fetcher = async (url: string, init?: RequestInit) => {
    const town = await ownTownFile(exports, url);
    if (town) return town;
    const u = new URL(url);
    const m = u.origin === origin ? parseMintPath(u.pathname) : undefined;
    if (!m || m.file !== "did.json") return fetch(url, init);
    const doc = await mintPublic(exports, m.store, m.app, m.file);
    return doc ? new Response(JSON.stringify(doc), { headers: { "content-type": "application/did+json" } }) : new Response("Not found", { status: 404 });
  };
  return (u: string) => fetchDidDocument(new URL(u, "https://cloud.invalid"), fetcher);
}

/**
 * A JSON body, capped at LIMITS.requestBytes as it arrives (a chunked request declares no Content-Length for AppEntry to
 * refuse): null when it is not JSON, undefined over the cap.
 */
export const jsonBody = (request: Request): Promise<unknown> => readJson(request, LIMITS.requestBytes);

/** A public file over the cap it was read with. */
export class TooBig extends Error {}

/** A host's answer that isn't the file. */
class Refused extends Error {
  constructor(
    host: string,
    readonly status: number,
  ) {
    super(`${host} answered ${status}`);
  }
}

/** GETs a public https URL: no redirects, capped, timed out (TooBig past `max`). */
export async function getPublic(env: Env, raw: string, max: number, timeoutMs: number): Promise<Uint8Array> {
  return (await getPublicWith(env, raw, max, timeoutMs)).bytes;
}

/**
 * getPublic, with the answer's Cache-Control (an OAuth client's metadata document is kept as long as it says).
 * `internal`: the dashboard's store-only folders are read through its entrypoint; without it (a client's document),
 * every URL is fetched as anyone on the internet would.
 */
export async function getPublicWith(env: Env, raw: string, max: number, timeoutMs: number, internal = true): Promise<{ bytes: Uint8Array; cacheControl: string | null }> {
  const url = checkUpdateUrl(raw);
  if (typeof url === "string") throw new Error(url);
  const init: RequestInit = { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) };
  // A build the cloud keeps, at its address or the old one: from the bucket.
  const kept = internal ? keptBundle(env, url) : undefined;
  if (kept) return readKept(env, kept, url, max);
  // The dashboard's store-only folders: through its internal entrypoint, never a public request.
  const store = internal && shellOrigins(env).includes(url.origin) && isStorePath(url.pathname);
  const res = store ? await env.STORE_FILES.fetch(new Request(url.href, init)) : await fetch(url.href, init);
  if (res.status >= 300 && res.status < 400) {
    // A store app's bundle (/apps/<app>/<app>.wbn) is its newest build's address.
    const to = store ? keptBundle(env, new URL(res.headers.get("location") ?? "", url)) : undefined;
    await res.body?.cancel();
    if (to) return readKept(env, to, url, max);
    throw new Error(`${url.href} redirects; redirects are not followed`);
  }
  if (!res.ok) throw new Refused(url.host, res.status);
  const bytes = await readCapped(res, max);
  if (!bytes) throw new TooBig(`${url.href} is too big`);
  return { bytes, cacheControl: res.headers.get("cache-control") };
}

/**
 * The BUNDLES object a URL names: a build's address (bundleUrl), or its old one on a shell origin
 * (/api/cloud/bundles/<DID>/<hash>, which redirects there).
 */
function keptBundle(env: Env, url: URL): string | undefined {
  const m =
    url.origin === BUNDLES_ORIGIN
      ? /^\/([^/]+)\/((?:[0-9a-f]{64}){1,2})$/.exec(url.pathname)
      : shellOrigins(env).includes(url.origin)
        ? BUNDLE_BY_HASH.exec(url.pathname)
        : null;
  if (!m) return undefined;
  try {
    return bundleObject(decodeURIComponent(m[1]!), m[2]!);
  } catch {
    return undefined;
  }
}

async function readKept(env: Env, key: string, url: URL, max: number): Promise<{ bytes: Uint8Array; cacheControl: string | null }> {
  const o = await env.BUNDLES.get(key);
  if (!o) throw new Error(`${url.host} answered 404`);
  const bytes = await readCapped(new Response(o.body, { headers: { "content-length": String(o.size) } }), max);
  if (!bytes) throw new TooBig(`${url.href} is too big`);
  return { bytes, cacheControl: BUNDLE_HTTP.cacheControl };
}

// --- Following the feeds

async function readFeed(env: Env, exports: any, feed: string): Promise<UpdateEntry[]> {
  // One on alto.town is the cloud's own (town.ts), read here like its DID document.
  const town = await ownTownFile(exports, feed);
  if (town && !town.ok) throw new Refused(new URL(feed).host, town.status);
  let json: unknown;
  if (town) json = await town.json();
  else {
    const text = new TextDecoder().decode(await getPublic(env, feed, MANIFEST_MAX_BYTES, 10_000));
    try {
      json = JSON.parse(text);
    } catch {
      // The parser's own message quotes what the host sent.
      throw new Error(`${new URL(feed).host} answered with something that isn't JSON`);
    }
  }
  return parseUpdateManifest(json, feed);
}

/** What one feed said: its entries, or why it couldn't be read. */
export interface FeedRead {
  feed: string;
  entries?: UpdateEntry[];
  failed?: unknown;
}

/** What each of `feeds` says, failed ones too. It decides nothing: whether a failure matters depends on what the caller asks. */
export const readFeeds = (env: Env, exports: any, feeds: string[]): Promise<FeedRead[]> =>
  Promise.all(feeds.map((feed) => readFeed(env, exports, feed).then((entries) => ({ feed, entries }), (failed: unknown) => ({ feed, failed }))));

/**
 * Why what `said` lists together isn't all there is, or undefined. A feed that isn't there (404, 410) lists nothing while
 * another answers: an app that moved leaves its old one behind.
 */
export function feedFailure(said: FeedRead[]): unknown {
  const answered = said.some((s) => s.entries);
  const gone = (e: unknown) => e instanceof Refused && (e.status === 404 || e.status === 410);
  return said.find((s) => !s.entries && !(answered && gone(s.failed)))?.failed;
}

/**
 * Logs why an app's feeds couldn't be read, once for as long as it stays the same: they are read every minute, and a feed
 * may be missing or broken for good. `failed` undefined: they were read, and the next failure is logged again.
 */
export function logFeedFailure(kv: DurableObject["ctx"]["storage"]["kv"], app: string, failed: unknown) {
  const was = kv.get<string>("feed-failed");
  if (!failed) {
    if (was !== undefined) kv.delete("feed-failed");
    return;
  }
  const message = failed instanceof Error ? failed.message : String(failed);
  if (message === was) return;
  kv.put("feed-failed", message);
  log("feed-error", { app, message });
}

/** One feed entry: its build, version and bundle. */
export const listedKey = (e: UpdateEntry) => `${e.build ?? ""}:${e.version}:${e.hash ?? e.src}`;

// --- Platform key

// The platform's keys and the signed-URL key are kept once read, as keys, never as a shared promise: a promise one
// request starts and others await can't settle once that request ends (an aborted call ends it), and the runtime then
// fails every request on the isolate that awaits it ("This promise was created by a request that has since ended",
// AUI-706). A request that finds none kept reads them itself.
let keyCache: { signing: SigningKey; verifying: VerifyingKey } | undefined;

export class KeyStore extends DurableObject<Env> {
  async key(): Promise<{ kid: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }> {
    const kv = this.ctx.storage.kv;
    let k = kv.get<{ kid: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }>("key");
    if (!k) {
      k = await generatePlatformKey();
      kv.put("key", k);
      log("platform-key", { kid: k.kid });
    }
    return k;
  }

  /** The deployment's secret for signed URLs (workers/cloud/signed-url.ts): 32 random bytes, made on first use, never sent. */
  async urlSecret(): Promise<Uint8Array> {
    const kv = this.ctx.storage.kv;
    let secret = kv.get<Uint8Array>("url-secret");
    if (!secret) {
      secret = crypto.getRandomValues(new Uint8Array(32));
      kv.put("url-secret", secret);
      log("url-secret", {});
    }
    return secret;
  }
}

let urlKeyCache: CryptoKey | undefined;
/** The HMAC key signed URLs are made and checked with. */
export async function urlKey(exports: any): Promise<CryptoKey> {
  if (urlKeyCache) return urlKeyCache;
  return (urlKeyCache = await importUrlKey(new Uint8Array(await exports.KeyStore.getByName("platform").urlSecret())));
}

export async function platformKeys(exports: any): Promise<{ signing: SigningKey; verifying: VerifyingKey }> {
  if (keyCache) return keyCache;
  const k = await exports.KeyStore.getByName("platform").key();
  return (keyCache = { signing: await importSigningKey(k.kid, k.privateJwk), verifying: await importVerifyingKey(k.kid, k.publicJwk) });
}

// --- Inbox: notifications for one user (Web Push is a follow-up)

export interface Notice {
  app: string;
  title: string;
  body?: string;
  at: number;
  /** One notice per key: a newer one takes its place (a file's storage notice, storage-warning.ts; an app's notify(), push.ts appNoticeKey). */
  key?: string;
  /**
   * Where a tap opens it, in the shell: a file's address (/<handle>/<folders>/<name>) for a storage notice, the file
   * as /a/<app>/<id> for an app's notify(), Home (/) for an invite, which waits there.
   */
  path?: string;
  /** Alto's line in place of what the app sent, till the person allows it notifications (Inbox list). */
  held?: true;
  /** Alto's own words (a file filling up, an invite), not the app's: as list() says, never kept. */
  own?: true;
}

/** The Inbox key of an invite's notice, which goes with the invite. */
export const inviteNoticeKey = (app: string, id: string) => `invite ${app} ${id}`;

/** Whether a notice is Alto's own, not an app's words. An app's key starts otherwise (push.ts appNoticeKey). */
const ownNotice = (n: Notice) => /^(?:storage|invite) /.test(n.key ?? "");

/**
 * A share waiting on its person (#membersCall): the file, who shared it, as what, and until when. It gives no access
 * until they accept it in Home; declined, withdrawn or past INVITE_MS, it is gone for both sides.
 */
export interface Invite {
  app: string;
  id: string;
  role: GrantRole;
  by: string;
  /** The sender's handle: their verified account, never a name they chose. */
  byHandle?: string;
  title?: string;
  at: number;
  expiresAt: number;
}

export class Inbox extends DurableObject<Env> {
  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  /**
   * Puts an invite in, in place of one for the same file: false, and nothing put, when its sender already has
   * LIMITS.invitesPendingFromOne others waiting here.
   */
  addInvite(i: Invite): boolean {
    const rest = this.invites().filter((x) => !(x.app === i.app && x.id === i.id));
    if (rest.filter((x) => x.by === i.by).length >= LIMITS.invitesPendingFromOne) return false;
    // One that ran out leaves the list here: what said so, with its sender's name, goes with it.
    this.#dropOldInvites();
    this.ctx.storage.kv.put("invites", [i, ...rest].slice(0, 200));
    return true;
  }
  /** The open invites `by` sent here. */
  invitesFrom(by: string): Invite[] {
    return this.invites().filter((x) => x.by === by);
  }
  #dropOldInvites() {
    const open = new Set(this.invites().map((i) => inviteNoticeKey(i.app, i.id)));
    const all = this.ctx.storage.kv.get<Notice[]>("list") ?? [];
    const rest = all.filter((n) => !(ownNotice(n) && n.key!.startsWith("invite ") && !open.has(n.key!)));
    if (rest.length !== all.length) this.ctx.storage.kv.put("list", rest);
  }
  /** Someone's account is deleted: the invites they sent here go, open or run out, and what said so with their name. */
  forgetSender(user: string): boolean {
    this.#dropOldInvites();
    const theirs = (this.ctx.storage.kv.get<Invite[]>("invites") ?? []).filter((x) => x.by === user);
    for (const i of theirs) this.removeInvite(i.app, i.id);
    return theirs.length > 0;
  }
  removeInvite(app: string, id: string) {
    const all = this.ctx.storage.kv.get<Invite[]>("invites") ?? [];
    const rest = all.filter((x) => !(x.app === app && x.id === id));
    if (rest.length !== all.length) this.ctx.storage.kv.put("invites", rest);
    this.remove(inviteNoticeKey(app, id));
  }
  /** Counts one invite this person sends: false once they sent LIMITS.invitesPerHour in this hour. */
  sendInvite(): boolean {
    const hour = Math.floor(Date.now() / 3600_000);
    const sent = this.ctx.storage.kv.get<{ hour: number; n: number }>("invites-sent");
    const n = sent?.hour === hour ? sent.n + 1 : 1;
    if (n > LIMITS.invitesPerHour) return false;
    this.ctx.storage.kv.put("invites-sent", { hour, n });
    return true;
  }
  /** Counts `n` more of `what` for this person today (UTC): false, and nothing counted, when that is over LIMITS[what]. */
  spend(what: "newFilesPerDay" | "buildBytesPerDay", n: number): boolean {
    const day = Math.floor(Date.now() / 86_400_000);
    const spent = this.ctx.storage.kv.get<{ day: number; n: number }>(`spent:${what}`);
    const total = (spent?.day === day ? spent.n : 0) + n;
    if (total > LIMITS[what]) return false;
    this.ctx.storage.kv.put(`spent:${what}`, { day, n: total });
    return true;
  }
  /** The invites still open, newest first. */
  invites(): Invite[] {
    const now = Date.now();
    return (this.ctx.storage.kv.get<Invite[]>("invites") ?? []).filter((x) => x.expiresAt > now);
  }
  /**
   * Keeps a notice, in place of one with its key. `push` (an app's notify()): also sends it to the person's devices,
   * if they allowed the app notifications, under the name they allowed it as; until they do, list() doesn't show it.
   * False, and nothing kept: the app sent this person LIMITS.notifyPerAppHour this hour.
   */
  add(n: Notice, push = false): boolean {
    const kv = this.ctx.storage.kv;
    if (push) {
      const hour = Math.floor(Date.now() / 3600_000);
      const sent = kv.get<{ hour: number; apps: Record<string, number> }>("notices-sent");
      const apps = sent?.hour === hour ? sent.apps : {};
      if ((apps[n.app] ?? 0) >= LIMITS.notifyPerAppHour) return false;
      kv.put("notices-sent", { hour, apps: { ...apps, [n.app]: (apps[n.app] ?? 0) + 1 } });
    }
    const rest = (kv.get<Notice[]>("list") ?? []).filter((x) => n.key === undefined || x.key !== n.key);
    // An app's oldest go first, so none pushes out another's notices, or Alto's own.
    let mine = 0;
    kv.put("list", [n, ...rest].filter((x) => ownNotice(x) || x.app !== n.app || ++mine <= LIMITS.noticesPerApp).slice(0, 100));
    const policy = push ? this.pushApps()[n.app] : undefined;
    if (policy?.allowed && policy.name) this.ctx.waitUntil(this.#push(n, policy.name));
    return true;
  }
  /** Takes out the notice with this key, once what it told of is over. */
  remove(key: string) {
    const all = this.ctx.storage.kv.get<Notice[]>("list") ?? [];
    const rest = all.filter((x) => x.key !== key);
    if (rest.length !== all.length) this.ctx.storage.kv.put("list", rest);
  }
  /**
   * The notices as the person sees them, newest first. An app's words show only once they allowed it notifications: one
   * they never answered has one line, in Alto's words, from its newest notice (`held`); one they refused has none.
   * Alto's own always show (`own`), an invite's while the invite is open.
   */
  list(): Notice[] {
    const apps = this.pushApps();
    const held = new Set<string>();
    const invited = new Set(this.invites().map((i) => inviteNoticeKey(i.app, i.id)));
    const out: Notice[] = [];
    for (const n of this.ctx.storage.kv.get<Notice[]>("list") ?? []) {
      const policy = apps[n.app];
      if (ownNotice(n)) {
        if (!n.key!.startsWith("invite ") || invited.has(n.key!)) out.push({ ...n, own: true });
      } else if (policy?.allowed) out.push(n);
      else if (!policy && !held.has(n.app)) {
        held.add(n.app);
        out.push({ app: n.app, title: "Wants to send you notifications", at: n.at, held: true });
      }
    }
    return out;
  }

  // Web push (workers/cloud/push.ts): each app's notifications grant, and the devices the person turned notifications on for.
  pushApps(): Record<string, PushPolicy> {
    return this.ctx.storage.kv.get<Record<string, PushPolicy>>("push-apps") ?? {};
  }
  /** Sets (or with null, forgets) each app's grant as the person decided it at `at`, over an earlier decision only (decidePush). */
  setPushApps(patch: Record<string, PushPolicy | null>, at: number, by?: By): Record<string, PushPolicy | null> {
    const held = { apps: this.pushApps(), decided: this.ctx.storage.kv.get<Record<string, number>>("push-decided") ?? {}, by: this.ctx.storage.kv.get<Record<string, By>>("push-decided-by") ?? {} };
    const { next, stands } = decidePush(held, patch, at, by);
    this.ctx.storage.kv.put("push-apps", next.apps);
    this.ctx.storage.kv.put("push-decided", next.decided);
    this.ctx.storage.kv.put("push-decided-by", next.by ?? {});
    this.ctx.waitUntil(this.tidy());
    return stands;
  }
  /** Drops when and where those were decided once that is past its use (decided.ts forget). */
  async tidy(): Promise<void> {
    const kv = this.ctx.storage.kv;
    if (!kv.get("push-decided")) return;
    const ledger = { at: kv.get<Record<string, number>>("push-decided") ?? {}, by: kv.get<Record<string, By>>("push-decided-by") ?? {} };
    const next = forget(ledger, Date.now());
    kv.put("push-decided", ledger.at);
    kv.put("push-decided-by", ledger.by);
    await wakeBy(this.ctx.storage, next);
  }
  alarm(): Promise<void> {
    return loggedAlarm("Inbox", () => this.tidy());
  }
  /** The devices the person turned notifications on for, newest first: ShellEntry lists them by id (GET /push/devices), never by endpoint. */
  devices(): PushDevice[] {
    return this.ctx.storage.kv.get<PushDevice[]>("push-devices") ?? [];
  }
  /** A device turned on, in place of its subscription before; past MAX_DEVICES the oldest goes. */
  addDevice(d: PushDevice) {
    this.ctx.storage.kv.put("push-devices", [d, ...this.devices().filter((x) => x.endpoint !== d.endpoint)].slice(0, MAX_DEVICES));
  }
  /** A device turned off or signed out of, or one its push service says is gone. */
  removeDevices(endpoints: string[]) {
    const all = this.devices();
    const rest = all.filter((x) => !endpoints.includes(x.endpoint));
    if (rest.length !== all.length) this.ctx.storage.kv.put("push-devices", rest);
  }
  async #push(n: Notice, name: string) {
    const devices = this.devices();
    if (!devices.length) return;
    let key;
    try {
      key = await vapidKey(this.env);
    } catch (e) {
      log("push-error", { app: n.app, code: vapidErrorCode(e) });
      return;
    }
    if (!key) return;
    const payload = pushPayload(n, name);
    const contact = shellOrigins(this.env)[0]!;
    const sent = await Promise.allSettled(devices.map((d) => sendPush(d, payload, key, contact)));
    const statuses = sent.map((r) => (r.status === "fulfilled" ? r.value.status : 0));
    const now = Date.now();
    const gone = devices.filter((d, i) => pushGone(statuses[i]!, d, now)).map((d) => d.endpoint);
    if (gone.length) this.removeDevices(gone);
    const failed = statuses.filter((s) => s < 200 || (s >= 300 && s !== 404 && s !== 410));
    log("push", { app: n.app, devices: devices.length, sent: statuses.filter((s) => s >= 200 && s < 300).length, gone: gone.length, ...(failed.length ? { failed } : {}) });
  }
  /** The apps the user has LiveWorkers of here (ShellEntry GET /actors reads them): noted when they list or make one. */
  noteApp(did: string) {
    const apps = this.apps();
    if (!apps.includes(did)) this.ctx.storage.kv.put("apps", [...apps, did].slice(-LIMITS.appsPerUser));
  }
  apps(): string[] {
    return this.ctx.storage.kv.get<string[]>("apps") ?? [];
  }
  /** The person's name and avatar as accounts last gave them (ShellEntry, on each app token). No email: only the Directory keeps one (handles.ts). */
  setProfile(p: Profile) {
    const prev = this.ctx.storage.kv.get<Profile>("profile");
    if (prev?.name !== p.name || prev?.image !== p.image) this.ctx.storage.kv.put("profile", p);
  }
  profile(): Profile | null {
    const p = this.ctx.storage.kv.get<Profile>("profile");
    if (!p) return null;
    const { image, ...rest } = p;
    return { ...rest, ...(cleanImage(image) ? { image: cleanImage(image) } : {}) };
  }
}

// --- Drive: one person's file tree here (drive.ts). The AppStores stay the truth for which files exist. And their Home
// (home-layout.ts), with a socket for each of their browsers that hears when it changed.

const HOME = "home";

export class Drive extends DurableObject<Env> {
  #tree = new Tree(this.ctx.storage.sql);
  #home = new HomeRecords(this.ctx.storage.sql);
  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.#tree = new Tree(this.ctx.storage.sql);
    this.#home = new HomeRecords(this.ctx.storage.sql);
    for (const ws of this.ctx.getWebSockets(HOME)) ws.close(1000, "deleted");
  }
  home(device: string, since: number, writes: HomeWrite[], expect: number | undefined, marks: boolean): HomeAnswer {
    const was = this.#home.rev();
    const answer = this.#home.sync(device, since, writes, expect, marks);
    if (answer.rev !== was) this.#send({ t: "home", rev: answer.rev });
    return answer;
  }
  /** Shows `text`, Alto's own words, in each page of Alto they have open. */
  say(text: string): void {
    this.#send({ t: "say", text });
  }
  #send(what: object) {
    for (const ws of this.ctx.getWebSockets(HOME)) {
      try {
        ws.send(JSON.stringify(what));
      } catch {
        // Closing: it reads when it is back.
      }
    }
  }
  /** GET /home/watch (shell-entry.ts, for the person alone): the socket only listens; a ping is answered without waking this. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Connect with a WebSocket.", { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [HOME]);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }
  webSocketMessage() {}
  webSocketClose() {}
  webSocketError() {}
  list() {
    return this.#tree.list();
  }
  /** A file they just made: named after its app (or what its maker asked for), the first free name at the top, or an unsaved draft. */
  add(app: string, id: string, base: string, folder: string = ROOT, opts?: { draft?: boolean }): DriveFile {
    return this.#tree.add(app, id, base, Date.now(), folder, opts);
  }
  /** Files' names and paths (folders' names, then the file's), for someone they're shared with. */
  names(ids: { app: string; id: string }[]): ((DriveFile & { path?: string[] }) | null)[] {
    return ids.map((f) => {
      const d = this.#tree.get(f.app, f.id);
      const path = this.#tree.pathOf(f.app, f.id);
      return d ? { ...d, ...(path ? { path } : {}) } : null;
    });
  }
  /** The file a URL path reaches and the path inside it (drive.ts locate): a resource an agent names (workers/cloud/oauth.ts). */
  locate(segments: string[]) {
    return this.#tree.locate(segments) ?? null;
  }
  trash(app: string, id: string) {
    this.#tree.trash(app, id, Date.now());
  }
  restore(app: string, id: string) {
    return this.#tree.restore(app, id) ?? null;
  }
  /** When a file was made (ms), or null when it isn't here. */
  made(app: string, id: string): number | null {
    return this.#tree.made(app, id);
  }
  forget(app: string, id: string) {
    this.#tree.forget(app, id);
  }
  /** One change a person (or their app) asked for; a DriveError comes back as { error } so it crosses RPC whole. */
  change(op: DriveOp): { file?: DriveFile; folder?: Folder; error?: { code: string; message: string; status: number } } {
    try {
      const t = this.#tree;
      switch (op.op) {
        case "rename":
          return { file: t.rename(op.app, op.id, op.name, { auto: op.auto === true, from: op.from }) };
        case "move":
          return { file: t.move(op.app, op.id, op.folder, op.from) };
        case "save":
          return { file: t.save(op.app, op.id, op.name, op.folder) };
        case "mkdir":
          return { folder: t.mkdir(op.name, op.parent, Date.now(), { color: op.color, icon: op.icon }) };
        case "folder":
          return { folder: t.updateFolder(op.id, { name: op.name, parent: op.parent, color: op.color, icon: op.icon }) };
        case "rmdir":
          t.rmdir(op.id);
          return {};
      }
    } catch (e) {
      if (e instanceof DriveError) return { error: { code: e.code, message: e.message, status: e.status } };
      throw e;
    }
  }
}

export type DriveOp =
  | { op: "rename"; app: string; id: string; name: unknown; auto?: boolean; from?: string }
  | { op: "move"; app: string; id: string; folder: string; from?: string }
  | { op: "save"; app: string; id: string; name: unknown; folder: string }
  | { op: "mkdir"; name: unknown; parent: string; color?: unknown; icon?: unknown }
  | { op: "folder"; id: string; name?: unknown; parent?: string; color?: unknown; icon?: unknown }
  | { op: "rmdir"; id: string };

// --- Directory: handles (handles.ts). One for the host ("all").

export class Directory extends DurableObject<Env> {
  #dir = new HandleDirectory(this.ctx.storage.sql, this.env.ALTO_TEAM_NAMES, aiKeysSecret(this.env));
  #discord = new DiscordLinks(this.ctx.storage.sql);
  #stored = new AllStorage(this.ctx.storage.sql, this.ctx.storage.kv);
  // Accounts being deleted (closing.ts), for the operator (operator.ts) and ShellEntry's check.
  #closings = new Closings(this.ctx.storage.sql);
  closings(): Closing[] {
    return this.#closings.all();
  }
  closingOf(user: string): Closing | null {
    return this.#closings.of(user);
  }
  closingAsk(user: string, by: string, pass: Record<string, string>): Closing {
    return this.#closings.ask(user, by, pass, Date.now());
  }
  closingCancel(user: string): boolean {
    return this.#closings.cancel(user, Date.now());
  }
  closingLock(user: string, by: string): Closing | null {
    return this.#closings.lock(user, by, Date.now());
  }
  closingEnding(user: string, place: string, why?: string): void {
    this.#closings.ending(user, place, why);
  }
  closingEndingOf(user: string, place: string): string | null | undefined {
    return this.#closings.endingOf(user, place);
  }
  closingTold(user: string): boolean {
    return this.#closings.told(user);
  }
  closingFinish(user: string, by: string, skipped: string[]): void {
    this.#closings.finish(user, by, skipped, Date.now());
  }
  closingReopen(user: string, by: string): boolean {
    return this.#closings.reopen(user, by);
  }
  lockedOut(): string[] {
    return this.#closings.locked();
  }
  /** What is kept of who someone is, for an operator to tell them from another (operator.ts). */
  about(user: string, apps: string[]): About {
    return this.#dir.about(user, apps);
  }
  /** Forgets an account being deleted: its handles (handles.ts forget), email, orgs and Discord link. */
  forgetPerson(user: string, apps: string[]): void {
    this.#dir.forget(user, apps);
    this.#discord.forget(user);
    this.#stored.forget(user);
  }
  // How much each person keeps here (person-storage.ts), as their Workspace last told it.
  storageNote(user: string, files: number, builds: number): void {
    if (!this.#closings.shut(user)) this.#stored.note(user, files, builds, this.memberNow(user, "") === true);
  }
  storageUncounted(limit: number): string[] {
    return this.#stored.uncounted(limit);
  }
  storageHour() {
    return this.#stored.hour(Date.now());
  }
  userByEmail(email: string): string | null {
    return this.#dir.userByEmail(email);
  }
  // The Discord gate's links and flows (discord.ts).
  discordLinkOf(user: string) {
    return this.#discord.linkOf(user);
  }
  discordLink(user: string, discord: string, member = true): boolean | "used" {
    return this.#discord.link(user, discord, member, Date.now());
  }
  discordNoteCheck(user: string, discord: string, member: boolean, at = Date.now()): void {
    this.#discord.noteCheck(user, discord, member, at);
  }
  discordBegin(user: string, back: string) {
    return this.#discord.begin(user, back, Date.now());
  }
  /** The hourly cleanup's: forgets what ran out (discord.ts). */
  discordSweep(): void {
    this.#discord.sweep(Date.now());
  }
  discordTake(state: string) {
    return this.#discord.take(state, Date.now());
  }
  claim(user: string, suggested: string | undefined): string {
    return this.#dir.claim(user, suggested, Date.now());
  }
  handleOf(user: string): string | null {
    return this.#dir.handleOf(user);
  }
  /** Who has `handle`; with `past`, who had it too: an old handle is never anyone else's, so its files' addresses go on. */
  userOf(handle: string, past = false): string | null {
    return past ? (this.#dir.holder(handle)?.user ?? null) : this.#dir.userOf(handle);
  }
  holder(handle: string): Holder | null {
    return this.#dir.holder(handle);
  }
  mayPublish(user: string, handle: string): boolean {
    return this.#dir.mayPublish(user, handle);
  }
  confirm(user: string, handle: string): void {
    this.#dir.confirm(user, handle, Date.now());
  }
  noteMembership(user: string, m: Membership): void {
    // Being deleted, or deleted: a device or an agent of theirs that asks brings nothing back.
    if (this.#closings.shut(user)) return;
    this.#dir.noteMembership(user, m, Date.now());
  }
  standing(user: string, extraMembers: string | null): Standing | undefined {
    // Being deleted, or deleted (closing.ts): what they let in ends as for an account that accounts closed.
    return this.#closings.shut(user) ? "closed" : this.#dir.standing(user, extraMembers);
  }

  memberNow(user: string, extraMembers: string): boolean | undefined {
    return this.#dir.memberNow(user, extraMembers);
  }
  membershipAt(user: string): number | null {
    return this.#dir.membershipAt(user);
  }
  sameOrg(a: string, b: string): boolean {
    return this.#dir.sameOrg(a, b);
  }
  /** The next people for the cleanup of ended sessions (sweepSessions), by id; none once it went over everyone. */
  sweep(limit: number): string[] | null {
    const at = this.ctx.storage.kv.get<string | null>("sessions-swept");
    return at === null ? null : this.#dir.people(at ?? "", limit);
  }
  /** It is done up to this person, or, with null, over everyone. */
  swept(last: string | null): void {
    this.ctx.storage.kv.put("sessions-swept", last);
  }
  /** The handles of those of `users` who have one: the Share sheet shows each person's. */
  handlesOf(users: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const u of users.slice(0, 500)) {
      const h = this.#dir.handleOf(u);
      if (h) out[u] = h;
    }
    return out;
  }
  set(user: string, handle: unknown): { handle?: string; error?: { code: string; message: string; status: number } } {
    try {
      return { handle: this.#dir.set(user, handle, Date.now()) };
    } catch (e) {
      if (e instanceof HandleError) return { error: { code: e.code, message: e.message, status: e.status } };
      throw e;
    }
  }
}

// --- Workspace: one person's own bookkeeping

/** The files with an agent of theirs a person's Workspace keeps pointers to, for the Accounts page. */
const FILE_AGENTS = 200;
/** The agent sessions a person's Workspace lists. */
const AGENT_SESSIONS = 100;
/** The Agentbase hosts a person's Workspace lists. */
const AGENTBASE_HOSTS = 50;

/** A count of everything a person keeps, under way: the apps left, and how many of the first one's files are done. */
interface StorageCount {
  user: string;
  started: number;
  apps?: string[];
  from?: number;
  missed?: number;
}
/** The files one round of it asks. */
const COUNTED_AT_ONCE = 200;

/** One person's own bookkeeping: how much they keep, their webhook relays' count, and pointers to the files they let an agent into. */
export class Workspace extends DurableObject<Env> {
  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  /** The webhook relays this person made, by id. */
  relays(): string[] {
    return [...this.ctx.storage.kv.list<number>({ prefix: "relay:" })].map(([k]) => k.slice("relay:".length));
  }
  /**
   * The webhook relays this person made (relay.ts), by id: false, and none noted, when they have RELAY_LIMITS.perAccount
   * already. A relay that expires or is removed drops itself (relayGone).
   */
  async relayMade(id: string): Promise<boolean> {
    const kv = this.ctx.storage.kv;
    const counted = () => [...kv.list<number>({ prefix: "relay:" })].map(([k, at]) => ({ id: k.slice("relay:".length), at }));
    if (counted().length >= RELAY_LIMITS.perAccount) {
      // Full: only live relays count. One whose relayGone never came (its cleanup failed) gives its place back here. A
      // place taken in the last minute is a relay still being made (relayRoute takes it before create()): it stays.
      for (const { id: old, at } of counted()) {
        if (Date.now() - at < 60_000) continue;
        const live = await (this.ctx.exports.HookRelay.getByName(old) as unknown as { live(): Promise<boolean> }).live().catch(() => true);
        if (!live) kv.delete(`relay:${old}`);
      }
      if (counted().length >= RELAY_LIMITS.perAccount) return false;
    }
    kv.put(`relay:${id}`, Date.now());
    return true;
  }
  /** One of this person's files ran `n` schedules: when they may go on, once all its files ran LIMITS.schedulesPerPersonHour this hour. */
  schedulesRan(n: number): number | null {
    const kv = this.ctx.storage.kv;
    const hour = Math.floor(Date.now() / 3600_000);
    const ran = kv.get<{ hour: number; n: number }>("schedules-ran");
    const now = (ran?.hour === hour ? ran.n : 0) + n;
    kv.put("schedules-ran", { hour, n: now });
    return now > LIMITS.schedulesPerPersonHour ? (hour + 1) * 3600_000 : null;
  }

  relayGone(id: string): void {
    this.ctx.storage.kv.delete(`relay:${id}`);
  }

  // --- How much they keep here (person-storage.ts). `user`: whose Workspace this is.

  #stored = new PersonStorage(this.ctx.storage.kv);
  /** Whether they are on the team, which has no limit: asked again after a minute. */
  #team?: { is: boolean; at: number };
  async #limit(user: string): Promise<number | null> {
    if (!this.#team || Date.now() - this.#team.at > 60_000) this.#team = { is: (await this.ctx.exports.Directory.getByName("all").memberNow(user, "")) === true, at: Date.now() };
    return this.#team.is ? null : STORAGE.bytes;
  }
  async storage(user: string, kind: StorageKind): Promise<StorageUse> {
    const limit = await this.#limit(user);
    return { used: this.#stored.total(kind), limit };
  }
  /**
   * `key` (a file, or a store's builds of theirs) holds `bytes` now. With `ask` it would once they are added: `ok` false,
   * and nothing noted, when they don't fit. Either way what they use, for the file to know whether more fits.
   */
  async storageSet(user: string, kind: StorageKind, key: string, bytes: number, ask = false): Promise<StorageUse & { ok: boolean }> {
    const limit = await this.#limit(user);
    // Nothing awaits from here to the write: another file's ask sees this one's.
    const now = Date.now();
    const s = this.#stored;
    const had = s.has(kind, key);
    if (ask && limit !== null && bytes > had && s.total(kind) - had + bytes > limit) {
      log("storage-full", { kind });
      if (kind === "files") this.#storageNotice(user, key, s.total(kind), limit, true);
      // Before anyone is told that twice: rows of files that are gone, if there are any.
      void this.countStorage(user, 86_400_000);
      return { ok: false, used: s.total(kind), limit };
    }
    // Until everything they had is counted, a file that tells its size for the first time may be an old one.
    s.set(kind, key, bytes, now, this.ctx.storage.kv.get("storage-counted") === undefined && !had && !ask);
    const grew = s.grewPast(limit === null ? STORAGE.teamDayBytes : STORAGE.dayBytes, now);
    if (grew !== undefined) console.error(JSON.stringify({ src: "alto-cloud", event: "storage-person-error", message: `${limit === null ? "Someone on the team" : "One person"} added unusually much to their storage today (${user}: ${amount(grew)} today, ${amount(s.total("files"))} of files and ${amount(s.total("builds"))} of builds now)` }));
    if (kind === "files") this.#storageNotice(user, key, s.total(kind), limit);
    this.#tellAll(user);
    void this.countStorage(user, RECOUNT_MS);
    return { ok: true, used: s.total(kind), limit };
  }
  /** Their notice that it fills up (storage-warning.ts): one when it does, one when it is full or something was `refused`, none once there is room again. */
  #storageNotice(user: string, key: string, used: number, limit: number | null, refused = false) {
    const kv = this.ctx.storage.kv;
    const said = kv.get<"filling" | "full">("storage-said");
    const next = limit === null ? "clear" : storageWarning(used, limit, said !== undefined);
    const inbox = this.ctx.exports.Inbox.getByName(user);
    if (next === "clear") {
      if (!said) return;
      kv.delete("storage-said");
      this.ctx.waitUntil(inbox.remove(allStorageKey).catch(() => {}));
      return;
    }
    // A single thing too big for what is left says so where it was refused: this is for a storage that is filling.
    const say = limit !== null && used / limit >= 0.8 && (refused || used >= limit) ? "full" : next === "warn" ? "filling" : undefined;
    if (!say || said === "full" || say === said) return;
    kv.put("storage-said", say);
    this.ctx.waitUntil(inbox.add(allStorageNotice(key.split("\n")[0]!, used, limit!, say === "full", Date.now())).catch(() => {}));
  }
  #toldAll?: { all: number; at: number };
  /** The Directory's row of it: at once for a change of 10 MB, else with the first change after 10 minutes. */
  #tellAll(user: string, now = false) {
    const [files, builds] = [this.#stored.total("files"), this.#stored.total("builds")];
    const was = this.#toldAll;
    if (!now && was && Math.abs(files + builds - was.all) < 10 * 1024 ** 2 && Date.now() - was.at < 600_000) return;
    this.#toldAll = { all: files + builds, at: Date.now() };
    this.ctx.waitUntil(this.ctx.exports.Directory.getByName("all").storageNote(user, files, builds).catch(() => (this.#toldAll = was)));
  }
  /** Counts everything they have (alarm), unless that was done within `every`, or is under way. */
  async countStorage(user: string, every = 0): Promise<void> {
    const kv = this.ctx.storage.kv;
    if (kv.get("storage-count") || Date.now() - (kv.get<number>("storage-counted") ?? 0) < every) return;
    kv.put("storage-count", { user, started: Date.now() } satisfies StorageCount);
    await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
  alarm(): Promise<void> {
    return loggedAlarm("Workspace", () => this.#count());
  }
  /** One round: COUNTED_AT_ONCE files of one app, each asked what it holds. An app or a file that doesn't answer keeps the rows it has. */
  async #count(): Promise<void> {
    const kv = this.ctx.storage.kv;
    const c = kv.get<StorageCount>("storage-count");
    if (!c) return;
    const x = this.ctx.exports;
    if (!c.apps) {
      const [noted, drive]: [string[], { files: { app: string }[] }] = await Promise.all([x.Inbox.getByName(c.user).apps(), x.Drive.getByName(c.user).list()]);
      c.apps = [...new Set(await Promise.all([...noted, ...drive.files.map((f) => f.app), ...this.#stored.apps()].filter((app) => app.startsWith("did:")).map((app) => storageDid(x, app))))];
    }
    const app = c.apps[0] as StorageDid | undefined;
    if (app) {
      const about: StoreAbout | undefined = await appStore(x, app).about(c.user).catch(() => undefined);
      const from = c.from ?? 0;
      const owned = about?.owned ?? [];
      for (let i = from; i < Math.min(owned.length, from + COUNTED_AT_ONCE); i += 20) {
        await Promise.all(owned.slice(i, i + 20).map((f) => appRunner(x, app, f).platformStored(c.user).catch(() => void (c.missed = (c.missed ?? 0) + 1))));
      }
      if (from + COUNTED_AT_ONCE < owned.length) c.from = from + COUNTED_AT_ONCE;
      else {
        if (about) this.#stored.keepOnly(app, new Set(owned.map((f) => fileKey({ app, ...f }))), c.started, Date.now());
        c.apps.shift();
        delete c.from;
      }
    }
    // Wiped meanwhile: the account is being deleted (operator.ts).
    if (!kv.get("storage-count")) return;
    if (c.apps.length) {
      kv.put("storage-count", c);
      await this.ctx.storage.setAlarm(Date.now());
      return;
    }
    this.#stored.sum();
    kv.put("storage-counted", Date.now());
    kv.delete("storage-count");
    if (c.missed) log("storage-count-missed", { files: c.missed });
    this.#tellAll(c.user, true);
  }

  /**
   * The files this person let an agent into (the consent page's or the device page's Allow, ShellEntry decide): which
   * file and which grant, so the Accounts page can list their agents there and end them. Only a pointer: each file
   * keeps its grant and answers for it (AppRunner platformAgentOf). At most FILE_AGENTS, the oldest go.
   */
  noteFileAgent(n: { app: string; lw: string; grant: string }) {
    const kv = this.ctx.storage.kv;
    kv.put(`fileagent:${n.app}\n${n.lw}\n${n.grant}`, { ...n, at: Date.now() });
    const all = [...kv.list<{ at: number }>({ prefix: "fileagent:" })].sort((a, b) => a[1].at - b[1].at);
    for (const [k] of all.slice(0, Math.max(0, all.length - FILE_AGENTS))) kv.delete(k);
  }
  fileAgents(): { app: string; lw: string; grant: string }[] {
    return [...this.ctx.storage.kv.list<{ app: string; lw: string; grant: string }>({ prefix: "fileagent:" })].map(([, n]) => ({ app: n.app, lw: n.lw, grant: n.grant }));
  }
  forgetFileAgent(n: { app: string; lw: string; grant: string }) {
    this.ctx.storage.kv.delete(`fileagent:${n.app}\n${n.lw}\n${n.grant}`);
  }

  /**
   * This person's agent sessions (agent-session.ts), by id: false, and none noted, at AGENT_SESSIONS. None makes room by
   * itself: a session not listed here would go on, its agents connected, where the person can't see or end it.
   */
  noteSession(id: string): boolean {
    const kv = this.ctx.storage.kv;
    if ([...kv.list<number>({ prefix: "session:" })].length >= AGENT_SESSIONS) return false;
    kv.put(`session:${id}`, Date.now());
    return true;
  }
  sessions(): string[] {
    return [...this.ctx.storage.kv.list<number>({ prefix: "session:" })].sort((a, b) => b[1] - a[1]).map(([k]) => k.slice("session:".length));
  }
  /** The same, each with what is kept of it for when it can't be read (agentbase.ts keepSession). */
  notedSessions(): { id: string; kept?: KeptSession }[] {
    return this.sessions().map((id) => {
      const kept = this.ctx.storage.kv.get<KeptSession>(`kept:${id}`);
      return { id, ...(kept ? { kept } : {}) };
    });
  }
  /** Only while it is among them: one that ended meanwhile leaves nothing here. */
  keepSession(v: KeptSession): void {
    if (this.ctx.storage.kv.get(`session:${v.id}`) !== undefined) this.ctx.storage.kv.put(`kept:${v.id}`, v);
  }
  /** One of them ended: it is in Trash (AgentSession), and no longer counts. */
  trashSession(s: { id: string; name: string; deleted: number; why?: EndedWhy }): void {
    const kv = this.ctx.storage.kv;
    const at = kv.get<number>(`session:${s.id}`) ?? kv.get<{ at: number }>(`trashed:${s.id}`)?.at ?? Date.now();
    kv.put(`trashed:${s.id}`, { name: s.name, deleted: s.deleted, ...(s.why ? { why: s.why } : {}), at });
    kv.delete(`session:${s.id}`);
    kv.delete(`kept:${s.id}`);
  }
  /** Back from Trash, in its old place among them: false, and it stays there, at AGENT_SESSIONS. */
  restoreSession(id: string): boolean {
    const kv = this.ctx.storage.kv;
    if (kv.get(`session:${id}`) !== undefined) return true;
    if (this.sessions().length >= AGENT_SESSIONS) return false;
    kv.put(`session:${id}`, kv.get<{ at: number }>(`trashed:${id}`)?.at ?? Date.now());
    kv.delete(`trashed:${id}`);
    return true;
  }
  /** This person's agent sessions in Trash, the last to go there first. */
  trashedSessions(): { id: string; name: string; deleted: number; why?: EndedWhy }[] {
    return [...this.ctx.storage.kv.list<{ name: string; deleted: number; why?: EndedWhy }>({ prefix: "trashed:" })].map(([k, s]) => ({ id: k.slice("trashed:".length), name: s.name, deleted: s.deleted, ...(s.why ? { why: s.why } : {}) })).sort((a, b) => b.deleted - a.deleted);
  }
  /** It was deleted for good. */
  forgetSession(id: string) {
    this.ctx.storage.kv.delete(`session:${id}`);
    this.ctx.storage.kv.delete(`kept:${id}`);
    this.ctx.storage.kv.delete(`trashed:${id}`);
  }

  /** This person's Agentbase hosts (agentbase.ts), by id: false, and none noted, at AGENTBASE_HOSTS, as noteSession. */
  noteAgentbaseHost(id: string): boolean {
    const kv = this.ctx.storage.kv;
    if ([...kv.list<number>({ prefix: "abhost:" })].length >= AGENTBASE_HOSTS) return false;
    kv.put(`abhost:${id}`, Date.now());
    return true;
  }
  agentbaseHosts(): string[] {
    return [...this.ctx.storage.kv.list<number>({ prefix: "abhost:" })].sort((a, b) => a[1] - b[1]).map(([k]) => k.slice("abhost:".length));
  }
  forgetAgentbaseHost(id: string) {
    this.ctx.storage.kv.delete(`abhost:${id}`);
  }

  /**
   * Which app holds each of this person's OS roles (none: the built-in one; roles.ts). A holder Alto doesn't list,
   * picked while it had a developer mode, reads as none; its row and the old "roles-dev" flag stay as they are.
   */
  roles(): RolesState {
    return { holders: listedHolders(this.ctx.storage.kv.get("roles")) };
  }
  /** Gives `role` to `app`, or with null back to the built-in one. The checks are pickHolder's (roles.ts). */
  setRole(role: RoleName, app: string | null): RolesState {
    const holders = this.roles().holders;
    if (app) holders[role] = app;
    else delete holders[role];
    this.ctx.storage.kv.put("roles", holders);
    return this.roles();
  }
}

/** What Alto shows of a person besides their id: a display name and an avatar URL. Never an email. */
export interface Profile {
  name?: string;
  image?: string;
}

// --- AI: each user's own key and per-app spend limits (ai-account.ts)

const REFUSALS: Record<string, (limit?: number | null) => Refusal> = {
  ask: () => ({ status: 403, type: "invalid_request_error", code: "ask", message: "The user hasn't allowed AI for this app yet. Alto is asking them." }),
  denied: () => ({ status: 403, type: "invalid_request_error", code: "denied", message: "AI is turned off for this app. The user can turn it on in Alto Settings." }),
  "no-key": () => ({ status: 403, type: "invalid_request_error", code: "no-key", message: NO_KEY_MESSAGE }),
  "over-limit": (limit) => ({ status: 429, type: "rate_limit_exceeded", code: "over-limit", message: overLimitMessage(limit ?? null) }),
};

/**
 * The person's AI grant for `app` alone, for a call their AI gateway app serves (roles.ts aiByRole): its refusal, if any.
 * The grant, like the limit and the spend below, is the app's under the DID its data is kept by (did-alias.ts).
 */
export function aiGrant(exports: any, user: string, app: string): () => Promise<Refusal | undefined> {
  return async () => {
    const r: { refused: string } | { ok: true } = await exports.AiAccount.getByName(user).grant(await storageDid(exports, app));
    return "refused" in r ? REFUSALS[r.refused]!() : undefined;
  };
}

/**
 * One user's call for one app: their policy and key, its hold while it runs, and its spend after. `waitUntil` is the
 * request's: a call the client walked away from ends after its response is gone, and is still charged.
 */
export function aiBudget(exports: any, user: string, app: string, waitUntil: (p: Promise<unknown>) => void): CallBudget {
  const account = exports.AiAccount.getByName(user);
  let hold = 0;
  return {
    async authorize(cost) {
      const r: { apiKey: string; maxOutputTokens: number; held: number } | { refused: string; limit?: number | null } = await account.begin(await storageDid(exports, app), cost);
      if (!("apiKey" in r)) return REFUSALS[r.refused](r.limit);
      hold = r.held;
      return { apiKey: r.apiKey, maxOutputTokens: r.maxOutputTokens, held: r.held };
    },
    async end(micros) {
      const ended: Promise<void> = account.end(await storageDid(exports, app), hold, micros);
      waitUntil(ended);
      await ended;
    },
  };
}

// --- What app code may reach

/**
 * globalOutbound for app code: https to the hosts its alto.network lists, or to any public host ("public").
 * An app server's (props.user, the signed-in caller) also reaches Alto's AI gateway: requests to
 * the Vercel AI Gateway host with Alto's key (workers/cloud/ai.ts), unless its build's alto.apis (props.apis) leaves
 * out "ai": a ceiling the shell keeps for the page too, refused here before any grant or role is read.
 */
export class Gateway extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const { allow, app, user, apis } = this.ctx.props as { allow: Network; app: string; user?: string; apis?: Api[] };
    const url = new URL(request.url);
    if (user && isAltoGatewayCall(request)) {
      if (!declares(apis, "ai")) {
        log("ai", { app, status: 403, refused: "not-declared" });
        return refusalResponse({ status: 403, type: "invalid_request_error", code: "not-declared", message: notDeclared("ai") });
      }
      // The person's AI gateway app, when one holds the role, with this server's app as the caller.
      const byRole = /^\/v\d+\/ai\/language-model$/.test(url.pathname) && request.method === "POST"
        ? await aiByRole(
            this.ctx.exports,
            user,
            app,
            { modelId: request.headers.get("ai-language-model-id"), streaming: request.headers.get("ai-language-model-streaming") === "true", body: request, signal: request.signal },
            aiGrant(this.ctx.exports, user, app),
          )
        : undefined;
      if (byRole) return byRole;
      const res = await gatewayResponse(request, aiBudget(this.ctx.exports, user, app, (p) => this.ctx.waitUntil(p)));
      log("ai", { app, status: res.status, model: request.headers.get("ai-language-model-id") });
      return res;
    }
    // The rules (workers/cloud/egress.ts): a listed host, or any for "public"; never the platform, a private name, or a
    // name that resolves to a private address. Backends reach Alto services only through env.alto (bindings).
    const verdict = await checkEgress(url, allow);
    if (!verdict.ok) {
      log("egress-blocked", { app, host: url.hostname, why: verdict.reason });
      return new Response(verdict.message, { status: verdict.status });
    }
    // Redirects come back to the app, whose next fetch passes here again, so each hop is checked. Only the checked URL,
    // the method, headers and body go out: never the request's cf options (resolveOverride, cache keys), which would
    // send it somewhere or keep it in a way the check never saw.
    const headers = withoutKeys(new Headers(request.headers), url);
    for (const name of [...headers.keys()]) if (name.startsWith("cf-")) headers.delete(name);
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
    return fetch(url, { method: request.method, headers, body, redirect: "manual" });
  }
}

/**
 * Collects app code's console output into Workers Logs, and an `app-invocation` line for each invocation that hit a
 * limit, threw or came near the CPU limit, and an `app-schedule` line for each schedule of 250 ms or more
 * (workers/cloud/invocation-log.ts).
 */
export class Tail extends WorkerEntrypoint<Env> {
  async tail(events: ({ logs?: { level: string; message: unknown }[]; exceptions?: { message: string }[] } & TracedInvocation)[]) {
    const { app } = this.ctx.props as { app: string };
    for (const e of events) {
      const route = routeOf(e.event);
      for (const l of e.logs ?? []) {
        // An app's console.error is an `app-error` line, with its words and route, which error reports read. Its text is
        // one string: Workers Logs takes a line's `level` and `message` fields as its own, and an array message read as none.
        if (l.level === "error") log("app-error", { app, message: logText(l.message), ...(route && { route }) });
        else log("app-log", { app, level: l.level, message: logText(l.message) });
      }
      // A stream that lost its connection (its client left, or the app's upstream dropped) is its own non-error line
      // (invocation-log.ts readerGone), carrying its CPU too; invocationLine decides whether it also gets an app-invocation line.
      if (readerGone(e)) log("app-stream-closed", { app, cpuMs: e.cpuTime, wallMs: e.wallTime, ...(route && { route }) });
      else for (const x of e.exceptions ?? []) log("app-exception", { app, message: x.message, ...(route && { route }) });
      const invocation = invocationLine(e, LIMITS.cpuMs);
      if (invocation) log("app-invocation", { app, ...invocation });
      const schedule = scheduleLine(e);
      if (schedule) log("app-schedule", { app, ...schedule });
    }
  }
}

/** env.alto's link back to its instance: props name the instance, so app code can't name another. */
export class InstanceApi extends WorkerEntrypoint<Env> {
  #runner() {
    return this.ctx.exports.AppRunner.getByName((this.ctx.props as { name: string }).name);
  }
  schedule(at: number, data: unknown, options?: unknown) {
    return this.#runner().platformSchedule(at, data, options);
  }
  cancelSchedule(id: string) {
    return this.#runner().platformCancel(id);
  }
  notify(message: unknown) {
    return this.#runner().platformNotify(message);
  }
  removeNotification(message: unknown) {
    return this.#runner().platformRemoveNotification(message);
  }
  changed(writes: number) {
    return this.#runner().platformChanged(writes);
  }
  refused(what: unknown, caller: unknown, scheduled?: unknown, attachment?: unknown, before?: unknown) {
    return this.#runner().platformRefused(what, caller, scheduled === true, attachment === true, before);
  }
  members() {
    return this.#runner().platformMembers();
  }
  profiles() {
    return this.#runner().platformProfiles();
  }
  people() {
    return this.#runner().platformPeople();
  }
  webhookUrl() {
    return this.#runner().platformWebhookUrl();
  }
  sealKey() {
    return this.#runner().platformSealKey();
  }
  oauthClient(name: unknown) {
    return this.#runner().platformOauthClient(name);
  }
  connections(ticket: unknown, op: unknown, input: unknown) {
    return this.#runner().platformConnections(ticket, op, input);
  }
  hostCall(name: unknown, payload: unknown, ticket: unknown) {
    return this.#runner().platformHostCall(name, payload, ticket);
  }
  fileFetch(ticket: unknown, file: unknown, path: unknown, init: unknown) {
    return this.#runner().platformFileFetch(ticket, file, path, init);
  }
  signUrl(path: unknown, options: unknown) {
    return this.#runner().platformSignUrl(path, options);
  }
  blobPut(key: unknown, bytes: unknown, options: unknown) {
    return this.#runner().platformBlobPut(key, bytes, options);
  }
  blobHead(key: unknown) {
    return this.#runner().platformBlobHead(key);
  }
  blobPart(key: unknown, n: unknown) {
    return this.#runner().platformBlobPart(key, n);
  }
  blobDelete(key: unknown) {
    return this.#runner().platformBlobDelete(key);
  }
  blobList(options: unknown) {
    return this.#runner().platformBlobList(options);
  }
}

/**
 * A facet's own ask whether it may run, and to be attached (runtime.ts #whenAttached), in its Worker Loader env
 * (FACET_ATTACHER): a WebSocket event reaches the facet without its supervisor. props name the instance. That is all
 * it does: the supervisor checks the facet itself
 * (AppRunner platformAttach), so app code that reaches it through cloudflare:workers' env gets nothing more.
 */
export class FacetAttach extends WorkerEntrypoint<Env> {
  attach() {
    return this.ctx.exports.AppRunner.getByName((this.ctx.props as { name: string }).name).platformAttach();
  }
}

// --- AppRunner: the supervisor of one instance

/** What AppEntry tells the supervisor about a request it verified. */
export interface Call {
  app: string;
  user: string;
  /** Its call may also be "_create": AppEntry's, never a client path. */
  target: InstanceTarget;
  client: { version?: string; build?: number; hash?: string };
  /** The caller's name and avatar, from their app token. */
  profile?: Profile;
  /** "cli": the token was minted for a CLI (no bundle of its own; the running build serves it). */
  via?: "cli";
  /**
   * The shell's own call (SHELL_CALL_HEADER, workers/dashboard/src/lib/backend.ts actorCall), never an app frame's,
   * which the shell strips of x-alto-* headers: only these change who a file is shared with or join a link.
   */
  shell?: true;
  /** The app's own call from its origin, with its DBAT token (AppEntry): it never passed through a shell. `exp`: when that token runs out (epoch seconds). */
  direct?: { exp: number };
  /** The browser whose shell made or carried the call (DEVICE_HEADER). */
  device?: string;
  /** A request from the open web: no user, no token (AppEntry #atAddress). */
  open?: true;
  /**
   * The highest role the call runs with (ROLE_CAP_HEADER): a file another app shows (alto.embedFile) is a viewer's,
   * whatever the person's role; another file's call (from) runs at most at the role of the request it serves. Only
   * lowers: the app, _info and the shell all see the capped role.
   */
  cap?: Role;
  /**
   * A GET or HEAD at a signed URL (AppEntry #atAddress): no user, no token; the
   * signature the LiveWorker asked for lets it in. `exp` is its expiry (epoch seconds), when an event stream ends;
   * `grant`, the open-web grant it was signed under (its `at`), which must still be the file's.
   */
  signed?: { exp: number; grant: number };
  /**
   * An agent's file token at the file's address (AppEntry #atAddress): the grant it came from, and its
   * aud. `gitPush`: git's push at the repository (POST …/<name>.git/git-receive-pack), whose body may be as large as
   * the build declares for git.
   */
  agent?: { grant: string; client: string; role: Role; resource: string; exp: number; gitPush?: true };
  /**
   * The host's own call to the person's holder of an OS role (roles.ts toHolder), for `app`, the caller the host vouches for: the home file sees it as
   * env.alto.caller().serving. Never from a client.
   */
  serving?: { role: RoleName; app: string };
  /**
   * An agent session's relay to the file's MCP server (agent-session.ts): the person's own call to /mcp alone, capped at
   * the role the file was opened with; `grant`, `client` and `name`, the session's agent that made it (none: the session
   * itself, listing what the file offers). Never from a client.
   */
  session?: { id: string; role: Role; grant?: string; client?: string; name?: string };
  /**
   * The shell's reading of the files this one lists as belonging with it (agent-sessions.ts filesBeside), before its
   * person opens it in an agent session: to /mcp alone, as an agent's call is, so the app's code reaches no other file,
   * connection or service through it. The file isn't told of any session. Never from a client.
   */
  beside?: true;
  /**
   * Another file of the same app calling this one's fetch() as the person whose request it serves (app-runner.ts
   * fromRefused): `file`, the calling file's LiveWorker id; `chain`, the files the request passed through before it,
   * first first; `depth`, how many such calls deep this one is (1 for a call made while serving the person's own
   * request). Only the cloud's runners make one, never a client. The file sees env.alto.caller().via "file" and .from.
   */
  from?: { file: string; chain: string[]; depth: number };
}

/**
 * Whether `call` is an agent's: its grant on the file (agent), or an agent session's relay (session), whether one of
 * the session's agents made it or the session itself did, listing what the file offers for them.
 */
export function isAgentCall(call: Pick<Call, "agent" | "session" | "beside">): boolean {
  return !!call.agent || !!call.session || !!call.beside;
}

// --- AppEntry: requests an app made through its backend handle (through the dashboard worker)

export function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * A request's headers as app code may see them: no cookie, nothing the platform sets (x-alto-*), nothing Cloudflare adds
 * about who is calling, such as their address, and no Authorization unless `authorization` (the open web's own: a caller's credential for the app, not Alto's).
 */
export function appHeaders(from: Headers, keep: { authorization?: boolean } = {}): Headers {
  const headers = new Headers();
  for (const [k, v] of from) {
    const name = k.toLowerCase();
    if (name === "cookie" || isPlatformHeader(name) || isProxyHeader(name) || (name === "authorization" && !keep.authorization)) continue;
    headers.set(k, v);
  }
  return headers;
}

/**
 * An app's answer without the platform's headers (x-alto-*). Its cookies go in AppEntry's withoutCookies (cookies.ts),
 * on every answer there.
 */
export function withoutPlatformHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const k of [...out.headers.keys()]) if (isPlatformHeader(k)) out.headers.delete(k);
  return out;
}

// The person's connections. Bound under the name it began with: renaming a Durable Object class is a migration of
// every person's account (wrangler's renamed_classes), which is Simon's to run.
export { ConnectionsAccount as GithubAccount };
export { AppRunner } from "./app-runner";
export { LiveFile, FileQuota, AiAccount, HookRelay, SignInRenewals, OAuthClients, MintStore };
export { DbatStore } from "./dbat";
export { AgentSession } from "./agent-session";
export { AgentbaseHost, AgentTrace } from "./agentbase";
export { DidMoves } from "./did-moves";
export { RecoveryLog } from "./recovery-log";
export { RestoreEntry } from "./restore";

/**
 * `search` without the parameters `names` holds (by name as URLSearchParams reads it), the rest byte for byte and in
 * order: an app that reads its raw query or checks a signature over it gets what its page sent.
 */
export function withoutParams(search: string, names: Set<string>): string {
  if (!search || search === "?") return search;
  const kept = search
    .slice(1)
    .split("&")
    .filter((pair) => {
      const raw = pair.split("=", 1)[0]!.replace(/\+/g, " ");
      let name: string;
      try {
        name = decodeURIComponent(raw);
      } catch {
        name = raw;
      }
      return !names.has(name);
    });
  return kept.length ? `?${kept.join("&")}` : "";
}

/** People whose ended sessions one run of sweepSessions looks for. */
const SWEEP_PEOPLE = 25;
/**
 * Once over everyone, SWEEP_PEOPLE an hour: the agent sessions that ended before ending moved them to Trash (Dec 24,
 * 2026) go there, for 30 days from then, instead of waiting for their person to open the Agents page. It deletes none.
 * Remove it, and Directory sweep and swept, on Jan 12, 2027.
 */
async function sweepSessions(exports: any): Promise<void> {
  const dir = exports.Directory.getByName("all");
  const people: string[] | null = await dir.sweep(SWEEP_PEOPLE);
  if (!people) return;
  let failed = 0;
  for (const user of people) {
    try {
      const { sessions, unread } = await liveSessions(exports, user);
      if (unread.length || sessions.some((s) => "unread" in s)) failed++;
    } catch {
      // The next person still gets their turn; what is left of this one's goes when their list is read.
      failed++;
    }
  }
  await dir.swept(people.at(-1) ?? null);
  log(failed ? "session-sweep-failed" : "retention", { what: "agent-sessions", people: people.length, ...(failed ? { failed } : {}) });
}

/** Everyone's storage once an hour (person-storage.ts): a line, an error line when it grew fast, and a first count of whoever has none. */
async function storageHour(exports: any): Promise<void> {
  const dir = exports.Directory.getByName("all");
  const { fast, ...now }: ReturnType<AllStorage["hour"]> = await dir.storageHour();
  log("storage-total", now);
  if (fast) console.error(JSON.stringify({ src: "alto-cloud", event: "storage-all-error", message: `Everyone's storage together grew unusually fast in 24 hours (${amount(now.grew)} more: ${amount(now.files)} of files and ${amount(now.builds)} of builds of ${now.people} people now)` }));
  for (const user of (await dir.storageUncounted(200)) as string[]) await exports.Workspace.getByName(user).countStorage(user).catch(() => {});
}

export { AppStore } from "./app-store";

export { AppEntry } from "./app-entry";

export { ShellEntry } from "./shell-entry";

export { TownEntry } from "./town";

export { Operator } from "./operator";

export default {
  fetch(): Response {
    // No public route: the cloud is reached only through service bindings.
    return new Response("Not found\n", { status: 404 });
  },
  /**
   * The cloud's cleanup (wrangler.jsonc triggers): OAuth client registrations no consent page has used for 90 days
   * go, and what the Discord gate no longer needs.
   */
  async scheduled(_event: unknown, _env: Env, ctx: { exports: any }): Promise<void> {
    const r = await ctx.exports.OAuthClients.getByName("dcr").sweep();
    log("retention", { what: "oauth-registrations", ...r });
    await ctx.exports.Directory.getByName("all").discordSweep();
    await sweepSessions(ctx.exports);
    await storageHour(ctx.exports);
  },
};
