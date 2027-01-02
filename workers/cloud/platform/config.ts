import { FILE_STORAGE_BYTES } from "../runtime";
import type { SealingEnv } from "../ai-keys";
import type { AccountsKeys } from "../identity/auth/accounts-keys";

export interface Env extends SealingEnv {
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
  /** The shell's timings (shellTimings), per person. */
  TIMINGS_LIMIT?: RateLimitBinding;
  /** Share links asked about and joined by (app-entry.ts), per address. */
  LINKS_LIMIT?: RateLimitBinding;
  /** Handles looked up and tried to take (directory.ts), per person. */
  HANDLES_LIMIT?: RateLimitBinding;
  /** The accounts origin whose access tokens the shell presents. */
  AUI_ISSUER: string;
  /** accounts' public keys, kept near every instance (accounts-keys.ts): a KV namespace. */
  ACCOUNTS_KEYS?: AccountsKeys;
  /** The dashboards' resources (space-separated): each one's origin client id. */
  AUI_AUDIENCE: string;
  /** The cloud's own client at accounts, which asks it about people again (accounts-membership.ts). */
  ACCOUNTS_CLIENT_ID?: string;
  /** The oidcToken binding for accounts (cloudflare.config.ts): each token proves this Worker as that client. None under cf dev. */
  ACCOUNTS_OIDC?: { getToken(): Promise<string> };
  /** Secret: what accounts signs its events to Alto with (accounts-events.ts). Unset, or under 32 characters: Alto hears none. */
  ACCOUNTS_EVENTS_SECRET?: string;
  /** The shell origins (space-separated) whose page may use app backends. */
  ALTO_SHELL_ORIGINS: string;
  /**
   * Secret, as it lists people: names Alto's team would be known by, space separated. Only the team takes one as its
   * handle (handles.ts). Unset: none is kept back.
   */
  ALTO_TEAM_NAMES?: string;
  /** "1": files can be handed over to somebody else (hand-over.ts). Off, nobody can ask or accept; what is under way is finished. */
  ALTO_HAND_OVER?: string;
  /** Alto's GitHub App (workers/cloud/integrations/connections/github.ts): client id and secret, Worker secrets. Without them GitHub is off. */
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
  /** This deploy of the cloud, by Cloudflare's id for it: another one after each deploy. */
  VERSION?: { id: string };
  /** Calls of one guest a minute, before any object: at their drafts, and for their list, tokens and drafts (guest.ts). */
  GUEST_LIMIT?: RateLimitBinding;
  GUEST_SHELL_LIMIT?: RateLimitBinding;
  /** New guests' drafts an address asks for a minute, before any object (guest.ts). */
  GUEST_NEW_LIMIT?: RateLimitBinding;
  /** "1": people without an account may make drafts (guest.ts). Anything else: no new ones, and those there are go on. */
  ALTO_GUEST_DRAFTS?: string;
  /** Alto's admins and their passkeys (admin-changes.ts adminPasskeys). */
  ALTO_ADMINS?: string;
  /** Who may connect a computer (agentbase.ts mayAddHost). */
  ALTO_HOST_OWNERS?: string;
  /** Whose files' apps get env.alto.acceptWebSocket (app-runner.ts #attach): accounts' ids with spaces between, "*" for everyone. Unset: nobody's. */
  ALTO_SOCKETS?: string;
  /** For whom the chat app they chose may read the agents on their computers (assistant-line.ts linesOn): accounts' ids, "*" for everyone. Unset: nobody. */
  ALTO_ASSISTANT_HOSTS?: string;
  /** The emergency stop, a secret so that it can be set without a deploy: with any value the assistant works in nobody's files and apps (assistant-files.ts). Unset: it works. */
  ALTO_ASSISTANT_STOP?: string;
  /**
   * Alto's own Discord application, for the Discord gate (discord.ts DiscordEnv): its id, its OAuth client secret, and its bot's token,
   * which checks who is in Alto's server and adds people to it. Unset: nobody can connect, and checks keep what's kept.
   */
  ALTO_DISCORD_CLIENT_ID?: string;
  ALTO_DISCORD_CLIENT_SECRET?: string;
  ALTO_DISCORD_BOT_TOKEN?: string;
}

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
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

export const shellOrigins = (env: Env) => (env.ALTO_SHELL_ORIGINS ?? "").split(/\s+/).filter(Boolean);

export const LIMITS = {
  /** Request bodies from app frames. */
  requestBytes: 1024 * 1024,
  /** LiveWorkers one user may own per app. */
  liveWorkersPerUser: 50,
  /** Hard limit per app. Kept builds count toward the uploader's STORAGE.bytes, so AppBuilds prunes earlier. */
  bundlesPerApp: 200,
  /** Apps ShellEntry GET /actors lists one user's LiveWorkers of (the most recent). */
  appsPerUser: 200,
  /** A facet's SQLite; above it, writes that grow it are refused (sealCtx). */
  storageBytes: FILE_STORAGE_BYTES,
  /**
   * The same while an update runs (a new build's constructor and onUpgrade): room for a full file to copy itself, and
   * storageBytes more. A file an earlier update left bigger has updateSpareBytes above its size (AppRunner #updateRoom).
   */
  updateBytes: 3 * FILE_STORAGE_BYTES,
  updateSpareBytes: 64 * 1024 * 1024,
  /** Per invocation of app code. */
  cpuMs: 5000,
  /** Per request of an app's server. A LiveWorker's facet has FACET_BUDGET (workers/cloud/runtime/runner/facet-budget.ts). */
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
  // each app's daily spend limit (workers/cloud/ai/account.ts), at most
  // MAX_OUTPUT_TOKENS a call, DEFAULT_OUTPUT_TOKENS unless it asks (packages/ai/src/output.ts).
} as const;
