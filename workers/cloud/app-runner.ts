// AppRunner: the Durable Object that runs one LiveWorker (a file of an app): its version gate, facet, sharing,
// no-sign-in paths, connections, agents, blobs and storage. Moved out of worker.ts as it was.
import { appRunner, appStore, keptDid, publicDid, storageDid, type StorageDid } from "./did-alias";
import { SESSION_ID } from "./agent-sessions";
import { randomId, timingSafeEqual } from "./b64";
import { aiKeysSecret } from "./ai-keys";
import { BUNDLE_HASH } from "../dashboard/src/lib/swbn/integrity";
import { DurableObject, RpcTarget, type DurableObjectState, type FacetStub } from "cloudflare:workers";
import { checkIdentity, IdentityError, parseDid, PublisherUnavailableError, updateFeedsFromDidDocument } from "../dashboard/src/lib/swbn/identity";
import { BUNDLE_MAX_BYTES, type UpdateEntry } from "../dashboard/src/lib/swbn/updates";
import { releaseLess, releaseOf, type Deployed, storedDeployed } from "./deploy";
import { sha256Hex } from "../dashboard/src/lib/swbn/digest";
import { fileName } from "../dashboard/src/lib/shown-name";
import { ROLE_HEADER, isPlatformHeader } from "../dashboard/src/lib/cloud-headers";
import { compareReleases, releaseLabel, sameRelease, type Release } from "../dashboard/src/lib/swbn/release";
import { addedHosts, hostsText } from "../dashboard/src/lib/swbn/network";
import { instanceName, type InstanceTarget } from "./routing";
import { declares, notDeclared } from "../dashboard/src/lib/swbn/manifest";
import { GrantError, liveWorkerId, parseLiveWorkerId, applyGrant, grantsFrom, isGrantRole, rolesOf, trashExpired, type GrantRole, type Grants, type Role } from "../dashboard/src/lib/live-workers/model";
import { AgentGrants, PREFIX as AGENT_PREFIX, isRefusal, type AgentGrant, type AgentView, type Refusal as AgentRefusal } from "./agents";
import { capRole, clientHeader, type ClientKind, type Via as OAuthVia } from "./oauth";
import { LIMITS_ACL, linkForKey, linkKey, linkState, linkUntil, liveLinks, makeLink, type AccessEvent, type AccessType, type Link, type Via } from "./acl";
import { loggedAlarm } from "./alarm-error";
import { CLOUD_BACKEND, COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, FACET_ATTACHER, backendModules, configVersion, isUnattached, noMethod } from "./runtime";
import { Schedules } from "./schedules";
import { storageNotice, storageNoticeKey, storageWarning } from "./storage-warning";
import { appNoticeKey, noticeRecipient, noticeText } from "./push";
import { FACET_BUDGET, FacetBudget } from "./facet-budget";
import { FACET_RESTARTED, FACET_UPGRADED, RUNNER_RESET, isOldObject, isRestart, resetAnswer, toRunner } from "./runner-reset";
import { cappedStream, leaving, readRequestCapped, readTextStart } from "./bodies";
import { MAX_AI_REQUEST } from "../dashboard/src/lib/ai-call";
import { BLOB_LIMITS, BlobError, Blobs, type BlobInfo, type BlobObjects, type BlobRoom } from "./blobs";
import { mintCall } from "./mint";
import { MintError } from "./mint-core";
import { CUSTOM_REFUSALS, MAX_CUSTOM_PER_FILE, textAnswer, type ConnectionInfo, type ConnectionResult, type RefusalCode } from "./connections";
import { providerOf } from "./providers";
import { ROOT, type DriveFile } from "./drive";
import { addressPath } from "../dashboard/src/lib/address";
import { appSealKey } from "./seal-key";
import { OAUTH_FLOW_MS, clientInput, errorCode, fileRef, flowHost, isSignInPage, keepFlow, keptClient, networkRefusal, newNonce, oauthDefinition, redirectUriFor, startFlow, takeFlow, type Flow, type KeptClient } from "./oauth-signin";
import { SIG_PARAM, canonicalPath, signPath, signedUrlLifetime } from "./signed-url";
import { drop, endable, isLongLived } from "./streams";
import { cleanImage, cleanName } from "./token";
import { NO_STORE, fail, json } from "./answers";
import { forkAsk, forkCaller, forkTarget } from "./fork";
import { shellOnlyCall } from "../dashboard/src/lib/shell-calls";
import { EXPORTER, EXPORT_LIMITS, STORED, exportRefusal, readme, type ReaderStub, type SpoolStub, type Stored } from "./export";
import { streamOf, zip, type ZipEntry } from "./zip";
import { COPIER, COPIER_CLASS, copyDatabase, type CopierStub, type CopySink, type CopySource, type CopyTable, type ReplaceSource } from "./fork-copy";
import { copiesDue, historyCaller, keepsCopies, keptCopies, shownCopy, type FileCopy, type Ran } from "./history";
import { RESTORING, isShut, readRecord, readShut, startedAt, writeRecord } from "./restore";
import type { KeysRefusal } from "./app-store";
import { AGENT_REFUSED } from "./names";
import type { AppPerson } from "./people";
import { LIMITS, TooBig, appHeaders, didFetcher, getPublic, inviteNoticeKey, isAgentCall, jsonBody, feedFailure, listedKey, log, overFiles, readFeeds, shellOrigins, signedOut, urlKey, withoutPlatformHeaders, type Call, type Env, type Invite, type Notice, type Profile, type R2BucketLike } from "./worker";

/** One LiveWorker's objects in the bucket: under a prefix only its supervisor knows how to name. */
function r2Objects(bucket: R2BucketLike, prefix: string): BlobObjects {
  return {
    put: async (name, bytes) => void (await bucket.put(`${prefix}/${name}`, bytes)),
    get: async (name) => {
      const o = await bucket.get(`${prefix}/${name}`);
      return o ? new Uint8Array(await o.arrayBuffer()) : null;
    },
    delete: async (names) => {
      for (let i = 0; i < names.length; i += 500) await bucket.delete(names.slice(i, i + 500).map((n) => `${prefix}/${n}`));
    },
  };
}

/** Deletes everything one LiveWorker has in the bucket, a page of at most 1,000 at a time. */
async function deleteAllUnder(bucket: R2BucketLike, prefix: string): Promise<void> {
  for (;;) {
    const { objects } = await bucket.list({ prefix: `${prefix}/` });
    if (!objects.length) return;
    await bucket.delete(objects.map((o) => o.key));
  }
}

/** The longest a request's env.alto.connections ticket lives, even while the request still runs (AppRunner #callerTicket). */
const CALLER_TICKET_MS = 5 * 60_000;

/** What a request runs as for env.alto's calls on the person's behalf (AppRunner #callerTicket). */
interface CallerTicket {
  user: string;
  role: Role;
  exp: number;
  /** The file whose call this request is (Call.from): its own calls to other files go one deeper. */
  from?: Call["from"];
  /** An agent made it (isAgentCall): its grant on this file, or an agent session's relay, reaches no other file. */
  agent?: true;
  /** Its env.alto.files.fetch calls: how many it made, how many run now, and who waits for one to end. */
  calls: number;
  running: number;
  waiting: (() => void)[];
}

/** One request's env.alto.files.fetch calls: in all, at once (the rest wait), and how long each waits for its answer. */
const FILE_CALLS = 64;
const FILE_CALLS_AT_ONCE = 6;
const FILE_CALL_MS = 30_000;

/** How long a file being deleted waits for its sign-ins to end at their providers. */
const SIGN_OUT_MS = 15_000;

/** What env.alto.webhookUrl() and signUrl() throw for a file its owner hasn't opened to the web (AppRunner #openWebGrant). */
const NOT_OPEN =
  "not-allowed: the file's owner hasn't allowed connections from the open web to it. The app asks with alto.requestOpenWeb() on its page.";


function agentRefused(): Response {
  const r = fail("bad-token", "This token's grant is revoked or gone.", 401);
  r.headers.set(AGENT_REFUSED, "1");
  return r;
}

/**
 * A request's body as bytes for app code, capped at LIMITS.requestBytes (undefined above it, once the rest is read:
 * workers/cloud/bodies.ts; null without a body). Never forward the stream itself: a Worker can't read its request once it has
 * answered, so a body the app leaves unread (Statewire's 423 to a stale /frames lease) fails the runtime's pump after
 * the response ("Can't read from request stream after response has been sent."). Read in full first, nothing is left
 * to pump.
 */
async function bodyBytes(request: Request): Promise<BodyInit | null | undefined> {
  if (request.body === null) return null;
  return await readRequestCapped(request, LIMITS.requestBytes);
}

/** A LiveWorker reads its feeds on a request at most this often (in memory; the store's poll is the rest). */
const FEED_MEMO_MS = 60_000;
/** The shortest wait before a build's keys are asked about again while a stream is open (AppRunner #watchKeys), or for a wake (alarm). */
const KEYS_RETRY_MS = 60_000;
/** How long schedules wait before a build that may not run is asked about again (alarm). */
const SCHEDULES_REFUSED_MS = 3600_000;
/** How often a running facet's secrets are compared with the app's newest (AppStore.secretsRev). */
const SECRETS_RECHECK_MS = 60_000;
/** The longest wait between two tries at secrets that didn't open, while their revision stays the same (the wait doubles
 * from SECRETS_RECHECK_MS). */
const SECRETS_RETRY_MAX_MS = 60 * 60_000;

/**
 * The feeds a build follows: its DID document's AltoUpdates entries, the publisher's say now (identity.ts
 * followedFeed), else its own alto.update (a did:key app, or a document that names none). `strict`: a DID document
 * that can't be read throws (the caller tries again later) instead of counting as no feed. Once its app moved to another
 * DID (did-alias.ts), the new DID's feeds too: the old one's lists only the old DID's builds. A did:key has no document
 * to name its feed, so its alto.update stays beside them.
 */
async function trustedFeeds(env: Env, exports: any, record: Deployed, strict = false): Promise<string[]> {
  const named: string[] = [];
  let own = false;
  for (const id of new Set([record.did, await publicDid(exports, record.did)])) {
    const did = parseDid(id);
    if (!did || did.method === "key") {
      own = true;
      continue;
    }
    const res = await didFetcher(env, exports)(`/__alto/did?id=${encodeURIComponent(did.id)}`);
    if (res.ok) named.push(...updateFeedsFromDidDocument(await res.json(), did.id));
    else if (strict) throw new Error(`the DID document of ${did.id} answered ${res.status}`);
  }
  return record.update && (own || !named.length) ? [record.update, ...named] : named;
}

/** A feed's bundle that isn't what the feed says (unsigned, another build, another hash): not tried again. */
class ListedBundleRefused extends Error {}

/** A build's DID document could not be read: nothing was decided about it, and it is tried again later. */
class IdentityOffline extends Error {}

/** The running build's onUpgrade threw: nothing reaches that build until it succeeds (AppRunner #upgraded). */
class UpgradeFailed extends Error {}

/** The running build may not run (AppStore keysHold): nothing reaches it, and the call answers the refusal. */
class BuildRefused extends Error {
  readonly refusal: KeysRefusal;
  constructor(refusal: KeysRefusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

/** The file may not run (AppRunner #mayRun): it is in Trash, purged, never made, or a fork still being copied. */
class FileGone extends Error {
  constructor() {
    super("This file was deleted.");
  }
}

/** The supervisor's rows a restore keeps as they are (platformRewind): whose the file is, who may open it and how, and what agent sessions told it that waits. */
const KEPT_ROWS = ["meta", "grants", "grant-via", "join-cap", "ever", "link-secret", "links", "invites", "open-web", "hook", "connections", "agreed", "old-people", "profiles", "acl-rev", "ids", "session-events", "turn-ended-queue", "session-ended-queue"];

/** How long a file waits, as it starts, to hear whether it is being restored (#shut). */
const SHUT_READ_MS = 1_000;

/** The file is being taken back to an earlier moment (restore.ts). */
class FileRestoring extends Error {
  constructor() {
    super(RESTORING);
  }
}

/** The facet answered __altoUpgrade with nothing attached (runtime.ts FACET_UNATTACHED): #withFacet attaches it and calls again. */
class FacetUnattached extends Error {}

/** How often a file's object may start anew because its facet doesn't stay attached (AppRunner #startAnew). */
const RESET_EVERY_MS = 60_000;

const INVITE_MS = 30 * 86400_000;

/** A file's side of its invites (AppRunner #invites): by person, with what the Share sheet shows of them. */
type InviteRecords = Record<string, { role: GrantRole; at: number; expiresAt: number; handle?: string; name?: string }>;

/** What a file's grant store answers an agent's token request (AppRunner platformAgentRedeem, platformAgentRefresh). */
type AgentTokens = { user: string; role: Role; via: OAuthVia; resource: string; refresh: string };

/** The answer to a write over the storage quota (runtime.ts sealCtx) that the app didn't catch: the platform's code. Undefined for another error. */
function storageFull(e: unknown): Response | undefined {
  const message = e instanceof Error ? e.message : String(e);
  return message.startsWith("storage-full: ") ? fail("storage-full", message.slice("storage-full: ".length), 507) : undefined;
}

/** Whether a path inside a file is under its MCP server's segment, /mcp, in any case or percent-encoding. */
function isMcpPath(path: string): boolean {
  const first = path.split("/")[1] ?? "";
  try {
    return decodeURIComponent(first).toLowerCase() === "mcp";
  } catch {
    return false;
  }
}

/** The most calls deep one file's call to another of its app goes (Call.from). */
const FILE_CALL_DEPTH = 3;

/**
 * Why a call from another file of the app (Call.from) is refused, or undefined: it reaches this file's fetch() alone,
 * never the platform's calls, its MCP server or a WebSocket, and goes at most FILE_CALL_DEPTH calls deep without
 * coming back to a file it already passed through (`self`, this file's LiveWorker id).
 */
function fromRefused(from: NonNullable<Call["from"]>, self: string, target: InstanceTarget, request: Request): Response | undefined {
  const { file, chain, depth } = from;
  if (!parseLiveWorkerId(file) || !Array.isArray(chain) || !Number.isInteger(depth) || depth < 1 || chain.length !== depth - 1 || !chain.every((f) => parseLiveWorkerId(f))) {
    return fail("bad-call", "Malformed call from a file.", 400);
  }
  if (target.call !== undefined || isMcpPath(target.path) || request.headers.get("upgrade")?.toLowerCase() === "websocket") {
    return fail("file-fetch-only", "A file's call to another file reaches only its fetch(), without a WebSocket.", 403);
  }
  if (depth > FILE_CALL_DEPTH) return fail("file-depth", `A file's calls to other files go at most ${FILE_CALL_DEPTH} deep.`, 409);
  if (file === self || chain.includes(self)) return fail("file-loop", "This call came back to a file it already passed through.", 409);
}

/**
 * The app's own answer as it leaves its facet: no x-alto-* header of its own. Those are the platform's to set (the
 * role, an agent's refusal, a reset the edge retries, the AI prompt), and the runner sets its own after this. A
 * WebSocket's 101 keeps its socket.
 */
function appAnswer(res: Response): Response {
  if (![...res.headers.keys()].some((k) => isPlatformHeader(k))) return res;
  if (res.status !== 101) return withoutPlatformHeaders(res);
  const headers = new Headers(res.headers);
  for (const k of [...headers.keys()]) if (isPlatformHeader(k)) headers.delete(k);
  return new Response(null, { status: 101, headers, webSocket: res.webSocket });
}

/** `res` with ROLE_HEADER saying `role`, never what the app set. A WebSocket's 101 passes as it is: a page can't read it. */
function withRole(res: Response, role: Role | null): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  out.headers.delete(ROLE_HEADER);
  if (role) out.headers.set(ROLE_HEADER, role);
  return out;
}

/** A call as #answer passes it on: its app mapped to the DID the file's data is kept under (did-alias.ts). */
type KeptCall = Call & { app: StorageDid };

interface Meta {
  /** The DID this file's data is kept under (did-alias.ts): mapped before it is written, so a StorageDid as read back. */
  app: StorageDid;
  className: string;
  /** The LiveWorker's key. */
  name: string;
  owner: string;
  /** In Trash since then (the owner deleted it). */
  deleted?: number;
  /** Its deletion for good has begun (#purge): it can't be restored, only the deletion finished. */
  purging?: true;
  /**
   * A fork still being copied from that file (#forkCall): not a file yet. Nothing reaches it but the copy, no list
   * names it, and one left unfinished a day is deleted (alarm). `blobs`: how far the blobs' copy is.
   */
  forking?: { from: FileName; started: number; blobs?: { after?: { at: number; key: string }; part?: number } };
}

/** A file by its app, class and key. */
type FileName = { app: string; className: string; name: string };
const sameFile = (a: FileName, b: FileName) => a.app === b.app && a.className === b.className && a.name === b.name;

/** The browser that made the file (Call.device), while no other opened it and for BLANK_KNOWN_MS at most, and when it was made or last found blank (#blank). */
type Maker = { device: string; at: number };
/** How long a file keeps the rows that tell of a change since undone: statewire's clients (packages/sdk/src/statewire.ts CLIENT_IDLE_MS). */
const BLANK_KNOWN_MS = 7 * 86400_000;

/** The person has every file of the app they may own (AppStore.claimLiveWorker); those in Trash don't count. */
const full = () => `You have ${LIMITS.liveWorkersPerUser} files of this app, the most you can own. Blank drafts count too. Move some to Trash, then try again.`;

/** A copy cut off this many times (a deploy, an eviction, a limit of the runtime's) isn't started again: the file opens without it. */
const COPY_TRIES = 2;
/** What the app is told of as it happens: its onAccess, its onSessionEnded. */
type Told = { access: AccessEvent } | { session: SessionEndedEvent };
/** Where those are kept for a restore (AppRunner #noteTold), each under its number. */
const TOLD = "told:";
const toldNumber = (key: string) => Number(key.slice(TOLD.length));
/** A copy as the file's facet reads it in a restore (fork-copy.ts replace). */
class CopyReader extends RpcTarget implements ReplaceSource {
  #from: CopySource;
  #ready: () => void;
  constructor(from: CopySource, ready: () => void) {
    super();
    this.#from = from;
    this.#ready = ready;
  }
  schema() {
    return this.#from.schema();
  }
  rows(table: CopyTable, page?: number) {
    return this.#from.rows(table, page);
  }
  entries(after?: string) {
    return this.#from.entries(after);
  }
  ready() {
    this.#ready();
  }
}
/** The facet a copy of the file is kept in (history.ts), beside its own, "app". */
const copyFacet = (id: string) => `copy:${id}`;

/** The most blob parts one _fork call copies (each a read and a write of up to 1 MB): the call after goes on. */
const FORK_PARTS = 100;
/** A fork left unfinished this long is deleted. */
const FORK_ABANDONED_MS = 86400_000;

interface Pending {
  hash: string;
  version: string;
  build?: number;
  by: string;
  denied?: boolean;
  /** The hosts it may reach that the running build may not (alto.network): the owner's approval names them. */
  reaches?: string[];
}

/**
 * Whether the owner's call may change who is on a file (#membersCall): any change from the shell's Share sheet; a
 * removal (DELETE) from the app itself, its page or its server; never a CLI's or an agent's.
 */
export function ownerMayChangeMembers(call: Pick<Call, "via" | "agent">): boolean {
  // Any change but a removal is the shell's alone, which the runner holds first (shellOnlyCall).
  return !call.via && !call.agent;
}

/** Why a call to share a file (add someone, change a role, make or read links) is refused: the Share sheet's alone. */
const SHELL_SHARES = "Only Alto's Share sheet adds people to a file, changes their roles and makes its links. An app may take someone off it; a CLI or an agent can't change it.";

export class AppRunner extends DurableObject<Env> {
  /**
   * The build the facet was started on (its runtime config's version and the app's bundle hash), kept in storage too
   * (under its old key, "facet-hash"): a facet can outlive this instance of its supervisor, across a deploy for one, and
   * one that did must still be ended as "upgraded".
   */
  #facetBuildMemo?: string | null;
  get #facetBuild(): string | undefined {
    if (this.#facetBuildMemo === undefined) this.#facetBuildMemo = this.#kv.get<string>("facet-hash") ?? null;
    return this.#facetBuildMemo ?? undefined;
  }
  set #facetBuild(build: string | undefined) {
    if (build === this.#facetBuild) return;
    this.#facetBuildMemo = build ?? null;
    if (build) this.#kv.put("facet-hash", build);
    else this.#kv.delete("facet-hash");
  }
  #attached = false;
  #writes = 0;
  #feedChecked = new Map<string, number>();
  /** When this LiveWorker last read its feeds for a newer build (#followFeeds, platformFeedCheck). */
  #newestChecked = 0;
  /** Feed entries whose bundle or keys were refused: not fetched again this wake. */
  #feedRefused = new Set<string>();
  /** The running build's DID last stood behind it (AppStore keysHold), until `until`: no call asks again before then (#keysHold). */
  #keysHeld?: { hash: string; until: number };
  /** Made on first use, as Blobs is: most files never schedule, and its constructor checks its table. */
  #schedulesOnce?: Schedules;
  /** What the running facet called through env.alto, and when to restart it (workers/cloud/facet-budget.ts). */
  #budget: FacetBudget;
  /**
   * env.alto's link to the person a request runs for (connections, host.call, files.fetch): a random ticket per
   * request into the facet, for a build that declares alto.connections or "file-fetch", kept here only until the facet answers (its headers; never past
   * CALLER_TICKET_MS): what a streamed body or a WebSocket's later messages do runs with no caller (no-caller).
   * The facet names the ticket, never a user, so app code can use a connection only as someone whose request is in
   * flight here (the app's code can read the ticket: it can replace the wrapper's methods). `role` is the request's: an agent's is the capped one #handle sends as x-alto-roles.
   */
  #callerTickets = new Map<string, CallerTicket>();
  /** Calls into the facet now running (#withFacet). */
  #busy = 0;
  /** The running build's onUpgrade while it runs, and that build: every call into the facet waits for it (#upgraded). */
  #upgrading?: { bundleHash: string; run: Promise<void> };
  /** The rows the running facet had written at the last call that may write; a change AppStore hasn't heard yet, and when it last did (#noteChange). */
  #changes?: number;
  #changedAt?: number;
  #updatedNoted = 0;
  #updatedTimer?: ReturnType<typeof setTimeout>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#budget = new FacetBudget();
    // A file from before each app had ids of its own for people (people.ts): everyone it ever knew keeps theirs here.
    if (this.#kv.get("meta") && !this.#kv.get("old-people")) {
      const known = ["grants", "ever", "profiles"].flatMap((k) => Object.keys(this.#kv.get<Record<string, unknown>>(k) ?? {}));
      this.#kv.put("old-people", [...new Set([this.#meta()!.owner, ...known])]);
    }
    // A download cut off with the instance before this one.
    this.#dropSpool(this.#kv.get<string>("exporting"));
    void this.#shut();
  }

  // --- People's ids (people.ts): the account's on this side, the app's own on the app's. What goes into the facet, and
  // what a call that isn't the shell's own is answered, names people by #idsOf; what comes from there, by #userOf.

  /** The ids `users` have in this app, by user. Kept here once read: they never change. */
  async #idsOf(users: string[]): Promise<Record<string, string>> {
    const kept = () => this.#kv.get<Record<string, string>>("ids") ?? {};
    let ids = kept();
    const missing = [...new Set(users)].filter((u) => !Object.hasOwn(ids, u));
    if (!missing.length) return ids;
    const store = this.#store(this.#meta()!.app);
    const old = this.#kv.get<string[]>("old-people") ?? [];
    const known = missing.filter((u) => old.includes(u));
    // The app's other files name them the same: its store hears of them, but this file knows already.
    if (known.length) this.ctx.waitUntil(store.peopleOf(known, known).catch(() => {}));
    const fresh = missing.filter((u) => !old.includes(u));
    const got: Record<string, AppPerson> = fresh.length ? await store.peopleOf(fresh) : {};
    ids = { ...kept(), ...Object.fromEntries(known.map((u) => [u, u])), ...Object.fromEntries(fresh.map((u) => [u, got[u]!.id])) };
    this.#kv.put("ids", ids);
    return ids;
  }

  async #idOf(user: string): Promise<string> {
    return (await this.#idsOf([user]))[user]!;
  }

  /** The person the app names by `id`, among those who are or were on this file; undefined for anything else. */
  async #userOf(id: unknown): Promise<string | undefined> {
    if (typeof id !== "string") return undefined;
    const g = this.#grants();
    const users = [...new Set([g.owner, ...Object.keys(g.grants), ...Object.keys(this.#ever())])];
    const ids = await this.#idsOf(users);
    return users.find((u) => ids[u] === id.trim());
  }

  /** Which of `users` said yes to this app knowing who they are (people.ts); kept here once they have. */
  async #agreed(users: string[]): Promise<Set<string>> {
    const kept = () => this.#kv.get<string[]>("agreed") ?? [];
    const known = [...(this.#kv.get<string[]>("old-people") ?? []), ...kept()];
    const ask = users.filter((u) => !known.includes(u));
    // A store that doesn't answer said no yes.
    const got: Record<string, AppPerson> = ask.length ? await this.#store(this.#meta()!.app).peopleOf(ask).catch(() => ({})) : {};
    const now = ask.filter((u) => got[u]?.agreed);
    if (now.length) this.#kv.put("agreed", [...new Set([...kept(), ...now])]);
    return new Set([...known, ...now]);
  }

  /** `user` said yes to the app knowing who they are: joined, took an invite, shared this file or opened it to the web. */
  async #agree(user: string): Promise<void> {
    await this.#store(this.#meta()!.app).agree(user);
  }

  /** `people` as the app may know them: by its own ids, with the names and pictures of those who said yes. */
  async #asApp<T extends { id: string; name?: string; image?: string }>(people: T[]): Promise<T[]> {
    const users = people.map((p) => p.id);
    const [ids, agreed] = await Promise.all([this.#idsOf(users), this.#agreed(users)]);
    return people.map((p) => {
      if (agreed.has(p.id)) return { ...p, id: ids[p.id]! };
      const { name: _n, image: _i, ...rest } = p;
      return { ...rest, id: ids[p.id]! } as T;
    });
  }

  /** `byUser` keyed by the app's ids. */
  async #keyedAsApp<T>(byUser: Record<string, T>): Promise<Record<string, T>> {
    const ids = await this.#idsOf(Object.keys(byUser));
    return Object.fromEntries(Object.entries(byUser).map(([u, v]) => [ids[u]!, v]));
  }

  get #schedules() {
    const storage = this.ctx.storage;
    return (this.#schedulesOnce ??= new Schedules({
      exec: (query, ...params) => storage.sql.exec(query, ...params).toArray() as Record<string, unknown>[],
      setAlarm: (at) => {
        const maker = this.#kv.get<Maker>("maker");
        const next = Math.min(at ?? Infinity, copiesDue(this.#copies()) ?? Infinity, maker ? maker.at + BLANK_KNOWN_MS : Infinity);
        return next === Infinity ? storage.deleteAlarm() : storage.setAlarm(next);
      },
      log: (event, fields) => log(event, { app: this.#meta()?.app, ...fields }),
    }));
  }

  get #kv() {
    return this.ctx.storage.kv;
  }
  #meta() {
    return this.#kv.get<Meta>("meta");
  }
  #running() {
    const running = this.#kv.get<Deployed>("running");
    return running && storedDeployed(running);
  }
  /** The owner and every grant. */
  #grants(): Grants {
    const meta = this.#meta();
    return grantsFrom(meta?.owner ?? "", this.#kv.get<Record<string, GrantRole>>("grants"));
  }
  #setGrants(g: Grants) {
    this.#kv.put("grants", g.grants);
  }
  /**
   * The app's store, by the DID its data is kept under: this runner's own meta.app, or a call's, mapped in #answer
   * (did-alias.ts). Never a build's own DID (Deployed.did), which after a move is the new DID's, whose store is empty.
   */
  #store(app: StorageDid) {
    return appStore(this.ctx.exports, app);
  }
  #name() {
    const m = this.#meta()!;
    return instanceName(m.app, { className: m.className, name: m.name });
  }

  /** A webhook or a call: whatever of its body nothing read is read before the answer leaves (workers/cloud/bodies.ts). */
  fetch(request: Request): Promise<Response> {
    return leaving(request, () => this.#answer(request));
  }

  async #answer(request: Request): Promise<Response> {
    const started = Date.now();
    const shut = this.#shut();
    const restoring = () => fail("restoring", new FileRestoring().message, 503);
    const hook = request.headers.get("x-alto-hook");
    if (hook !== null) return (await shut) ? restoring() : this.#webhook(request, hook);
    let asked: Call;
    try {
      asked = JSON.parse(request.headers.get("x-alto-call") ?? "");
    } catch {
      return fail("bad-call", "Missing call.", 400);
    }
    if (typeof asked?.app !== "string") return fail("bad-call", "Missing call.", 400);
    // The DID this file's data is kept under (did-alias.ts): an app that moved to another DID still names its files by
    // the one they were made under, whichever its caller named.
    const call: KeptCall = { ...asked, app: await storageDid(this.ctx.exports, asked.app) };
    // The platform's own calls that change something wait for it. The rest goes ahead: the app starts only
    // once it is known (#facet), and what a read found out is answered only then.
    const waits = request.method !== "GET" && request.method !== "HEAD" && call.target?.call !== undefined && call.target.call !== "_rpc";
    if (waits && (await shut)) return restoring();
    const res = await this.#handle(request, call).catch((e) => {
      if (e instanceof BuildRefused) return fail(e.refusal.error, e.refusal.message, e.refusal.status);
      if (e instanceof FileGone) return fail("no-actor", e.message, 404);
      if (e instanceof FileRestoring) return fail("restoring", e.message, 503);
      // A deploy reset this object or hasn't reached one it calls, Cloudflare dropped its connection, or its facet was
      // replaced for a new build, mid-request: the edge tries a read again (workers/cloud/runner-reset.ts). Not an error of the code's.
      if (isRestart(e) || isOldObject(e)) {
        log("runner-cut", { app: call.app, message: (e as Error).message.slice(0, 200) });
        return resetAnswer(request.method);
      }
      // The app's fetch() or its constructor let the refusal through.
      const full = storageFull(e);
      if (full) return full;
      log("runner-error", { app: call.app, message: e instanceof Error ? e.stack : String(e) });
      return fail(e instanceof UpgradeFailed ? "upgrade-failed" : "backend-error", e instanceof Error ? e.message : String(e), 500);
    });
    if (await shut) {
      drop(res);
      return restoring();
    }
    // A person's call hears their role now (none: not on it), whatever the app's answer says: the shell tells the app's
    // page when it changed (alto.onAccess). An agent's, the open web's and a signed URL's don't.
    const now = call.open || call.signed || call.agent ? null : this.#roleNow(call.user);
    const answer = call.open || call.signed ? res : withRole(res, now && call.cap ? capRole(call.cap, now) : now);
    log("request", {
      app: call.app,
      kind: call.open ? "open-web" : call.signed ? "signed" : call.from ? "file" : call.target.kind,
      class: call.target.className,
      ...(call.from ? { from: call.from.file } : {}),
      call: call.target.call ?? "fetch",
      status: res.status,
      ms: Date.now() - started,
    });
    return answer;
  }

  async #handle(request: Request, call: KeptCall): Promise<Response> {
    if (call.open) return this.#openWebRequest(request, call);
    if (call.signed) return this.#signedRequest(request, call);
    const { target, user } = call;
    let meta = this.#meta();
    // A fork still being copied is no file yet.
    if (meta?.forking) return fail("no-actor", "This live file does not exist.", 404);
    // An agent's file token reaches a LiveWorker that exists, and only its fetch(): anything else is the edge's 401.
    if (call.agent && (!meta || meta.app !== call.app || meta.className !== target.className || target.call !== undefined)) return agentRefused();
    if (call.from) {
      const refused = fromRefused(call.from, liveWorkerId({ host: "cloud", name: target.className, key: target.name }), target, request);
      if (refused) return refused;
    }
    // Made already: only by the same create sent again (app-entry.ts ?once), so its owner gets the same answer.
    if (target.call === "_create" && meta && (meta.deleted !== undefined || meta.owner !== user)) return fail("exists", "This live file exists already.", 409);
    if (!meta) {
      // Only alto.liveWorkers.create() makes a LiveWorker; any other path to one that doesn't exist finds nothing.
      if (target.call !== "_create") return fail("no-actor", "This live file does not exist.", 404);
      // It starts on the build that made it, as on a personal host, so a CLI that made it can call it at once.
      const store = this.#store(call.app);
      const record: Deployed | null = call.client.hash ? await store.get(call.client.hash) : null;
      if (!record) return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash: call.client.hash ?? "" });
      const over = await overFiles(this.ctx.exports, user);
      if (over) return over;
      const ok = await store.claimLiveWorker(target.className, target.name, user);
      if (!ok) return fail("quota", full(), 507);
      meta = { app: call.app, className: target.className, name: target.name, owner: user };
      this.#kv.put("old-people", []);
      this.#kv.put("meta", meta);
      this.#kv.put("running", record);
      if (call.device) this.#kv.put("maker", { device: call.device, at: Date.now() } satisfies Maker);
      log("instance-started", { app: call.app, version: record.version });
    }
    if (meta.app !== call.app || meta.className !== target.className) return fail("bad-call", "LiveWorker mismatch.", 400);
    let isOwner = meta.owner === user;
    let roles = rolesOf(this.#grants(), user);
    const isMember = roles.length > 0;
    // Their role as this request came in: the answer stands only if it holds still when the app has answered (#track).
    const roleThen = roles[0];
    // An agent's file token: its grant must still live here, for its person and client, for the very
    // resource the token names, and its person must still hold a role (no role: the grant is revoked, and what it has
    // open closes). It reaches the app's fetch() only, with the lowest of the grant's role, the person's role now and
    // the token's, and as the grant says it came (via), never as a header or the token says.
    let agent: AgentGrant | undefined;
    if (call.agent) {
      if (meta.deleted !== undefined) return agentRefused();
      if (!isMember) {
        const gone = this.#agents().get(call.agent.grant);
        if (gone?.user === user) {
          this.#agents().revoke(gone.id);
          await this.#agentGone(gone);
        }
        return agentRefused();
      }
      agent = this.#agents().check(call.agent.grant, user, call.agent.client, call.agent.resource);
      if (!agent) return agentRefused();
      roles = [capRole(capRole(agent.role, roles[0]!), call.agent.role)];
    }
    // An agent session's relay (agent-session.ts): the person's own call, to the file's MCP server alone, at most at
    // the role the file was opened with, and never as its owner for the platform's calls.
    if (call.session) {
      if (target.call !== undefined || target.path !== "/mcp") return fail("forbidden", "An agent session reaches only a file's MCP server.", 403);
      if (isMember) roles = [capRole(call.session.role, roles[0]!)];
      isOwner = false;
    }
    if (call.beside) {
      if (target.call !== undefined || target.path !== "/mcp") return fail("forbidden", "Only a file's MCP server says what belongs with it.", 403);
      isOwner = false;
    }
    // A file another app shows (alto.embedFile): a viewer at most, so nothing done in its frame changes it. Not its
    // owner either, for the platform's own calls (Trash, sharing, the web, room, upgrade).
    if (call.cap && isMember) {
      roles = [capRole(call.cap, roles[0]!)];
      isOwner = false;
    }

    // Only its owner's browser that made it has opened it, while "maker" is here (#blank). The app's own calls name no
    // browser: the shell's do, and it asks for the file (_info) as it opens it.
    const maker = this.#kv.get<Maker>("maker");
    if (maker && (!isOwner || (call.device !== maker.device && !call.direct) || Date.now() >= maker.at + BLANK_KNOWN_MS)) this.#kv.delete("maker");
    else if (maker && !this.#makerWakes) {
      this.#makerWakes = true;
      // Not at once: setting a wake holds the whole object, often for a second (schedules.ts), just as the file opens.
      this.ctx.waitUntil(new Promise((r) => setTimeout(r, 15_000)).then(() => this.wakeForMaker()));
    }

    if (target.call === "_create") {
      return json({ id: this.#id(meta), name: meta.className, role: "owner" }, 201);
    }
    // In Trash: only its owner reaches it, to restore it or delete it now, or to delete it again when the first
    // _delete failed at AppStore or the Drive (#trashCall).
    const trashCall = target.call === "_delete" || target.call === "_restore" || target.call === "_purge";
    // A CLI (an agent on its person's device login) moves a file to Trash and back; deleting it for good is the
    // person's own act, in Alto (Simon, 2026-12-11: "deletions should go through after, say, 30 days in trash").
    if (target.call === "_purge" && call.via === "cli") return fail("shell-only", "Only Alto itself deletes a file for good. Trash keeps it 30 days, then deletes it.", 403);
    // What only Alto's shell does (shellOnlyCall, the one list): held here too, not only by the shell's filter on what
    // its frames send. A CLI may still move a file to Trash and back.
    const cliTrash = call.via === "cli" && (target.call === "_delete" || target.call === "_restore");
    if (target.call && shellOnlyCall(`/actor/-/${target.call}`, request.method) && !call.shell && !cliTrash) {
      return fail("shell-only", target.call === "_links" || target.call === "_members" ? SHELL_SHARES : "Only Alto itself makes this call. An app can't delete, restore, fork, download, join or share a file, see its history, or change its web access, storage or agents.", 403);
    }
    if (meta.deleted !== undefined && !(isOwner && trashCall)) {
      return fail("no-actor", "This file was deleted.", 404);
    }
    if (trashCall) return this.#trashCall(request, meta, target.call!, isOwner);
    // A share link is joined in the shell, once the person said yes (ShareOpen), never by an app's own call.
    if (target.call === "_join") return this.#join(request, user, isMember);
    // A role's or a service's call reaches the home file only for its owner, as the host sends it (roles.ts toHome).
    if (call.serving && (!isOwner || target.call !== undefined)) return fail("bad-call", "A role's or a service's call goes to the person's own home file.", 400);
    if (!isMember) {
      // Leaving again: a leave whose index call failed (#setRole) sends it again, so the file leaves their lists.
      if (target.call === "_members" && request.method === "DELETE") {
        const body = (await jsonBody(request)) as { user?: unknown } | null | undefined;
        if ((call.shell ? body?.user : await this.#userOf(body?.user)) === user) {
          await this.#store(meta.app).setGrant(meta.className, meta.name, user, null);
          return json({ left: true });
        }
      }
      return fail("not-member", "You are not a member of this live file. Ask for a share link.", 403);
    }
    this.#seen(user, call.profile);

    switch (target.call) {
      case "_members":
        return this.#membersCall(request, meta, call, user, isOwner);
      case "_links":
        // A link is a way in (and GET shows live ones' keys): the shell's Share sheet's alone (shellOnlyCall, above).
        return this.#linksCall(request, meta, user, isOwner);
      case "_people": {
        if (request.method !== "GET") return fail("method", "GET.", 405);
        // By their account's id and handle, which no app hears (people.ts): an app has _profiles.
        if (!call.shell) return fail("shell-only", "Only Alto's Share sheet makes this call. An app reads who is on a file with profiles().", 403);
        // With each one's handle, read fresh each time since handles change (the Share sheet shows it).
        // Who is on it now: someone who left is named to its app alone, for what they wrote there (platformPeople).
        const people = await this.#profiles();
        const handles: Record<string, string> = await this.ctx.exports.Directory.getByName("all")
          .handlesOf(people.map((p) => p.id))
          .catch(() => ({}));
        return json({ people: people.map((p) => (handles[p.id] ? { ...p, handle: handles[p.id] } : p)) });
      }
      case "_profiles":
        if (request.method !== "GET") return fail("method", "GET.", 405);
        return json({ profiles: call.shell ? await this.#profiles() : await this.#asApp(await this.#profiles()) });
      case "_info": {
        const info = await this.#info(meta, user, call.cap);
        if (call.shell) return json(info);
        // As a page or a CLI of the app gets it: people by the app's ids, and the file's address, which starts with its
        // owner's handle, once they said yes to the app knowing them.
        const { address, openWeb, grants, pending, ...rest } = info;
        const ids = await this.#idsOf([meta.owner, user, ...(pending ? [pending.by] : [])]);
        const named = (await this.#agreed([meta.owner])).has(meta.owner);
        return json({
          ...rest,
          owner: ids[meta.owner]!,
          me: ids[user]!,
          grants: grants && (await this.#keyedAsApp(grants)),
          openWeb: openWeb && (named ? openWeb : { since: openWeb.since }),
          ...(address && named ? { address } : {}),
          pending: pending && { ...pending, by: ids[pending.by]! },
        });
      }
      case "_openweb":
        return this.#openWebCall(request, meta, call, user, isOwner);
      case "_storage":
        return this.#storageCall(request, meta, call, isOwner);
      case "_agents":
        return this.#agentsCall(request, call, user, isOwner);
      case "_upgrade":
        return this.#upgradeCall(request, meta, isOwner);
      case "_fork":
        return this.#forkCall(request, meta, call, isOwner);
      case "_export":
        return this.#exportCall(request, meta, isOwner);
      case "_history":
        return this.#historyCall(request, meta, isOwner);
      case "_blank":
        if (request.method !== "GET") return fail("method", "GET.", 405);
        return json({ blank: await this.#blank(meta).catch(() => false) });
    }

    // Any request (a CLI's too) that finds the LiveWorker behind its feed moves it first.
    await this.#followFeeds(call.app);
    const refused = await this.#gate(call, isOwner);
    if (refused) return refused;
    if (!this.#running()!.backend?.classes.includes(meta.className)) {
      return fail("no-class", `This app's backend has no class ${meta.className}.`, 404);
    }
    // The file's MCP server (alto.mcp): /mcp is the platform's. The runtime hands it to the
    // class's onMcp(request), and only for a build that declares it; GET /agent says where it is.
    // Every spelling of that first segment, and what is under it, is the platform's too: only /mcp itself, in a
    // build that declares it, goes on; nothing reaches fetch() there.
    if (target.call === undefined && (isMcpPath(target.path) || target.path === "/agent")) {
      const mcp = this.#running()!.mcp === true;
      if (isMcpPath(target.path) && !(mcp && target.path === "/mcp")) return fail("no-mcp", "This app serves no MCP here (alto.mcp, at /mcp).", 404);
      if (target.path === "/agent" && mcp) {
        if (request.method !== "GET") return fail("method", "GET.", 405);
        // An agent came by the address; anyone else sees it once its owner, whose handle starts it, said yes.
        const address = agent || (await this.#agreed([meta.owner])).has(meta.owner) ? await this.#addressOf(meta) : undefined;
        return json({ surface: "mcp", ...(address ? { mcp: `${address}/mcp` } : {}) });
      }
    }

    // What changed in who may come in, and what agent sessions told the file, reach the app before this request does.
    await this.#deliverAccess();
    await this.#deliverSessionEvents();
    const me = await this.#idOf(user);
    const via = agent ? agent.via : call.session || call.beside ? "mcp" : call.from ? "file" : call.via;
    if (request.method !== "GET" && request.method !== "HEAD") await this.#measure();
    if (target.call === "_oauth") return this.#oauthCall(request, meta, call, isOwner);
    if (target.call === "_rpc") {
      const body = (await jsonBody(request)) as { method?: unknown; args?: unknown } | null | undefined;
      if (body === undefined) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
      if (!body || typeof body.method !== "string") return fail("bad-rpc", "Send { method, args }.", 400);
      try {
        await this.#changesFirst();
        const ticket = this.#callerTicket(user, roles[0]!, call);
        const result = await this.#withFacet((facet) =>
          facet.__altoRpc(body.method as string, Array.isArray(body.args) ? body.args : [], { user: me, roles, ...(via ? { via } : {}), ...(ticket ? { ticket } : {}) }),
        ).finally(() => ticket && this.#callerTickets.delete(ticket));
        // A method the class doesn't have: the caller's miss, not the app's error (runtime.ts FACET_NO_METHOD).
        const refused = noMethod(result);
        if (refused !== undefined) return fail("no-method", refused, 404);
        this.#noteChange();
        return json({ result: result === undefined ? null : result });
      } catch (e) {
        if (e instanceof UpgradeFailed || e instanceof BuildRefused || isRestart(e)) throw e;
        return storageFull(e) ?? fail("rpc-error", e instanceof Error ? e.message : String(e), 400);
      }
    }
    const url = new URL(request.url);
    url.pathname = target.path;
    const headers = new Headers(request.headers);
    headers.delete("x-alto-call");
    headers.set("x-alto-user", me);
    headers.set("x-alto-roles", roles.join(","));
    // A CLI's or an agent's token: the app may tell it from the person's page.
    if (via) headers.set("x-alto-via", via);
    else headers.delete("x-alto-via");
    // An agent's grant: its WebSockets are tagged with it, so revoking it closes them (runtime.ts).
    if (agent) headers.set("x-alto-grant", agent.id);
    else headers.delete("x-alto-grant");
    // The app's own call from its page (Call.direct): AppEntry let it in only from the origin its token was handed to,
    // so env.alto.origins admits that page for this request (runtime.ts), as it does the shell's.
    const page = call.direct ? request.headers.get("origin") : null;
    if (page) headers.set("x-alto-origin", page);
    else headers.delete("x-alto-origin");
    // A socket lives past the token it was opened with, which a request's call never does: when that runs out, for
    // Statewire's attach to end then and the page to come back with a new one (@alto-os/sdk/statewire).
    const upgrade = headers.get("upgrade")?.toLowerCase() === "websocket";
    if (upgrade && call.direct?.exp) headers.set("x-alto-expires", String(call.direct.exp * 1000));
    else headers.delete("x-alto-expires");
    // The file whose call this is (Call.from): env.alto.caller().from.
    if (call.from) headers.set("x-alto-from", call.from.file);
    else headers.delete("x-alto-from");
    // Only a personal host's sign-in names an agent (x-alto-agent); the cloud's never does.
    headers.delete("x-alto-agent");
    // The OS role this call serves and the app it serves (Call.serving): env.alto.caller().serving.
    if (call.serving) headers.set("x-alto-serving", `${call.serving.role} ${call.serving.app}`);
    else headers.delete("x-alto-serving");
    // The agent session that relayed this call to the file's MCP server (Call.session): env.alto.caller().session.
    if (call.session) headers.set("x-alto-session", call.session.id);
    else headers.delete("x-alto-session");
    // The program behind an agent's call, by the name its client gave (oauth.ts clientHeader): env.alto.caller().client.
    const program = agent ? clientHeader(agent.client, agent.name) : clientHeader(call.session?.client, call.session?.name);
    if (program) headers.set("x-alto-client", program);
    else headers.delete("x-alto-client");
    // env.alto's ticket for this request (#callerTicket), for a build that declares alto.connections or "file-fetch".
    const ticket = this.#callerTicket(user, roles[0]!, call);
    if (ticket) headers.set("x-alto-ticket", ticket);
    else headers.delete("x-alto-ticket");
    // An agent's git push (AppEntry #asAgent) streams in up to the limit the build declares for git
    // (alto.openWeb.maxBody, as the open web's does), whether or not the file is open to the web, but only when its
    // capped role may write (owner or editor): a viewer's token stays at 1 MB, so it can't stream a large body into an
    // app that reads the body before it checks the role. Every other body is read whole, up to 1 MB.
    const writer = roles.some((r) => r === "owner" || r === "editor");
    const pushLimit = call.agent?.gitPush && writer && request.method === "POST" && target.path === "/git-receive-pack" ? this.#running()?.openWeb?.maxBody : undefined;
    const tooBig = (limit: number) => fail("too-big", limit === LIMITS.requestBytes ? "Request bodies are capped at 1 MB." : `Pushes to this file are capped at ${limit} bytes.`, 413);
    let body: BodyInit | ReturnType<typeof cappedStream> | null | undefined;
    if (pushLimit && pushLimit > LIMITS.requestBytes) {
      body = await this.#streamIn(request, pushLimit);
      if (body === "over") return tooBig(pushLimit);
    } else if (call.serving) {
      // An OS role's call (roles.ts aiByRole read it, capped, already).
      body = await readRequestCapped(request, MAX_AI_REQUEST);
      if (body === undefined) return tooBig(MAX_AI_REQUEST);
    } else {
      body = await bodyBytes(request);
      if (body === undefined) return tooBig(LIMITS.requestBytes);
    }
    const write = request.method !== "GET" && request.method !== "HEAD";
    if (write) await this.#changesFirst();
    let res: Response | "over";
    try {
      res = await this.#fetchIn(url, request.method, headers, body);
    } finally {
      if (ticket) this.#callerTickets.delete(ticket);
    }
    if (res === "over") return tooBig(pushLimit!);
    if (write) this.#noteChange();
    // An agent's event stream ends when its token does. Its WebSockets stay open past the token, and close when the
    // grant is revoked (#agentGone) or the person's access changes (#closeConnections).
    const access = {
      holds: () => this.#roleNow(user) === (roleThen ?? null) && (!agent || this.#agents().get(agent.id) !== undefined),
      refused: () => (agent ? agentRefused() : fail("access-changed", "Your access to this file changed while it answered. Try again.", 403)),
    };
    return this.#track(agent ? [user, `grant:${agent.id}`] : [user], res, access, agent && call.agent ? call.agent.exp * 1000 : undefined);
  }

  /**
   * A body to stream into the facet, cut at `limit` (workers/cloud/bodies.ts), for #fetchIn; "over" when its
   * Content-Length already is. A streamed body goes once: the facet is attached first, so #withFacet's retries never
   * need it again.
   */
  async #streamIn(request: Request, limit: number): Promise<ReturnType<typeof cappedStream> | null | "over"> {
    if (Number(request.headers.get("content-length")) > limit) return "over";
    if (!request.body) return null;
    const capped = cappedStream(request.body, limit);
    await this.#withFacet((facet) => facet.__altoSize());
    return capped;
  }

  /** The facet's answer to a request with this body (bytes, or #streamIn's stream); "over" when the stream passed its limit, its rest read. */
  async #fetchIn(url: URL, method: string, headers: Headers, body: BodyInit | ReturnType<typeof cappedStream> | null): Promise<Response | "over"> {
    const capped = body && typeof body === "object" && "over" in body ? body : undefined;
    const init = capped ? capped.stream : (body as BodyInit | null);
    let res: Response;
    try {
      res = appAnswer(await this.#withFacet((facet) => facet.fetch(new Request(url, { method, headers, body: init, redirect: "manual" }))));
    } catch (e) {
      await capped?.rest();
      if (capped?.over()) return "over";
      throw e;
    }
    if (capped?.over()) {
      await res.body?.cancel().catch(() => {});
      await capped.rest();
      return "over";
    }
    return res;
  }

  /** The shell's Delete, Restore and Delete now, and a CLI's Delete and Restore (alto drive rm, restore). Only the owner; shared people remove it from their Home instead. */
  async #trashCall(request: Request, meta: Meta, call: string, isOwner: boolean): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!isOwner) return fail("forbidden", "Only the file's owner can delete it.", 403);
    const store = this.#store(meta.app);
    if (meta.purging && call !== "_purge") return fail("no-actor", "This file was deleted.", 404);
    if (call === "_delete") {
      const body = (await jsonBody(request)) as { title?: unknown } | null;
      // As it is now: it may have been restored, or deleted for good, while the body came in.
      const now = this.#meta();
      if (!now || now.purging) return fail("no-actor", "This file was deleted.", 404);
      meta = now;
      const title = typeof body?.title === "string" && body.title.trim() ? body.title.trim().slice(0, 200) : null;
      // Again on a file in Trash: the index calls again, for a first try that failed after the runner had it deleted.
      const deleted = meta.deleted ?? Date.now();
      if (meta.deleted === undefined) this.#kv.put("meta", { ...meta, deleted });
      // Trash closes it to the web, as closing does: restored, it is closed, its webhook URL and signed URLs gone.
      this.#kv.delete("open-web");
      this.#kv.delete("hook");
      // A copy or a restore under way ends first, as it would have: ending the facet would cut it off.
      while (this.#copying) await this.#copyingNow();
      // Its live connections end with it, and its invites: nobody can answer one now.
      this.#stopFacet();
      await this.#endAllInvites(meta);
      await store.trash(meta.app, meta.className, meta.name, meta.owner, title, deleted);
      await this.#drive(meta).trash(meta.app, this.#id(meta));
      log("actor-trashed", { app: meta.app, class: meta.className });
      return json({ deleted });
    }
    if (call === "_restore") {
      const { deleted: _, ...rest } = meta;
      this.#kv.put("meta", rest);
      const named = await this.#finishRestore(rest);
      return json({ restored: true, ...(named ? { title: named.name } : {}) });
    }
    // Only what is in Trash once the body is in, whatever list the caller saw, and since when they saw it there
    // (`deleted`): not a file put back and deleted again since. Nothing is awaited between these checks and #purge's
    // mark, so a restore comes either before (refused here) or after (refused above).
    const asked = (await jsonBody(request)) as { deleted?: unknown } | null | undefined;
    // A tab from before the shell sent it, or a body cut short.
    if (typeof asked?.deleted !== "number") return fail("no-time", "Reload Alto and try again. The file wasn't deleted.", 400);
    const now = this.#meta();
    if (!now) return fail("no-actor", "This file was deleted.", 404);
    if (now.deleted === undefined) {
      // Listed in Trash still, it is there by a restore that stopped halfway: finished here, so it leaves the list.
      await this.#finishRestore(now).catch((e) => log("restore-unfinished", { app: now.app, message: e instanceof Error ? e.message : String(e) }));
      return fail("not-in-trash", "This file isn't in Trash, so it wasn't deleted.", 409);
    }
    if (asked.deleted !== now.deleted) return fail("trashed-again", "This file was put back and deleted again since, so it wasn't deleted for good.", 409);
    await this.#purge(now);
    await store.forget(meta.className, meta.name);
    await this.#drive(meta).forget(meta.app, this.#id(meta));
    return json({ purged: true });
  }

  /**
   * What follows once the runner has the file out of Trash. The index goes last: when a step before it fails, the file
   * stays listed in Trash, where Put back does all of it again, as a refused Delete now and the 30-day cleanup do. Each step
   * is left out when the file went back to Trash meanwhile.
   */
  async #finishRestore(meta: Meta): Promise<DriveFile | null> {
    const inTrash = () => this.#meta()?.deleted !== undefined;
    // Its schedules waited in Trash (alarm()): the ones due by now run next.
    await this.#schedules.arm();
    const named: DriveFile | null = inTrash() ? null : ((await this.#drive(meta).restore(meta.app, this.#id(meta))) ?? null);
    if (!inTrash()) await this.#store(meta.app).restore(meta.className, meta.name);
    return named;
  }

  /** Its owner's file tree (drive.ts), which names and places it. */
  #drive(meta: Meta) {
    return this.ctx.exports.Drive.getByName(meta.owner);
  }

  /** Refuses to let anyone else at a draft (people, links, the open web) before its owner saves it; also while the Drive can't say. */
  async #refuseDraft(meta: Meta, before: string): Promise<Response | undefined> {
    try {
      const [named]: (DriveFile | null)[] = await this.#drive(meta).names([{ app: meta.app, id: this.#id(meta) }]);
      return named?.draft ? fail("draft", `Save this file to your Drive before ${before}.`, 409) : undefined;
    } catch {
      return fail("drive-unavailable", "Couldn't check whether this file is saved. Try again.", 503);
    }
  }

  /**
   * Whether this is a draft nobody ever changed, so that New may hand it out again (GET _blank): unsaved and unnamed,
   * opened by no other browser than the one that made it, open nowhere now, no agent or connection on it, and nothing
   * in it. What is in it is read from the file itself, never from a note of its changes, which a restart could lose.
   * Only within BLANK_KNOWN_MS of being made, or last found blank: later, what tells of a change undone may be gone.
   */
  async #blank(meta: Meta): Promise<boolean> {
    const alone = () => {
      const maker = this.#kv.get<Maker>("maker");
      return !this.#open.size && maker !== undefined && Date.now() - maker.at < BLANK_KNOWN_MS ? maker : undefined;
    };
    if (!alone() || this.#agents().list().length || Object.keys(this.#boundConnections()).length) return false;
    const named = await this.#named(meta);
    if (!named?.draft || named.named || named.trashed !== undefined) return false;
    if ((await this.#blobs()).list({ limit: 1 }).length) return false;
    if ((await this.#withFacet((facet) => facet.__altoBlank())) !== true) return false;
    const maker = alone();
    if (maker) this.#kv.put("maker", { ...maker, at: Date.now() } satisfies Maker);
    return maker !== undefined;
  }

  /** The file's entry in its owner's Drive (its name and path); null when it has none or the Drive doesn't answer. */
  async #named(meta: Meta): Promise<(DriveFile & { path?: string[] }) | null> {
    const [named]: ((DriveFile & { path?: string[] }) | null)[] = await this.#drive(meta)
      .names([{ app: meta.app, id: this.#id(meta) }])
      .catch(() => [null]);
    return named ?? null;
  }

  #makerWakes = false;
  /** Wakes the file, at the latest, when "maker" is past its use, to delete it (alarm). Without one it does nothing. */
  async wakeForMaker(): Promise<void> {
    const maker = this.#kv.get<Maker>("maker");
    if (!maker || this.#meta()?.forking) return;
    // In Trash, or with no build, nothing is delivered: its schedules wait with no wake, and one armed here would come every second.
    if (this.#meta()?.deleted !== undefined || !this.#running()) return void this.#kv.delete("maker");
    const set = await this.ctx.storage.getAlarm();
    if (set !== null && set <= maker.at + BLANK_KNOWN_MS) return;
    // By the schedules, whose wake it is (#schedules setAlarm): none is set while one of them runs, and its retry comes first.
    this.#schedules.forget();
    await this.#schedules.arm();
  }

  #id(meta: Meta) {
    return liveWorkerId({ host: "cloud", name: meta.className, key: meta.name });
  }

  /**
   * `user`'s account is deleted (operator.ts), and this file isn't theirs: they leave it as if they had left it
   * themselves, and it forgets their name, picture and that they were ever on it. What they wrote in it stays: it is the
   * file's. Answers whether it knew them.
   */
  async platformForgetPerson(user: string): Promise<boolean> {
    // Its rows from before would come back with the restore, this person among them.
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta || meta.forking || meta.owner === user) return false;
    let knew = false;
    if (user in (this.#kv.get<InviteRecords>("invites") ?? {})) {
      await this.#endInvite(meta, user);
      knew = true;
    }
    if (this.#grants().grants[user]) {
      await this.#setRole(meta, user, null, { type: "left" });
      knew = true;
    }
    for (const g of this.#agents().revokeUser(user)) await this.#agentGone(g);
    for (const key of ["profiles", "profile-lookups", "ever", "grant-via", "join-cap", "ids"]) {
      const { [user]: was, ...rest } = this.#kv.get<Record<string, unknown>>(key) ?? {};
      if (was === undefined) continue;
      this.#kv.put(key, rest);
      knew = true;
    }
    // What the app wasn't told of them yet stays untold: it would name them by their account.
    const drop = <T>(key: string, theirs: (v: T) => boolean) => {
      const all = this.#kv.get<T[]>(key) ?? [];
      if (!all.some(theirs)) return;
      this.#kv.put(key, all.filter((v) => !theirs(v)));
      knew = true;
    };
    drop<string>("agreed", (u) => u === user);
    drop<string>("old-people", (u) => u === user);
    drop<AccessEvent>("access-queue", (e) => e.user === user);
    drop<SessionEvent>("session-events", (e) => e.user === user);
    // A restore must not put this person's events back in the queue.
    for (const [key, told] of this.#kv.list<Told>({ prefix: TOLD })) {
      if ("access" in told && told.access.user === user) {
        this.#kv.delete(key);
        knew = true;
      }
    }
    return knew;
  }

  /** One call into the facet that does nothing but start it, so a new build's onUpgrade runs (#upgraded): false in Trash. */
  async platformWake(): Promise<boolean> {
    const meta = this.#meta();
    if (!meta || meta.forking || meta.deleted !== undefined || !this.#running()) return false;
    await this.#withFacet((facet) => facet.__altoSize());
    return true;
  }

  /** Ends the sign-ins the file holds (env.alto.oauth) at their providers, as it is deleted: best effort, for SIGN_OUT_MS. Answers how many weren't ended there, 1 when it can't say. */
  async #signOutAll(): Promise<number> {
    const running = this.#running();
    if (!running || !declares(running.apis, "sign-in")) return 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("The provider took too long.")), SIGN_OUT_MS)));
    this.#signingOut = true;
    try {
      // Not #withFacet: a newer build's onUpgrade has nothing to do in a file about to go.
      const ending = this.#facet().then((facet) => facet.__altoOAuth("sign-out-all", null, {})) as Promise<{ ended?: number; failed?: number }>;
      const { ended, failed = 0 } = await Promise.race([ending, late]);
      if (ended || failed) log("signed-out-all", { app: running.did, ended, ...(failed ? { failed } : {}) });
      return failed;
    } catch (e) {
      log("sign-out-error", { app: running.did, message: e instanceof Error ? e.message : String(e) });
      return 1;
    } finally {
      clearTimeout(timer);
      this.#signingOut = false;
    }
  }

  /**
   * Trash's 30 days are over, as AppStore's index has it: deletes this LiveWorker for good if they are here too, at
   * `now`. Otherwise it stays, and the answer is since when it is in Trash (null: it isn't, and a restore that stopped
   * halfway is finished), for the index to put right.
   */
  async platformPurge(now?: number): Promise<{ kept: number | null } | undefined> {
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta) return undefined;
    if (!meta.purging && (meta.deleted === undefined || !trashExpired(meta.deleted, now ?? Date.now()))) {
      // An AppStore from before `now` was sent would take any answer for a deletion, and forget the file.
      if (now === undefined) throw new Error("This file's days in Trash aren't over.");
      if (meta.deleted === undefined) await this.#finishRestore(meta);
      return { kept: this.#meta()?.deleted ?? null };
    }
    await this.#purge(meta);
    return undefined;
  }

  /** Its owner's account is deleted (operator.ts): it goes for good now, in Trash or not. Answers how many of its sign-ins (env.alto.oauth) their provider didn't end. */
  async platformPurgeOf(owner: string): Promise<number> {
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta) return 0;
    if (meta.owner !== owner) throw new Error("This file is someone else's: it wasn't deleted.");
    // As if in Trash from here on: nobody on it writes while the rest goes.
    return this.#purge({ ...meta, deleted: meta.deleted ?? Date.now() }, true);
  }

  /**
   * Deletes this LiveWorker and its data for good. Its caller checked that it may, with nothing awaited since: the mark
   * is written before anything else, so no restore gets in while the rest goes. `whole`: it throws, and the file is still there,
   * when its attachments can't go.
   */
  async #purge(meta: Meta, whole = false): Promise<number> {
    this.#kv.put("meta", { ...meta, purging: true } satisfies Meta);
    // A copy being made ends first, so none is left behind.
    while (this.#copying) await this.#copyingNow();
    // Its sign-ins end at their providers, while its app can still say which they are.
    const notEnded = meta.forking ? 0 : await this.#signOutAll();
    // Invites of a file trashed before Trash ended them.
    await this.#endAllInvites(meta);
    // The connections added for it go with it: each adder's account forgets its key or ends its sign-in.
    await this.#dropConnections(meta, Object.keys(this.#boundConnections())).catch((e) => log("connections-drop-error", { message: e instanceof Error ? e.message : String(e) }));
    // The app ends first, so it writes none while its files go.
    this.#stopFacet();
    // Its files go with it (best effort: a bucket that doesn't answer must not keep the LiveWorker alive): all there is under
    // its prefix, whatever the index says, which a restore may have taken back to before some of them (restore.ts).
    if (this.#meta())
      await this.#blobs()
        .then((b) => b.idle())
        .then(async () => deleteAllUnder(this.env.BLOBS, await this.#blobPrefix()))
        .catch((e) => {
          log("blobs-clear-error", { message: e instanceof Error ? e.message : String(e) });
          // Nothing else would find them again: the file stays, to be deleted again.
          if (whole) throw new Error("Its attachments couldn't be deleted.");
        });
    this.#blobStore = undefined;
    this.#deleteFacet("app");
    for (const c of this.#copies()) this.#deleteFacet(copyFacet(c.id));
    this.#deleteGoneCopies();
    this.#dropSpool(this.#kv.get<string>("exporting"));
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    return notEnded;
  }

  // --- Taking the file back to an earlier moment, by whoever runs the cloud: restore.ts's RestoreEntry alone calls these

  /** `error`: why Cloudflare gives no bookmark for `at`. */
  async platformRestoreLook(at: number) {
    const meta = this.#meta();
    if (!meta || meta.purging || meta.forking) throw new Error("There is no such file. One deleted for good can't be taken back.");
    return {
      owner: meta.owner,
      people: Object.keys(this.#grants().grants).length,
      ...(meta.deleted !== undefined ? { inTrash: true } : {}),
      attachments: await this.#blobPrefix(),
      ...(await this.ctx.storage.getBookmarkForTime(at).then((bookmark) => ({ bookmark }), (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }))),
    };
  }

  /**
   * Restore `id`'s rewind: this object starts next as it was at the record's bookmark, and ends, so a call that worked
   * never answers; one that couldn't begin answers why. Nothing else reaches the object meanwhile, so nobody's access
   * changes between the copy of it in the record and the end. Again after that, it does nothing: a second copy would
   * take the rewound rows for today's.
   */
  platformRewind(id: string): Promise<string | undefined> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const kv = this.#kv;
      const bucket = this.env.BLOBS;
      try {
        const record = await readRecord(bucket, id);
        if (record.done || record.carried) return undefined;
        if ((await readShut(bucket))?.id !== id) return "It isn't this restore's turn.";
        if (!this.#meta()) return "The file is gone.";
        this.#endFacet(FACET_RESTARTED);
        const before = await this.ctx.storage.getCurrentBookmark();
        // Gone once the object is rewound: platformRestored tells by it.
        kv.put("restore", { id });
        const carried = [...KEPT_ROWS.map((k): [string, unknown] => [k, kv.get(k)]).filter(([, v]) => v !== undefined), ...kv.list({ prefix: AGENT_PREFIX })];
        await writeRecord(bucket, { ...record, before, carried, running: this.#running() });
        // Failing here, it may be set all the same: the object ends either way, and platformRestored sees which.
        await this.ctx.storage.onNextSessionRestoreBookmark(record.bookmark).catch((e: unknown) => log("restore-rewind-error", { id, message: e instanceof Error ? e.message : String(e) }));
      } catch (e) {
        // The record may have been written all the same: then finish goes on with it.
        if (await readRecord(bucket, id).then((r) => r.carried, () => true)) throw e;
        kv.delete("restore");
        return e instanceof Error ? e.message : String(e);
      }
      return this.ctx.abort(FACET_RESTARTED);
    });
  }

  /**
   * The object is at its moment: whose the file is and who may open it goes back to what it was just before (whoever was
   * removed since stays out, whoever came since stays in, an agent's or a link's end holds), and the app hears of
   * each change its data doesn't know. Then the object ends once more, and with it whatever connected since the rewind;
   * the next call answers "restored". "unchanged": the object isn't rewound, though it ended `tries` times for it. Either
   * answer stays in the mark, so one that got lost is given again.
   */
  async platformRestored(id: string, tries: number): Promise<"restored" | "unchanged"> {
    const kv = this.#kv;
    const under = kv.get<{ id: string; done?: true; unchanged?: true }>("restore");
    if (under?.id === id && under.done) return under.unchanged ? "unchanged" : "restored";
    if (under?.id === id) {
      if (tries <= 3) this.ctx.abort(FACET_RESTARTED);
      kv.put("restore", { id, done: true, unchanged: true });
      return "unchanged";
    }
    log("restore-rewound", { id });
    const record = await readRecord(this.env.BLOBS, id);
    if (!record.carried) throw new Error(`Restore ${id} has no rows to put back.`);
    this.ctx.storage.transactionSync(() => {
      // What agent sessions told since the restore began was told to this object as it is now.
      const told = this.#sessionEvents().filter((e) => (e.since ?? 0) >= startedAt(id));
      const was = this.#grants().grants;
      for (const k of [...KEPT_ROWS, ...[...kv.list({ prefix: AGENT_PREFIX })].map(([k]) => k)]) kv.delete(k);
      for (const [k, v] of record.carried!) kv.put(k, v);
      const waiting = this.#sessionEvents();
      this.#keepSessionEvents([...waiting, ...told.filter((e) => !waiting.some((w) => sameEvent(w, e)))]);
      const now = this.#grants().grants;
      for (const user of new Set([...Object.keys(was), ...Object.keys(now)])) {
        const [had, has] = [was[user], now[user]];
        if (had !== has) this.#queueAccess({ type: !has ? "revoked" : had ? "role" : "granted", user, ...(has ? { role: has } : {}), ...(had ? { was: had } : {}), rev: this.#bump(), at: Date.now() });
      }
    });
    log("restore-access-back", { id });
    // The build it ran then may have been pruned since: the one it ran last takes over, and its onUpgrade runs from "ran".
    const running = this.#running();
    if (record.running && !(running && (await this.#store(record.file.app).get(running.bundleHash)))) kv.put("running", record.running);
    // The alarm is from then, or none: what its schedules missed runs next.
    this.#schedules.forget();
    if (this.#meta()?.deleted === undefined) await this.#schedules.arm();
    kv.put("restore", { id, done: true });
    await this.ctx.storage.sync();
    this.#endFacet(FACET_RESTARTED);
    return this.ctx.abort(FACET_RESTARTED);
  }

  /** Ends restore `id` before its rewind, for good; false once the rewind may be set. One at a time with platformRewind. */
  platformRestoreCancel(id: string): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const record = await readRecord(this.env.BLOBS, id);
      if (record.done || record.carried) return false;
      await writeRecord(this.env.BLOBS, { ...record, done: Date.now(), failed: "It was cancelled." });
      return true;
    });
  }

  /** For a call that would answer from, or write to, rows a restore is about to put back: it fails instead. */
  async #notRestoring(): Promise<void> {
    if (await this.#shut()) throw new FileRestoring();
  }

  /** Whether the file is being restored; undefined until the bucket said so. */
  #shutKnown?: boolean;
  #shutRead?: Promise<void>;
  /** The bucket didn't answer: nobody waits for it again. */
  #shutUnread = false;

  /**
   * Whether the file is being restored (restore.ts): it answers nobody and runs nothing until that is done. Read as the
   * object starts (constructor), and once that says no, never again: a restore ends the object. Only a file that is
   * shut reads it again at each call, and so opens as soon as the restore is done. A bucket that doesn't answer in time
   * shuts no file: the calls go ahead beside the read (a new one when it failed), and a yes that comes late still
   * shuts the file and ends what they opened.
   */
  async #shut(): Promise<boolean> {
    if (this.#shutKnown === false || !this.#meta()) return false;
    this.#shutRead ??= isShut(this.env.BLOBS, this.#name()).then((shut) => {
      this.#shutRead = undefined;
      if (shut && this.#shutUnread) this.#endFacet(FACET_RESTARTED);
      this.#shutUnread = shut === undefined;
      this.#shutKnown = shut;
    });
    if (!this.#shutUnread) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((done) => (timer = setTimeout(() => ((this.#shutUnread = true), done()), SHUT_READ_MS)));
      await Promise.race([this.#shutRead, late]);
      clearTimeout(timer);
    }
    return this.#shutKnown === true;
  }

  #stopFacet() {
    this.#endFacet("deleted");
    this.#facetBuild = undefined;
  }

  /** Deletes a facet of this file's with all it holds. */
  #deleteFacet(name: string) {
    try {
      this.ctx.facets.delete(name);
    } catch {
      // It never ran.
    }
  }

  /** Ends the running facet, and the streams it answered (#cutStreams). */
  #endFacet(reason: string) {
    this.#ended++;
    try {
      this.ctx.facets.abort("app", new Error(reason));
    } catch {
      // Not running.
    }
    this.#attached = false;
    // An attach still under way is the ended one's: the next facet gets its own.
    this.#attaching = undefined;
    this.#cutStreams();
  }

  /** How often this runner ended its facet: a call sees whether another one did meanwhile (#withFacet). */
  #ended = 0;

  /**
   * The last resort for a facet that never stays attached (#withFacet): this whole object starts anew, as a deploy makes
   * it, which ends its open streams. What it keeps is in its storage, queued events and schedules too; an alarm it cuts
   * off is run again by the platform. Once in RESET_EVERY_MS at most, which its storage remembers: if that didn't help,
   * the calls are refused, and the log says so. Calls that find it so meanwhile wait for the same one, so each is cut off
   * by it, and its next try reaches the new object.
   */
  #startAnew(app: string): Promise<void> {
    return (this.#startingAnew ??= this.#resetOnce(app).finally(() => (this.#startingAnew = undefined)));
  }
  #startingAnew?: Promise<void>;

  async #resetOnce(app: string): Promise<void> {
    const last = this.#kv.get<number>("started-anew");
    if (last !== undefined && Date.now() - last < RESET_EVERY_MS) return this.#sayStuck("facet-stuck-error", app, "A facet doesn't stay attached, and starting the object anew didn't help: its calls are refused.");
    this.#kv.put("started-anew", Date.now());
    this.#sayStuck("facet-stuck-error", app, "A facet doesn't stay attached: the object starts anew.");
    // Before the abort, which drops what isn't written yet.
    await this.ctx.storage.sync();
    this.ctx.abort(new Error(FACET_RESTARTED));
  }

  /** Logs what every call of a file may come by, such as the above, at most once in RESET_EVERY_MS. `once`: what counts as the same; one of a few words, since they are kept. */
  #sayStuck(event: string, app: string, message: string, once = message) {
    const said = this.#kv.get<Record<string, number>>("said-stuck") ?? {};
    if (Date.now() - (said[once] ?? 0) < RESET_EVERY_MS) return;
    this.#kv.put("said-stuck", { ...said, [once]: Date.now() });
    log(event, { app, message });
  }

  /**
   * Ends every stream a facet answered (#track), when that facet is gone, so their clients reconnect to the next one
   * and resume from their cursors. The abort alone leaves them open: on Cloudflare an MCP event stream outlived its
   * facet's upgrade by minutes, the old build still beating, while the new one handled the file's changes.
   */
  #cutStreams() {
    for (const cut of [...this.#open]) cut();
  }

  async #info(meta: Meta, user: string, cap?: Role) {
    const running = this.#running();
    const pending = this.#pending();
    const isOwner = meta.owner === user && !cap;
    const g = this.#grants();
    const address = await this.#addressOf(meta);
    return {
      id: this.#id(meta),
      className: meta.className,
      owner: meta.owner,
      isOwner,
      // Who is asking: the Share sheet tells their own agents from others'.
      me: user,
      roles: cap ? rolesOf(g, user).slice(0, 1).map((r) => capRole(cap, r)) : rolesOf(g, user),
      grants: isOwner ? g.grants : undefined,
      // Open to the web: its address, for the app to show its members.
      openWeb: await this.#openWebState(meta, { address }),
      // Its address, for whoever may open it: what an agent or a CLI names it by. None while it has none.
      ...(address ? { address } : {}),
      // Room for its blobs, and the most this host gives (Alto's prompt asks for more within it).
      storage: (await this.#blobs()).room(),
      running: running && { version: running.version, build: running.build, hash: running.bundleHash },
      // What this file's host does that one from before didn't: "file-fetch", it takes and makes calls from other
      // files of its app (env.alto.files.fetch).
      features: ["file-fetch"],
      pending: pending && {
        version: pending.version,
        build: pending.build,
        hash: pending.hash,
        by: pending.by,
        denied: pending.denied === true,
        ...(pending.reaches?.length ? { reaches: pending.reaches } : {}),
      },
    };
  }

  // --- Version gate and upgrades

  /**
   * Decides which backend version serves this client: the build that made the instance runs it (one that never ran starts on the first client's); a newer
   * client upgrades it only if the running version's own feed lists that
   * version, or the owner approves (a user's own instance: implicitly). Answers the refusal; nothing lets it through.
   */
  async #gate(call: KeptCall, isOwner: boolean): Promise<Response | undefined> {
    const { version, build, hash } = call.client;
    const client: Release = { version, build };
    // A CLI carries no bundle: the build the LiveWorker runs serves it, and it never starts one (#followFeeds may have moved it to its feed's newest).
    // The host's own call for an OS role (Call.serving) carries none either, nor another file's call (Call.from).
    if ((call.via === "cli" || call.agent || call.serving || call.session || call.beside || call.from) && !hash) {
      if (this.#running()) return;
      return fail("not-started", "Open this file in Alto once; a CLI can't start its LiveWorker.", 409);
    }
    if (!version || !hash) {
      return fail("client-version", "Send x-alto-client-version and x-alto-client-hash.", 400);
    }
    let running = this.#running();
    const store = this.#store(call.app);
    if (!running) {
      const record: Deployed | null = await store.get(hash);
      if (!record) {
        return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash });
      }
      this.#kv.put("running", record);
      log("instance-started", { app: call.app, version: record.version });
      return;
    }
    if (hash !== running.bundleHash && releaseLess(releaseOf(running), client)) {
      const upgraded =
        (await this.#upgradeFromFeed(running, client, hash).catch((e) => {
          log("feed-error", { app: call.app, message: e instanceof Error ? e.message : String(e) });
          return false;
        })) ||
        // The owner's own newer client is the owner's approval (a DID document that can't be read: asked again next time).
        (isOwner && (await this.#upgradeTo(hash, "owner", true).catch((e) => {
          if (e instanceof IdentityOffline) return false;
          throw e;
        })));
      // Another request may have upgraded the LiveWorker while this one waited: re-read before asking anyone.
      running = this.#running()!;
      const pending = this.#pending();
      if (!upgraded && hash !== running.bundleHash && releaseLess(releaseOf(running), client)) {
        if (!pending || pending.hash !== hash) {
          const record: Deployed | null = await store.get(hash);
          if (!record) {
            return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash });
          }
          const reaches = addedHosts(running.network, storedDeployed(record).network);
          this.#kv.put("pending", { hash, version, build, by: call.user, ...(reaches.length ? { reaches } : {}) } satisfies Pending);
        }
        const now = this.#kv.get<Pending>("pending")!;
        const runs = releaseLabel(releaseOf(running));
        const wants = releaseLabel(client);
        const reaching = now.reaches?.length ? `, which wants to reach ${hostsText(now.reaches)}` : "";
        return fail(
          now.denied ? "upgrade-denied" : "upgrade-pending",
          now.denied ? `This live file runs ${runs}; its owner declined ${wants}.` : `This live file runs ${runs}; its owner must approve ${wants}${reaching}.`,
          409,
          {
            running: running.version,
            runningBuild: running.build,
            requested: version,
            requestedBuild: build,
            canApprove: isOwner,
            ...(now.reaches?.length ? { reaches: now.reaches } : {}),
          },
        );
      }
    }
  }

  /**
   * Upgrades if a trusted feed lists the client's build. The host reads the feed itself. One that lists it is enough: a
   * feed that can't be read throws only when no other does.
   */
  async #upgradeFromFeed(running: Deployed, client: Release, clientHash: string): Promise<boolean> {
    const key = `${running.bundleHash}:${client.build ?? ""}:${client.version}`;
    if ((this.#feedChecked.get(key) ?? 0) > Date.now() - 60_000) return false;
    this.#feedChecked.set(key, Date.now());
    const said = await readFeeds(this.env, this.ctx.exports, await trustedFeeds(this.env, this.ctx.exports, running));
    for (const { feed, entries } of said) {
      const entry = entries?.find((e) => sameRelease(e, client));
      if (!entry) continue;
      const refused = listedKey(entry);
      if (this.#feedRefused.has(refused)) return false;
      let hash: string;
      try {
        hash = await this.#storeListed(running, entry, clientHash);
      } catch (e) {
        if (e instanceof ListedBundleRefused) this.#feedRefused.add(refused);
        throw e;
      }
      return this.#upgradeTo(hash, `feed ${feed}`);
    }
    const failed = feedFailure(said);
    if (failed) throw failed;
    return false;
  }

  /**
   * A feed entry's bundle in this app's store, fetched when it isn't there
   * (AppStore.put verifies its signature): its hash. Throws
   * ListedBundleRefused when the bundle isn't what the feed says.
   */
  async #storeListed(running: Deployed, entry: UpdateEntry, clientHash?: string): Promise<string> {
    const store = this.#store(this.#meta()!.app);
    if (entry.hash && (clientHash === undefined || entry.hash === clientHash) && (await store.get(entry.hash))) return entry.hash;
    const bytes = await getPublic(this.env, entry.src, BUNDLE_MAX_BYTES, 60_000).catch((e: unknown) => {
      // It is read in one request here, so a bigger build is skipped like a refused one, not asked for again.
      throw e instanceof TooBig ? new ListedBundleRefused(`the feed's bundle is over ${BUNDLE_MAX_BYTES >> 20} MB, the most a LiveWorker follows`) : e;
    });
    const res: Response = await store.fetch(
      new Request(`https://store/put?did=${encodeURIComponent(running.did)}`, { method: "POST", body: bytes as BodyInit }),
    );
    const out = (await res.json()) as { hash?: string; version?: string; build?: number; message?: string };
    if (res.status >= 500) throw new Error(`the store couldn't take the feed's bundle: ${out.message}`);
    if (!res.ok || !out.hash) throw new ListedBundleRefused(`the feed's bundle was refused: ${out.message}`);
    if (out.version !== entry.version || out.build !== entry.build) {
      throw new ListedBundleRefused(`the feed lists ${releaseLabel(entry)} but its bundle is ${releaseLabel({ version: out.version, build: out.build })}`);
    }
    if (entry.hash && entry.hash !== out.hash) throw new ListedBundleRefused("the feed's hash does not match its bundle");
    return out.hash;
  }

  /**
   * Moves the LiveWorker to the newest build its running build's trusted feeds
   * list above the highest it ran, by the rules a page's newer build
   * follows (#upgradeTo: the keys must follow from the running build's, the
   * release must be higher). A listed build that is refused (another signer,
   * a bundle that isn't what the feed says) is skipped for the next one
   * down; nothing below the running build is ever tried. True if it
   * upgraded. A feed or DID document that can't be read throws: it may list a
   * newer one. Nothing changed, and the caller tries again later.
   */
  async #upgradeToNewest(running: Deployed, feeds: string[]): Promise<boolean> {
    const said = await readFeeds(this.env, this.ctx.exports, feeds);
    const failed = feedFailure(said);
    if (failed) throw failed;
    const listed = said.flatMap((s) => s.entries ?? []).filter((e) => releaseLess(running.highest, e));
    listed.sort((a, b) => compareReleases(b, a));
    for (const entry of listed) {
      const key = listedKey(entry);
      if (this.#feedRefused.has(key)) continue;
      let hash: string;
      try {
        hash = await this.#storeListed(running, entry);
      } catch (e) {
        if (!(e instanceof ListedBundleRefused)) throw e;
        log("feed-bundle-refused", { app: running.did, version: entry.version, build: entry.build, message: e.message });
        this.#feedRefused.add(key);
        continue;
      }
      if (await this.#upgradeTo(hash, "feed (newest listed)")) return true;
      // Another request moved it meanwhile: the next check starts from there.
      if (this.#running()!.bundleHash !== running.bundleHash) return false;
      this.#feedRefused.add(key);
    }
    return false;
  }

  /**
   * On a request, at most once per FEED_MEMO_MS: tells the app's store which
   * feeds the running build trusts (it polls them from then on), and reads
   * them here too, so a request that finds the LiveWorker behind (a CLI's
   * included) moves it first. A feed that can't be read, or an upgrade that
   * fails, leaves the running build serving.
   */
  async #followFeeds(app: StorageDid) {
    const running = this.#running();
    if (!running || this.#newestChecked > Date.now() - FEED_MEMO_MS) return;
    this.#newestChecked = Date.now();
    try {
      const feeds = await trustedFeeds(this.env, this.ctx.exports, running, true);
      await this.#store(app).watchFeeds(app, feeds);
      await this.#upgradeToNewest(running, feeds);
    } catch (e) {
      log("feed-error", { app, message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** The bundles this LiveWorker runs or waits on its owner to approve: the app's store never prunes them (AppStore.#makeRoom). */
  platformBundlesInUse(): string[] {
    return [this.#running()?.bundleHash, this.#kv.get<Pending>("pending")?.hash].filter((h): h is string => !!h);
  }

  /**
   * The app's store saw a new build in a feed (AppStore.#pollFeeds): moves
   * to the newest one this LiveWorker's own trusted feeds list, if any. Throws
   * when a feed can't be read (the store asks again).
   */
  async platformFeedCheck(): Promise<"upgraded" | "current" | "idle"> {
    const meta = this.#meta();
    const running = this.#running();
    if (!meta || meta.deleted !== undefined || !running) return "idle";
    this.#newestChecked = Date.now();
    return (await this.#upgradeToNewest(running, await trustedFeeds(this.env, this.ctx.exports, running, true))) ? "upgraded" : "current";
  }

  /**
   * Switches the instance to a stored bundle: the DID's current keys must
   * include a signer, and the version must be higher. A build whose alto.network lists a host the running one doesn't
   * moves it only when the owner said so (`ownerSaid`: their own newer client, or their approval) and their shell said
   * they allowed those hosts (server-network.ts), which an app a link brought hasn't been until they press in it: a
   * feed or a link alone never widens what the file's backend may reach. Its
   * onUpgrade runs before the next call into the facet (#upgraded), whichever call that is. False when refused; throws
   * IdentityOffline when the DID document can't be read, so no caller counts that as a refusal.
   */
  async #upgradeTo(hash: string, reason: string, ownerSaid = false): Promise<boolean> {
    const running = this.#running()!;
    const stored: Deployed | null = await this.#store(this.#meta()!.app).get(hash);
    const record = stored && storedDeployed(stored);
    if (!record || !releaseLess(running.highest, releaseOf(record))) return false;
    const added = addedHosts(running.network, record.network).length;
    const allowed = !added || (ownerSaid && !(await this.#store(this.#meta()!.app).unallowedServerHosts(this.#meta()!.owner, record.network)).length);
    if (!allowed) {
      log("upgrade-held", { app: record.did, version: record.version, build: record.build, reason, hosts: added });
      return false;
    }
    let identity;
    try {
      identity = await checkIdentity(record.did, record.identity.signers, { fetcher: didFetcher(this.env, this.ctx.exports) });
    } catch (e) {
      if (e instanceof PublisherUnavailableError) throw new IdentityOffline(e.message);
      if (e instanceof IdentityError) {
        log("upgrade-refused", { app: record.did, version: record.version, message: e.message });
        return false;
      }
      throw e;
    }
    // A concurrent request switched the instance while the identity check ran: one upgrade.
    const now = this.#running()!;
    if (now.bundleHash !== running.bundleHash) return now.bundleHash === record.bundleHash;
    const next: Deployed = { ...record, identity, highest: releaseOf(record) };
    this.#kv.put("running", next);
    this.#kv.delete("pending");
    log("upgraded", { app: record.did, from: running.version, to: record.version, reason });
    return true;
  }

  /** The waiting update request, if it is still above what this instance has run (a stale one is dropped). */
  #pending(): Pending | undefined {
    const pending = this.#kv.get<Pending>("pending");
    const running = this.#running();
    if (pending && running && !releaseLess(running.highest, { version: pending.version, build: pending.build })) {
      this.#kv.delete("pending");
      return undefined;
    }
    return pending;
  }

  async #upgradeCall(request: Request, meta: Meta, isOwner: boolean): Promise<Response> {
    const pending = this.#pending();
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!isOwner) return fail("forbidden", "Only the live file's owner can approve updates.", 403);
    if (!pending) return fail("none", "No update is waiting.", 404);
    const body = (await jsonBody(request)) as { approve?: unknown } | null;
    if (body?.approve === true) {
      let ok: boolean;
      try {
        ok = await this.#upgradeTo(pending.hash, "approved", true);
      } catch (e) {
        if (e instanceof IdentityOffline) return fail("identity-offline", "The app's identity couldn't be checked just now; try again.", 503);
        throw e;
      }
      if (!ok) return fail("upgrade-refused", "That version can't run here: it isn't newer than this one, its publisher's keys don't match, or you haven't allowed the hosts it wants to reach in Alto.", 409);
      return json({ upgraded: true, version: pending.version });
    }
    this.#kv.put("pending", { ...pending, denied: true });
    log("upgrade-denied", { app: meta.app, version: pending.version });
    return json({ upgraded: false });
  }

  // --- Fork: a copy of this file as a new one (fork.ts, fork-copy.ts)

  /** This file's database being copied for a fork, download or history, restored, or measured (#asCopier): the app's facet doesn't start meanwhile (#facet). */
  #copying?: Promise<unknown>;
  /** The copy under way, to wait for however it ends. */
  #copyingNow(): Promise<unknown> | undefined {
    return this.#copying?.catch(() => {});
  }

  /** This file's facet (or `name`, a copy's) as the copier: the platform's own class over the facet's storage, with no app code and no network. */
  #copier(name = "app"): CopierStub {
    return this.ctx.facets.get(name, async () => {
      const worker = this.env.LOADER.get(`alto-copier:${configVersion({ COPIER })}`, async () => ({
        compatibilityDate: COMPATIBILITY_DATE,
        mainModule: "copier.js",
        modules: { "copier.js": { js: COPIER } },
        globalOutbound: null,
      }));
      return { class: worker.getDurableObjectClass(COPIER_CLASS) };
    }) as unknown as CopierStub;
  }

  /** Ends the facet, whichever class it runs. */
  #stopCopier(name = "app") {
    try {
      this.ctx.facets.abort(name, new Error(FACET_RESTARTED));
    } catch {
      // Not running.
    }
  }

  /**
   * Runs `fn` over this file's database with the app stopped, so what is read is one moment of it: the app's facet
   * ends (its calls in flight fail as a restart does, and are tried again), the copier runs in its place, and the app
   * starts again on the next call once `fn` is done.
   */
  async #asCopier<T, Stub = CopierStub>(fn: (copier: Stub) => Promise<T>, copier: () => unknown = () => this.#copier()): Promise<T> {
    while (this.#copying) await this.#copyingNow();
    const run = (async () => {
      this.#endFacet(FACET_RESTARTED);
      this.#facetBuild = undefined;
      try {
        return await fn(copier() as Stub);
      } finally {
        this.#stopCopier();
      }
    })();
    this.#copying = run;
    try {
      return await run;
    } finally {
      if (this.#copying === run) this.#copying = undefined;
    }
  }

  /** Another file: of this app (meta.app), or of the app a fork goes to, mapped in #forkCall (did-alias.ts). */
  #runner(file: FileName & { app: StorageDid }) {
    return appRunner(this.ctx.exports, file.app, file);
  }

  /**
   * POST _fork (fork.ts): a copy of this file as a new one its owner owns, under this app or a fork of it. The first
   * call makes the new file's runner, copies the database in one go and starts on the blobs; while blobs are left it
   * answers 202 { fork }, and the same call with that `fork` goes on. 201 with the new file once it is whole: only
   * then is it in the owner's files. This file is only read.
   */
  async #forkCall(request: Request, meta: Meta, call: Call, isOwner: boolean): Promise<Response> {
    const refused = forkCaller(request.method, isOwner);
    if (refused) return fail(refused.code, refused.message, refused.status);
    const body = await jsonBody(request);
    if (body === undefined) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
    const ask = forkAsk(body);
    if (!ask) return fail("bad-request", "Send { app?, hash? }, or { app?, fork } to go on with one.", 400);
    const from: FileName & { app: StorageDid } = { app: meta.app, className: meta.className, name: meta.name };
    if (ask.app !== undefined && !parseDid(ask.app)) return fail("bad-request", "app is the DID of the app the copy belongs to.", 400);
    // The DID the copy's data is kept under (did-alias.ts), as for any file.
    const app = ask.app === undefined ? meta.app : await storageDid(this.ctx.exports, ask.app);
    let to: FileName & { app: StorageDid };
    if (ask.fork) {
      const ref = parseLiveWorkerId(ask.fork);
      if (!ref || ref.host !== "cloud" || ref.name !== meta.className) return fail("no-fork", "No such fork is under way.", 404);
      to = { app, className: meta.className, name: ref.key };
    } else {
      const hash = app === meta.app ? (this.#running()?.bundleHash ?? call.client.hash) : ask.hash;
      const record: Deployed | null = hash && BUNDLE_HASH.test(hash) ? await this.#store(app).get(hash) : null;
      if (!record) return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash: hash ?? "" });
      // By the DID each keeps its files under: a build made since the app moved names its new one (did-alias.ts).
      const kept = (did: string) => storageDid(this.ctx.exports, did);
      const asKept = { backend: record.backend, did: await kept(record.did), heritage: await Promise.all((record.heritage ?? []).map(async (h) => ({ ...h, did: await kept(h.did) }))) };
      const no = forkTarget(meta.app, meta.className, asKept);
      if (no) return fail(no.code, no.message, no.status);
      const over = await overFiles(this.ctx.exports, meta.owner);
      if (over) return over;
      to = { app, className: meta.className, name: randomId(16) };
      const target = this.#runner(to);
      const named = await this.#idsOf([meta.owner, ...Object.keys(this.#ever()), ...(this.#kv.get<string[]>("old-people") ?? [])]);
      // Another app gets the owner's id alone (people.ts), before anything there is about them.
      const own = named[meta.owner]!;
      const ids = app === meta.app ? named : { [meta.owner]: own };
      if (app !== meta.app) await this.#store(app).adoptPerson(meta.owner, own);
      const began: boolean = await target.platformForkBegin(to, meta.owner, record, from, this.#kv.get<Ran>("ran") ?? null, (await this.#blobs()).room().bytes, ids);
      if (!began) return fail("exists", "This live file exists already.", 409);
      try {
        const sink: CopySink = {
          create: (...args) => target.platformForkCopy(from, "create", args),
          write: (...args) => target.platformForkCopy(from, "write", args),
          put: (...args) => target.platformForkCopy(from, "put", args),
          finish: (...args) => target.platformForkCopy(from, "finish", args),
        };
        const copied = await this.#asCopier((mine) => copyDatabase(mine, sink));
        log("fork-copied", { app: meta.app, to: app, class: meta.className, ...copied });
      } catch (e) {
        log("fork-failed", { app: meta.app, to: app, message: e instanceof Error ? e.message : String(e) });
        await target.platformForkAbandon(from).catch(() => {});
        return fail("fork-failed", "Couldn't copy this file. Nothing was made. Try again.", 500);
      }
    }
    const target = this.#runner(to);
    const id = liveWorkerId({ host: "cloud", name: to.className, key: to.name });
    const blobs: { done: boolean } | null = await target.platformForkBlobs(from, FORK_PARTS);
    if (!blobs) return fail("no-fork", "No such fork is under way.", 404);
    if (!blobs.done) return json({ fork: id }, 202);
    const named = await this.#named(meta);
    // A fork of the app takes over where the person was: their home file's copy is the fork's home file.
    const home = app !== meta.app && (await this.#store(meta.app).homeOf(meta.owner).catch(() => null))?.name === meta.name;
    const made: { title: string } | { error: string; message: string; status: number } | null = await target.platformForkFinish(from, named?.name ?? meta.className, named?.folder, home);
    if (!made) return fail("no-fork", "No such fork is under way.", 404);
    if ("error" in made) return fail(made.error, made.message, made.status);
    log("forked", { app: meta.app, to: app, class: meta.className });
    return json({ id, name: to.className, app, role: "owner", title: made.title }, 201);
  }

  /** A fork's first step, on the new file's runner: it is `to`, `owner`'s, on the build `record`, with the room and the "ran" build of the file it is copied from. False if a file is here already. */
  async platformForkBegin(to: FileName, owner: string, record: Deployed, from: FileName, ran: Ran | null, room: number, ids: Record<string, string> = {}): Promise<boolean> {
    if (this.#meta()) return false;
    // The copied data names people as the app it comes from does: in a duplicate they all keep those ids, in a fork of the
    // app its owner alone (people.ts).
    this.#kv.put("ids", ids);
    this.#kv.put("old-people", []);
    // The forking runner mapped it (#forkCall); mapped again here, as any DID this runner is handed.
    this.#kv.put("meta", { ...to, app: await storageDid(this.ctx.exports, to.app), owner, forking: { from, started: Date.now() } } satisfies Meta);
    this.#kv.put("running", record);
    // The build its data last ran on: the fork's first call runs the app's onUpgrade from there, as an update would.
    if (ran) this.#kv.put("ran", ran);
    if (room > BLOB_LIMITS.totalBytes) {
      const blobs = await this.#blobs();
      blobs.setRoom(Math.min(room, blobs.room().most));
    }
    await this.ctx.storage.setAlarm(Date.now() + FORK_ABANDONED_MS);
    this.#schedulesOnce?.forget();
    return true;
  }

  /** The fork under way here from `from`, or nothing: every later step names the file it copies. */
  #forking(from: FileName): Meta | undefined {
    const meta = this.#meta();
    return meta?.forking && sameFile(meta.forking.from, from) ? meta : undefined;
  }

  /** One call into this fork's copier (fork-copy.ts copyDatabase). */
  async platformForkCopy(from: FileName, method: keyof CopySink, args: unknown[]): Promise<unknown> {
    if (!this.#forking(from)) throw new Error("No such fork is under way.");
    return (this.#copier()[method] as (...a: unknown[]) => Promise<unknown>)(...args);
  }

  /** The fork didn't work: nothing of it stays. */
  async platformForkAbandon(from: FileName): Promise<void> {
    const meta = this.#forking(from);
    if (!meta) return;
    this.#stopCopier();
    await this.#purge(meta);
  }

  /**
   * A page of this file's blobs for a fork of it, oldest first (Blobs.list), each with the object that holds its
   * first part (`first`; a build from before it sends none, and every first part was then at <key>/0).
   */
  async platformForkBlobIndex(after: { at: number; key: string } | undefined, limit: number): Promise<(BlobInfo & { first?: string })[]> {
    const blobs = await this.#blobs();
    return blobs.list({ after, limit }).map((info) => ({ ...info, first: blobs.partName(info, 0) }));
  }

  /**
   * Copies up to `budget` parts of the blobs of the file this fork is of, from where the last call stopped: each
   * blob's parts, then its row. A blob that went from that file meanwhile is left out. `done` once none is left.
   */
  async platformForkBlobs(from: FileName, budget: number): Promise<{ done: boolean } | null> {
    const meta = this.#forking(from);
    if (!meta) return null;
    // The file this is a fork of, as the forking runner named it: mapped, as any DID this runner is handed.
    const file = { ...from, app: await storageDid(this.ctx.exports, from.app) };
    const source = this.#runner(file);
    const theirs = r2Objects(this.env.BLOBS, await sha256Hex(new TextEncoder().encode(instanceName(file.app, file))));
    const mine = await this.#blobs();
    let { after, part = 0 } = meta.forking!.blobs ?? {};
    const keep = () => this.#kv.put("meta", { ...this.#meta()!, forking: { ...meta.forking!, blobs: { ...(after ? { after } : {}), ...(part ? { part } : {}) } } });
    for (;;) {
      const page: (BlobInfo & { first?: string })[] = await source.platformForkBlobIndex(after, 50);
      if (!page.length) return { done: true };
      for (const info of page) {
        let gone = false;
        for (; part < info.parts; part++) {
          if (budget-- <= 0) {
            keep();
            return { done: false };
          }
          const bytes = await theirs.get(part === 0 && info.first ? info.first : `${info.key}/${part}`);
          if (!bytes) {
            gone = true;
            break;
          }
          // Given up meanwhile (#purge).
          if (!this.#forking(from) || this.#meta()!.purging) return null;
          await mine.adoptPart(info.key, part, bytes);
        }
        if (gone) await mine.dropParts(info.key, part);
        else mine.adopt(info);
        after = { at: info.at, key: info.key };
        part = 0;
        keep();
      }
    }
  }

  /**
   * The fork is whole: it becomes its owner's file, named after the one it is a copy of ("Plan (2)"), with one member.
   * Over the owner's quota of files, nothing of it stays.
   */
  async platformForkFinish(from: FileName, title: string, folder: string | undefined, home: boolean): Promise<{ title: string } | { error: string; message: string; status: number } | null> {
    const meta = this.#forking(from);
    if (!meta) return null;
    this.#stopCopier();
    const store = this.#store(meta.app);
    if (!(await store.claimLiveWorker(meta.className, meta.name, meta.owner))) {
      await this.#purge(meta);
      return { error: "quota", message: full(), status: 507 };
    }
    const id = this.#id(meta);
    let named: DriveFile;
    try {
      named = await this.#drive(meta).add(meta.app, id, title, folder ?? ROOT);
    } catch {
      await store.forget(meta.className, meta.name);
      await this.#purge(meta);
      return { error: "drive-unavailable", message: "Couldn't make the file. Try again.", status: 503 };
    }
    const { forking: _, ...file } = meta;
    this.#kv.put("meta", file);
    await this.ctx.storage.deleteAlarm();
    this.#schedulesOnce?.forget();
    const room = (await this.#blobs()).room().bytes;
    if (room > BLOB_LIMITS.totalBytes) await store.setStorage(meta.className, meta.name, room).catch(() => {});
    if (home) await store.setHome(meta.owner, meta.className, meta.name).catch(() => {});
    await this.ctx.exports.Inbox.getByName(meta.owner).noteApp(meta.app).catch(() => {});
    return { title: named.name };
  }

  // --- History: copies of this file from before each update and each restore, and going back to one (history.ts)

  /** This file's copies, newest first. */
  #copies(): FileCopy[] {
    return this.#kv.get<FileCopy[]>("copies") ?? [];
  }

  /** GET _history: the file's copies. POST { restore }: its data is that copy's again, for everyone on it, and `undo` is the copy of what it was. */
  async #historyCall(request: Request, meta: Meta, isOwner: boolean): Promise<Response> {
    const refused = historyCaller(request.method, isOwner, this.#running());
    if (refused) return fail(refused.code, refused.message, refused.status);
    if (request.method === "GET") return json({ copies: this.#copies().map(shownCopy) });
    const body = (await jsonBody(request)) as { restore?: unknown } | null | undefined;
    if (typeof body?.restore !== "string") return fail("bad-request", "Send { restore: <a copy's id> }.", 400);
    return this.#asCopier(async () => {
      // Again after the waits above: the file may have gone to Trash meanwhile.
      this.#mayRun();
      const copy = this.#copies().find((c) => c.id === body.restore);
      if (!copy) return fail("no-copy", "That copy isn't kept any more.", 404);
      let undo: FileCopy | undefined;
      let ready = false;
      try {
        const { tables } = await this.#copier(copyFacet(copy.id)).schema();
        if (tables.length !== copy.tables) throw new Error("The copy isn't whole.");
        undo = await this.#keepCopy("restore");
        await this.#putBack(copy, () => (ready = true));
      } catch (e) {
        // Nothing went in: another copy of the file as it is would only take the room of an older one.
        if (undo && !ready) this.#forgetCopy(undo.id);
        log("restore-failed", { app: meta.app, message: e instanceof Error ? e.message : String(e) });
        return fail("restore-failed", "Couldn't restore that copy. Nothing was changed. Try again.", 500);
      } finally {
        this.#stopCopier(copyFacet(copy.id));
      }
      await this.#tendCopies();
      return json({ restored: shownCopy(copy), undo: shownCopy(undo) });
    });
  }

  /** Copies the file as it is now, the app stopped (#asCopier), into a facet of its own. On the list only once it is whole. */
  async #keepCopy(why: FileCopy["why"], to?: Deployed): Promise<FileCopy> {
    const began = Date.now();
    this.#deleteGoneCopies();
    const id = randomId(12);
    // Until it is whole, it is one to delete: one cut off goes with the next.
    this.#kv.put("copies-gone", [id]);
    // This data has all the app was told so far, but what still waits to be.
    const told = this.#kv.get<number>("told") ?? 0;
    for (const access of this.#kv.get<AccessEvent[]>("access-queue") ?? []) this.#addTold({ access });
    for (const { kind, session, at } of this.#sessionEvents()) if (kind === "ended") this.#addTold({ session: { session, at } });
    const into = this.#copier(copyFacet(id));
    try {
      const { tables } = await copyDatabase(this.#copier(), into);
      const ran = this.#kv.get<Ran>("ran");
      const copy: FileCopy = { id, at: Date.now(), why, ...(to ? { to: releaseOf(to) } : {}), ...(ran ? { ran } : {}), told, tables, bytes: await into.size() };
      this.#kv.put("copies", [copy, ...this.#copies()]);
      this.#kv.delete("copies-gone");
      log("file-copied", { app: this.#meta()?.app, why, bytes: copy.bytes, ms: Date.now() - began });
      return copy;
    } finally {
      this.#stopCopier(copyFacet(id));
      this.#deleteGoneCopies();
    }
  }

  /**
   * The file's data becomes the copy's (never its vault), in one transaction of the facet's (fork-copy.ts replace): cut
   * off or failed, the file is as it was, whichever version of this code runs next.
   */
  async #putBack(copy: FileCopy, ready: () => void): Promise<void> {
    const began = Date.now();
    // Started again: this one read the file for the copy of what it is now.
    this.#stopCopier();
    await this.#copier().replace(
      new CopyReader(this.#copier(copyFacet(copy.id)), () => {
        // Here, before the data is in for good: cut off in between, newer data has onUpgrade run on it once more, which a
        // hook allows for. The other way round, older data would never have it. The next call runs the running build's from
        // the build this data last ran on (#upgraded); the data as it is then is in the copy already (#dataFirst).
        if (copy.ran) this.#kv.put("ran", copy.ran);
        // The update's room must come from the restored data (#updateUnmeasured).
        this.#kv.delete("update-room");
        this.#kv.delete("size");
        if (copy.ran && copy.ran.bundleHash !== this.#running()?.bundleHash) this.#kv.put("ran-kept", copy.ran.bundleHash);
        else this.#kv.delete("ran-kept");
        this.#tellAgain(copy.told);
        ready();
      }),
    );
    log("file-restored", { app: this.#meta()?.app, why: copy.why, from: copy.at, ms: Date.now() - began });
    this.#changes = undefined;
    this.#writes = 0;
    this.#changedAt = Date.now();
    this.#tellUpdated();
  }

  /**
   * Keeps what the app is told, while the file has copies. An app may keep access of its own in its data: Forge deletes a
   * person's git tokens as they lose access, and a copy from before has them still. So a restore tells it all again that
   * the copy's data has not heard, in order, before the app's next request (#deliverAccess, #deliverSessionEvents).
   */
  #noteTold(told: Told) {
    if (this.#copying || this.#copies().length) this.#addTold(told);
  }
  #addTold(told: Told) {
    const n = (this.#kv.get<number>("told") ?? 0) + 1;
    this.#kv.put("told", n);
    this.#kv.put(TOLD + String(n).padStart(12, "0"), told);
  }
  #tellAgain(since: number) {
    const missed = [...this.#kv.list<Told>({ prefix: TOLD })].filter(([key]) => toldNumber(key) > since).map(([, told]) => told);
    const access = [...missed.flatMap((t) => ("access" in t ? [t.access] : [])), ...(this.#kv.get<AccessEvent[]>("access-queue") ?? [])];
    // Once each: one that still waited is in both.
    if (access.length) this.#kv.put("access-queue", [...new Map(access.map((e) => [e.rev, e])).values()].sort((a, b) => a.rev - b.rev));
    // A session's turns still waiting go before its end. Never replay a turn.
    const ended = new Map<string, SessionEndedEvent>();
    for (const t of missed) if ("session" in t) ended.set(t.session.session, t.session);
    const waiting = this.#sessionEvents();
    for (const e of waiting) if (e.kind === "ended") ended.delete(e.session);
    if (ended.size) this.#kv.put("session-events", [...waiting, ...Array.from(ended.values(), (e) => ({ ...e, kind: "ended", since: Date.now() }))]);
  }

  /** After a copy is made or a restore is over: what a file doesn't keep goes, and this object wakes for the next one. */
  async #tendCopies(): Promise<void> {
    this.#dropCopies();
    await this.#wakeForCopies();
  }

  /** Drops the copies past what a file keeps (keptCopies). */
  #dropCopies() {
    const copies = this.#copies();
    const kept = keptCopies(copies, Date.now());
    if (kept.length < copies.length) {
      // Off the list first: no copy on it is ever without its data.
      this.#kv.put("copies-gone", [...(this.#kv.get<string[]>("copies-gone") ?? []), ...copies.filter((c) => !kept.includes(c)).map((c) => c.id)]);
      this.#kv.put("copies", kept);
    }
    this.#deleteGoneCopies();
    const heard = Math.min(...kept.map((c) => c.told));
    for (const [key] of this.#kv.list({ prefix: TOLD })) if (toldNumber(key) <= heard) this.#kv.delete(key);
  }

  #forgetCopy(id: string) {
    this.#kv.put("copies-gone", [id]);
    this.#kv.put("copies", this.#copies().filter((c) => c.id !== id));
    this.#deleteGoneCopies();
  }

  /** Deletes the facets of copies off the list, and of one that was never whole. */
  #deleteGoneCopies() {
    const gone = this.#kv.get<string[]>("copies-gone");
    if (!gone) return;
    for (const id of gone) this.#deleteFacet(copyFacet(id));
    this.#kv.delete("copies-gone");
  }

  /** Wakes for the next copy to expire unless the app already wakes sooner. */
  async #wakeForCopies(): Promise<void> {
    const due = copiesDue(this.#copies());
    if (due === undefined) return;
    const at = await this.ctx.storage.getAlarm();
    if (at !== null && at <= due) return;
    this.#schedulesOnce?.forget();
    await this.ctx.storage.setAlarm(due);
  }

  /**
   * What comes before the app starts on the file's data, or nothing: before a newer build's first run the file is copied
   * as the build before left it (keepsCopies, of both: what one kept of an outside service is in the file still). Once per
   * build that ran, which "ran-kept" names: a hook that throws has written some of its changes when it runs again. A copy
   * that can't be made, or is cut off COPY_TRIES times ("copy-tries"), doesn't hold the update back.
   */
  #dataFirst(running: Deployed): Promise<void> | undefined {
    if (this.#signingOut) return undefined;
    // Nothing is being copied now (#facet): what one that was cut off left goes.
    this.#deleteGoneCopies();
    const ran = this.#kv.get<Ran>("ran");
    if (!ran || !releaseLess(releaseOf(ran), releaseOf(running)) || this.#kv.get("ran-kept") === ran.bundleHash || !keepsCopies(running)) return undefined;
    return this.#asCopier(async () => {
      // Counted before it starts: whatever cuts it off leaves no other word of it.
      const tries = this.#kv.get<number>("copy-tries") ?? 0;
      try {
        if (tries >= COPY_TRIES) throw new Error(`It was cut off ${tries} times.`);
        this.#kv.put("copy-tries", tries + 1);
        // For a build from before "ran" recorded this, only its store record can rule out service data.
        const before: Deployed | null = ran.copies === undefined ? await this.#store(this.#meta()!.app).get(ran.bundleHash) : null;
        if (ran.copies ?? (before && keepsCopies(before))) {
          await this.#keepCopy("update", running);
          await this.#tendCopies();
        }
      } catch (e) {
        log("copy-failed", { app: running.did, message: e instanceof Error ? e.message : String(e) });
        this.#dropCopies();
      }
      this.#kv.delete("copy-tries");
      this.#kv.put("ran-kept", ran.bundleHash);
    });
  }

  // --- Download: a copy of this file as a .zip (export.ts, zip.ts)

  /** One of the exporter's classes over the facet `name`: the platform's own code, with no network. */
  #exporter(name: string, cls: "Reader" | "Spool"): unknown {
    return this.ctx.facets.get(name, async () => {
      const worker = this.env.LOADER.get(`alto-exporter:${configVersion({ EXPORTER })}`, async () => ({
        compatibilityDate: COMPATIBILITY_DATE,
        mainModule: "exporter.js",
        modules: { "exporter.js": { js: EXPORTER } },
        globalOutbound: null,
      }));
      return { class: worker.getDurableObjectClass(cls) };
    });
  }

  /** Deletes what the download `id` kept of the file until it was sent: what it hasn't sent yet, it can't. */
  #dropSpool(id: string | undefined) {
    if (!id) return;
    try {
      this.ctx.facets.delete(`export:${id}`);
    } catch {
      // There is none.
    }
    if (this.#kv.get("exporting") === id) this.#kv.delete("exporting");
  }

  /** GET _export (export.ts): this file is only read. A new download ends the one before, whose reader may be gone without a word. */
  async #exportCall(request: Request, meta: Meta, isOwner: boolean): Promise<Response> {
    const running = this.#running();
    const refused = exportRefusal(request.method, isOwner, running);
    if (refused) return fail(refused.code, refused.message, refused.status);
    this.#dropSpool(this.#kv.get<string>("exporting"));
    const id = randomId(12);
    this.#kv.put("exporting", id);
    try {
      const blobs = await this.#blobs();
      const held: BlobInfo[] = [];
      for (let page = blobs.list(); page.length; page = blobs.list({ after: page.at(-1) })) held.push(...page);
      if (held.reduce((n, b) => n + b.size, 0) > EXPORT_LIMITS.blobBytes || held.reduce((n, b) => n + b.parts, 0) > EXPORT_LIMITS.blobParts) {
        this.#dropSpool(id);
        return fail("too-big", "This file has more than 1 GB of attachments, or too many of them, to download in one piece yet.", 413);
      }
      const title = (await this.#named(meta))?.name ?? meta.className;
      const spool = this.#exporter(`export:${id}`, "Spool") as SpoolStub;
      await this.#asCopier<void, ReaderStub>(
        async (reader) => {
          for (const part of STORED) for (let bytes = await reader.read(part); bytes; bytes = await reader.read(part)) await spool.put(part, bytes);
        },
        () => this.#exporter("app", "Reader"),
      );
      const made = new Date();
      const file = {
        format: "alto-file-copy",
        formatVersion: 1,
        made: made.toISOString(),
        file: { title, id: this.#id(meta), class: meta.className },
        app: { did: await publicDid(this.ctx.exports, meta.app), version: running!.version, ...(running!.build !== undefined ? { build: running!.build } : {}), bundleHash: running!.bundleHash },
        // The owner's id in this app, as its data names them.
        you: (await this.#idsOf([meta.owner]))[meta.owner],
      };
      const body = streamOf(this.#sent(id, zip(this.#exported(file, readme(title, file.app.did, file.made), blobs, held, spool), made)));
      log("file-exported", { app: meta.app, class: meta.className, blobs: held.length });
      return new Response(body, { headers: { "content-type": "application/zip", ...NO_STORE } });
    } catch (e) {
      this.#dropSpool(id);
      throw e;
    }
  }

  /** `bytes` as they are sent; however that ends, the spool goes with it. */
  async *#sent(id: string, bytes: AsyncGenerator<Uint8Array>): AsyncGenerator<Uint8Array> {
    try {
      yield* bytes;
    } catch (e) {
      log("export-failed", { app: this.#meta()?.app, error: e instanceof Error ? e.name : "unknown" });
      throw e;
    } finally {
      this.#dropSpool(id);
    }
  }

  /** What is in a download, in order. */
  async *#exported(file: object, words: string, blobs: Blobs, held: BlobInfo[], spool: SpoolStub): AsyncGenerator<ZipEntry> {
    const text = (name: string, s: string): ZipEntry => ({ name, bytes: (async function* () { yield new TextEncoder().encode(s); })() });
    const stored = async function* (part: Stored) {
      for (let n = 0, bytes = await spool.get(part, 0); bytes; bytes = await spool.get(part, ++n)) yield bytes;
    };
    yield text("README.txt", words);
    yield text("file.json", `${JSON.stringify(file, null, 2)}\n`);
    for (const part of STORED) yield { name: part, bytes: stored(part) };
    const kept: object[] = [];
    for (const { key } of held) {
      // As it is now, and at that version to its end (Blobs.part throws once it is replaced).
      const info = blobs.head({ read: key });
      const at = { read: key, version: info?.version };
      const first = info && (await blobs.part(at, 0));
      if (!first) continue;
      yield {
        name: `blobs/${key}`,
        stored: true,
        bytes: (async function* () {
          yield first;
          for (let n = 1; n < info.parts; n++) {
            const part = await blobs.part(at, n);
            if (!part) throw new Error("An attachment is missing a part.");
            yield part;
          }
        })(),
      };
      kept.push({ key, type: info.type, size: info.size, added: new Date(info.at).toISOString() });
    }
    yield text("blobs.json", `${JSON.stringify(kept, null, 2)}\n`);
  }

  // --- The facet

  /**
   * Before the facet starts or takes a call, however its build came to run here (made on it, first started on it,
   * upgraded to it): the build's DID still lists a key that signed it, as the app's store answers (AppStore keysHold),
   * asked again once that answer is out of date. Refused, the facet ends, with its WebSockets and streams, and the call
   * throws BuildRefused.
   */
  async #keysHold(running: Deployed) {
    if (this.#keysHeld?.hash === running.bundleHash && Date.now() < this.#keysHeld.until) return;
    const held: { until: number } | KeysRefusal = await this.#store(this.#meta()!.app).keysHold(running.bundleHash);
    if ("until" in held) {
      this.#keysHeld = { hash: running.bundleHash, until: held.until };
      return;
    }
    log("build-refused", { app: running.did, version: running.version, error: held.error });
    this.#endFacet(held.message);
    throw new BuildRefused(held);
  }

  /** The file is being deleted for good, and its sign-ins are ending (#signOutAll): the one time its facet starts from Trash. */
  #signingOut = false;

  /** The file and its build when app code may run for it: it is here, not in Trash, and not a fork still being copied. */
  #mayRun(): { meta: Meta; running: Deployed } {
    const meta = this.#meta();
    const running = this.#running();
    if (!meta || (meta.deleted !== undefined && !this.#signingOut) || meta.forking || !running) throw new FileGone();
    return { meta, running };
  }

  /** While streams the facet answered are open, no call may come: the build's keys are asked about again as their answer runs out. */
  #keysTimer?: ReturnType<typeof setTimeout>;
  #watchKeys() {
    if (this.#keysTimer !== undefined || !this.#open.size || !this.#keysHeld) return;
    this.#keysTimer = setTimeout(() => {
      this.#keysTimer = undefined;
      const running = this.#running();
      if (!running || !this.#open.size) return;
      this.#keysHold(running).then(
        () => this.#watchKeys(),
        (e) => {
          // Refused, the facet and its streams ended (#keysHold). Couldn't ask: again in a minute.
          if (e instanceof BuildRefused || !this.#open.size) return;
          this.#keysHeld = { hash: running.bundleHash, until: Date.now() + KEYS_RETRY_MS };
          this.#watchKeys();
        },
      );
    }, Math.max(KEYS_RETRY_MS, this.#keysHeld.until - Date.now()));
  }

  /**
   * The one way to the app's code: every call into it goes through here (#withFacet), so nothing starts or reaches the
   * facet of a file that may not run (#mayRun) or a build its publisher no longer signs (#keysHold). What reaches a
   * running facet without its supervisor asks here first, once a minute (runtime.ts #whenAttached, platformAttach).
   */
  async #facet(): Promise<FacetStub> {
    // This file's database is being copied (#asCopier): the app starts again once it is done.
    while (this.#copying) await this.#copyingNow();
    // Whether the file is being restored, asked beside the keys: known before the app starts, and nothing waits between its
    // attach and the call it is for.
    const [shut] = await Promise.all([this.#shut(), this.#keysHold(this.#mayRun().running)]);
    if (shut) throw new FileRestoring();
    const { meta, running } = this.#mayRun();
    if (this.#updateUnmeasured(running)) {
      if (!this.#copying) await this.#measureForUpdate(running);
      return this.#facet();
    }
    const config = (code: string) => ({
      compatibilityDate: COMPATIBILITY_DATE,
      compatibilityFlags: [...COMPATIBILITY_FLAGS],
      mainModule: "alto.js",
      modules: backendModules(code, running.backend?.classes ?? [], { ...CLOUD_BACKEND, storageBytes: LIMITS.storageBytes }),
      limits: { cpuMs: LIMITS.cpuMs, subRequests: FACET_BUDGET.subRequests },
    });
    // The build a facet runs is its runtime's config and the app's bundle: a facet that outlived a deploy of another
    // runtime (its loaded modules, alto-prims.js among them) is ended like one of an older bundle. It is the loader id
    // too: the whole config is in it (the app's code as its bundle's hash), so a warm isolate loaded from any other one,
    // another wrapper, quota or cap, is not reused.
    const build = `${configVersion(config(""))}:${running.bundleHash}`;
    if (this.#facetBuild && this.#facetBuild !== build) {
      this.#endFacet(FACET_UPGRADED);
    } else if (this.#attached && this.#budget.restartDue(this.#busy)) {
      // Near or over its subrequest cap: a new facet, which ends the streams the old one was charging.
      log("facet-restarted", { app: meta.app, calls: this.#budget.calls });
      this.#endFacet(FACET_RESTARTED);
    } else if (this.#attached && this.#secretsRev !== undefined && Date.now() - this.#secretsChecked > SECRETS_RECHECK_MS) {
      const now = (this.#secretsChecked = Date.now());
      const store = this.#store(this.#meta()!.app);
      if (this.#secretsRev < 0) {
        // Secrets that didn't open are read again here, the facet left running: only once they open does a new facet
        // start with them. Their revision is compared every minute, and secrets set again (the fix for ones that
        // can't open) are tried at once; the same ones again only after a wait that doubles each time, up to an hour.
        const rev: number | undefined = await store.secretsRev().catch(() => undefined);
        const moved = rev !== undefined && rev !== this.#secretsTriedRev;
        if (moved || now >= this.#secretsRetryAt) {
          const opened = await store.secrets().then(() => true, () => false);
          if (opened && this.#attached && this.#secretsRev < 0) {
            log("facet-restarted", { app: meta.app, why: "secrets" });
            this.#endFacet(FACET_RESTARTED);
          } else if (!opened) {
            if (moved) this.#secretsTriedRev = rev;
            this.#secretsRetryWait = moved ? SECRETS_RECHECK_MS : Math.min(this.#secretsRetryWait * 2, SECRETS_RETRY_MAX_MS);
            this.#secretsRetryAt = now + this.#secretsRetryWait;
          }
        }
      } else {
        // The publisher set new secrets (`alto secrets`): a new facet, with them, within a minute.
        const rev: number = await store.secretsRev().catch(() => this.#secretsRev);
        if (rev !== this.#secretsRev && this.#attached) {
          log("facet-restarted", { app: meta.app, why: "secrets" });
          this.#endFacet(FACET_RESTARTED);
        }
      }
    }
    // Again after the waits above: the file may have gone to Trash meanwhile, or its data be copied now or first.
    this.#mayRun();
    const first = this.#copyingNow() ?? this.#dataFirst(running);
    if (first) {
      await first;
      return this.#facet();
    }
    this.#facetBuild = build;
    const facet = this.ctx.facets.get("app", async () => {
      // The runtime starts the facet: on its own too, under a supervisor that attached the one before. This one has
      // nothing attached yet. (It can also start again without asking here: runtime.ts FACET_UNATTACHED.)
      this.#attached = false;
      // One isolate per file: two files of one build never share one, so nothing one keeps in memory reaches another
      // (another owner's, too).
      // The app's server secrets (`alto secrets`, workers/cloud/secrets.ts), as its server gets them: what a service
      // app's LiveWorker needs to refresh a token, say. A facet keeps the ones it started with; the next one (after an
      // upgrade, a restart, an eviction) gets newer ones. Their revision is in the loader id, so a warm isolate loaded
      // with older ones is not reused.
      // Secrets that don't open (a sealing key gone) leave the env empty, rather than the file unable to start.
      const secrets: { rev: number; values: Record<string, string> } = await this.#store(this.#meta()!.app)
        .secrets()
        .catch((e: unknown) => {
          log("secrets-unreadable", { app: running.did, message: e instanceof Error ? e.message : String(e) });
          return { rev: -1, values: {} };
        });
      this.#secretsRev = secrets.rev;
      this.#secretsChecked = Date.now();
      if (secrets.rev >= 0) {
        this.#secretsTriedRev = undefined;
        this.#secretsRetryWait = SECRETS_RECHECK_MS;
        this.#secretsRetryAt = 0;
      }
      const worker = this.env.LOADER.get(`alto:${build}:${secrets.rev}:${this.ctx.id.toString()}`, async () => {
        const stored: { record: Deployed; code: string } | null = await this.#store(this.#meta()!.app).code(running.bundleHash);
        if (!stored || (await sha256Hex(new TextEncoder().encode(stored.code))) !== running.codeHash) {
          throw new Error("The stored backend does not match its verified hash.");
        }
        return {
          ...config(stored.code),
          // The facet's link to its own attach (runtime.ts FACET_ATTACHER): for what reaches it without this supervisor.
          env: { ...secrets.values, [FACET_ATTACHER]: this.ctx.exports.FacetAttach({ props: { name: this.#name() } }) },
          globalOutbound: this.ctx.exports.Gateway({ props: { allow: running.network, app: running.did } }),
          tails: [this.ctx.exports.Tail({ props: { app: running.did } })],
        };
      });
      // With an update due, the constructor has its room too, for this start alone (runtime.ts ROOM_MS).
      const room = this.#updateDue(running) ? this.#updateRoom(running) : 0;
      return { class: worker.getDurableObjectClass(meta.className, { props: { room, at: Date.now() } }) };
    });
    if (!this.#attached) await this.#attach(facet);
    return facet;
  }

  /** The secrets' revision the facet started with (-1: they didn't open), and when it was last compared with the store's. */
  #secretsRev?: number;
  #secretsChecked = 0;
  /** Secrets that didn't open: the revision last tried, the wait before trying it again, and when that is. */
  #secretsTriedRev?: number;
  #secretsRetryWait = SECRETS_RECHECK_MS;
  #secretsRetryAt = 0;

  /** The attach in flight (#attach): one at a time, whoever asked first. */
  #attaching?: Promise<void>;

  /** Attaches the facet: the platform its env.alto calls, and what it is (__altoAttach). */
  #attach(facet: FacetStub): Promise<void> {
    if (!this.#attaching) {
      const running = this.#running()!;
      const meta = this.#meta()!;
      const ended = this.#ended;
      const run = (async () => {
        const owner = await this.#idOf(meta.owner);
        const info = {
          // The app's newest DID (did-alias.ts): its files stay under the one they were made under.
          app: await publicDid(this.ctx.exports, meta.app),
          owner,
          version: running.version,
          instance: { className: meta.className, name: meta.name, owner },
          // env.alto.origins: the shell pages whose requests reach this file (the runtime adds an app's own page
          // while its direct call runs: x-alto-origin).
          origins: shellOrigins(this.env),
          // env.alto.host: the cloud's one host service, Mint's, for the Mint app (platformHostCall).
          ...(this.#isMint(meta.app) ? { hostCalls: "answers" } : {}),
        };
        try {
          await facet.__altoAttach(this.ctx.exports.InstanceApi({ props: { name: this.#name() } }), info);
        } catch (e) {
          // An update's constructor threw, and may have filled the file first.
          if (this.#updateDue(running) && !isRestart(e)) await this.#measureUpdate(undefined, true);
          throw e;
        }
        if (this.#ended !== ended) return;
        this.#attached = true;
        this.#budget.reset();
      })();
      const done = () => {
        if (this.#attaching === run) this.#attaching = undefined;
      };
      run.then(done, done);
      this.#attaching = run;
    }
    return this.#attaching;
  }

  /**
   * The facet's own ask (worker.ts FacetAttach): a WebSocket event reached it with nothing attached, as one the runtime
   * started again on its own is, or a minute after it last asked. It is attached if it wasn't. False: the app may not
   * run (#facet), its facet is ended, and the event doesn't reach it.
   */
  async platformAttach(): Promise<boolean> {
    this.#budget.charge();
    try {
      await this.#withFacet((facet) => facet.__altoSize());
      return true;
    } catch (e) {
      if (!(e instanceof FileGone || e instanceof BuildRefused || e instanceof FileRestoring)) throw e;
      this.#endFacet(e.message);
      return false;
    }
  }

  /**
   * The running build's onUpgrade(from, to), at least once, before anything else reaches that build: "ran" is the build
   * that last ran here, kept in this supervisor's storage, and a call into the facet on a newer build runs the hook
   * first; every call that comes meanwhile waits for it. A hook that throws leaves "ran" where it was (its writes so
   * far stay: it should be safe to run again), and the next call runs it again; until it succeeds, nothing reaches
   * that build. No "ran" (a new LiveWorker, or one from before it was kept): the running build is recorded, no hook.
   * The hook's writes are the facet's, and "ran" is this supervisor's: an eviction between the two runs the hook again.
   */
  async #upgraded(facet: FacetStub, running: Deployed): Promise<void> {
    // Another build's hook (an older facet's call that began first) finishes before this one starts.
    while (this.#upgrading && this.#upgrading.bundleHash !== running.bundleHash) await this.#upgrading.run.catch(() => {});
    if (this.#kv.get<Ran>("ran")?.bundleHash === running.bundleHash) return;
    if (!this.#upgrading) {
      const run = this.#upgrade(facet, running);
      const upgrading = { bundleHash: running.bundleHash, run };
      this.#upgrading = upgrading;
      const done = () => {
        if (this.#upgrading === upgrading) this.#upgrading = undefined;
      };
      run.then(done, done);
    }
    return this.#upgrading.run;
  }

  /** `running`: the build `facet` runs, which may be older than the running one by now; its hook and "ran" are that build's. */
  async #upgrade(facet: FacetStub, running: Deployed): Promise<void> {
    const ran = this.#kv.get<Ran>("ran");
    if (ran?.bundleHash === running.bundleHash) return;
    // A newer build's hook ran first: "ran" never goes back.
    if (ran && releaseLess(releaseOf(running), releaseOf(ran))) return;
    if (ran && this.#updateDue(running)) {
      let answer: unknown;
      try {
        answer = await facet.__altoUpgrade(ran.version, running.version, this.#updateRoom(running));
      } catch (e) {
        if (!isRestart(e)) await this.#measureUpdate(facet, true);
        const message = e instanceof Error ? e.message : String(e);
        log("upgrade-hook-failed", { app: running.did, from: ran.version, to: running.version, message });
        throw new UpgradeFailed(`The app's onUpgrade(${ran.version}, ${running.version}) failed: ${message}`);
      }
      // A facet the runtime started again answered before any app code ran: #withFacet attaches it and calls again.
      if (isUnattached(answer)) throw new FacetUnattached();
      void this.#measureUpdate(facet, false);
    }
    this.#kv.put("ran", { bundleHash: running.bundleHash, version: running.version, ...(running.build !== undefined && { build: running.build }), copies: keepsCopies(running) } satisfies Ran);
    this.#kv.delete("ran-kept");
  }

  /** Whether the file is still to be updated to `running`: the build that last ran here is an older release. */
  #updateDue(running: Deployed): boolean {
    const ran = this.#kv.get<Ran>("ran");
    return !!ran && releaseLess(releaseOf(ran), releaseOf(running));
  }

  /**
   * Whether an update to `running` is due, with no room of its own yet, and what the file holds isn't known: nothing has
   * measured it (a fork's copy, say), or an earlier build's update never finished, and a restart may have cut it off.
   */
  #updateUnmeasured(running: Deployed): boolean {
    if (!this.#updateDue(running)) return false;
    const set = this.#kv.get<{ bundleHash: string }>("update-room");
    if (set?.bundleHash === running.bundleHash) return false;
    return this.#kv.get<number>("size") === undefined || (!!set && set.bundleHash !== this.#kv.get<Ran>("ran")?.bundleHash);
  }

  /** Measures the file with no app code running, and sets `running`'s room by that before anything starts it. */
  #measureForUpdate(running: Deployed): Promise<void> {
    return this.#asCopier(async (copier) => {
      void this.#sized(await copier.size());
      this.#updateRoom(running);
    });
  }

  /**
   * How big an update to `running` may make the file: LIMITS.updateBytes, or a little above what an earlier build's
   * update left in it, so a build that fixes one that filled the file can start and clean up. Set at its first try, so
   * one that fails and is tried again gets no more.
   */
  #updateRoom(running: Deployed): number {
    const set = this.#kv.get<{ bundleHash: string; bytes: number }>("update-room");
    if (set?.bundleHash === running.bundleHash) return set.bytes;
    const size = this.#kv.get<number>("size");
    // #facet measured it first (#updateUnmeasured).
    if (size === undefined) throw new Error("This file isn't measured yet.");
    const bytes = Math.max(LIMITS.updateBytes, size + LIMITS.updateSpareBytes);
    this.#kv.put("update-room", { bundleHash: running.bundleHash, bytes });
    return bytes;
  }

  /**
   * Measures the file after a try at an update, which may leave it over its quota (#sized). Never through #withFacet,
   * which waits for the update. After one that `failed` with no facet to answer (its constructor threw, or it broke), the
   * copier reads the size.
   */
  async #measureUpdate(facet: FacetStub | undefined, failed: boolean): Promise<void> {
    let size: unknown;
    try {
      size = await facet?.__altoSize();
    } catch {
      // It has ended.
    }
    try {
      if (typeof size !== "number" && failed) size = await this.#asCopier((copier) => copier.size());
      if (typeof size === "number") void this.#sized(size);
    } catch (e) {
      log("measure-error", { message: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * One call into the facet, after the running build's onUpgrade (#upgraded). The facet restarts only between such
   * calls (unless it is over its cap), and a call that failed on the cap restarts it before the next one.
   *
   * A facet that answers unattached ran none of the app's code (runtime.ts), so the call is made again: once it is
   * attached; then on one this runner ended and started itself. On Dec 24 the runtime gave every call to a file a facet
   * of its own from the moment an update had ended the one before, with no word to this runner, until the object was
   * reset 5 minutes later. If the one started here answers unattached too, the object starts anew (#startAnew).
   */
  async #withFacet<T>(fn: (facet: FacetStub) => Promise<T>): Promise<T> {
    for (let turn = 0; ; turn++) {
      // The build #facet starts or keeps. One switched to while it started (#upgradeTo) gets a facet of its own on the
      // next turn: the new build's onUpgrade must run on its code, never on the facet of the build before it.
      let running: Deployed;
      let facet: FacetStub;
      do {
        running = this.#mayRun().running;
        facet = await this.#facet();
      } while (this.#mayRun().running.bundleHash !== running.bundleHash);
      const which = this.#budget.facet;
      const ended = this.#ended;
      this.#busy++;
      try {
        await this.#upgraded(facet, running);
        const answer = await fn(facet);
        if (!isUnattached(answer)) return answer;
        if (answer instanceof Response) await answer.body?.cancel().catch(() => {});
      } catch (e) {
        if (!(e instanceof FacetUnattached)) {
          this.#budget.failed(e, which);
          throw e;
        }
      } finally {
        this.#busy--;
      }
      // A facet the runtime started again under this supervisor answers before any app code runs (runtime.ts
      // FACET_UNATTACHED): it is attached, and the call made once more. Its streams went with the facet before it.
      this.#attached = false;
      this.#cutStreams();
      const app = this.#meta()!.app;
      if (turn === 1 && this.#ended === ended) {
        // One call ends it for all that found it so: the others go on to the one it starts.
        this.#sayStuck("facet-lost-error", app, "A facet answered unattached right after it was attached: it is ended, for a new one.");
        this.#endFacet(FACET_RESTARTED);
      } else if (turn === 2) {
        await this.#startAnew(app);
        throw new Error(FACET_RESTARTED);
      }
    }
  }

  /**
   * After a call that may have written (an RPC, a request other than GET or HEAD): whether the facet wrote rows since the
   * last such call. If so, AppStore hears when the file changed, at most once a minute (alto.files.list() shows it).
   * After the answer, best effort. What a socket's messages wrote, the facet tells itself (platformChanged). A write
   * neither made (a schedule) shows from the next one's time.
   */
  #noteChange() {
    // Only the facet running now, never one this would start or restart (#facet): the answer may still be streaming.
    if (!this.#attached || !this.#facetBuild?.endsWith(`:${this.#running()?.bundleHash}`) || this.#budget.restartDue(this.#busy)) return;
    void (async () => {
      const n: unknown = await this.#withFacet((facet) => facet.__altoWrites());
      if (typeof n !== "number" || n === this.#changes) return;
      const seen = this.#changes;
      this.#changes = n;
      // Unknown before (#changesFirst couldn't read it), or the facet started again with nothing written since.
      if (seen === undefined || (n < seen && n === 0)) return;
      this.#changedAt = Date.now();
      this.#tellUpdated();
    })().catch(() => {});
  }

  /** The facet's own word that its WebSockets' messages wrote rows, `writes` in all since it started (runtime.ts #wrote): no request of theirs passes here. */
  async platformChanged(writes: unknown): Promise<void> {
    if (typeof writes !== "number" || !this.#deliverable()) return;
    this.#changes = writes;
    this.#changedAt = Date.now();
    this.#tellUpdated();
    await this.#measure();
  }

  /** Before a call that may write, the first since this runner started: how many rows the facet wrote, so the call's own writes count. */
  async #changesFirst() {
    if (this.#changes !== undefined) return;
    const n: unknown = await this.#withFacet((facet) => facet.__altoWrites()).catch(() => null);
    if (typeof n === "number") this.#changes = n;
  }

  /** Tells AppStore when the file last changed: now, or a minute after it last did (the change noted then is the newest). */
  #tellUpdated() {
    const meta = this.#meta();
    if (this.#updatedTimer || this.#changedAt === undefined || !meta) return;
    const wait = this.#updatedNoted + 60_000 - Date.now();
    if (wait > 0) {
      this.#updatedTimer = setTimeout(() => {
        this.#updatedTimer = undefined;
        this.#tellUpdated();
      }, wait);
      return;
    }
    const at = this.#changedAt;
    this.#changedAt = undefined;
    this.#updatedNoted = Date.now();
    void this.#store(meta.app)
      .setUpdated(meta.className, meta.name, at)
      .catch(() => {});
  }

  /**
   * Measures the file on the first write request of each wake and every 25th after (#writes is this instance's; an
   * update is measured as it ends, #measureUpdate). __altoSize runs in its facet, on a prototype app code can't change
   * (runtime.ts wrap). The quota itself is the facet's (runtime.ts sealCtx), which app code can't reach: over it,
   * only writes that grow the file are refused, so a full file can still be opened and cleaned up
   * (assistant-ui/alto#69).
   */
  async #measure() {
    if (this.#writes++ % 25 === 0 && this.#running()) {
      await this.#sized(Number(await this.#withFacet((facet) => facet.__altoSize())));
    }
  }

  /** What the file holds, just measured: kept for its next update's room (#updateRoom), and told to the Files app and, once it fills up, its owner (best effort). */
  async #sized(size: number) {
    const meta = this.#meta();
    if (!meta) return;
    this.#kv.put("size", size);
    await this.#store(meta.app).setSize(meta.className, meta.name, size).catch(() => {});
    await this.#storageWarning(meta, size).catch(() => {});
  }

  /**
   * A file filling up is told before it refuses writes (workers/cloud/storage-warning.ts): at STORAGE_WARN of
   * LIMITS.storageBytes its owner gets one notice in their Alto Inbox, naming the file and opening it when tapped, and
   * the log has a `storage-warning` line; the notice goes once the file is back under STORAGE_WARN_CLEAR, and only then
   * can it come again.
   */
  async #storageWarning(meta: Meta, size: number) {
    const next = storageWarning(size, LIMITS.storageBytes, this.#kv.get<boolean>("storage-warned") === true);
    const inbox = this.ctx.exports.Inbox.getByName(meta.owner);
    if (next === "clear") {
      this.#kv.delete("storage-warned");
      await inbox.remove(storageNoticeKey(meta.app, this.#id(meta)));
    }
    if (next !== "warn") return;
    this.#kv.put("storage-warned", true);
    log("storage-warning", { app: meta.app, className: meta.className, name: meta.name, size, limit: LIMITS.storageBytes });
    const [named, path] = await Promise.all([this.#named(meta), this.#addressPath(meta)]);
    await inbox.add(storageNotice({ app: meta.app, id: this.#id(meta), name: named?.name, path }, size, LIMITS.storageBytes, Date.now()));
  }

  // --- Sharing (workers/cloud/acl.ts): grants, the link each came by, share links, and what the app hears

  #rev() {
    return this.#kv.get<number>("acl-rev") ?? 0;
  }
  #vias() {
    return this.#kv.get<Record<string, Via>>("grant-via") ?? {};
  }
  /**
   * Each person the owner removed or lowered: the most a share link gives them back (#join), null for nothing. It
   * stays until the owner makes them an editor, so a key they read while they had more doesn't undo the owner's change.
   */
  #joinCaps() {
    return this.#kv.get<Record<string, "viewer" | null>>("join-cap") ?? {};
  }
  /** Everyone who ever held a role here, with when they first did: people() answers for them. The privacy policy names this record: what is kept, who sees it and for how long changes there too. */
  #ever() {
    return this.#kv.get<Record<string, number>>("ever") ?? {};
  }
  #linkSecret() {
    let s = this.#kv.get<string>("link-secret");
    if (!s) {
      s = randomId(32);
      this.#kv.put("link-secret", s);
    }
    return s;
  }

  /** The links. Each key is derived (#linkKeyOf), read only by the Share sheet (GET _links, the shell's alone). */
  async #links(): Promise<Record<string, Link>> {
    return { ...(this.#kv.get<Record<string, Link>>("links") ?? {}) };
  }

  /** Keeps the links, and tells the app's store until when one works: its owner's file list shows that (setLinkUntil). */
  async #keepLinks(meta: Meta, links: Record<string, Link>) {
    this.#kv.put("links", links);
    await this.#noteLinks(meta, links);
  }
  async #noteLinks(meta: Meta, links: Record<string, Link>) {
    await this.#store(meta.app).setLinkUntil(meta.className, meta.name, linkUntil(links, Date.now())).catch(() => {});
  }

  async #linkKeyOf(l: Link): Promise<string> {
    return linkKey(this.#linkSecret(), l.id);
  }

  /** Revokes a link; when it was still live and `remake`, a new one with its role and lifetime takes its place. */
  async #revokeLink(links: Record<string, Link>, id: string, remake: boolean, by: string): Promise<{ id: string; key: string; role: GrantRole } | undefined> {
    const old = links[id];
    if (!old || old.revokedAt !== undefined) return undefined;
    const wasLive = linkState(old, Date.now()) === "live";
    links[id] = { ...old, revokedAt: Date.now() };
    if (!remake || !wasLive) return undefined;
    const made = await makeLink(this.#linkSecret(), old.role, by, Date.now(), old);
    links[made.link.id] = made.link;
    return { id: made.link.id, key: made.key, role: old.role };
  }

  #bump() {
    const rev = this.#rev() + 1;
    this.#kv.put("acl-rev", rev);
    return rev;
  }

  /** Writes one person's role (null: none), the index for "my files", and what the app is told. */
  async #setRole(meta: Meta, user: string, role: GrantRole | null, how: { type?: AccessType; via?: string } = {}) {
    const g = this.#grants();
    const was = g.grants[user];
    const grants = { ...g.grants };
    if (role === null) delete grants[user];
    else grants[user] = role;
    this.#setGrants({ owner: g.owner, grants });
    const vias = this.#vias();
    if (role === null) delete vias[user];
    else if (!was || how.via) vias[user] = { via: how.via ?? "direct" };
    this.#kv.put("grant-via", vias);
    if ((role !== null || was) && !this.#ever()[user]) this.#kv.put("ever", { ...this.#ever(), [user]: Date.now() });
    const rev = this.#bump();
    const type: AccessType = how.type ?? (role === null ? "revoked" : was ? "role" : "granted");
    const changed = role !== was || type === "revoked" || type === "left";
    // The runner's own steps first, so a failing index call below (a retry sends it again) leaves no way in open.
    if (changed) {
      // Out: the agents they let in go with them.
      if (role === null) this.#agents().revokeUser(user);
      // Out or a new role: their open connections end now, since each was let in under the old one. The page's next
      // request, a stream's redial too, finds the new role (x-alto-role), and the shell tells the page (alto.onAccess).
      if (was) await this.#closeConnections(user);
      this.#queueAccess({ type, user, ...(role ? { role } : {}), ...(was ? { was } : {}), rev, at: Date.now() });
      // Out, whether they left or were removed: each adder of the file's connections now keeps only a count of their
      // calls, under former members. Bookkeeping in other accounts, so nothing here waits on it; one it misses,
      // GET /connections hides all the same (membersOnly).
      if (role === null && was) this.ctx.waitUntil(this.#forgetUses(user));
    }
    await this.#store(meta.app).setGrant(meta.className, meta.name, user, role);
    // No longer an editor: the connections they added for the file come off it now (#connectionsNow checks again
    // on every use).
    if (role !== "editor") await this.#sweepConnections(meta);
    // So the file is in their files on every device from now on (ShellEntry GET /actors), opened or not.
    if (role !== null && !was) await this.ctx.exports.Inbox.getByName(user).noteApp(meta.app);
    // In by another way (a link): an invite they had waiting is spent.
    if (role !== null && user in this.#invites()) await this.#endInvite(meta, user);
    if (changed) await this.#deliverAccess();
  }

  /** The invites waiting on their people (#membersCall), past INVITE_MS left out. */
  #invites(): Record<string, { role: GrantRole; at: number; expiresAt: number; handle?: string; name?: string }> {
    const now = Date.now();
    const all = this.#kv.get<InviteRecords>("invites") ?? {};
    return Object.fromEntries(Object.entries(all).filter(([, i]) => i.expiresAt > now));
  }

  /**
   * Whether `who` has a link to the file's owner, so a share to them is instant: an invite of the owner's they accepted
   * (any app's, AppStore acceptedFrom), or the owner's org (Directory sameOrg). Joining by a share link is no link: it
   * takes no answer from them to the owner.
   */
  async #linked(meta: Meta, who: string): Promise<boolean> {
    const [org, apps]: [boolean, string[]] = await Promise.all([
      this.ctx.exports.Directory.getByName("all").sameOrg(meta.owner, who),
      this.ctx.exports.Inbox.getByName(who).apps(),
    ]);
    if (org) return true;
    const has: boolean[] = await Promise.all([...new Set([meta.app, ...apps])].map((did) => appStore(this.ctx.exports, keptDid(did)).acceptedFrom(meta.owner, who)));
    return has.includes(true);
  }

  /** Invites `who` as `role` (again: a new role, the same expiry), into their Home's Invited, with a notice the first time. */
  async #sendInvite(meta: Meta, who: string, role: GrantRole): Promise<Response | undefined> {
    const all = this.#invites();
    const had = all[who];
    if (!had && Object.keys(this.#grants().grants).length + Object.keys(all).length >= LIMITS.membersPerLiveWorker) return fail("quota", `This file has reached its limit of ${LIMITS.membersPerLiveWorker} people.`, 507);
    if (!(await this.ctx.exports.Inbox.getByName(meta.owner).sendInvite())) return fail("rate-limited", `At most ${LIMITS.invitesPerHour} invites an hour.`, 429);
    const id = this.#id(meta);
    const directory = this.ctx.exports.Directory.getByName("all");
    const [named, ownerHandle, handle, profile]: [(DriveFile | null)[], string | null, string | null, Profile | null] = await Promise.all([
      this.ctx.exports.Drive.getByName(meta.owner).names([{ app: meta.app, id }]).catch(() => [null]),
      directory.handleOf(meta.owner),
      directory.handleOf(who),
      this.ctx.exports.Inbox.getByName(who).profile().catch(() => null),
    ]);
    const now = Date.now();
    const at = had?.at ?? now;
    const expiresAt = had?.expiresAt ?? now + INVITE_MS;
    // The sender as their verified account (their handle), never a name they chose: a profile name can say anything.
    const title = named[0]?.name;
    const inbox = this.ctx.exports.Inbox.getByName(who);
    const invite = { app: meta.app, id, role, by: meta.owner, ...(ownerHandle ? { byHandle: ownerHandle } : {}), ...(title ? { title } : {}), at, expiresAt } satisfies Invite;
    let put: boolean = await inbox.addInvite(invite);
    if (!put) {
      // At the cap: only invites their files still hold count. One whose file was deleted (or that ended there) goes.
      const theirs: Invite[] = await inbox.invitesFrom(meta.owner);
      const open = await Promise.all(
        theirs.map(async (i): Promise<boolean> => {
          const ref = parseLiveWorkerId(i.id);
          if (!ref || ref.host !== "cloud") return false;
          return appRunner(this.ctx.exports, keptDid(i.app), { className: ref.name, name: ref.key })
            .platformInviteOpen(who)
            .catch(() => true);
        }),
      );
      const stale = theirs.filter((_, n) => !open[n]);
      for (const i of stale) await inbox.removeInvite(i.app, i.id);
      if (stale.length) put = await inbox.addInvite(invite);
    }
    if (!put) return fail("too-many-invites", `They have ${LIMITS.invitesPendingFromOne} of your invites waiting already: wait for their answer.`, 409);
    this.#kv.put("invites", { ...this.#invites(), [who]: { role, at, expiresAt, ...(handle ? { handle } : {}), ...(profile?.name ? { name: profile.name } : {}) } });
    if (!had) await inbox.add({ app: meta.app, key: inviteNoticeKey(meta.app, id), title: `${ownerHandle ? `@${ownerHandle}` : "Someone"} invited you to ${fileName(title) ? `“${fileName(title)}”` : "a file"}`, body: "Accept or decline it in Alto Home.", path: "/", at: now } satisfies Notice);
    return undefined;
  }

  /** Whether this file is here, not deleted, and holds an open invite for `who`: one in their Home that still counts. */
  async platformInviteOpen(who: string): Promise<boolean> {
    await this.#notRestoring();
    const meta = this.#meta();
    return !!meta && meta.deleted === undefined && who in this.#invites();
  }

  /** Ends every invite of this file, here and in each invited person's Home: the file was deleted. */
  async #endAllInvites(meta: Meta) {
    const all = this.#kv.get<InviteRecords>("invites") ?? {};
    this.#kv.delete("invites");
    await Promise.all(Object.keys(all).map((who) => this.ctx.exports.Inbox.getByName(who).removeInvite(meta.app, this.#id(meta)).catch(() => {})));
  }

  /** Ends `who`'s invite on both sides: here and in their Home. */
  async #endInvite(meta: Meta, who: string) {
    const all = this.#kv.get<InviteRecords>("invites") ?? {};
    if (who in all) {
      delete all[who];
      this.#kv.put("invites", all);
    }
    await this.ctx.exports.Inbox.getByName(who).removeInvite(meta.app, this.#id(meta));
  }

  /**
   * The invited person's answer, from their Home (ShellEntry POST /invites): accepted, they get the role the owner
   * picked, as an owner's grant gives it; declined, it is gone for both sides. An invite past INVITE_MS answers no-invite.
   */
  async platformAnswerInvite(user: string, accept: boolean): Promise<{ ok: true } | { error: string; message: string; status: number }> {
    if (await this.#shut()) return { error: "restoring", message: new FileRestoring().message, status: 503 };
    const meta = this.#meta();
    const invite = meta && meta.deleted === undefined ? this.#invites()[user] : undefined;
    if (!meta || !invite) {
      if (meta) await this.#endInvite(meta, user);
      return { error: "no-invite", message: "That invite was withdrawn or expired.", status: 404 };
    }
    await this.#endInvite(meta, user);
    if (!accept) return { ok: true };
    if (Object.keys(this.#grants().grants).length >= LIMITS.membersPerLiveWorker) return { error: "quota", message: `This file has reached its limit of ${LIMITS.membersPerLiveWorker} people.`, status: 507 };
    // As the owner's grant does (#membersCall): an editor role lifts a cap they had from before.
    const caps = this.#joinCaps();
    if (invite.role === "editor") delete caps[user];
    else if (user in caps) caps[user] = invite.role;
    this.#kv.put("join-cap", caps);
    await this.#agree(user);
    await this.#setRole(meta, user, invite.role);
    // Their answer links them to the owner: the owner's next share to them is instant (#linked).
    this.#store(meta.app).acceptInvite(meta.owner, user);
    return { ok: true };
  }

  async #membersCall(request: Request, meta: Meta, call: Call, user: string, isOwner: boolean): Promise<Response> {
    // Who was invited and hasn't answered is the Share sheet's alone: the app hears of them once they accept.
    const view = async () => {
      const g = this.#grants();
      if (call.shell) return { owner: g.owner, roles: g.grants, ...(isOwner ? { invited: this.#invites() } : {}) };
      return { owner: await this.#idOf(g.owner), roles: await this.#keyedAsApp(g.grants) };
    };
    if (request.method === "GET") return json(await view());
    if (request.method !== "POST" && request.method !== "DELETE") return fail("method", "GET, POST or DELETE.", 405);
    const body = (await jsonBody(request)) as { user?: unknown; role?: unknown } | null;
    // The app names people by its own ids; one it doesn't know is nobody here.
    if (body && !call.shell) body.user = (await this.#userOf(body.user)) ?? "";
    // DELETE { user: <self> }: anyone but the owner leaves (the file's owner, not isOwner: a cap makes that false for them
    // too), and never from a file another app shows (alto.embedFile), where nothing changes the file.
    if (request.method === "DELETE" && meta.owner !== user && !call.cap && body?.user === user) {
      await this.#setRole(meta, user, null, { type: "left" });
      return json({ left: true });
    }
    if (!isOwner) return fail("forbidden", "Only the live file's owner can change members.", 403);
    // Who a file is shared with grows in Alto's Share sheet alone (Simon, Dec 12): an app adds no one and changes no
    // role. Taking a role away is the safe direction, so the owner's app may (its page or its server: liveWorkers.revoke),
    // never a CLI or an agent.
    if (!ownerMayChangeMembers(call)) return fail("shell-only", SHELL_SHARES, 403);
    if (body?.user === "" && !call.shell) return json(await view());
    const unsaved = request.method === "POST" && (await this.#refuseDraft(meta, "sharing it"));
    if (unsaved) return unsaved;
    // Sharing it is the owner's yes to the app, and the people on it, knowing who they are.
    if (request.method === "POST") await this.#agree(user);
    // POST { user, role? } grants (an editor by default); DELETE { user } revokes.
    const g = this.#grants();
    let next: Grants;
    try {
      next = applyGrant(g, meta.owner, body?.user, request.method === "DELETE" ? null : (body?.role ?? "editor"), LIMITS.membersPerLiveWorker);
    } catch (e) {
      if (e instanceof GrantError) return fail(e.code, e.message, e.status);
      throw e;
    }
    const who = (body!.user as string).trim();
    const role = next.grants[who] ?? null;
    // Someone with no link to the owner yet is invited, not added: no access, and nothing in their Home opens, until they
    // accept (#answerInvite). Removing one who hasn't answered withdraws the invite.
    const invites = this.#invites();
    if (role === null && who in invites && !(who in g.grants)) {
      await this.#endInvite(meta, who);
      return json(await view());
    }
    if (role !== null && !(who in g.grants) && (who in invites || !(await this.#linked(meta, who)))) {
      const refused = await this.#sendInvite(meta, who, role);
      // pending: who was invited by this call (invited, the owner's view, lists every one).
      return refused ?? json({ ...(await view()), pending: who });
    }
    if (role === null && !(who in g.grants)) {
      // Out already: the index call again, for a removal whose first try failed there (#setRole).
      await this.#store(meta.app).setGrant(meta.className, meta.name, who, null);
      return json(await view());
    }
    let rotated: { id: string; key: string; role: GrantRole } | undefined;
    const lowered = role === "viewer" && g.grants[who] === "editor";
    if (role === null || lowered) {
      // The links that gave them what they lose go with it: the one they came by, and the standing ones every member of
      // their role reads (#invite); lowered, only the editor links, since a link raises whoever opens it (#join). A live
      // one is replaced, so there is still a link of that role to hand out (the old URL stops working for everyone).
      const links = await this.#links();
      const via = this.#vias()[who]?.via;
      const known = new Set<string>();
      if (via && via !== "direct" && (!lowered || links[via]?.role === "editor")) known.add(via);
      for (const id of known) rotated = (await this.#revokeLink(links, id, true, user)) ?? rotated;
      if (known.size) await this.#keepLinks(meta, links);
    }
    // What the owner takes away stays away (#joinCaps). Leaving on one's own changes nothing here.
    const caps = this.#joinCaps();
    if (role === "editor") delete caps[who];
    else if (role === null || g.grants[who] === "editor" || who in caps) caps[who] = role;
    this.#kv.put("join-cap", caps);
    await this.#setRole(meta, who, role);
    // The link made in place of one this removal ended, with its key: the Share sheet's to show, never an app's.
    return json({ ...(await view()), ...(rotated && call.shell ? { rotated } : {}) });
  }

  /**
   * The owner's links: GET lists them (a live one with its key, to copy again), POST { role } makes one (expires
   * in 7 days), POST { rotate: id } replaces one, DELETE { id } revokes one. People who joined by a revoked link
   * keep their role.
   */
  async #linksCall(request: Request, meta: Meta, user: string, isOwner: boolean): Promise<Response> {
    if (!isOwner) return fail("forbidden", "Only the file's owner makes and sees its links.", 403);
    const links = await this.#links();
    const now = Date.now();
    if (request.method === "GET") {
      // Again as the Share sheet reads them: for links from before the store was told, or a call to it that failed.
      await this.#noteLinks(meta, links);
      const out = await Promise.all(
        Object.values(links)
          .sort((a, b) => b.at - a.at)
          .map(async (l) => {
            const state = linkState(l, now);
            const key = state === "live" ? await this.#linkKeyOf(l) : undefined;
            return {
              id: l.id,
              role: l.role,
              at: l.at,
              expiresAt: l.expiresAt,
              state,
              ...(key ? { key } : {}),
            };
          }),
      );
      return json({ links: out });
    }
    const body = (await jsonBody(request)) as { role?: unknown; rotate?: unknown; id?: unknown; expiresIn?: unknown} | null;
    if (request.method === "DELETE") {
      const id = typeof body?.id === "string" ? body.id : "";
      if (!links[id]) return fail("no-link", "No such link.", 404);
      await this.#revokeLink(links, id, false, user);
      await this.#keepLinks(meta, links);
      return json({ revoked: id });
    }
    if (request.method !== "POST") return fail("method", "GET, POST or DELETE.", 405);
    const unsaved = await this.#refuseDraft(meta, "sharing it");
    if (unsaved) return unsaved;
    const role = body?.role ?? "editor";
    if (!isGrantRole(role)) return fail("bad-role", 'role is "editor" or "viewer".', 400);
    if (liveLinks(links, now).length >= LIMITS_ACL.liveLinks) return fail("quota", `A file has at most ${LIMITS_ACL.liveLinks} live links; revoke one first.`, 507);
    // expiresIn (ms, up to a year): a shorter or longer life than the 7 days.
    const ttl = typeof body?.expiresIn === "number" && body.expiresIn >= 1000 && body.expiresIn <= 365 * 86400_000 ? body.expiresIn : undefined;
    const made = await makeLink(this.#linkSecret(), role, user, now, undefined, ttl);
    links[made.link.id] = made.link;
    await this.#keepLinks(meta, links);
    await this.#agree(user);
    return json({ id: made.link.id, key: made.key, role, expiresAt: made.link.expiresAt }, 201);
  }

  async #join(request: Request, user: string, isMember: boolean): Promise<Response> {
    if (isMember && request.method !== "POST") return json({ joined: true });
    if (request.method !== "POST") return fail("method", "POST { key }.", 405);
    const body = (await jsonBody(request)) as { key?: unknown } | null;
    const given = typeof body?.key === "string" ? body.key : "";
    const link = await linkForKey(await this.#links(), given);
    const state = link && linkState(link, Date.now());
    if (isMember) {
      // A member who opens a link of a higher role is raised to it, as leaving and joining again would; a link never
      // lowers anyone, and what the owner took away (#joinCaps) stays away.
      const meta = this.#meta()!;
      const now = this.#grants().grants[user];
      if (link && state === "live" && link.role === "editor" && now === "viewer" && this.#joinCaps()[user] === undefined) {
        await this.#setRole(meta, user, "editor", { via: link.id });
        log("joined", { app: meta.app, role: "editor", raised: true });
        return json({ joined: true, role: "editor" });
      }
      return json({ joined: true, ...(now ? { role: now } : {}) });
    }
    if (!link || state === "revoked") return fail("bad-key", "This share link is not valid (it may have been replaced).", 403);
    if (state === "expired") return fail("link-expired", "This share link has expired. Ask for a new one.", 403);
    const cap = this.#joinCaps()[user];
    if (cap === null) return fail("forbidden", "The file's owner removed you. Only they can add you again.", 403);
    const role = cap ?? link.role;
    const meta = this.#meta()!;
    const g = this.#grants();
    if (Object.keys(g.grants).length >= LIMITS.membersPerLiveWorker) return fail("quota", `This file has reached its limit of ${LIMITS.membersPerLiveWorker} people.`, 507);
    await this.#agree(user);
    await this.#setRole(meta, user, role, { via: link.id });
    log("joined", { app: meta.app, role });
    return json({ joined: true, role });
  }

  /** Anyone who ever held a role here, as { id, role (null once gone), name?, image? }: old authors keep a name. */
  async #people(): Promise<{ id: string; role: Role | null; name?: string; image?: string }[]> {
    const meta = this.#meta()!;
    const current = await this.#profiles();
    const have = new Set(current.map((p) => p.id));
    const known = this.#kv.get<Record<string, Profile>>("profiles") ?? {};
    const gone = Object.keys(this.#ever())
      .filter((u) => !have.has(u) && u !== meta.owner)
      .map((id) => ({ id, role: null, ...(known[id]?.name ? { name: known[id].name } : {}), ...(cleanImage(known[id]?.image) ? { image: cleanImage(known[id]?.image) } : {}) }));
    return [...current, ...gone];
  }

  // --- Connections and access events

  /** Each person's open streams (SSE answers from the app), to end when their access ends; "web": the open web's and signed URLs'. */
  #streams = new Map<string, Set<() => void>>();
  /** Every open stream, a signed URL's and the open web's too, to end when the facet that answered it does (#cutStreams). */
  #open = new Set<() => void>();

  /**
   * The app's answer. A long-lived one, an event stream or a WebSocket, is refused when `access` no longer holds (a
   * WebSocket closes 4403): what ends someone's access (#closeConnections, #agentGone, closing to the web) cuts only
   * the streams and sockets open then, so access that ended while the app was answering is read again here. Any other
   * answer is finished, a write's included, and passes as the app gave it: refusing it would say a write that went
   * through didn't. A stream is
   * tracked under `keys` (its person; an agent's also under grant:<id>; the open web's and a signed URL's under web,
   * which closing the file cuts) so it can be ended, and ended at `until` (epoch ms: an agent's token's or a signed
   * URL's expiry) when given (workers/cloud/streams.ts).
   */
  #track(keys: string[], res: Response, access: { holds: () => boolean; refused: () => Response }, until?: number): Response {
    if (isLongLived(res) && !access.holds()) {
      drop(res);
      return access.refused();
    }
    let sets: (readonly [string, Set<() => void>])[] = [];
    const made = endable(res, until, () => {
      this.#open.delete(made!.cut);
      for (const [k, set] of sets) {
        set.delete(made!.cut);
        if (!set.size) this.#streams.delete(k);
      }
    });
    if (!made) return res;
    sets = keys.map((k) => {
      const set = this.#streams.get(k) ?? new Set();
      this.#streams.set(k, set);
      return [k, set] as const;
    });
    for (const [, set] of sets) set.add(made.cut);
    this.#open.add(made.cut);
    this.#watchKeys();
    return made.res;
  }

  /** Ends `user`'s open streams here and asks the facet to close their WebSockets (tagged at accept). */
  async #closeConnections(user: string) {
    for (const cut of [...(this.#streams.get(user) ?? [])]) cut();
    if (!this.#deliverable()) return;
    const id = await this.#idOf(user);
    await this.#closeSockets((facet) => facet.__altoCloseUser(id));
  }

  /**
   * Closes WebSockets in the facet (runtime.ts tags each with its person and grant), in a call of its own: never
   * behind onAccess, which may throw. A file in Trash runs nothing: its facet ended with its sockets (#trashCall).
   */
  async #closeSockets(fn: (facet: FacetStub) => Promise<unknown>) {
    const meta = this.#deliverable();
    if (!meta) return;
    await this.#withFacet(fn).catch((e) => log("socket-close-error", { app: meta.app, message: e instanceof Error ? e.message : String(e) }));
  }

  /** Counts one more under `key` in this window of `ms` (a minute, an hour): true once past `limit`. */
  #over(key: string, ms: number, limit: number): boolean {
    const at = Math.floor(Date.now() / ms);
    const rate = this.#kv.get<{ at: number; n: number }>(key);
    const n = rate?.at === at ? rate.n + 1 : 1;
    this.#kv.put(key, { at, n });
    return n > limit;
  }

  /**
   * An agent session that had this file open ended (agent-session.ts, as SessionCore ends it): the app's
   * onSessionEnded({ session, at }) runs now, or before the next request reaches it.
   */
  async sessionEnded(session: string): Promise<void> {
    await this.#tell({ kind: "ended", session, at: Date.now() });
  }

  /**
   * An agent of a session this file started ended a turn (agent-session.ts): the app's onTurnEnded({ session, turn, at,
   * status }) runs, as onSessionEnded does. `user`: whose session it is; a turn of someone with no role here now, or past
   * the minute's limit, is dropped.
   */
  async turnEnded(user: string, event: TurnEndedEvent): Promise<void> {
    // While the file is restored its list may be an old one: the turn waits, and #deliverWaiting asks today's.
    if (!this.#meta() || (!(await this.#shut()) && !this.#roleNow(user)) || this.#over(`turn-rate:${user}`, 60_000, LIMITS.turnsPerMinute)) return;
    await this.#tell({ kind: "turn", ...event, user });
  }

  /** What agent sessions told the file and its app hasn't taken yet, in the order it happened. */
  #sessionEvents(): SessionEvent[] {
    // Until Dec 24, 2026 each kind had a queue of its own: what waits there goes first. Remove this on Jan 24, 2027.
    const old = [
      ...(this.#kv.get<TurnEndedEvent[]>("turn-ended-queue") ?? []).map((e) => ({ kind: "turn" as const, ...e })),
      ...(this.#kv.get<SessionEndedEvent[]>("session-ended-queue") ?? []).map((e) => ({ kind: "ended" as const, ...e })),
    ];
    if (old.length) {
      this.#keepSessionEvents([...old, ...(this.#kv.get<SessionEvent[]>("session-events") ?? [])]);
      this.#kv.delete("turn-ended-queue");
      this.#kv.delete("session-ended-queue");
    }
    return this.#kv.get<SessionEvent[]>("session-events") ?? [];
  }
  /** Past the limit the oldest go, turns first. */
  #keepSessionEvents(events: SessionEvent[]) {
    const kept = [...events];
    if (kept.length > LIMITS.sessionEventQueue) {
      // A restore can put more than the limit back. Let those drain as the app takes them.
      const limit = Math.max(LIMITS.sessionEventQueue, this.#kv.get<SessionEvent[]>("session-events")?.length ?? 0);
      while (kept.length > limit) kept.splice(Math.max(0, kept.findIndex((e) => e.kind === "turn")), 1);
    }
    this.#kv.put("session-events", kept);
  }

  /** Queues what an agent session told the file, and gives the app all it can take. The same event again, while it waits, is one. */
  async #tell(event: SessionEvent) {
    // No file here (never made, or purged): nothing to tell, and nothing is written.
    if (!SESSION_ID.test(event.session) || !this.#meta()) return;
    const waiting = this.#sessionEvents();
    if (!waiting.some((e) => sameEvent(e, event))) {
      if (event.kind === "ended") this.#noteTold({ session: { session: event.session, at: event.at } });
      this.#keepSessionEvents([...waiting, { ...event, since: Date.now() }]);
    }
    await this.#deliverSessionEvents();
  }

  /** The delivery that runs now, if one does, and since when. */
  #delivering: { done: Promise<void>; since: number } | undefined;

  /**
   * Gives the app's handlers what waits, before a request goes on. One delivery runs at a time, one handler call after
   * the other, and holds requests up for its first REQUEST_MS, however many come.
   */
  async #deliverSessionEvents() {
    const { done, since } = (this.#delivering ??= { done: this.#deliverWaiting().finally(() => (this.#delivering = undefined)), since: Date.now() });
    await within(Math.max(0, since + REQUEST_MS - Date.now()), done).catch((e: unknown) => {
      if (e instanceof UpgradeFailed) throw e;
    });
  }

  /**
   * In order within each agent session: its turns, then its end. An event whose handler throws, or takes longer than
   * HANDLER_MS (its code goes on, and its answer counts no more), is tried again with the file's next request or session
   * event, AGAIN_MS later at the earliest (no timer runs), TRIES times in all; then it is dropped. A call that a restart of the facet cut off isn't one of them: that says nothing
   * about the handler. An app can throw an error that reads like one, so an event that waited WAITS_MS is dropped after
   * any failed call. That session's next events wait for it, another's don't.
   */
  async #deliverWaiting() {
    for (;;) {
      const waiting = this.#sessionEvents();
      const e = waiting.find((x, i) => (x.after ?? 0) <= Date.now() && !waiting.slice(0, i).some((y) => y.session === x.session));
      const meta = e && this.#deliverable();
      // While the file is restored they wait, and none of their tries is used.
      if (!meta || (await this.#shut())) return;
      const { kind, user, tries = 0, after: _, since = Date.now(), ...event } = e;
      let failed = false;
      let cut = false;
      // Its person may have lost their role while it waited.
      if (user === undefined || this.#roleNow(user))
        try {
          await within(HANDLER_MS, this.#withFacet((facet) => (kind === "turn" ? facet.__altoTurnEnded(event) : facet.__altoSessionEnded(event))));
        } catch (err) {
          if (err instanceof UpgradeFailed) throw err;
          failed = true;
          cut = isRestart(err);
          const said = kind === "turn" ? "turn-ended-error" : "session-ended-error";
          const message = err instanceof Error ? err.message : String(err);
          if (cut) this.#sayStuck(said, meta.app, message, said);
          else log(said, { app: meta.app, message });
        }
      const tried = cut ? tries : tries + 1;
      const again = failed && tried < TRIES && Date.now() - since < WAITS_MS;
      if (failed && !again) log(kind === "turn" ? "turn-ended-dropped" : "session-ended-dropped", { app: meta.app, tries: tried });
      this.#keepSessionEvents(this.#sessionEvents().flatMap((x) => (!sameEvent(x, e) ? [x] : again ? [{ ...x, tries: tried, after: Date.now() + AGAIN_MS, since }] : [])));
    }
  }

  /**
   * The file's meta when the app's backend may be reached outside a request of its own (queued events, closing
   * sockets): not for a file that isn't here, one in Trash (what waits for it is delivered once it is restored, on its
   * next request) or one whose build has no backend class for it. A call here must not start a trashed file's facet.
   */
  #deliverable(): Meta | undefined {
    const meta = this.#meta();
    if (!meta || meta.deleted !== undefined || !this.#running()?.backend?.classes.includes(meta.className)) return undefined;
    return meta;
  }

  /** Queues an access event for the app's onAccess; #deliverAccess delivers it. */
  #queueAccess(e: AccessEvent) {
    const queue = this.#kv.get<AccessEvent[]>("access-queue") ?? [];
    this.#noteTold({ access: e });
    // A restore may have put more than the limit back (#tellAgain).
    this.#kv.put("access-queue", [...queue, e].slice(-Math.max(LIMITS.accessQueue, queue.length)));
  }

  /**
   * Delivers queued access events to the app, oldest first, before any later request reaches it (#handle calls this
   * first). One the app throws on stays queued and is tried again on the next request.
   */
  async #deliverAccess() {
    const queue = this.#kv.get<AccessEvent[]>("access-queue");
    if (!queue?.length) return;
    const meta = this.#deliverable();
    if (!meta || (await this.#shut())) return;
    // By rev (each event has its own): another request may queue or deliver meanwhile, so positions shift.
    const sent = new Set<number>();
    try {
      const ids = await this.#idsOf(queue.map((e) => e.user));
      for (const e of queue) {
        await this.#withFacet((facet) => facet.__altoAccess({ ...e, user: ids[e.user]! }));
        sent.add(e.rev);
      }
    } catch (err) {
      // The running build's onUpgrade failed: this request fails with it (and its access events wait).
      if (err instanceof UpgradeFailed) throw err;
      log("access-error", { app: meta.app, message: err instanceof Error ? err.message : String(err) });
    } finally {
      const now = this.#kv.get<AccessEvent[]>("access-queue") ?? [];
      if (sent.size) this.#kv.put("access-queue", now.filter((e) => !sent.has(e.rev)));
    }
  }

  // --- env.alto, through InstanceApi

  // --- env.alto.blobs (workers/cloud/blobs.ts): this LiveWorker's files, in R2 under a prefix of its own.

  #blobStore?: Blobs;
  /**
   * Where this LiveWorker's files are in the bucket: a hash of the instance's name, so nothing about the app or the
   * LiveWorker is readable there, and no two share one. A fork's files are copies under its own (platformForkBlobs).
   */
  #blobPrefix(): Promise<string> {
    return sha256Hex(new TextEncoder().encode(this.#name()));
  }

  async #blobs(): Promise<Blobs> {
    if (this.#blobStore) return this.#blobStore;
    const bucket = this.env.BLOBS;
    const prefix = await this.#blobPrefix();
    // Calls that arrived together all awaited the prefix: the first makes the one Blobs (its room holds are in memory).
    this.#blobStore ??= new Blobs({
      exec: (query, ...params) => this.ctx.storage.sql.exec(query, ...params).toArray() as Record<string, unknown>[],
      objects: r2Objects(bucket, prefix),
      most: LIMITS.blobRoomBytes,
      atomic: (fn) => this.ctx.storage.transactionSync(fn),
      log: (event, fields) => console.error(JSON.stringify({ src: "alto-cloud", event, ...fields })),
    });
    return this.#blobStore;
  }

  // --- More room for files


  /**
   * The shell's _storage { bytes }: Alto's prompt gave this file room for that many bytes of blobs, or App info took
   * it back (any amount up to 1 GB is the 1 GB every file has). Only its owner, never with a CLI's token, and never from
   * a frame (the shell's relay refuses it, workers/dashboard/src/lib/backend.ts shellOnly). More room needs a build that declares
   * alto.storage; less never does. Taking it back deletes nothing: puts over the room fail `full`.
   */
  async #storageCall(request: Request, meta: Meta, call: Call, isOwner: boolean): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!isOwner) return fail("forbidden", "Only the file's owner gives it room.", 403);
    if (call.via || call.agent) return fail("forbidden", "Only Alto's own prompt gives a file room.", 403);
    const body = (await jsonBody(request)) as { bytes?: unknown } | null;
    const bytes = body?.bytes;
    if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) return fail("bad-request", "Send { bytes: <a whole number> }.", 400);
    const blobs = await this.#blobs();
    if (bytes > blobs.room().bytes && !this.#running()?.storage) return fail("not-declared", "This app's build doesn't declare alto.storage.", 409);
    let room: BlobRoom;
    try {
      room = blobs.setRoom(bytes);
    } catch (e) {
      if (e instanceof BlobError) return json({ error: e.code, message: e.message, most: blobs.room().most }, 409);
      throw e;
    }
    await this.#store(meta.app).setStorage(meta.className, meta.name, room.bytes > BLOB_LIMITS.totalBytes ? room.bytes : null).catch(() => {});
    log("storage", { app: meta.app, class: meta.className, bytes: room.bytes });
    return json({ storage: room });
  }
  async #blobCall<T>(fn: (b: Blobs) => T | Promise<T>): Promise<T> {
    this.#budget.charge();
    try {
      return await fn(await this.#blobs());
    } catch (e) {
      // A plain Error with the code in front: what crosses to the app's isolate is its message.
      if (e instanceof BlobError) throw new Error(`${e.code}: ${e.message}`);
      throw e;
    }
  }
  async platformBlobPut(key: unknown, bytes: unknown, options: unknown) {
    // Sent before the app ended (#purge): it would stay in the bucket after everything else is gone.
    if (this.#meta()?.purging) throw new FileGone();
    return this.#blobCall((b) => b.put(key, bytes, (options ?? {}) as { type?: unknown; append?: unknown }));
  }
  platformBlobHead(key: unknown) {
    return this.#blobCall((b) => b.head(key));
  }
  async platformBlobPart(key: unknown, n: unknown): Promise<ArrayBuffer | null> {
    const part = await this.#blobCall((b) => b.part(key, n));
    return part ? (part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer) : null;
  }
  platformBlobDelete(key: unknown) {
    return this.#blobCall((b) => b.delete(key));
  }
  platformBlobList(options: unknown) {
    return this.#blobCall((b) => b.list((options ?? {}) as { after?: unknown; limit?: unknown }));
  }

  platformSchedule(at: unknown, data: unknown, options?: unknown): Promise<string> {
    this.#budget.charge();
    return this.#schedules.schedule(at, data, options);
  }

  platformCancel(id: unknown): Promise<boolean> {
    this.#budget.charge();
    return this.#schedules.cancel(id);
  }

  /**
   * env.alto.notify({ title, body?, user?, key? }): a notice in the Inbox of the file's owner or a member
   * (noticeRecipient), which opens this file when tapped, and is pushed to their devices if they allowed the app
   * notifications (Inbox add); till they do, Alto shows only that the app wants to send some. A newer notice with the same key from this file replaces it (appNoticeKey).
   */
  async platformNotify(message: unknown): Promise<boolean> {
    this.#budget.charge();
    const meta = this.#meta()!;
    const m = (typeof message === "string" ? { title: message } : message) as { title?: unknown; body?: unknown; user?: unknown; key?: unknown } | null;
    if (!m || typeof m.title !== "string" || !m.title.trim()) throw new Error("notify({ title, body?, user?, key? })");
    const key = appNoticeKey(meta.app, this.#id(meta), m.key, "notify");
    const user = noticeRecipient({ owner: meta.owner, members: this.#grants().grants }, await this.#noticeFor(m.user));
    if (this.#over("notify-rate", 3600_000, LIMITS.notifyPerHour)) throw new Error(`notify(): at most ${LIMITS.notifyPerHour} an hour.`);
    const title = noticeText(m.title).slice(0, 200);
    if (!title) throw new Error("notify({ title, body?, user?, key? })");
    const kept: boolean | undefined = await this.ctx.exports.Inbox.getByName(user).add(
      {
        app: meta.app,
        title,
        ...(typeof m.body === "string" ? { body: noticeText(m.body, true).slice(0, 1000) } : {}),
        ...(key ? { key } : {}),
        path: `/a/${encodeURIComponent(meta.app)}/${encodeURIComponent(this.#id(meta))}`,
        at: Date.now(),
      } satisfies Notice,
      true,
    );
    // An Inbox on the code before the limit answers nothing: it kept it.
    if (kept === false) throw new Error(`notify(): at most ${LIMITS.notifyPerAppHour} an hour to one person, from all of an app's files.`);
    log("notify", { app: meta.app });
    return true;
  }

  /**
   * env.alto.removeNotification({ key, user? }): takes this file's notice with that key out of the person's Inbox
   * (Inbox remove); each device closes its notification as Alto next opens or comes into view there. No push.
   */
  async platformRemoveNotification(message: unknown): Promise<boolean> {
    this.#budget.charge();
    const meta = this.#meta()!;
    const m = message as { key?: unknown; user?: unknown } | null;
    const key = appNoticeKey(meta.app, this.#id(meta), m?.key ?? null, "removeNotification");
    const user = noticeRecipient({ owner: meta.owner, members: this.#grants().grants }, await this.#noticeFor(m?.user), "removeNotification");
    await this.ctx.exports.Inbox.getByName(user).remove(key!);
    log("notify-remove", { app: meta.app });
    return true;
  }

  /** Who a notice's `user` is, the app's id for them: "" (nobody here) for one it isn't, none for none. */
  async #noticeFor(user: unknown): Promise<unknown> {
    return user === undefined || user === null ? user : ((await this.#userOf(user)) ?? "");
  }

  async platformMembers() {
    this.#budget.charge();
    const [owner, roles] = await Promise.all([this.#idOf(this.#meta()!.owner), this.#keyedAsApp(this.#grants().grants)]);
    return { owner, members: Object.keys(roles), roles };
  }

  /**
   * A ticket for env.alto.connections, host.call and files.fetch in `call`, which `user` makes as `role`, when the
   * running build declares alto.connections or "file-fetch" (or the file is Mint's: by meta.app, the DID its storage
   * is under, as platformHostCall asks, since a moved app's build names its new DID).
   */
  #callerTicket(user: string, role: Role, call: Call): string | undefined {
    // Asked only what belongs with the file, by its person's look at a menu: no connection, service or other file for that.
    if (call.beside) return undefined;
    const running = this.#running();
    if (!running || !(running.connections || this.#isMint(this.#meta()?.app ?? "") || declares(running.apis, "file-fetch"))) return undefined;
    const now = Date.now();
    for (const [t, v] of this.#callerTickets) if (v.exp < now) this.#callerTickets.delete(t);
    const ticket = randomId(24);
    this.#callerTickets.set(ticket, {
      user,
      role,
      exp: now + CALLER_TICKET_MS,
      ...(call.from ? { from: call.from } : {}),
      ...(isAgentCall(call) ? { agent: true as const } : {}),
      calls: 0,
      running: 0,
      waiting: [],
    });
    return ticket;
  }

  /**
   * env.alto.files.fetch(file, path, init): a call to the fetch() of `file`, another file of this app, as the person
   * whose request holds `ticket` (#callerTicket), at most at that request's role (Call.cap). The target is named under
   * this file's own app, so no other app's file is reached; its runner lets the person in as for their own call, and
   * the call reaches only its fetch(), FILE_CALL_DEPTH deep at most and never back through a file (fromRefused).
   * Answers the target's Response, its body streamed and its x-alto-* headers dropped, or { refused, message } when
   * the call wasn't made or got no answer: "not-declared", "no-caller" (no ticket: a schedule, a webhook, the open web,
   * or the request was answered), "agent-grant" (an agent's call, by its grant or its session, reaches no other file: refused in v1),
   * "bad-request", "too-big", "too-many", "timeout", or "unserved": the target's runner is from before it took
   * other files' calls (one deploy back, or after a revert), which it refuses as a client without a version.
   */
  async platformFileFetch(ticket: unknown, file: unknown, path: unknown, init: unknown): Promise<Response | { refused: string; message: string }> {
    this.#budget.charge();
    const refused = (code: string, message: string) => ({ refused: code, message });
    const meta = this.#meta();
    const running = this.#running();
    if (!meta || !running || !declares(running.apis, "file-fetch")) return refused("not-declared", notDeclared("file-fetch"));
    const held = typeof ticket === "string" ? this.#callerTickets.get(ticket) : undefined;
    if (!held || held.exp < Date.now()) {
      return refused(
        "no-caller",
        "A file calls another only as the person whose request it is answering: a schedule, a webhook, the open web, a WebSocket's later messages and code still running after the answer have none.",
      );
    }
    if (held.agent) return refused("agent-grant", "An agent's call to one file reaches no other file.");
    const ref = typeof file === "string" ? parseLiveWorkerId(file) : undefined;
    if (!ref || ref.host !== "cloud") return refused("bad-request", 'files.fetch(fileId, path, init): fileId is a file of this app in the Alto cloud ("cloud-<Class>-<key>").');
    const base = "https://alto-cloud.internal";
    let url: URL | undefined;
    try {
      url = typeof path === "string" && path.startsWith("/") ? new URL(path, base) : undefined;
    } catch {}
    if (!url || url.origin !== base) return refused("bad-request", 'files.fetch(fileId, path, init): path is a path on the file, starting with "/".');
    const i = (init ?? {}) as { method?: unknown; headers?: unknown; body?: unknown };
    const body = i.body === null || i.body === undefined ? null : i.body instanceof ArrayBuffer ? i.body : undefined;
    if (body === undefined) return refused("bad-request", "files.fetch(fileId, path, init): init.body is bytes or a string.");
    if (body && body.byteLength > LIMITS.requestBytes) return refused("too-big", "A call to another file carries at most 1 MB.");
    const headers = new Headers();
    for (const [k, v] of Object.entries(i.headers && typeof i.headers === "object" ? i.headers : {})) {
      if (typeof v === "string" && !isPlatformHeader(k) && k.toLowerCase() !== "cookie") headers.set(k, v);
    }
    if (headers.get("upgrade") !== null) return refused("bad-request", "A call to another file takes no WebSocket.");
    let request: () => Request;
    const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path: url.pathname };
    const call: Call = {
      app: meta.app,
      user: held.user,
      target,
      client: {},
      cap: held.role,
      from: { file: this.#id(meta), chain: held.from ? [...held.from.chain, held.from.file] : [], depth: (held.from?.depth ?? 0) + 1 },
    };
    headers.set("x-alto-call", JSON.stringify(call));
    try {
      const made = new Request(`${base}/v1/actor/${file}${url.pathname}${url.search}`, { method: typeof i.method === "string" ? i.method : "GET", headers, body, redirect: "manual" });
      request = () => made.clone();
    } catch (e) {
      return refused("bad-request", `files.fetch(fileId, path, init): ${e instanceof Error ? e.message : "a request fetch() would refuse"}`);
    }
    if (held.calls >= FILE_CALLS) return refused("too-many", `One request makes at most ${FILE_CALLS} calls to other files.`);
    held.calls++;
    while (held.running >= FILE_CALLS_AT_ONCE) await new Promise<void>((go) => held.waiting.push(go));
    held.running++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = toRunner(() => appRunner(this.ctx.exports, meta.app, target), request);
      const res = await Promise.race([answer, new Promise<"timeout">((done) => (timer = setTimeout(() => done("timeout"), FILE_CALL_MS)))]);
      if (res === "timeout") {
        answer.then((late) => late.body?.cancel(), () => {}).catch(() => {});
        log("file-call", { app: meta.app, refused: "timeout" });
        return refused("timeout", `The file didn't answer in ${FILE_CALL_MS / 1000} s.`);
      }
      if (res.status === 400 && res.headers.get("content-type")?.startsWith("application/json")) {
        const [mine, theirs] = res.body ? res.body.tee() : [null, null];
        if (/"error":"client-version"/.test(await readTextStart(mine, 64))) {
          await theirs?.cancel().catch(() => {});
          log("file-call", { app: meta.app, refused: "unserved" });
          return refused("unserved", "That file's host doesn't take calls from other files yet. Try again in a few minutes.");
        }
        log("file-call", { app: meta.app, status: res.status });
        return withoutPlatformHeaders(new Response(theirs, res));
      }
      log("file-call", { app: meta.app, status: res.status });
      return withoutPlatformHeaders(res);
    } finally {
      clearTimeout(timer);
      held.running--;
      held.waiting.shift()?.();
    }
  }

  /**
   * The custom connections added for this file: each one's id, and who added it. Their accounts decide every call,
   * and the file asks only while whoever added one is still its owner or an editor (#connectionsNow).
   */
  #boundConnections() {
    return this.#kv.get<Record<string, string>>("connections") ?? {};
  }

  #connectionsAccount(user: string) {
    return this.ctx.exports.GithubAccount.getByName(user);
  }

  /**
   * The bound connections the file may use now: those whose adder is its owner or an editor at this moment. The role
   * is read on every use, not kept from when the connection was added, and never while the file is in Trash. The
   * others are taken off (#dropConnections), in case the sweep when their adder's role changed didn't finish.
   */
  #connectionsNow(meta: Meta): Record<string, string> {
    const bound = this.#boundConnections();
    const ok = (user: string) => {
      const role = this.#roleNow(user);
      return role === "owner" || role === "editor";
    };
    const now = Object.fromEntries(Object.entries(bound).filter(([, user]) => meta.deleted === undefined && ok(user)));
    const stale = Object.keys(bound).filter((id) => !ok(bound[id]!));
    if (stale.length) this.ctx.waitUntil(this.#dropConnections(meta, stale));
    return now;
  }

  /**
   * Takes connections off the file for good: the file forgets each id first, then its adder's account forgets the
   * key or sign-in (ending a sign-in at its server), and the owner's Settings stops listing it.
   */
  async #dropConnections(meta: Meta, ids: string[]) {
    const all = this.#boundConnections();
    const gone = ids.filter((id) => Object.hasOwn(all, id)).map((id) => [id, all[id]!] as const);
    if (!gone.length) return;
    for (const [id] of gone) delete all[id];
    this.#kv.put("connections", all);
    const liveWorker = this.#id(meta);
    await Promise.all(
      gone.flatMap(([id, user]) => [
        this.#connectionsAccount(user).removeCustom(id, meta.app, liveWorker).catch(() => {}),
        ...(user === meta.owner ? [] : [this.#connectionsAccount(meta.owner).forgetShared(id).catch(() => {})]),
      ]),
    );
    log("connection-dropped", { app: meta.app, count: gone.length });
  }

  /** `user` left: each connection someone else added here drops their entry in its uses (ConnectionsAccount memberLeft). */
  async #forgetUses(user: string) {
    const bound = Object.entries(this.#boundConnections()).filter(([, adder]) => adder !== user);
    await Promise.all(bound.map(([id, adder]) => this.#connectionsAccount(adder).memberLeft(id, user).catch(() => {})));
  }

  /** Who is in the file now, owner first: for its connections' adders' Settings (membersOnly). Null for another app's. */
  async platformMemberIds(input: { app: string; className: string }): Promise<string[] | null> {
    await this.#notRestoring();
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    const meta = this.#meta();
    if (!meta || meta.app !== input.app || meta.className !== input.className) return null;
    return [meta.owner, ...Object.keys(this.#grants().grants)];
  }

  /** Someone's role here changed or ended: the connections they added go with their write access. */
  async #sweepConnections(meta: Meta) {
    const bound = this.#boundConnections();
    const stale = Object.keys(bound).filter((id) => {
      const role = this.#roleNow(bound[id]!);
      return role !== "owner" && role !== "editor";
    });
    await this.#dropConnections(meta, stale);
  }

  /**
   * A custom connection `user` added for this file (the shell's POST /connections/custom): kept here by id, so the
   * file's LiveWorker can use it for its owner and editors, while `user` stays one of them. Only for a file of
   * `app` that `user` may write to. The owner's Settings lists one somebody else added.
   */
  async platformConnectionBind(input: { app: string; className: string; user: string; id: string; label: string; url: string }): Promise<{ ok: true } | { error: string; message: string }> {
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    const no = await this.platformConnectionRefusal(input);
    if (no) return no;
    const meta = this.#meta()!;
    this.#kv.put("connections", { ...this.#boundConnections(), [input.id]: input.user });
    if (input.user !== meta.owner) {
      await this.#connectionsAccount(meta.owner).noteShared({ id: input.id, label: input.label, url: input.url, app: meta.app, liveWorker: this.#id(meta), by: input.user, at: Date.now() });
    }
    return { ok: true };
  }

  /** Why `user` may not add a connection for this file of `app`, if so: asked before anything is kept, and again on binding. */
  async platformConnectionRefusal(input: { app: string; className: string; user: string }): Promise<{ error: string; message: string } | null> {
    if (await this.#shut()) return { error: "restoring", message: RESTORING };
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    const meta = this.#meta();
    const role = meta && meta.deleted === undefined && meta.app === input.app && meta.className === input.className ? this.#roleNow(input.user) : undefined;
    if (role !== "owner" && role !== "editor") return { error: "no-file", message: "Only a file's owner and editors add connections for it." };
    if (Object.keys(this.#boundConnections()).length >= MAX_CUSTOM_PER_FILE) return { error: "too-many", message: `A file uses at most ${MAX_CUSTOM_PER_FILE} connections.` };
    return null;
  }

  /**
   * A connection comes off the file: whoever added it removed it (their account already forgot it), or the file's
   * owner takes off one somebody else added. Answers whether it was on the file and theirs to take off.
   */
  async platformConnectionUnbind(input: { id: string; user: string }): Promise<{ removed: boolean }> {
    await this.#notRestoring();
    const meta = this.#meta();
    const by = this.#boundConnections()[input.id];
    if (!meta || by === undefined || (by !== input.user && meta.owner !== input.user)) return { removed: false };
    await this.#dropConnections(meta, [input.id]);
    return { removed: true };
  }

  /**
   * env.alto.connections, for the person whose request holds `ticket` (#callerTicket). No ticket (a schedule, a
   * webhook, the open web): "no-caller".
   *
   * - fetch { id, request }: one call through a connection, made by its owner's account with their credential
   *   (workers/cloud/connections-account.ts). A provider's ("github") is the caller's own, under what they allowed this app.
   *   A custom one is the one added for this file, for its owner and editors, while whoever added it is still the
   *   file's owner or an editor (#connectionsNow); otherwise "not-found". Answers { ok: { status, headers, body } }
   *   or { refused, message }.
   *   A custom one is also only for a caller who is the file's owner or an editor now, and whose request is too (an
   *   agent's is capped at its person's role when they consented): Alto checks that itself, so an app that forgets
   *   to can't let a viewer, or anyone else it serves, spend the adder's key. Each such call counts for its caller
   *   where only the adder sees it: who, how often, when last (ConnectionsAccount #noteUse).
   * - list: the connections fetch would take now, for this caller.
   */
  async platformConnections(ticket: unknown, op: unknown, input: unknown): Promise<ConnectionResult | { list: ConnectionInfo[] } | { refused: RefusalCode; message: string }> {
    this.#budget.charge();
    const refused = (code: RefusalCode, message = CUSTOM_REFUSALS[code]) => ({ refused: code, message });
    const meta = this.#meta();
    const declared = this.#running()?.connections;
    if (!meta || !declared) return refused("not-declared", "This app doesn't declare alto.connections in its manifest, so Alto keeps no connections for it.");
    const held = typeof ticket === "string" ? this.#callerTickets.get(ticket) : undefined;
    if (!held || held.exp < Date.now()) return refused("no-caller");
    const liveWorker = this.#id(meta);
    const account = (user: string) => this.#connectionsAccount(user);
    const i = (input ?? {}) as { id?: unknown; request?: unknown };
    const provider = typeof i.id === "string" ? providerOf(i.id) : undefined;
    // A custom one's adder sees who called through it from here, by their name in the file. Looked up before the roles
    // are read, so nothing waits between that check and the call.
    const name = op === "fetch" && !provider ? (await this.#profiles()).find((p) => p.id === held.user)?.name : undefined;
    // Read now, on every list and fetch: a connection whose adder no longer writes to the file isn't there, and none
    // is there for a caller who doesn't write to it either: the lower of the request's role and theirs now.
    const roleNow = this.#roleNow(held.user);
    const callerRole = roleNow && capRole(held.role, roleNow);
    const bound = callerRole === "owner" || callerRole === "editor" ? this.#connectionsNow(meta) : {};
    if (op === "list") {
      const mine: ConnectionInfo[] = await account(held.user).list({ app: meta.app, declared }, "providers");
      const owners = [...new Set(Object.values(bound))];
      const theirs: ConnectionInfo[][] = await Promise.all(owners.map((o) => account(o).list({ app: meta.app, declared, liveWorker }, "custom")));
      return { list: [...mine, ...theirs.flat().filter((c) => Object.hasOwn(bound, c.id))] };
    }
    if (op !== "fetch") return refused("bad-request");
    const owner = provider ? held.user : typeof i.id === "string" && Object.hasOwn(bound, i.id) ? bound[i.id] : undefined;
    if (!owner) return refused("not-found");
    const by = { id: held.user, ...(name ? { name } : {}) };
    const r = await textAnswer(await account(owner).call({ app: meta.app, declared, ...(provider ? {} : { liveWorker, by }) }, i.id, i.request, true), provider?.refusals);
    log("connection", { app: meta.app, provider: provider?.id ?? "custom", via: "liveworker", ...("ok" in r ? { status: r.ok.status } : { refused: r.refused }) });
    return r;
  }

  /** The Mint app (env MINT_APP): the one whose LiveWorkers get the cloud's "mint" host call. */
  #isMint(app: string): boolean {
    return !!this.env.MINT_APP && app === this.env.MINT_APP;
  }

  /**
   * env.alto.host.call(name, payload): the cloud offers one, "mint", to the Mint app only (workers/cloud/mint.ts). It acts for
   * the person whose request holds `ticket` (#callerTicket), never for the file's owner by default: a store is its
   * owner's, whoever's file the call came through. Answers { ok } or { refused: { code, message } }.
   */
  async platformHostCall(name: unknown, payload: unknown, ticket: unknown): Promise<unknown> {
    this.#budget.charge();
    const meta = this.#meta();
    if (!meta || !this.#isMint(meta.app) || name !== "mint") return { refused: { code: "no-service", message: "This host offers no such service." } };
    const held = typeof ticket === "string" ? this.#callerTickets.get(ticket) : undefined;
    if (!held || held.exp < Date.now()) return { refused: { code: "no-caller", message: "Mint acts only for the person whose request this is." } };
    // Mint acts on the person's whole store: an agent's grant on this file, or a session's relay, reaches none of it.
    if (held.agent) return { refused: { code: "agent-grant", message: "Mint acts only for the person themselves, never for an agent on their file." } };
    const p = (payload ?? {}) as { op?: unknown; input?: unknown };
    try {
      return { ok: await mintCall(this.ctx.exports, held.user, p.op, p.input) };
    } catch (e) {
      if (e instanceof MintError) return { refused: { code: e.code, message: e.message } };
      throw e;
    }
  }

  /**
   * Host-owned sign-in (oauth-signin.ts): POST { op, client, input? } from the app's own origin with its DBAT token,
   * never through the shell. The state is for anyone who may call the file; the rest is the owner's, in person (not a
   * CLI or an agent). A client the owner gives is kept by AppStore, sealed, and never handed back, its id included.
   */
  async #oauthCall(request: Request, meta: Meta, call: Call, isOwner: boolean): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!call.direct) return fail("direct-only", "A sign-in is the app's own call from its origin, with its own token, never through the shell.", 403);
    const body = (await jsonBody(request)) as { op?: unknown; client?: unknown; input?: unknown } | null | undefined;
    if (body === undefined) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
    const def = oauthDefinition(body?.client);
    if (typeof def === "string") return fail("bad-client", def, 400);
    const refused = networkRefusal(def, this.#running()?.network);
    if (refused) return fail("bad-client", refused, 400);
    const op = body?.op;
    if (op !== "state" && !(isOwner && !call.via && !call.agent)) return fail("owner-only", "Only the file's owner, in the app, signs it in.", 403);
    const host = shellOrigins(this.env)[0] ?? "";
    const redirectUri = redirectUriFor(host, meta.app);
    const store = this.#store(meta.app);
    const state = async () => {
      const r = (await this.#withFacet((facet) => facet.__altoOAuth("state", def, {}))) as { status: string; own?: boolean; error?: string };
      return json(r.status === "needs-client" ? { status: r.status, redirectUri } : r);
    };
    switch (op) {
      case "state":
        return state();
      case "set-client": {
        const client = clientInput(def, body?.input);
        if (typeof client === "string") return fail("bad-request", client, 400);
        // Bound to this token URL and authorize origin: the runtime gives it to no other.
        await store.setOauthConfig(meta.owner, def.clientId, keptClient(def, client));
        log("oauth-client", { app: meta.app, set: true });
        return state();
      }
      case "forget-client":
        await store.setOauthConfig(meta.owner, def.clientId, null);
        await this.#withFacet((facet) => facet.__altoOAuth("sign-out", def, {}));
        log("oauth-client", { app: meta.app, set: false });
        return state();
      case "sign-out":
        await this.#withFacet((facet) => facet.__altoOAuth("sign-out", def, {}));
        return state();
      case "start": {
        const flowNonce = newNonce();
        const stateValue = fileRef(this.#id(meta), newNonce());
        const r = (await this.#withFacet((facet) => facet.__altoOAuth("start", def, { state: stateValue, redirectUri }))) as { url?: string; error?: string };
        if (!r.url) return fail("needs-client", "Give this app an OAuth client on this host first.", 409, { redirectUri });
        if (!isSignInPage(r.url, def)) return fail("bad-client", "The sign-in doesn't go to the client's authorize URL.", 400);
        this.#pruneFlows();
        keepFlow(this.#kv, flowNonce, { owner: meta.owner, state: stateValue, url: r.url, at: Date.now() }, stateValue.slice(stateValue.lastIndexOf(".") + 1));
        return json({ startUrl: `${host}/dbcr/${meta.app}/start?${new URLSearchParams({ flow: fileRef(this.#id(meta), flowNonce) })}` });
      }
    }
    return fail("bad-op", "op is state, set-client, forget-client, sign-out or start.", 400);
  }

  /** Drops flows past their time. */
  #pruneFlows() {
    for (const [key, r] of this.#kv.list<{ at: number }>({ prefix: "oauth-" })) {
      if (Date.now() - r.at > OAUTH_FLOW_MS) this.#kv.delete(key);
    }
  }

  /** ShellEntry's GET /sign-in-page: the provider's host one of this file's flows goes to, for its owner alone. */
  async oauthPage(input: { user: string; app: string; flow: string }): Promise<string | undefined> {
    const app = await storageDid(this.ctx.exports, input.app);
    const meta = this.#meta();
    return meta && meta.deleted === undefined && meta.app === app ? flowHost(this.#kv, input.flow, input.user) : undefined;
  }

  /** ShellEntry's GET /dbcr/<app DID>/start for one of this file's flows: where to send the person, or why not. */
  async oauthStart(input: { user: string | undefined; app: string; flow: string; back?: Flow["back"] }): Promise<{ url: string } | { refused: string }> {
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    const meta = this.#meta();
    if (!meta || meta.deleted !== undefined || meta.app !== input.app) return { refused: "not-found" };
    return startFlow(this.#kv, input.flow, input.user, input.back);
  }

  /**
   * ShellEntry's GET /dbcr/<app DID>/callback for one of this file's sign-ins: when this browser started it (its flow
   * cookie) and the person signed in to the host is the file's owner, the code (or the provider's error) goes to the
   * file's runtime, which redeems it. Answers how it went ("done", or a reason) and the shell's way back.
   */
  async oauthCallback(input: { user: string | undefined; app: string; state: string; cookie?: string; code?: string; error?: string }): Promise<{ outcome: string; back?: Flow["back"] }> {
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    const meta = this.#meta();
    if (!meta || meta.deleted !== undefined || meta.app !== input.app) return { outcome: "not-found" };
    const taken = takeFlow(this.#kv, input.state.slice(input.state.lastIndexOf(".") + 1), input.cookie, input.user);
    if ("refused" in taken) return { outcome: taken.refused, ...(taken.back ? { back: taken.back } : {}) };
    if (taken.flow.state !== input.state) return { outcome: "expired", ...(taken.flow.back ? { back: taken.flow.back } : {}) };
    const code = typeof input.code === "string" && input.code.length > 0 && input.code.length <= 4096 ? input.code : undefined;
    const r = (await this.#withFacet((facet) =>
      facet.__altoOAuth("finish", null, code && input.error === undefined ? { state: input.state, code } : { state: input.state, error: errorCode(input.error) }),
    )) as { ok?: true; error?: string };
    const outcome = r.ok ? "done" : r.error === "denied" ? "access_denied" : "failed";
    log("oauth-callback", { app: meta.app, outcome });
    return { outcome, ...(taken.flow.back ? { back: taken.flow.back } : {}) };
  }

  /**
   * env.alto.oauth(): the client the file's owner gave this app on this host under the config name `name`, with the
   * token URL and authorize origin it was given for (the runtime uses it for those only).
   */
  async platformOauthClient(name: unknown): Promise<KeptClient | undefined> {
    this.#budget.charge();
    const meta = this.#meta()!;
    return typeof name === "string" ? this.#store(meta.app).oauthConfig(meta.owner, name) : undefined;
  }

  /**
   * env.alto.sealKey(): this app's sealing key for its owner's files here (seal-key.ts), from the cloud's
   * ALTO_AI_KEYS_SECRET; undefined while that isn't set.
   */
  async platformSealKey(): Promise<string | undefined> {
    this.#budget.charge();
    const meta = this.#meta()!;
    const secret = aiKeysSecret(this.env);
    if (!secret) return undefined;
    return appSealKey(Uint8Array.from(atob(secret), (c) => c.charCodeAt(0)), meta.app, meta.owner);
  }

  /**
   * env.alto.webhookUrl(): <shell origin>/api/cloud/hook/<app DID>/<LiveWorker id>/<key>, only while the file's owner
   * has it open to the web (#openWebGrant); otherwise it throws NOT_OPEN. The key is made on first use and lasts until
   * the owner closes the file; it is in the path because a webhook sender can't carry a fragment or a header of ours,
   * so it reaches request logs. It only says "deliver to this LiveWorker": onWebhook checks who sent it.
   */
  async platformWebhookUrl(): Promise<string> {
    this.#budget.charge();
    const meta = this.#meta()!;
    if (!(await this.#openWebGrant())) throw new Error(NOT_OPEN);
    let key = this.#kv.get<string>("hook");
    if (!key) {
      key = randomId(24);
      this.#kv.put("hook", key);
      log("webhook-url", { app: meta.app, class: meta.className });
    }
    const origin = shellOrigins(this.env)[0] ?? "";
    return `${origin}/api/cloud/hook/${encodeURIComponent(meta.app)}/${this.#id(meta)}/${key}`;
  }

  /**
   * This LiveWorker's file address, `<shell origin>/<owner's handle>/<folders>/<name>`, read now (it follows renames,
   * moves and the owner's handle). Undefined while it has none: its owner has no handle yet, or it isn't in their files.
   */
  async #addressOf(meta: Meta): Promise<string | undefined> {
    const path = await this.#addressPath(meta);
    return path && `${shellOrigins(this.env)[0] ?? ""}${path}`;
  }
  /** The file's address in the shell, without its origin: /<owner's handle>/<folders>/<name>. */
  async #addressPath(meta: Meta): Promise<string | undefined> {
    const [handle, named]: [string | null, (DriveFile & { path?: string[] }) | null] = await Promise.all([
      this.ctx.exports.Directory.getByName("all").handleOf(meta.owner),
      this.#named(meta),
    ]);
    const path = named?.path;
    return handle && path ? addressPath(handle, path) : undefined;
  }

  /**
   * env.alto.signUrl(path, { ttlSeconds }): a URL of `path` under this file's address that GET and HEAD reach with
   * no sign-in until it expires (15 minutes unless asked, an hour at most): the edge checks the signature and lets
   * that one path through (AppEntry #atAddress) at any address the file has until then. Only while the file's owner
   * has it open to the web (#openWebGrant), else it throws NOT_OPEN; undefined while the file has no address. It is
   * signed under that grant: closing the file ends it for good, and opening it again makes a new grant.
   */
  async platformSignUrl(path: unknown, options: unknown): Promise<string | undefined> {
    this.#budget.charge();
    const clean = canonicalPath(path);
    if (!clean) throw new Error("signUrl: the path is like /pkg.tgz: at most 512 characters, no query or fragment, no empty, \".\" or \"..\" segment, and a first segment that doesn't start with _.");
    const lifetime = signedUrlLifetime(options);
    if (lifetime === undefined) throw new Error("signUrl: ttlSeconds is a whole number of seconds from 1 to 3600.");
    const grant = await this.#openWebGrant();
    if (!grant) throw new Error(NOT_OPEN);
    const meta = this.#meta();
    const origin = shellOrigins(this.env)[0];
    if (!meta || meta.deleted !== undefined || !origin) return undefined;
    const address = await this.#addressOf(meta);
    if (!address) return undefined;
    const exp = Math.floor(Date.now() / 1000) + lifetime;
    const sig = await signPath(await urlKey(this.ctx.exports), { origin, app: meta.app, liveWorker: this.#id(meta), path: clean }, grant.at, exp);
    log("signed-url", { app: meta.app, class: meta.className, path: clean, lifetime });
    return `${address}${clean}?${SIG_PARAM}=${sig}`;
  }

  /**
   * A GET or HEAD at a signed URL (AppEntry #atAddress checked the signature, the path and the expiry), while the file
   * is open to the web under the grant it was signed under. It reaches the app's fetch() with no user: the runtime's
   * caller() says { roles: [], signed: true }. Headers as the open web's: the client's own, minus cookies and anything
   * x-alto-*. An event stream it answers ends when the URL expires, or when the file is closed to the web.
   */
  async #signedRequest(request: Request, call: Call): Promise<Response> {
    const meta = this.#meta();
    const running = this.#running();
    const exp = call.signed?.exp;
    if (!meta || meta.deleted !== undefined || typeof exp !== "number" || meta.app !== call.app || meta.className !== call.target.className || call.target.call !== undefined || !running?.backend?.classes.includes(meta.className)) {
      return signedOut();
    }
    const grant = await this.#openWebGrant();
    if (!grant || grant.at !== call.signed?.grant) return signedOut();
    if (request.method !== "GET" && request.method !== "HEAD") return signedOut();
    if (this.#over("signed-rate", 60_000, LIMITS.openWebPerMinute)) return fail("rate-limited", "Too many requests to this file; try again in a minute.", 429);
    await this.#deliverAccess();
    const url = new URL(request.url);
    url.pathname = call.target.path;
    url.search = "";
    const headers = appHeaders(request.headers);
    headers.set("x-alto-signed", "1");
    const res = appAnswer(await this.#withFacet((facet) => facet.fetch(new Request(url, { method: request.method, headers, redirect: "manual" }))));
    // An event stream ends when the URL does, as an agent's ends with its token, or when the file is closed to the web.
    return this.#webAnswer(res, grant.at, exp * 1000);
  }

  /**
   * A delivery to the LiveWorker's webhook URL (ShellEntry, POST /hook/…). Only a
   * LiveWorker open to the web that asked for its URL has one; a wrong key, a LiveWorker that never asked or was
   * closed, a deleted one and an unknown one all answer the same 404. The app's onWebhook runs with no caller.
   */
  async #webhook(request: Request, key: string): Promise<Response> {
    const none = () => fail("not-found", "No such webhook.", 404);
    const meta = this.#meta();
    const want = this.#kv.get<string>("hook");
    if (!meta || meta.deleted !== undefined || !want || !timingSafeEqual(key, want) || !this.#running()) return none();
    if (!(await this.#openWebGrant())) return none();
    if (this.#over("hook-rate", 60_000, LIMITS.webhooksPerMinute)) return fail("rate-limited", "Too many webhook deliveries; try again in a minute.", 429, {});
    const body = await readRequestCapped(request, LIMITS.requestBytes);
    if (!body) return fail("too-big", "Webhook bodies are capped at 1 MB.", 413);
    const headers = appHeaders(request.headers);
    headers.delete("content-length");
    headers.set("x-alto-webhook", "1");
    const started = Date.now();
    let res: Response;
    try {
      res = await this.#withFacet((facet) =>
        facet.fetch(new Request("https://actor.invalid/_webhook", { method: "POST", headers, body })),
      );
    } catch (e) {
      if (e instanceof FileGone) return none();
      // A deploy's reset or a dropped connection: the sender retries a 503 (workers/cloud/runner-reset.ts).
      const cut = isRestart(e);
      log(cut ? "webhook-cut" : "webhook-error", { app: meta.app, message: e instanceof Error ? e.message.slice(0, cut ? 200 : undefined) : String(e) });
      res = cut ? resetAnswer(request.method) : fail("backend-error", "The LiveWorker's webhook handler failed.", 500);
    }
    log("request", { app: meta.app, kind: "webhook", class: meta.className, status: res.status, ms: Date.now() - started });
    // The sender learns the status and a short body; nothing the app set in headers goes out. Only that much of the
    // app's answer is read: one that is big or never ends is cancelled past it, not held in this runner's memory.
    const text = await readTextStart(res.body, 2000).catch(() => "");
    const out = new Response(text, { status: res.status, headers: { "Content-Type": res.headers.get("content-type") ?? "text/plain", ...NO_STORE } });
    if (res.headers.has(RUNNER_RESET)) out.headers.set("Retry-After", "1");
    return out;
  }

  // --- Open to the web

  /**
   * The owner's grant, which every way a plain URL reaches this LiveWorker needs (its address, its webhook URL, a URL it
   * signed): set through Alto's own prompt, cleared in App info or Files. A webhook URL made before URLs needed it
   * counts as allowed once: the grant is written then, and its owner sees it and closes it like any other. Closing
   * (and Trash) deletes the URL's key, so a key with no grant is only ever one of those. A URL it signed names the
   * grant's `at`, so it is good under that grant alone.
   */
  async #openWebGrant(): Promise<{ at: number } | undefined> {
    const grant = this.#kv.get<{ at: number }>("open-web");
    const meta = this.#meta();
    if (grant || !meta || this.#kv.get<string>("hook") === undefined) return grant;
    const made = { at: Date.now() };
    this.#kv.put("open-web", made);
    await this.#store(meta.app).setOpenWeb(meta.className, meta.name, true).catch(() => {});
    log("open-web", { app: meta.app, class: meta.className, open: true, from: "webhook" });
    return made;
  }

  /**
   * Where the open web reaches this LiveWorker: git at its file's address plus ".git" (AppEntry #atAddress). No
   * url while the file has no address: its owner has no handle yet (claimed on their next Home visit) or it isn't
   * in their files. The address changes when the file is renamed or moved, or its owner's handle changes.
   */
  async #openWebState(meta: Meta, known?: { address: string | undefined }): Promise<{ url?: string; since: number } | null> {
    const grant = await this.#openWebGrant();
    if (!grant) return null;
    const address = known ? known.address : await this.#addressOf(meta);
    return { ...(address ? { url: `${address}.git` } : {}), since: grant.at };
  }

  /**
   * The shell's _openweb { open }: Alto's prompt opened this file to the web, or App info or Files closed it. Only its
   * owner, and never with a CLI's token (an agent on the person's account doesn't open their file to the internet).
   * App frames never reach it: the shell's relay refuses it, as it does Delete (workers/dashboard/src/lib/backend.ts, shellOnly).
   * Closing ends the webhook URL and every URL the file signed for good (opening again makes a new grant and a new
   * webhook URL), and the event streams the open web and signed URLs have open.
   */
  async #openWebCall(request: Request, meta: Meta, call: Call, user: string, isOwner: boolean): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!isOwner) return fail("forbidden", "Only the file's owner opens it to the web.", 403);
    if (call.via || call.agent) return fail("forbidden", "Only Alto's own prompt opens a file to the web.", 403);
    const body = (await jsonBody(request)) as { open?: unknown } | null;
    if (typeof body?.open !== "boolean") return fail("bad-request", "Send { open: true } or { open: false }.", 400);
    if (body.open) {
      if (!this.#running()?.openWeb) return fail("not-declared", "This app's build doesn't declare alto.openWeb.", 409);
      const unsaved = await this.#refuseDraft(meta, "opening it to the web");
      if (unsaved) return unsaved;
      // The web reaches it at its address, which starts with its owner's handle: Alto's prompt showed it.
      await this.#agree(user);
      if (!(await this.#openWebGrant())) this.#kv.put("open-web", { at: Date.now() });
    } else {
      this.#kv.delete("open-web");
      this.#kv.delete("hook");
      // Its open-web and signed-URL event streams end with it.
      for (const cut of [...(this.#streams.get("web") ?? [])]) cut();
    }
    await this.#store(meta.app).setOpenWeb(meta.className, meta.name, body.open).catch(() => {});
    log("open-web", { app: meta.app, class: meta.className, open: body.open });
    return json({ openWeb: await this.#openWebState(meta) });
  }

  /**
   * A request from the open web (AppEntry #atAddress: no platform sign-in). It reaches the app's fetch() only when the
   * owner opened this file and the running build declares alto.openWeb; anything else gets the same 401 as before.
   * It carries no identity header, so the app sees nobody the platform vouches for (runtime.ts: caller() is
   * { roles: [], web: true }), and Authorization arrives untouched for the app to check. The body streams through
   * up to the build's alto.openWeb.maxBody.
   */
  async #openWebRequest(request: Request, call: Call): Promise<Response> {
    const meta = this.#meta();
    const running = this.#running();
    const limit = running?.openWeb?.maxBody;
    if (!meta || meta.deleted !== undefined || !limit || meta.app !== call.app || meta.className !== call.target.className || !running.backend?.classes.includes(meta.className)) {
      return signedOut();
    }
    const grant = await this.#openWebGrant();
    if (!grant) return signedOut();
    if (this.#over("open-web-rate", 60_000, LIMITS.openWebPerMinute)) return fail("rate-limited", "Too many requests to this file; try again in a minute.", 429);
    const tooBig = () => fail("too-big", `Requests to this file are capped at ${limit} bytes.`, 413);
    const write = request.method !== "GET" && request.method !== "HEAD";
    if (write) await this.#measure();
    // Streamed, cut at the build's limit: past it, the rest is read before the 413.
    const body = write ? await this.#streamIn(request, limit) : null;
    if (body === "over") return tooBig();
    if (write) await this.#changesFirst();
    // What changed in who may come in, and what agent sessions told the file, reach the app before this request does.
    await this.#deliverAccess();
    await this.#deliverSessionEvents();
    const url = new URL(request.url);
    url.pathname = call.target.path;
    const headers = appHeaders(request.headers, { authorization: true });
    const res = await this.#fetchIn(url, request.method, headers, body);
    if (res === "over") return tooBig();
    if (write) this.#noteChange();
    // An event stream ends when the file is closed to the web (#openWebCall).
    return this.#webAnswer(res, grant.at);
  }

  /**
   * The app's answer to an open-web or signed-URL request, without x-alto-* headers (its cookies go in AppEntry's
   * withoutCookies), tracked so closing the file to the web ends it; a stream is refused if the grant it came in under
   * is gone or another by then (#track).
   */
  #webAnswer(res: Response, at: number, until?: number): Response {
    const out = withoutPlatformHeaders(res);
    return this.#track(["web"], out, { holds: () => this.#kv.get<{ at: number }>("open-web")?.at === at, refused: signedOut }, until);
  }

  // --- Agents: OAuth grants on this file (workers/cloud/agents.ts)

  #agents() {
    return new AgentGrants(this.#kv);
  }
  #roleNow(user: string): Role | null {
    return rolesOf(this.#grants(), user)[0] ?? null;
  }
  #agentFile(app: string, className: string): Meta | undefined {
    const meta = this.#meta();
    return meta && meta.deleted === undefined && meta.app === app && meta.className === className ? meta : undefined;
  }

  /** The consent page's Allow: a grant for `user`'s agent, with its authorization code. Refused for someone with no role here. */
  async platformAgentConsent(input: {
    app: string;
    className: string;
    user: string;
    client: string;
    name: string;
    kind: ClientKind;
    via: OAuthVia;
    resource: string;
    device?: string;
  } & ({ redirect: string; challenge: string } | { deviceCode: { hash: string; expiresAt: number } })): Promise<{ grant: string; secret: string; role: Role } | AgentRefusal> {
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    if (await this.#shut()) return { error: "temporarily_unavailable", description: RESTORING };
    if (!this.#agentFile(input.app, input.className)) return { error: "access_denied", description: "You don't have access to this file." };
    const role = this.#roleNow(input.user);
    if (!role) return { error: "access_denied", description: "You don't have access to this file." };
    const { app: _a, className: _c, ...rest } = input;
    const { evicted, ...made } = await this.#agents().consent({ ...rest, role });
    // Grants that made room (a person's oldest past OAUTH.grantsPerUser, or ones that can no longer live) end as a
    // revoke ends them: what they have open closes too.
    for (const g of evicted) await this.#agentGone(g);
    log("agent-consent", { app: input.app, via: input.via, kind: input.kind });
    return { ...made, role };
  }

  /**
   * The token endpoint's authorization_code grant, against this file's grant. A file that is gone answers as a code
   * that isn't valid: nobody learns from it whether a file is there.
   */
  async platformAgentRedeem(input: { app: string; className: string; grant: string; secret: string; client: string; redirect?: unknown; verifier?: unknown; device?: true; resource?: string }): Promise<AgentTokens | AgentRefusal> {
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    return this.#agentTokens(input, "redeem", "This authorization code is not valid.");
  }

  /** Whose grant a refresh token is, when it is the grant's current one for `client`: nothing rotates or is revoked. */
  async platformAgentUser(input: { app: string; className: string; grant: string; secret: string; client: string }): Promise<string | undefined> {
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    // Nobody, while it is restored: the refresh that follows says why.
    if ((await this.#shut()) || !this.#agentFile(input.app, input.className)) return undefined;
    return this.#agents().userOf(input.grant, input.secret, input.client);
  }

  /** The token endpoint's refresh_token grant, against this file's grant; a file that is gone as a token that isn't valid. */
  async platformAgentRefresh(input: { app: string; className: string; grant: string; secret: string; client: string; resource?: string }): Promise<AgentTokens | AgentRefusal> {
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    return this.#agentTokens(input, "refresh", "This refresh token is not valid.");
  }

  /** Redeem or refresh at the grant store, with the person's role now; a grant it revoked on the way ends here. */
  async #agentTokens(input: { app: string; className: string; grant: string; secret: string; client: string; redirect?: unknown; verifier?: unknown; device?: true; resource?: string }, op: "redeem" | "refresh", invalid: string): Promise<AgentTokens | AgentRefusal> {
    // "Try later": on invalid_grant a client drops its token.
    if (await this.#shut()) return { error: "temporarily_unavailable", description: RESTORING };
    if (!this.#agentFile(input.app, input.className)) return { error: "invalid_grant", description: invalid };
    const agents = this.#agents();
    const args = { ...input, roleOf: (u: string) => this.#roleNow(u) };
    const r = op === "redeem" ? await agents.redeem(args) : await agents.refresh(args);
    if (isRefusal(r)) {
      if (r.revoked) await this.#agentGone(r.revoked);
      return { error: r.error, description: r.description };
    }
    return { user: r.grant.user, role: r.role, via: r.grant.via, resource: r.grant.resource, refresh: r.refresh };
  }

  /**
   * The Share sheet's agents: GET lists the grants that can still be used, all of them for the owner
   * and a member's own for a member; DELETE { id } revokes one (the owner any, a member their own), which refuses its
   * tokens and closes what it has open. Only Alto's own sheet: never a CLI's or an agent's token, and never a frame
   * (the shell's relay refuses it, workers/dashboard/src/lib/backend.ts shellOnly).
   */
  async #agentsCall(request: Request, call: Call, user: string, isOwner: boolean): Promise<Response> {
    if (call.via || call.agent) return fail("forbidden", "Agents are managed in Alto's Share sheet.", 403);
    const agents = this.#agents();
    // The owner sees the agents others let in, to revoke them, but not when or on which computer those work.
    if (request.method === "GET") return json({ agents: agents.list().filter((g) => isOwner || g.user === user).map((g) => (g.user === user ? g : { ...g, used: undefined, device: undefined })) });
    if (request.method !== "DELETE") return fail("method", "GET or DELETE.", 405);
    const body = (await jsonBody(request)) as { id?: unknown } | null;
    const g = typeof body?.id === "string" ? agents.get(body.id) : undefined;
    if (!g || g.codeUsed === undefined) return fail("no-agent", "No such agent.", 404);
    if (!isOwner && g.user !== user) return fail("forbidden", "Only the file's owner revokes someone else's agent.", 403);
    agents.revoke(g.id);
    await this.#agentGone(g);
    return json({ revoked: g.id });
  }

  /**
   * One of a person's own agents here, for their Accounts page (ShellEntry /oauth/agents): the grant as the Share
   * sheet shows it, and the file's name. Null when it no longer lets its agent in (revoked, expired, the file gone or
   * in Trash), or isn't theirs.
   */
  async platformAgentOf(input: { app: string; className: string; user: string; grant: string }): Promise<(AgentView & { file: string }) | null> {
    await this.#notRestoring();
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    const meta = this.#agentFile(input.app, input.className);
    const g = meta && this.#agents().list().find((v) => v.id === input.grant && v.user === input.user);
    if (!meta || !g) return null;
    return { ...g, file: (await this.#named(meta))?.name ?? meta.className };
  }

  /** The person ends one of their own agents here from the Accounts page: as the Share sheet's Revoke. True when one went. */
  async platformAgentEnd(input: { app: string; className: string; user: string; grant: string }): Promise<boolean> {
    await this.#notRestoring();
    input = { ...input, app: await storageDid(this.ctx.exports, input.app) };
    const meta = this.#meta();
    if (!meta || meta.app !== input.app || meta.className !== input.className) return false;
    const g = this.#agents().get(input.grant);
    if (!g || g.user !== input.user) return false;
    this.#agents().revoke(g.id);
    await this.#agentGone(g);
    return true;
  }

  /**
   * Revokes a grant for its client (RFC 7009), with one of its tokens as proof: a refresh token's secret (current or
   * rotated out, checked against the hashes), or `verified` for an access token whose signature ShellEntry checked.
   * True when one went.
   */
  async platformAgentRevoke(grant: string, client: string, proof: { secret: string } | { verified: true }): Promise<boolean> {
    await this.#notRestoring();
    const g = await this.#agents().revokeWith(grant, client, proof);
    if (!g) return false;
    await this.#agentGone(g);
    return true;
  }

  /**
   * A grant went: its tokens are refused from the next request on (AppEntry asks here on every one), and what it has
   * open ends now: its event streams, and its WebSockets (4403, the facet closes those it tagged with the grant).
   */
  async #agentGone(g: AgentGrant) {
    log("agent-revoked", { app: this.#meta()?.app, via: g.via });
    for (const cut of [...(this.#streams.get(`grant:${g.id}`) ?? [])]) cut();
    await this.#closeSockets((facet) => facet.__altoCloseGrant(g.id));
  }

  /** Notes a member's name and avatar from their token, when they changed. */
  #seen(user: string, profile: Profile | undefined) {
    if (!profile) return;
    const all = this.#kv.get<Record<string, Profile>>("profiles") ?? {};
    const prev = all[user];
    const next: Profile = { ...(cleanName(profile.name) ? { name: cleanName(profile.name) } : {}), ...(cleanImage(profile.image) ? { image: cleanImage(profile.image) } : {}) };
    if (prev && prev.name === next.name && prev.image === next.image) return;
    this.#kv.put("profiles", { ...all, [user]: next });
  }

  /**
   * The owner and every member as { id, role, name?, image? }: env.alto.profiles()
   * and a frame's _profiles. Names and avatars come from each person's own
   * requests here (their app token carries them); for a member who has never
   * opened this LiveWorker, from what Alto last saw of them (their Inbox). Someone
   * who never signed in to Alto, or hasn't said yes to the app knowing them (people.ts), has an id and a role only. No
   * email, ever.
   */
  async platformProfiles(): Promise<{ id: string; role: Role; name?: string; image?: string }[]> {
    this.#budget.charge();
    return this.#asApp(await this.#profiles());
  }

  /** env.alto.people(): profiles(), plus everyone who held a role here once, with role null. */
  async platformPeople(): Promise<{ id: string; role: Role | null; name?: string; image?: string }[]> {
    this.#budget.charge();
    return this.#asApp(await this.#people());
  }

  async #profiles(): Promise<{ id: string; role: Role; name?: string; image?: string }[]> {
    const meta = this.#meta()!;
    const g = this.#grants();
    const ids = [meta.owner, ...Object.keys(g.grants)];
    let known = this.#kv.get<Record<string, Profile>>("profiles") ?? {};
    const looked = this.#kv.get<Record<string, number>>("profile-lookups") ?? {};
    const now = Date.now();
    const missing = ids.filter((u) => !known[u] && (looked[u] ?? 0) < now - LIMITS.profileLookupMs).slice(0, 20);
    if (missing.length) {
      const found = await Promise.all(
        missing.map((u) => (this.ctx.exports.Inbox.getByName(u).profile() as Promise<Profile | null>).catch(() => null)),
      );
      known = { ...(this.#kv.get<Record<string, Profile>>("profiles") ?? {}) };
      const nextLooked: Record<string, number> = {};
      for (const u of ids) if (looked[u]) nextLooked[u] = looked[u];
      missing.forEach((u, i) => {
        if (found[i] && (found[i]!.name || found[i]!.image)) known[u] = found[i]!;
        else nextLooked[u] = now;
      });
      this.#kv.put("profiles", known);
      this.#kv.put("profile-lookups", nextLooked);
    }
    return ids.map((id) => ({
      id,
      role: id === meta.owner ? ("owner" as const) : g.grants[id],
      ...(known[id]?.name ? { name: known[id].name } : {}),
      ...(cleanImage(known[id]?.image) ? { image: cleanImage(known[id]?.image) } : {}),
    }));
  }

  /** Counts one schedule's run; past the hour's (LIMITS.schedulesPerFileHour, schedulesPerPersonHour), the next wake waits for the next hour (alarm). */
  async #scheduleRuns() {
    const meta = this.#meta();
    if (!meta) return;
    const hour = Math.floor(Date.now() / 3600_000);
    const ran = this.#kv.get<{ hour: number; n: number }>("schedules-ran");
    const n = ran?.hour === hour ? ran.n + 1 : 1;
    this.#kv.put("schedules-ran", { hour, n });
    let until = n >= LIMITS.schedulesPerFileHour ? (hour + 1) * 3600_000 : null;
    if (until === null && n % LIMITS.schedulesTold === 0) {
      until = await this.ctx.exports.Workspace.getByName(meta.owner).schedulesRan(LIMITS.schedulesTold).catch(() => null);
    }
    if (until === null || this.#kv.get<number>("schedules-held") !== undefined) return;
    this.#kv.put("schedules-held", until);
    log("schedules-held", { app: meta.app, class: meta.className, ran: n });
  }

  /**
   * Facets can't set alarms, so schedules run from the supervisor's. The rules (at least once, retries) are
   * workers/cloud/schedules.ts, the same on every host. A LiveWorker in Trash runs nothing: its schedules wait there
   * without a wake until it is restored (#trashCall) or purged.
   */
  async alarm() {
    // The restore's end sets the wake its schedules need.
    if (await this.#shut()) {
      this.#schedules.forget();
      return void (await this.ctx.storage.setAlarm(Date.now() + 60_000));
    }
    // A fork that was never finished (#forkCall): deleted after a day, nothing else runs for it.
    const forking = this.#meta()?.forking;
    if (forking) {
      if (Date.now() - forking.started >= FORK_ABANDONED_MS) await this.platformForkAbandon(forking.from);
      else await this.ctx.storage.setAlarm(forking.started + FORK_ABANDONED_MS);
      this.#schedulesOnce?.forget();
      return;
    }
    // Its copies whose days are over go, in Trash too, once no restore reads one; the wake for the next one's is set below.
    while (this.#copying) await this.#copyingNow();
    this.#dropCopies();
    const maker = this.#kv.get<Maker>("maker");
    if (maker && Date.now() >= maker.at + BLANK_KNOWN_MS) {
      // Woken for this alone (wakeForMaker): the schedules' own wake is set again, at once when one is due.
      this.#kv.delete("maker");
      if (this.#meta()?.deleted === undefined && this.#running()) {
        this.#schedules.forget();
        return this.#schedules.arm();
      }
    }
    const live = () => this.#meta()?.deleted === undefined;
    // Over its hour's schedules (or its owner over all their files'): what is due waits for the next hour.
    const until = this.#kv.get<number>("schedules-held");
    if (until !== undefined && live()) {
      if (Date.now() < until) {
        this.#schedules.forget();
        await this.ctx.storage.setAlarm(until);
        return;
      }
      this.#kv.delete("schedules-held");
    }
    // A build its publisher no longer signs runs none of them, and loses none: they wait for one that may run.
    const running = this.#running();
    if (running && live()) {
      try {
        await this.#keysHold(running);
      } catch (e) {
        // Refused, or it couldn't be asked just now (a deploy, the store not answering): either way the wake comes again.
        // Never thrown: an alarm that keeps throwing is dropped by the runtime, and every schedule of the file with it.
        const refused = e instanceof BuildRefused;
        if (!refused) log("schedules-unchecked", { app: running.did, message: e instanceof Error ? e.message.slice(0, 200) : String(e) });
        this.#schedules.forget();
        await this.ctx.storage.setAlarm(Date.now() + (refused ? SCHEDULES_REFUSED_MS : KEYS_RETRY_MS));
        return;
      }
    }
    await loggedAlarm("AppRunner", () =>
      this.#schedules.run(
        this.#running() && live()
          ? async (id, data, info) => {
              await this.#scheduleRuns();
              await this.#withFacet((facet) => facet.__altoScheduled(id, data, info));
            }
          : undefined,
        // Moved to Trash while the batch runs: what is left of it waits for the restore.
        live,
      ),
    );
    await this.#wakeForCopies();
    await this.wakeForMaker();
  }
}

/** What an app's onSessionEnded gets: the agent session that had its file open and ended, as alto.agents names it, and when. */
interface SessionEndedEvent {
  session: string;
  at: number;
}
/** What an app's onTurnEnded gets: the session it started, the turn (an id of its own), when it ended, and how. */
export interface TurnEndedEvent extends SessionEndedEvent {
  turn: string;
  status: "completed" | "failed" | "interrupted";
}
/** One that waits. `user`: whose session a turn's is. `tries`: how often the app's handler failed on it, `after`: when it may have it again, `since`: when it came here (its `at` is the computer's, and may be long before). */
type SessionEvent = { kind: "turn" | "ended"; user?: string; tries?: number; after?: number; since?: number; turn?: string; status?: string } & SessionEndedEvent;
/** The same one, told again: a session ends once, and a turn has its own id. */
const sameEvent = (a: SessionEvent, b: SessionEvent) => a.kind === b.kind && a.session === b.session && a.turn === b.turn;
/** How often a handler gets an event it fails on, how long it has for one, and how long it is left alone at least after it failed: it comes again with the file's next request or session event. */
const TRIES = 5;
const HANDLER_MS = 10_000;
const AGAIN_MS = 60_000;
/** An event the handler still fails on this long after it came is dropped, whatever the errors were. */
const WAITS_MS = 24 * 60 * 60_000;
/** How long what sessions told the file holds its requests up. */
const REQUEST_MS = 1_500;
/** What `work` answers, or a refusal once `ms` passed. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error(`Not done in ${ms / 1000} s.`)), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
