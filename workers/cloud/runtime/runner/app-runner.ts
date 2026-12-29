// AppRunner: the Durable Object that runs one LiveWorker (a file of an app): its version gate, facet, sharing,
// no-sign-in paths, connections, agents, blobs and storage. Moved out of worker.ts as it was.
import { GUEST_READ_MOST, GUEST_READING_ROWS, guestBudget, guestExit, guestFacet, guestRows, guestRequest, guestUnheard, type GuestAccount } from "../../files/guests/account";
import { pendingIndex, type Entry } from "../../files/drive/pending-index";
import { appRunner, appStore, keptDid, publicDid, storageDid, type StorageDid } from "../../identity/did/did-alias";
import { SESSION_ID } from "../../agents/sessions/protocol";
import { randomId, timingSafeEqual } from "../../b64";
import { firstSecret } from "../../ai-keys";
import { BUNDLE_HASH } from "../../../../packages/app-bundle/src/swbn/integrity";
import { DurableObject, type DurableObjectState, type FacetStub } from "cloudflare:workers";
import { checkIdentity, IdentityError, parseDid, PublisherUnavailableError, updateFeedsFromDidDocument } from "../../../../packages/app-bundle/src/swbn/identity";
import { BUNDLE_MAX_BYTES, type UpdateEntry } from "../../../../packages/app-bundle/src/swbn/updates";
import { releaseLess, releaseOf, type Deployed, storedDeployed } from "../../apps/deployment/deploy";
import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { fileName } from "../../../dashboard/src/lib/shown-name";
import { ROLE_HEADER, isPlatformHeader } from "../../../../packages/protocol/src/cloud-headers";
import { compareReleases, releaseLabel, sameRelease, type Release } from "../../../../packages/app-bundle/src/swbn/release";
import { addedHosts, hostsText } from "../../../../packages/app-bundle/src/swbn/network";
import { instanceName, type InstanceTarget } from "../../routing";
import { declares, notDeclared } from "../../../../packages/app-bundle/src/swbn/manifest";
import { GrantError, liveWorkerId, parseLiveWorkerId, applyGrant, grantsFrom, isGrantRole, rolesOf, trashExpired, type GrantRole, type Grants, type Role } from "../../../dashboard/src/lib/live-workers/model";
import { AgentGrants, PREFIX as AGENT_PREFIX, isRefusal, type AgentGrant, type AgentView, type Refusal as AgentRefusal } from "../../files/sharing/agent-grants";
import { capRole, clientHeader, type ClientKind, type Via as OAuthVia } from "../../identity/oauth/oauth";
import { LIMITS_ACL, linkForKey, linkKey, linkState, linkUntil, liveLinks, makeLink, type AccessEvent, type AccessType, type Link, type Via } from "../../files/sharing/acl";
import { loggedAlarm } from "../../alarm-error";
import { CLOUD_BACKEND, COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, FACET_ATTACHER, GUEST_FULL, backendModules, configVersion, isUnattached, noMethod } from "../../runtime";
import { NotReached, SCHEDULE_LIMITS, Schedules } from "../schedules/schedules";
import { GUEST, GUEST_COST, GUEST_NO_MS, GUEST_SLICE_MS, askAgainAt, isGuest, nextDay } from "../../files/guests/guest-id";
import { DAY_OVER } from "../../../../packages/protocol/src/guest-calls";
import { refusedNotice, refusedNoticeKey, storageNotice, storageNoticeKey, storageWarning, type RefusedKind } from "../../files/storage/storage-warning";
import { HAND_OVER, HOLDS_KEYS, NO_ASK, NOT_ASKED, STILL, agentsNotice, declinedNotice, handedNotice, no, willingNotice, yoursNotice, type Declined, type HandOver, type HandOverLook, type Handed, type No } from "../../files/sharing/hand-over";
import { appNoticeKey, noticeRecipient, noticeText } from "../../push";
import { CHANGED_SINCE, withMade, type AdminLook, type AdminMade, type AdminRefusal, type AdminRole, type AdminSet } from "../../identity/accounts/admin-changes";
import { FACET_BUDGET, FacetBudget } from "./facet-budget";
import { LOAD_MS, isUnread, loadAsked, loadFailed, loadId, loadPendingOrFailed, loadWorked, startFailed, unread } from "./loads";
import { CallUnrun, FACET_RESTARTED, FACET_UPGRADED, RUNNER_RESET, isOldObject, isRestart, resetAnswer, toRunner } from "./runner-reset";
import { cappedStream, leaving, readRequestCapped, readTextStart } from "../../platform/bodies";
import { MAX_AI_REQUEST } from "../../../dashboard/src/lib/ai-call";
import { OWNER_FULL, amount, fileKey, ownerFull, refusedText, type StorageUse } from "../../files/storage/person-storage";
import { BLOB_LIMITS, BlobError, Blobs, type BlobInfo, type BlobObjects, type BlobRoom } from "../../files/storage/blobs";
import { mintCall } from "../../apps/publishing/mint";
import { MintError } from "../../apps/publishing/mint-core";
import { CUSTOM_REFUSALS, MAX_CUSTOM_PER_FILE, textAnswer, type ConnectionInfo, type ConnectionResult, type RefusalCode } from "../../integrations/connections/connections";
import { providerOf } from "../../integrations/connections/providers";
import { ROOT, type DriveFile } from "../../files/drive/tree";
import { addressPath } from "../../../dashboard/src/lib/address";
import { appSealKey } from "../../apps/deployment/seal-key";
import { OAUTH_FLOW_MS, clientInput, errorCode, fileRef, flowHost, isSignInPage, keepFlow, keptClient, networkRefusal, newNonce, oauthDefinition, redirectUriFor, startFlow, takeFlow, type Flow, type KeptClient } from "../../identity/oauth/sign-in";
import { SIG_PARAM, canonicalPath, signPath, signedUrlLifetime } from "../../identity/auth/signed-url";
import { drop, endable, isLongLived } from "../../platform/streams";
import { cleanImage, cleanName } from "../../identity/auth/token";
import { NO_STORE, fail, json } from "../../answers";
import { forkAsk, forkCaller, forkTarget } from "../../apps/store/fork";
import { shellOnlyCall } from "../../../../packages/protocol/src/shell-calls";
import { cleanText } from "../../../dashboard/src/lib/shown-name";
import { EXPORTER, EXPORT_LIMITS, STORED, exportRefusal, readme, type ReaderStub, type SpoolStub, type Stored } from "../../identity/accounts/export";
import { streamOf, zip, type ZipEntry } from "../../platform/zip";
import { COPIER, COPIER_CLASS, copyDatabase, namesPrivate, type CopierStub, type CopySink } from "../../apps/store/fork-copy";
import { RESTORING, isShut, readRecord, readShut, startedAt, writeRecord } from "../../identity/recovery/restore";
import type { KeysRefusal } from "../../apps/store/app-store";
import { AGENT_REFUSED } from "../../names";
import type { AppPerson } from "../../identity/accounts/people";
import { LIMITS, shellOrigins, type Env, type R2BucketLike } from "../../platform/config";
import { TooBig, getPublic, feedFailure, listedKey, logFeedFailure, readFeeds } from "../../apps/store/bundles";
import { appHeaders, isAgentCall, jsonBody, signedOut, withoutPlatformHeaders, type Call } from "../requests";
import { didFetcher } from "../../identity/did/documents";
import { inviteNoticeKey, type Invite, type Notice, type Profile } from "../../files/sharing/inbox";
import { log } from "../../platform/log";
import { overFiles } from "../../platform/quota";
import { urlKey } from "../../identity/keys";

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
 * workers/cloud/platform/bodies.ts; null without a body). Never forward the stream itself: a Worker can't read its request once it has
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
/** How long schedules wait before a build that may not run is asked about again, and at most before one that doesn't start is tried again (alarm). */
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

/** The person's access changed between a call's check and the moment the app would have got it (AppRunner #handle). */
class AccessChanged extends Error {}

/** The supervisor's rows a restore keeps as they are (platformRewind): whose the file is, who may open it and how, which of an admin's changes were made to that, and what agent sessions told it that waits. */
const KEPT_ROWS = ["meta", "grants", "grant-via", "join-cap", "ever", "unindexed", "link-secret", "links", "invites", "open-web", "hook", "connections", "agreed", "old-people", "profiles", "acl-rev", "ids", "hand-over", "hand-reserved", "handed", "hand-last", "hand-declined", "hand-links", "session-events", "turn-ended-queue", "session-ended-queue", "admin-made", "private"];

/** What an admin of Alto asks a file (platformAdminLook). */
type AdminAsks = { app: string; className: string; person: string; role: AdminRole | null };

/** How long a file waits, as it starts, to hear whether it is being restored (#shut). */
const SHUT_READ_MS = 1_000;

/** The file is being taken back to an earlier moment (restore.ts). */
class FileRestoring extends Error {
  constructor() {
    super(RESTORING);
  }
}

/** Which code of the app's failed before anything was asked of it: its constructor, or its onUpgrade. */
type AppFailed = "start failed" | "update failed";

/**
 * What was to be asked never got to the app (AppRunner #asked): why. `app`: its own code before that was the reason, the
 * constructor or onUpgrade, which failed, or one of them still "runs". Without it, it is something of ours, and no app code ran.
 */
class Unreached extends Error {
  readonly why: unknown;
  readonly app?: AppFailed | "runs";
  constructor(why: unknown, app?: AppFailed | "runs") {
    super(why instanceof Error ? why.message : String(why));
    this.why = why;
    this.app = app;
  }
}

/** The facet answered __altoUpgrade with nothing attached (runtime.ts FACET_UNATTACHED): #withFacet attaches it and calls again. */
class FacetUnattached extends Error {}

/** How often a file's object may start anew because its facet doesn't stay attached (AppRunner #startAnew). */
const RESET_EVERY_MS = 60_000;
/** How long an object that starts anew waits for its answers to go out. */
const LEAVE_MS = 100;

/** How often in a row the app didn't start for its schedules, and when it is tried for them again: the supervisor's "not-started". */
type NotStarted = { tries: number; until: number };
/** The try from which AppStore says so as an error (schedulesWait): the app hasn't started for about an hour. */
const NOT_STARTED_SAID = 10;

/** The build that last ran a LiveWorker's facet (its onUpgrade done): the supervisor's "ran". */
type Ran = { bundleHash: string; version: string; build?: number };

/** What a call notes for its end (#handle): it counts among the owner's (#ownerCalls). */
type Hold = { owner?: true };

/** How long the two whose roles change may keep the app from starting anew as a file changes hands. */
const ROLE_CHANGE_MS = 2_000;

const INVITE_MS = 30 * 86400_000;

/** A file's side of its invites (AppRunner #invites): by person, with what the Share sheet shows of them. */
type InviteRecords = Record<string, { role: GrantRole; at: number; expiresAt: number; handle?: string; name?: string }>;

/** What a file's grant store answers an agent's token request (AppRunner platformAgentRedeem, platformAgentRefresh). */
type AgentTokens = { user: string; role: Role; via: OAuthVia; resource: string; refresh: string };

/** The answer to a write over the storage quota (runtime.ts sealCtx) that the app didn't catch: the platform's code. Undefined for another error. */
function storageFull(e: unknown): Response | undefined {
  const message = e instanceof Error ? e.message : String(e);
  if (message.startsWith("guest-fast: ")) return fail("guest-fast", message.slice("guest-fast: ".length), 429);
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

/** Why a store didn't take a file that runs the build `hash` (AppStore.claimLiveWorker): the build was taken out, or its owner has all they may. */
const unclaimed = async (store: any, hash: string) => ({
  ...((await store.get(hash)) ? { error: "quota", message: full(), status: 507 } : { error: "bundle-unknown", message: "Upload this bundle to the cloud first.", status: 409 }),
  hash,
});

/** How deleting a file went: how many sign-ins in it no provider said it ended, and why the file is still here, if it is. */
export interface Purged {
  notEnded: number;
  stays?: string;
}

/** How long until Alto tells someone again that a write in this file was refused (platformRefused). */
const REFUSED_AGAIN_MS = 20_000;
/** `before`: the database's size once a scheduled write was refused and its transaction had ended (runtime.ts sealCtx). Attachments and older runtimes leave only `true`. */
type RefusalMarker = true | { before: number };

/** The most blob parts one _fork call copies (each a read and a write of up to 1 MB): the call after goes on. */
const FORK_PARTS = 100;
/** A fork left unfinished this long is deleted. */
const FORK_ABANDONED_MS = 86400_000;
/** A share link that opens nothing: never made, turned off, expired, or its file gone. One answer, so none says which, nor that there is a file. */
const NO_LINK: AdminRefusal = { code: "bad-key", message: "This share link doesn't work. It may be cut short, turned off or expired. Ask for a new one.", status: 403 };
const refusal = (r: AdminRefusal) => fail(r.code, r.message, r.status);
const noLink = () => refusal(NO_LINK);
const REMOVED = "The file's owner removed you. Only they can add you again.";
/** Their account is being deleted, or was (#closed), which isn't the owner's to hear. */
const CANT_SHARE: AdminRefusal = { code: "cant-share", message: "This file can't be shared with them, so nothing was changed.", status: 409 };
/** They left, or were taken off, while their role was being changed (#setMember). */
const NOT_ON_IT: AdminRefusal = { code: "changed", message: "They aren't on this file any more, so nothing was changed.", status: 409 };
/** Taken off by a call that came after this one, which was slower (#sharing). */
const TAKEN_OFF: AdminRefusal = { code: "changed", message: "They were removed from this file meanwhile, so nothing was changed.", status: 409 };
const NO_INVITE: AdminRefusal = { code: "no-invite", message: "That invite isn't open any more.", status: 404 };
/** What the role to give somebody is, said in the turn it is written in (#setRole), or why there is none. */
type Granted = { role: GrantRole; via?: string };
type Refused = { refused: AdminRefusal };
/** The most characters of a file's name the question before a join shows. */
const NAME_SHOWN = 80;

/** How long the index is waited for: by whoever made the change, and by a wake that has more to do. An answer that comes later still counts. */
const INDEX_SEND_MS = 10_000;

const GUEST_FAST = "This draft changes too fast. Try again in a moment.";
/** The time a call pays for that leaves nothing open. */
const GUEST_CALL_MS = 30_000;
/** The rows that keep it: the account, "sockets-until" and the alarm. */
const GUEST_PAY_ROWS = 3;
/** How long a draft's facet has for saying what it counted, or whether it is open, before it is ended. */
const GUEST_ANSWER_MS = 5_000;
/** What its guest's other drafts hold is asked again after this, when it didn't grow itself. */
const GUEST_ROOM_MS = 5_000;
const today = () => Math.floor(Date.now() / 86_400_000);
/** A guest's use of their draft is written down this often at most. */
const GUEST_SEEN_MS = 10 * 60_000;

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

/** An app's server secrets, as its store opens them, and their revision. */
type Secrets = { rev: number; values: Record<string, string> };
/** Secrets asked for ahead of a start (#secretsEarly): of which build, when, and the answer, for the call that asked alone. */
type EarlySecrets = { hash: string; at: number; read?: Promise<Secrets> };
/** A start that comes later than this after they were asked for reads them again. */
const EARLY_MS = 10_000;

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
  /** What the running facet called through env.alto, and when to restart it (workers/cloud/runtime/runner/facet-budget.ts). */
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
  readonly #pendingIndex = pendingIndex(() => this.#kv);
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
    this.#dropCopies();
    void this.#shut();
    // The object before this one ended with something on its way to the index.
    if (this.#pendingIndex.read()) this.ctx.waitUntil(this.#wakeForIndex().catch((e) => log("index-wake-error", { message: e instanceof Error ? e.message : String(e) })));
  }

  /**
   * Alto kept copies of files before updates for a few hours on Dec 24, 2026: each a facet of its own, listed here, beside
   * what the app was told since. They go as the file next starts: within 30 days by the alarm set when one was made, but one cut off
   * while being made set none. So this can go after Jan 24, 2027, once `file-copies-dropped` has stopped showing up in the logs.
   */
  #dropCopies() {
    const copies = this.#kv.get<{ id: string }[]>("copies");
    const cutOff = this.#kv.get<string[]>("copies-gone");
    if (!copies && !cutOff && this.#kv.get("told") === undefined && this.#kv.get("ran-kept") === undefined) return;
    for (const id of [...(copies ?? []).map((c) => c.id), ...(cutOff ?? [])]) {
      try {
        this.ctx.facets.delete(`copy:${id}`);
      } catch {
        // It was never made.
      }
    }
    for (const [key] of this.#kv.list({ prefix: "told:" })) this.#kv.delete(key);
    for (const key of ["told", "copy-tries", "ran-kept", "copies-gone", "copies"]) this.#kv.delete(key);
    log("file-copies-dropped", { app: this.#meta()?.app, copies: copies?.length ?? 0 });
  }

  // --- People's ids (people.ts): the account's on this side, the app's own on the app's. What goes into the facet, and
  // what a call that isn't the shell's own is answered, names people by #idsOf; what comes from there, by #userOf.

  /** The ids `users` have in this app, by user. Kept here once read: they never change. */
  async #idsOf(users: string[]): Promise<Record<string, string>> {
    const ids = this.#kv.get<Record<string, string>>("ids") ?? {};
    const missing = [...new Set(users)].filter((u) => !Object.hasOwn(ids, u));
    if (!missing.length) return ids;
    return this.#naming(missing, this.#askIds(missing));
  }
  async #askIds(missing: string[]): Promise<Record<string, string>> {
    const store = this.#store(this.#meta()!.app);
    const old = this.#kv.get<string[]>("old-people") ?? [];
    const known = missing.filter((u) => old.includes(u));
    // The app's other files name them the same: its store hears of them, but this file knows already.
    if (known.length) this.ctx.waitUntil(this.#naming(known, store.peopleOf(known, known)).catch(() => {}));
    const fresh = missing.filter((u) => !old.includes(u));
    const got: Record<string, AppPerson> = fresh.length ? await store.peopleOf(fresh) : {};
    const ids = { ...this.#kv.get<Record<string, string>>("ids"), ...Object.fromEntries(known.map((u) => [u, u])), ...Object.fromEntries(fresh.map((u) => [u, got[u]!.id])) };
    this.#kv.put("ids", ids);
    return ids;
  }

  /** What asks the app's store about people, and writes down what it says, by whom it is about: a file that forgets one of them waits for it (platformForgetPerson). */
  #namings = new Map<Promise<unknown>, string[]>();
  #naming<T>(users: string[], work: Promise<T>): Promise<T> {
    const done: Promise<unknown> = work.then(() => {}, () => {}).then(() => this.#namings.delete(done));
    this.#namings.set(done, users);
    return work;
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
    if (!ask.length) return new Set(known);
    return this.#naming(ask, (async () => {
      // A store that doesn't answer said no yes.
      const got: Record<string, AppPerson> = await this.#store(this.#meta()!.app).peopleOf(ask).catch(() => ({}));
      const now = ask.filter((u) => got[u]?.agreed);
      if (now.length) this.#kv.put("agreed", [...new Set([...kept(), ...now])]);
      return new Set([...known, ...now]);
    })());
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
      atomic: (fn) => storage.transactionSync(fn),
      setAlarm: (at) => {
        const maker = this.#kv.get<Maker>("maker");
        // While the app doesn't start, whatever arms this: a schedule its failing onUpgrade makes, say.
        const own = at === null ? Infinity : Math.max(at, this.#kv.get<NotStarted>("not-started")?.until ?? 0);
        const next = Math.min(own, maker ? maker.at + BLANK_KNOWN_MS : Infinity, this.#pendingIndex.read()?.at ?? Infinity, this.#kv.get<number>("sockets-until") ?? Infinity);
        return next === Infinity ? storage.deleteAlarm() : storage.setAlarm(next);
      },
      log: (event, fields) => log(event, { app: this.#meta()?.app, ...fields }),
    }));
  }

  /** Whether the app started here since schedules last found that it didn't: then none of them wait for that ("not-started"). */
  #starts = false;

  /** The app started, or it has another build to start: schedules that waited for that are due at once. */
  #endWait() {
    if (!this.#kv.get("not-started")) return;
    this.#kv.delete("not-started");
    this.#schedules.forget();
    this.ctx.waitUntil(this.#schedules.arm().catch(() => {}));
  }

  /**
   * A schedule was due and the app didn't start (its onUpgrade or its constructor throws, its bundle can't be read): what
   * is due waits, and the app is tried again after a wait that doubles each time, up to an hour. A call that starts it
   * ends the wait (#endWait), and so does a new build.
   */
  async #notStarted(why: unknown): Promise<void> {
    this.#starts = false;
    const tries = (this.#kv.get<NotStarted>("not-started")?.tries ?? 0) + 1;
    const wait = Math.min(SCHEDULE_LIMITS.retryMs * 2 ** (tries - 1), SCHEDULES_REFUSED_MS);
    this.#kv.put("not-started", { tries, until: Date.now() + wait } satisfies NotStarted);
    if (tries >= NOT_STARTED_SAID) this.ctx.waitUntil(this.#store(this.#meta()!.app).schedulesWait(this.#meta()!.app).catch(() => {}));
    log("schedules-not-started", { app: this.#meta()?.app, tries, retryInMs: wait, message: (why instanceof Error ? why.message : String(why)).slice(0, 200) });
    this.#schedules.forget();
    await this.#schedules.arm();
  }

  /** The file is deleted for good (#purge). Calls that were under way then go on in this object, which nothing starts again. */
  #gone = false;
  /** The supervisor's rows. Once the file is gone nothing more is kept, whatever a call waited for: nobody would find it there again, to forget a person say. */
  get #kv(): DurableObject["ctx"]["storage"]["kv"] {
    const kv = this.ctx.storage.kv;
    return this.#gone ? { get: (key) => kv.get(key), list: (options) => kv.list(options), put: () => {}, delete: (key) => kv.delete(key) } : kv;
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

  /** A webhook or a call: whatever of its body nothing read is read before the answer leaves (workers/cloud/platform/bodies.ts). */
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
    const hold: Hold = {};
    const res = await this.#handle(request, call, hold).finally(() => hold.owner && this.#ownerCalls--).catch((e) => {
      if (e instanceof BuildRefused) return fail(e.refusal.error, e.refusal.message, e.refusal.status);
      if (e instanceof FileGone) return fail("no-actor", e.message, 404);
      if (e instanceof FileRestoring) return fail("restoring", e.message, 503);
      // A deploy reset this object or hasn't reached one it calls, Cloudflare dropped its connection, or its facet was
      // replaced for a new build, mid-request: the edge tries a read again (workers/cloud/runtime/runner/runner-reset.ts). Not an error of the code's.
      if (isRestart(e) || isOldObject(e)) {
        log("runner-cut", { app: call.app, message: (e as Error).message.slice(0, 200) });
        return resetAnswer(request.method, e instanceof CallUnrun);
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

  async #handle(request: Request, call: KeptCall, hold: Hold): Promise<Response> {
    if (call.open) return this.#openWebRequest(request, call);
    if (call.signed) return this.#signedRequest(request, call);
    const { target, user } = call;
    let meta = this.#meta();
    // A share link's two calls, what it gives and joining by it, come before everything that says whether there is a file:
    // where there is none for this person (never made, still being forked, in Trash), they hear what a wrong key does
    // (noLink). Someone on a file in Trash hears that it was deleted, as from any other call.
    if ((target.call === "_invitation" || target.call === "_join") && call.shell && !call.agent && !call.from && !call.session && !call.beside) {
      const there = meta && !meta.forking && meta.app === call.app && meta.className === target.className ? meta : undefined;
      if (!there || (there.deleted !== undefined && !rolesOf(this.#grants(), user).length)) return this.#invitation(request, undefined, user);
      if (target.call === "_invitation" && there.deleted === undefined) return this.#invitation(request, there, user);
    }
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
      // Deleted for good, but its Drive or its store failed to hear of it (#trashCall): Delete forever again finishes that.
      if (target.call === "_purge" && call.shell && call.via !== "cli" && request.method === "POST" && (await this.#store(call.app).finishPurge(target.className, target.name, user))) return json({ purged: true });
      // Only alto.liveWorkers.create() makes a LiveWorker; any other path to one that doesn't exist finds nothing.
      if (target.call !== "_create" || this.#gone) return fail("no-actor", "This live file does not exist.", 404);
      // It starts on the build that made it, as on a personal host, so a CLI that made it can call it at once.
      const store = this.#store(call.app);
      const record: Deployed | null = call.client.hash ? await store.get(call.client.hash) : null;
      if (!record) return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash: call.client.hash ?? "" });
      // A guest's are counted by their Guest, the only one to make them (guest.ts).
      const over = isGuest(user) ? undefined : await overFiles(this.ctx.exports, user);
      if (over) return over;
      if (!(await store.claimLiveWorker(target.className, target.name, user, record.bundleHash))) {
        const no = await unclaimed(store, record.bundleHash);
        return fail(no.error, no.message, no.status, { hash: no.hash });
      }
      meta = { app: call.app, className: target.className, name: target.name, owner: user };
      this.#kv.put("old-people", []);
      this.#kv.put("meta", meta);
      this.#kv.put("running", record);
      if (call.device) this.#kv.put("maker", { device: call.device, at: Date.now() } satisfies Maker);
      log("instance-started", { app: call.app, version: record.version });
    }
    if (meta.app !== call.app || meta.className !== target.className) return fail("bad-call", "LiveWorker mismatch.", 400);
    if (isGuest(user) && target.call !== "_create") {
      const refused = await this.#guestRefused(call);
      if (refused) return refused;
    }
    let isOwner = meta.owner === user;
    // Allowed as the owner's from here to its end, however long its body takes: the file doesn't change hands meanwhile.
    if (isOwner && target.call !== undefined && target.call !== "_rpc" && request.method !== "GET") {
      hold.owner = true;
      this.#ownerCalls++;
    }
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
      return fail("shell-only", target.call === "_links" || target.call === "_members" ? SHELL_SHARES : "Only Alto itself makes this call. An app can't delete, restore, fork, download, join or share a file, or change its web access, storage or agents.", 403);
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
      // Not on it, and it is in their lists all the same (a leave from before the runner kept what the index hadn't
      // heard, #index): it leaves them.
      if (target.call === "_members" && request.method === "DELETE") {
        const body = (await jsonBody(request)) as { user?: unknown } | null | undefined;
        if ((call.shell ? body?.user : await this.#userOf(body?.user)) === user) {
          await this.#index(meta, { user });
          return json({ left: true });
        }
      }
      return fail("not-member", "You are not a member of this live file. Ask for a share link.", 403);
    }
    this.#seen(user, call.profile);

    switch (target.call) {
      case "_members":
        return this.#sharing((removed) => this.#membersCall(request, meta, call, user, isOwner, removed));
      case "_links":
        // A link is a way in (and GET shows live ones' keys): the shell's Share sheet's alone (shellOnlyCall, above).
        return this.#linksCall(request, meta, user, isOwner);
      case "_people": {
        if (request.method !== "GET") return fail("method", "GET.", 405);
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
    // Asked again as the app is about to get the call, and once it has answered (#track): a call can wait long between the
    // check above and the app, for a body or while the platform reads the database (#asCopier). One of somebody taken off
    // meanwhile would still write under their name, after their rows went (#forgetPrivate).
    const access = {
      holds: () => this.#roleNow(user) === (roleThen ?? null) && (!agent || this.#agents().get(agent.id) !== undefined),
      refused: () => (agent ? agentRefused() : fail("access-changed", "Your access to this file changed while it answered. Try again.", 403)),
    };
    const stillAllowed = () => {
      if (!access.holds()) throw new AccessChanged();
    };
    if (target.call === "_rpc") {
      const body = (await jsonBody(request)) as { method?: unknown; args?: unknown } | null | undefined;
      if (body === undefined) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
      if (!body || typeof body.method !== "string") return fail("bad-rpc", "Send { method, args }.", 400);
      try {
        await this.#changesFirst();
        const ticket = this.#callerTicket(user, roles[0]!, call);
        const result = await this.#withFacet((facet) => {
          stillAllowed();
          return facet.__altoRpc(body.method as string, Array.isArray(body.args) ? body.args : [], { user: me, roles, ...(via ? { via } : {}), ...(ticket ? { ticket } : {}) });
        }).finally(() => ticket && this.#callerTickets.delete(ticket));
        // A method the class doesn't have: the caller's miss, not the app's error (runtime.ts FACET_NO_METHOD).
        const refused = noMethod(result);
        if (refused !== undefined) return fail("no-method", refused, 404);
        this.#noteChange();
        return json({ result: result === undefined ? null : result });
      } catch (e) {
        if (e instanceof AccessChanged) return access.refused();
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
    // When the token this came with runs out. Statewire's attach and any WebSocket stay open past the request and end then,
    // and their page or program comes back with a new token: Statewire's by itself (@alto-os/sdk/statewire), a WebSocket by
    // the runtime. A page's or a command line's other event streams (an answer being written) go on until the app ends them;
    // an agent's end with its token (#track, below).
    const { exp } = call.direct ?? call.agent ?? call;
    if (exp) headers.set("x-alto-expires", String(exp * 1000));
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
      res = await this.#fetchIn(url, request.method, headers, body, stillAllowed);
    } catch (e) {
      if (e instanceof AccessChanged) return access.refused();
      throw e;
    } finally {
      if (ticket) this.#callerTickets.delete(ticket);
    }
    if (res === "over") return tooBig(pushLimit!);
    // A guest's page writes a few rows as it comes to read, too.
    if (write || isGuest(user)) this.#noteChange();
    // Hibernatable WebSockets it opened end with its token by a wake (#closeExpired).
    if (isGuest(user)) {
      if (isLongLived(res) && !(await this.#guestPays(Date.now() + GUEST_SLICE_MS))) {
        drop(res);
        return fail("try-again", "Alto was interrupted. Try again.", 503);
      }
    } else if (res.status === 101 && exp) await this.#closeExpired();
    // An agent's event stream ends when its token does. All it has open ends when the grant is revoked (#agentGone) or
    // the person's access changes (#closeConnections).
    if (isGuest(user) && isLongLived(res)) this.#guestUsed(meta, false);
    return this.#track(agent ? [user, `grant:${agent.id}`] : [user], res, access, agent && call.agent ? call.agent.exp * 1000 : undefined);
  }

  /**
   * A body to stream into the facet, cut at `limit` (workers/cloud/platform/bodies.ts), for #fetchIn; "over" when its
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
  async #fetchIn(url: URL, method: string, headers: Headers, body: BodyInit | ReturnType<typeof cappedStream> | null, before?: () => void): Promise<Response | "over"> {
    const capped = body && typeof body === "object" && "over" in body ? body : undefined;
    const init = capped ? capped.stream : (body as BodyInit | null);
    let res: Response;
    try {
      const ask = (facet: FacetStub) => {
        before?.();
        return facet.fetch(new Request(url, { method, headers, body: init, redirect: "manual" }));
      };
      res = appAnswer(await this.#withFacet(ask));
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

  /** The shell's Delete, Restore and Delete forever, and a CLI's Delete and Restore (alto drive rm, restore). Only the owner; shared people remove it from their Home instead. */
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
      // Again on a file in Trash: sent again, for one from before the runner kept what the index hadn't heard (#index).
      const deleted = meta.deleted ?? Date.now();
      if (meta.deleted === undefined) this.#kv.put("meta", { ...meta, deleted });
      const wake = this.#trashUnindexed(title);
      // Trash closes it to the web, as closing does: restored, it is closed, its webhook URL and signed URLs gone.
      this.#kv.delete("open-web");
      this.#kv.delete("hook");
      // Its live connections end with it, and its invites: nobody can answer one now.
      this.#stopFacet();
      await wake;
      await this.#endAllInvites(meta);
      await this.#index(meta, "trash");
      log("actor-trashed", { app: meta.app, class: meta.className });
      return json({ deleted });
    }
    if (call === "_restore") {
      const { deleted: _, ...rest } = meta;
      this.#kv.put("meta", rest);
      await this.#trashUnindexed();
      await this.#index(rest, "trash");
      const named = await this.#named(rest);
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
      await this.#index(now, "trash");
      return fail("not-in-trash", "This file isn't in Trash, so it wasn't deleted.", 409);
    }
    if (asked.deleted !== now.deleted) return fail("trashed-again", "This file was put back and deleted again since, so it wasn't deleted for good.", 409);
    await this.#purge(now);
    // The store last: what it still lists, Delete forever again finishes, or its own purge once the 30 days are over.
    await this.#drive(meta).forget(meta.app, this.#id(meta));
    await store.forget(meta.className, meta.name);
    return json({ purged: true });
  }

  /**
   * What follows once the runner has the file out of Trash. The index goes last: until a step before it worked, the file
   * stays listed in Trash. Each step is left out when the file went back to Trash meanwhile.
   */
  async #finishRestore(meta: Meta): Promise<void> {
    const inTrash = () => this.#meta()?.deleted !== undefined;
    // Its schedules waited in Trash (alarm()): the ones due by now run next.
    await this.#schedules.arm();
    if (!inTrash()) await this.#drive(meta).restore(meta.app, this.#id(meta));
    if (!inTrash()) await this.#store(meta.app).restore(meta.className, meta.name);
  }

  // --- A draft of someone without an account (guest.ts)

  /** Why a guest's call goes no further, or undefined; one that does costs (#guestSpend). Read-only today, it goes on as a viewer's. */
  async #guestRefused(call: Call): Promise<Response | undefined> {
    const { user } = call;
    // It went to an account: the page asks for a new token, and gets that account's (@alto-os/sdk's dbat.ts).
    const others = () => (this.#meta()?.owner === user ? undefined : fail("bad-token", "This draft isn't this visitor's.", 401));
    const refused = others();
    if (refused) return refused;
    // A new day, or it gave back what it had as it went to rest: before anything runs.
    const had = this.#guestAccount();
    const due = had && (had.state === "open" ? had.left < guestBudget(had).hold && this.#guestAgain === undefined : !guestBudget(had).over && Date.now() - (had.no ?? 0) > GUEST_NO_MS);
    if (had?.day !== today() || due) {
      await this.#guestAsk();
      const now = others();
      if (now) return now;
    }
    let paid = false;
    if (this.#guestAccount()?.state !== "closed") {
      this.#guestSpend(GUEST_COST.request);
      paid = await this.#guestPays(Date.now() + GUEST_CALL_MS);
      const now = others();
      if (now) return now;
    }
    const account = this.#guestAccount();
    if (account?.day !== today()) return fail("try-again", "Alto was interrupted. Try again.", 503);
    if (account.state !== "open") call.cap = "viewer";
    if (account.state === "closed") {
      const { over, least } = guestBudget(account);
      const until = over ? nextDay() : Math.min((account.no ?? Date.now()) + GUEST_NO_MS, nextDay());
      return fail("guest-day", DAY_OVER, 429, { until: askAgainAt(until), needs: Math.ceil(least) });
    }
    // What isn't a page's command has no beginning to be refused at (runtime.ts): an agent's call, or one of a method.
    if (account.state === "open" && account.left < guestBudget(account).need && (call.target.call === "_rpc" || (call.target.path === "/mcp" && call.target.call === undefined))) {
      return fail("guest-fast", GUEST_FAST, 429);
    }
    return paid ? undefined : fail("try-again", "Alto was interrupted. Try again.", 503);
  }

  /** Today's account of the draft, or an earlier day's: kept each time it is given more, and as the draft goes to rest. */
  #guestAccountNow?: GuestAccount;
  #guestAccount(): GuestAccount | undefined {
    return (this.#guestAccountNow ??= this.#kv.get<GuestAccount>("guest-account"));
  }
  /** Keeps it, and has the facet hear what it may write now (runtime.ts). */
  #guestKeep(a: GuestAccount) {
    this.#guestAccountNow = a;
    this.#kv.put("guest-account", a);
    if (a.facet) void this.#withFacet((facet) => facet.__altoMay(...guestRows(a))).catch(() => {});
  }
  /** The draft costs `cost`. Before what it was given runs out it asks for more; with none to have, it is only read, and then closed. */
  #guestSpend(cost: number) {
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "")) return;
    a.spent += cost;
    a.left -= cost;
    this.#kv.put("guest-account", a);
    if (a.day !== today()) return void this.#guestAsk();
    if (a.state === "reading" && a.left <= 0) {
      this.#endFacet(FACET_RESTARTED);
      this.#guestKeep({ ...this.#guestAccount()!, state: "closed", paid: undefined });
    } else if (a.state === "open" && a.left < guestBudget(a).hold && this.#guestAgain === undefined) void this.#guestAsk();
  }
  /** Only read from now on, until there is more for it (GUEST_NO_MS) or the day is over. Its connections end, and come back as a viewer's. */
  #guestRead(a: GuestAccount) {
    if (a.state !== "open") return this.#guestKeep({ ...a, no: Date.now() });
    this.#endFacet(FACET_RESTARTED);
    this.#guestKeep({ ...a, facet: undefined, state: "reading", left: a.left + (a.no ? 0 : GUEST_COST.read), no: Date.now() });
    log("guest-read-only", { app: this.#meta()?.app, dollars: a.spent / 1e6 });
  }

  #guestAsking?: Promise<void>;
  /** When it asks again, not having been answered. */
  #guestAgain?: ReturnType<typeof setTimeout>;
  #guestTries = 0;
  /**
   * Asks for what brings it over what it holds, and as much again as it used since it last asked. Not answered, it goes on
   * with what it has: then it writes nothing, says so (runtime.ts GUEST_FAST), and asks again soon. `extra`: on top of that.
   */
  #guestAsk(extra = 0): Promise<void> {
    return (this.#guestAsking ??= (async () => {
      const meta = this.#meta()!;
      const was = this.#guestAccount();
      const day = today();
      // A new day begins with nothing spent; what is awake, and until when it is paid for, goes on.
      const fresh = (of: GuestAccount | undefined): GuestAccount => (of?.day === day ? of : { day, state: "open", spent: 0, left: 0, asked: 0, items: of?.items ?? 0, paid: of?.paid, facet: of?.facet });
      const a = fresh(was);
      const start = was?.day === day ? 0 : GUEST_COST.start;
      const { want, least } = guestRequest(a, start, extra);
      const answer: { day: number; given: number } | undefined = await this.ctx.exports.GuestCount.getByName("all").spend(this.#id(meta), want, least, day, a.no !== undefined).catch(() => undefined);
      if (this.#meta()?.owner !== meta.owner) return;
      if (!answer || answer.day !== day) {
        // Midnight passed on the way: again, for the new day.
        this.#guestTries++;
        this.#guestAgain ??= setTimeout(() => {
          this.#guestAgain = undefined;
          if (this.#guestAccount()?.facet) void this.#guestAsk();
        }, answer ? 100 : Math.min(5_000, 250 * 2 ** this.#guestTries));
        return;
      }
      this.#guestTries = 0;
      // As it is now: it went on meanwhile.
      const again = () => fresh(this.#guestAccount());
      let now = again();
      if (answer.given) {
        // Who reads it, today or since yesterday, may write again: they come back as its owner.
        if (now.state !== "open" || (was && was.state !== "open")) {
          this.#endFacet(FACET_RESTARTED);
          now = again();
        }
        this.#guestKeep({ ...now, state: "open", spent: now.spent + start, left: now.left + answer.given - start, asked: now.spent + start });
      } else this.#guestRead({ ...now, spent: now.spent + start });
    })().finally(() => (this.#guestAsking = undefined)));
  }
  /** The runtime: what the draft may write is used up, by `billed` rows. */
  async platformGuestShort(billed: unknown, nth?: unknown): Promise<void> {
    if (typeof billed !== "number" || !isGuest(this.#meta()?.owner ?? "") || !this.#guestWrote(nth, undefined, undefined, billed)) return;
    if (this.#guestAccount()?.state === "open") await this.#guestAsk();
  }

  /**
   * Pays for the draft to be awake until `until`: by this runner's own clock, never by what the app says, and before it is.
   * What was paid already isn't paid again, however often a page connects; time that went by unpaid is, the first. Never
   * more than it was given: then for less long. False: not even for a moment. The alarm goes on from there (#guestDue), so
   * that this runner sleeps meanwhile: awake, it would cost as much as the facet does.
   */
  async #guestPays(until: number): Promise<boolean> {
    const guest = () => isGuest(this.#meta()?.owner ?? "");
    if (guest() && this.#guestAccount()?.day !== today()) await this.#guestAsk();
    const from = () => {
      const a = this.#guestAccount();
      return a?.facet ? (a.paid ?? Date.now()) : Math.max(Date.now(), a?.paid ?? 0);
    };
    const costs = () => ((until - from()) / 1000) * GUEST_COST.second;
    // For a command to begin there has to be enough left after it.
    const short = () => {
      const a = this.#guestAccount();
      return a?.state === "open" && a.left - costs() < guestBudget(a).hold;
    };
    if (costs() > 0 && guest() && short()) {
      // One it asked before this was for less.
      await this.#guestAsking;
      if (guest() && short()) await this.#guestAsk(costs());
    }
    const a = this.#guestAccount();
    if (!a || !guest()) return false;
    const keeps = GUEST_PAY_ROWS * GUEST_COST.row;
    // Something is left over: with nothing left, one that is read would be closed before its time is over.
    const cost = Math.min(costs(), a.left - 2 * keeps);
    if (cost > 0) {
      a.paid = from() + (cost / GUEST_COST.second) * 1000;
      this.#guestSpend(cost + keeps);
      await this.#guestAlarm();
    }
    return (this.#guestAccount()?.paid ?? 0) > Date.now();
  }
  /** Wakes the draft when its paid time is over ("sockets-until"), and at midnight one that is only read. */
  async #guestAlarm(): Promise<void> {
    const a = this.#guestAccount();
    if (a?.paid === undefined) return;
    this.#kv.put("sockets-until", a.state === "open" ? a.paid : Math.min(a.paid, askAgainAt(nextDay())));
    await this.#wakeForSockets();
  }
  /**
   * That alarm. While a page is connected, or a call runs, its time is paid for again. Else, or with nothing to pay it
   * with, the facet is ended here, whatever it says of itself, and what the draft was given and doesn't need goes back.
   * One that doesn't answer, or whose code still starts, may have used all of that: it counts as spent. A start that
   * failed was counted as it did (#attach), and one that waits for something of ours used nothing.
   */
  async #guestDue(): Promise<void> {
    const had = this.#guestAccount();
    if (!had) return void this.#kv.delete("sockets-until");
    // A new day: who reads it since yesterday may write again.
    if (had.state !== "open" && had.day !== today()) await this.#guestAsk();
    let open = false;
    let deaf = false;
    let failed = false;
    if ((this.#guestAccount()?.paid ?? 0) <= Date.now() && (this.#guestAccount()?.facet || this.#attaching)) {
      try {
        // First whether it is still there: one that is gone may have used what would go back.
        await this.#guestCounted(GUEST_ANSWER_MS);
        open = this.#busy > 0 || this.#open.size > 0 || (await this.#asked((facet) => facet.__altoOpen(), GUEST_ANSWER_MS)) === true;
      } catch (e) {
        // Never asked, for a reason of ours, it isn't deaf: a page may be connected, so it is paid for, and asked at the next
        // alarm. One that starts is looked at below; a build that is refused was ended with what it hadn't told.
        if (!(e instanceof Unreached) || e.why instanceof BuildRefused) deaf = true;
        else if (e.app === "start failed") failed = true;
        else if (e.app) deaf = true;
        else open = !this.#attaching && !!this.#guestAccount()?.facet;
      }
    }
    const meta = this.#meta();
    if (!meta || !isGuest(meta.owner)) return;
    if ((this.#guestAccount()?.paid ?? 0) > Date.now()) return this.#guestAlarm();
    if (open && (await this.#guestPays(Date.now() + GUEST_SLICE_MS))) return;
    this.#kv.delete("sockets-until");
    const last = this.#guestAccount();
    if (last && (last.facet || deaf || failed || this.#attaching)) {
      // The time it was waited for just now, too.
      const cost = (Math.max(0, Date.now() - (last.paid ?? Date.now())) / 1000) * GUEST_COST.second;
      last.spent += cost;
      last.left -= cost;
      // While something of ours is waited for, only one before it can have used any: cut off, or with a page connected.
      if ((deaf && !this.#codeMissing()) || this.#appRuns() || ((deaf || this.#attaching) && guestUnheard(last.facet))) {
        const held = Math.max(0, last.left);
        // `asked`, too: it isn't what the draft uses, so it asks for no more because of it.
        Object.assign(last, { spent: last.spent + held, left: last.left - held, asked: last.spent + held });
        log("guest-deaf", { app: meta.app, dollars: held / 1e6 });
      }
      this.#endFacet(FACET_RESTARTED);
    }
    // What it asked for just now goes back too. Whoever comes meanwhile pays, and has an alarm again.
    await this.#guestAsking;
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "") || (a.paid ?? 0) > Date.now()) return;
    const back = a.state === "open" && a.day === today() ? Math.max(0, a.left) : 0;
    a.paid = undefined;
    a.left -= back;
    this.#kv.put("guest-account", a);
    if (!back) return;
    log("guest-rest", { app: meta.app, object: this.ctx.id.toString(), dollars: a.spent / 1e6, rows: a.rows ?? 0 });
    await this.ctx.exports.GuestCount.getByName("all").back(this.#id(meta), back, a.day).catch(() => {});
  }

  async platformGuestOpen(sockets: unknown, nth: unknown): Promise<void> {
    const a = this.#guestAccount();
    if (typeof sockets !== "number" || !a?.facet || nth !== a.facet.nth) return;
    a.facet.sockets = sockets;
    this.#kv.put("guest-account", a);
  }
  /**
   * The facet answered as it was attached. Another one than before, which this runner didn't end: that one may have been idle,
   * which is nothing, or it ended itself in the middle of a command that needed more than the draft held (runtime.ts). The
   * new one says so (`overran`), unless its isolate went too: then a call that failed with it does, or that it had only just
   * started. Else, were a page still connected to it, or did a call fail as it went, it wasn't idle, and what it wrote last
   * isn't known (#guestUnsaid).
   */
  async #guestAttached({ counts, overran }: { counts: [number, number, number, number]; overran?: number }): Promise<void> {
    const [nth, writes, heard, billed] = counts;
    // Just made, it has no account yet, and its first rows are the making's (GUEST_COST.make).
    const a = (this.#guestAccountNow ??= this.#guestAccount() ?? { day: 0, state: "open", spent: 0, left: 0, asked: 0, items: writes });
    const was = a.facet;
    if (was?.nth !== nth) {
      a.facet = guestFacet(nth, this.env.VERSION?.id);
      if (!a.day) Object.assign(a.facet, { writes, heard, billed });
      // Time nobody paid for counts from now. One started without a page's call has as long as a call's.
      let woken: Promise<void> | undefined;
      if ((a.paid ?? 0) <= Date.now()) {
        a.paid = Date.now();
        this.#kv.put("sockets-until", a.paid + GUEST_CALL_MS);
        // Waited for below: while it hung, the alarm would give back what isn't counted yet.
        woken = this.#wakeForSockets();
        woken.catch(() => {});
      }
      this.#guestWrote(nth, writes, heard, billed);
      const exit = guestExit(a, was, overran, this.env.VERSION?.id);
      if (exit?.kind === "large") await this.#guestLarge(exit.rows);
      else if (exit?.kind === "restarted") log("guest-restarted", { app: this.#meta()?.app, deploy: exit.deploy });
      else if (exit?.kind === "unreported") await this.#guestUnsaid();
      await woken;
    } else this.#guestWrote(nth, writes, heard, billed);
    this.#kv.put("guest-account", this.#guestAccount()!);
  }
  /** A call into the facet failed: "cut", with the error it ends itself with. Another may be the app's own: whether it is still there is asked at once. */
  #guestFailed(gone: "cut" | "failed") {
    const a = this.#guestAccount();
    if (!a?.facet || a.facet.gone || !isGuest(this.#meta()?.owner ?? "")) return;
    a.facet.gone = gone;
    this.#kv.put("guest-account", a);
    if (gone === "failed") void this.#guestCounted().catch(() => {});
  }
  /**
   * What the draft held may all have been used, so none of it is given back: the day has it counted. The first
   * GUEST_COST.losses times it isn't the draft's own spending: something of ours may have gone wrong. It holds no more for it.
   */
  async #guestUnsaid(): Promise<void> {
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "")) return;
    // Only read, it holds nothing to write with, but a few rows it may (guestRows).
    if (a.state !== "open") return this.#guestSpend(GUEST_READ_MOST * GUEST_COST.row);
    const held = Math.max(0, a.left);
    const lost = (a.lost ?? 0) + 1;
    this.#guestAccountNow = { ...a, spent: a.spent + (lost > GUEST_COST.losses ? held : 0), left: a.left - held, lost };
    log("guest-lost", { app: this.#meta()?.app, lost, dollars: held / 1e6 });
    // Once a day for each draft; its name makes it a case of nomOS's, one for all.
    if (lost === GUEST_COST.losses + 1) log("guest-lost-error", { message: `Drafts of people without an account lose their inner object more than ${GUEST_COST.losses} times a day with a page connected and no word why: somebody means to, or something of ours ends it` });
    await this.#guestAsking;
    await this.#guestAsk();
  }
  /**
   * A command needed more than the draft held, and nothing of it is kept: what it was billed counts as spent (`rows`; not
   * known, all the draft held), and the draft holds far more for the page's next try.
   */
  async #guestLarge(rows?: number): Promise<void> {
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "")) return;
    if (a.state !== "open") return this.#guestSpend((rows ?? GUEST_READ_MOST) * GUEST_COST.row);
    const cost = rows === undefined ? Math.max(0, a.left) : rows * GUEST_COST.row;
    this.#guestAccountNow = { ...a, spent: a.spent + cost, left: a.left - cost, more: a.more ? GUEST_COST.holdMost : GUEST_COST.holdMore };
    log("guest-command-large", { app: this.#meta()?.app, rows });
    // One it asked before this was for less.
    await this.#guestAsking;
    await this.#guestAsk();
  }

  /** The draft is in use: changed (`anew`), or a page has it open, which counts for GUEST.tabMs since then. No other call does. */
  #guestUsed(meta: Meta, anew: boolean) {
    const now = Date.now();
    const last = this.#kv.get<number>("guest-anew");
    if (last === undefined || (anew && now - last > GUEST_SEEN_MS)) this.#kv.put("guest-anew", now);
    else if (now - last > GUEST.tabMs) return;
    if (now - (this.#kv.get<number>("guest-opened") ?? 0) <= GUEST_SEEN_MS) return;
    this.#kv.put("guest-opened", now);
    this.ctx.waitUntil(this.ctx.exports.Guest.getByName(meta.owner).seen(this.#id(meta), now).catch(() => {}));
  }

  /** What the facet `nth` counted since it started: the rows it changed, the messages it heard, and the rows Cloudflare bills. It says so on more than one way: one that comes late adds nothing, nor does one of a facet before. Whether it is the one that is counted. */
  #guestWrote(nth: unknown, writes = 0, heard = 0, billed = 0): boolean {
    const meta = this.#meta();
    const a = this.#guestAccount();
    if (!meta || !isGuest(meta.owner) || !a?.facet || nth !== a.facet.nth) return false;
    const f = a.facet;
    const since = (now: number, was: number) => Math.max(0, now - was);
    const rows = since(writes, f.writes);
    const more = since(billed, f.billed);
    const cost = more * GUEST_COST.row + since(heard, f.heard) * GUEST_COST.message;
    f.writes += rows;
    f.heard += since(heard, f.heard);
    f.billed += more;
    // One row is no change: a page that comes back says so once a day (@alto-os/sdk's statewire-serve.ts). A command writes two.
    if (rows > 1) this.#guestUsed(meta, true);
    // Each thing on a board was a row it wrote once.
    a.items += rows;
    a.rows = (a.rows ?? 0) + more;
    // And the row that keeps this.
    if (cost) this.#guestSpend(cost + GUEST_COST.row);
    return true;
  }
  /** Counts what requests wrote, which no message tells of: after each, since a facet that ends takes its count with it. How many rows the facet changed. */
  async #guestCounted(ms?: number): Promise<number> {
    const was = this.#guestAccount()?.facet;
    const gone = was?.gone && was.nth;
    const counts: [number, number, number, number] = await this.#asked((facet) => facet.__altoBilled(), ms);
    // Asked after it was taken for gone, it answers: it is still there, whatever the app's error said.
    const a = this.#guestAccount();
    if (gone && a?.facet?.nth === gone) {
      delete a.facet.gone;
      this.#kv.put("guest-account", a);
    }
    this.#guestWrote(...counts);
    return counts[1];
  }
  /** When it last asked what the guest's other drafts leave it. */
  #guestMeasured = 0;

  /** Asks what the guest's other drafts leave this one: one of them went, or a write here was refused. */
  async platformGuestRoom(): Promise<void> {
    if (isGuest(this.#meta()?.owner ?? "")) await this.#tellStored({ again: true });
  }

  /** When its guest last opened it, and whether a page has it open now, not forgotten; null when it is gone or isn't a guest's. Starts nothing: with no facet running, nothing is open. */
  async platformGuestUse(): Promise<{ opened: number; open: boolean } | null> {
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta || meta.purging || !isGuest(meta.owner)) return null;
    const forgotten = Date.now() - (this.#kv.get<number>("guest-anew") ?? 0) > GUEST.tabMs;
    const a = this.#guestAccount();
    const open = !forgotten && (this.#open.size > 0 || (!!a?.facet?.sockets && (a.paid ?? 0) > Date.now()));
    return { opened: this.#kv.get<number>("guest-opened") ?? 0, open };
  }

  /**
   * The draft of guest `from` is `to`'s from now on (Guest.claim), and keeps its id. In it `to` goes by the id the guest
   * had there: an open page's changes that wait are that id's, and what is in the file names it. Only here: in the app's
   * store the guest's id is never theirs. What the guest had open ends, and comes back as `to`. False: there is no such file.
   */
  async platformClaim(from: string, to: string): Promise<boolean> {
    await this.#notRestoring();
    const was = this.#meta();
    if (!was || was.purging) return false;
    if (was.owner === from) {
      const id = await this.#idOf(from);
      const meta = this.#meta();
      if (!meta || meta.purging) return false;
      if (meta.owner === from) {
        const { [from]: _, ...ids } = this.#kv.get<Record<string, string>>("ids") ?? {};
        this.#kv.put("ids", { ...ids, [to]: id });
        this.#kv.put("meta", { ...meta, owner: to });
        // What the draft didn't use of the day.
        const a = this.#guestAccount();
        if (a?.state === "open" && a.left > 0) this.ctx.waitUntil(this.ctx.exports.GuestCount.getByName("all").back(this.#id(meta), a.left, a.day).catch(() => {}));
        this.#endFacet(FACET_RESTARTED);
        for (const key of ["guest-anew", "guest-opened", "guest-account", "guest-most", "sockets-until"]) this.#kv.delete(key);
        this.#guestAccountNow = undefined;
        log("guest-claimed", { app: meta.app });
      }
    }
    if (this.#meta()?.owner !== to) throw new Error("This draft is someone else's.");
    const size = this.#kv.get<number>("size");
    await (size === undefined ? this.#tellStored({ again: true }) : this.#sized(size));
    return true;
  }

  /** The rows a new facet may write before it is attached: what the draft holds, or a few for one just made. */
  #guestStarts(): { may: number; need: number } {
    const a = this.#guestAccount();
    if (!a?.day) return { may: GUEST_READING_ROWS, need: 1 };
    const [may, need] = guestRows({ ...a, facet: undefined });
    return { may, need };
  }

  /** What a guest's draft may hold, as its facet is attached. A new one may write nothing before it is counted (#guestAttached), and has this number. */
  #guestInfo() {
    return { most: this.#kv.get<number>("guest-most") ?? GUEST.bytes, may: 0, need: 1, nth: Math.max(Date.now(), (this.#guestAccount()?.facet?.nth ?? 0) + 1) };
  }

  /** Its owner's file tree (drive/tree.ts), which names and places it. */
  #drive(meta: Meta) {
    return this.ctx.exports.Drive.getByName(meta.owner);
  }

  /** Refuses to let anyone else at a draft (people, links, the open web) before its owner saves it; also while the Drive can't say. */
  async #refuseDraft(meta: Meta, before: string): Promise<Response | undefined> {
    if (isGuest(meta.owner)) return fail("draft", `Sign in and save this file before ${before}.`, 409);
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
    // A guest has no Drive, and asking would make one.
    if (isGuest(meta.owner)) return null;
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
   * file's, but for what they had there for themselves alone (#forgetPrivate). Answers whether it knew them.
   * The privacy policy says how long a file keeps someone's name and picture: what changes here changes there.
   */
  async platformForgetPerson(user: string): Promise<boolean> {
    // Its rows from before would come back with the restore, this person among them.
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta || meta.forking || meta.owner === user) return false;
    // It was theirs until just now: what is still to be told names them.
    if (this.#kv.get<Handed[]>("handed")?.some((h) => h.from === user || h.to === user)) await this.#tellOwner();
    let knew = false;
    const links = Object.entries(this.#kv.get<Record<string, Link>>("links") ?? {});
    if (links.some(([, l]) => l.by === user)) this.#kv.put("links", Object.fromEntries(links.map(([id, l]) => [id, l.by === user ? { ...l, by: "" } : l])));
    if (user in (this.#kv.get<InviteRecords>("invites") ?? {})) {
      await this.#endInvite(meta, user);
      knew = true;
    }
    if (this.#grants().grants[user]) {
      await this.#setMember(meta, user, null, { left: true });
      knew = true;
    }
    // Sent later, it would have the index know them again.
    if (this.#pendingIndex.read()?.users.includes(user) && !(await this.#indexed(meta, { user }))) throw new Error("The app's index didn't hear that they left.");
    for (const g of this.#agents().revokeUser(user)) await this.#agentGone(g);
    // They can save nothing more by now.
    if (await this.#forgetPrivate(user)) knew = true;
    for (const key of ["profiles", "profile-lookups", "ever", "grant-via", "join-cap", "ids", "hand-links", "hand-declined"]) {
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
    // What still asks the store about them would write them down again, here and there: once it is over, from the start.
    const asking = [...this.#namings].filter(([, users]) => users.includes(user)).map(([done]) => done);
    if (!asking.length) return knew;
    await Promise.all(asking);
    return (await this.platformForgetPerson(user)) || knew;
  }

  /**
   * Deletes what `user` alone has in the file's database (fork-copy.ts SKIPPED), whether they are on it or were, in Trash too.
   * Before the file forgets their id in the app, which their rows are under: it throws while it can't, and is asked again.
   * No app code runs, but for a trigger such a table has. Whether there was any. A file that never ran a build with such
   * tables isn't touched: this ends the app for a moment, for whoever has it open.
   */
  async #forgetPrivate(user: string): Promise<boolean> {
    if (!this.#kv.get("private")) return false;
    const id = this.#appIds()[user];
    // The app never heard of them.
    if (id === undefined) return false;
    const rows = await this.#forgetRows((copier) => copier.forget(id));
    // What the question before it is deleted for good says is no longer so, perhaps.
    const meta = this.#meta();
    if (rows && meta?.deleted !== undefined) await this.#index(meta, "work");
    return rows > 0;
  }

  /**
   * Whether anybody but its owner has work in this file that only they can see (fork-copy.ts SKIPPED), for the question before it
   * is deleted for good: that there is some, never whose or how much. The index is told as the file goes to Trash (#send "trash"):
   * its app has ended by then, so this holds nobody up, and nothing is added there. To look as the question comes would start
   * every file in Trash. The index says yes until a look has ended with no: nothing deleted for good comes back.
   */
  async #othersWork(meta: Meta): Promise<boolean> {
    // Deleted for good, or about to be, and nobody asks any more: to look would stop the app while its sign-ins end (#purge), or
    // start the copier on a file that is gone.
    const now = this.#meta();
    if (!now || now.purging) return true;
    // An owner the app never heard of has none there: then all of it is others'.
    const own = this.#appIds()[meta.owner] ?? "";
    return this.#asCopier((copier) => copier.others(own));
  }

  /** The id in the app of everybody the app ever heard of here, by account: one from before apps had ids of their own has the account's. Nobody is looked up. */
  #appIds(): Record<string, string> {
    return { ...Object.fromEntries((this.#kv.get<string[]>("old-people") ?? []).map((u) => [u, u])), ...this.#kv.get<Record<string, string>>("ids") };
  }

  async #forgetRows(forget: (copier: CopierStub) => Promise<{ rows: number; left: number }>): Promise<number> {
    const { rows, left } = await this.#asCopier(forget);
    if (left) log("private-left-error", { app: this.#meta()?.app, message: `${left} private tables kept the rows of somebody whose account is gone.` });
    return rows;
  }

  /** One call into the facet that does nothing but start it, so a new build's onUpgrade runs (#upgraded): false in Trash. */
  async platformWake(): Promise<boolean> {
    const meta = this.#meta();
    if (!meta || meta.forking || meta.deleted !== undefined || !this.#running()) return false;
    await this.#withFacet((facet) => facet.__altoSize());
    return true;
  }

  /** Whether the file may hold a sign-in: its build declares it, or one was made here by a build that did ("signed-in"). Null when the file is gone: nobody knows any more. */
  platformSignsIn(): boolean | null {
    if (!this.#meta()) return null;
    const running = this.#running();
    return !!running && (declares(running.apis, "sign-in") || this.#kv.get("signed-in") === true);
  }

  /** Ends the sign-ins the file holds (env.alto.oauth) at their providers, as it is deleted: best effort, for SIGN_OUT_MS. Answers how many weren't ended there, 1 when it can't say. */
  async #signOutAll(): Promise<number> {
    const running = this.#running();
    if (!running || !this.platformSignsIn()) return 0;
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

  /**
   * Its owner's account is deleted (operator.ts): it goes for good now, in Trash or not. Answers how many of its sign-ins
   * (env.alto.oauth) their provider didn't say it ended, and why it is still here if it is; null when the file is gone already,
   * and nobody knows here any more.
   */
  async platformPurgeOf(owner: string): Promise<Purged | null> {
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta) return null;
    if (meta.owner !== owner) throw new Error("This file is someone else's: it wasn't deleted.");
    // As if in Trash from here on: nobody on it writes while the rest goes.
    return this.#purge({ ...meta, deleted: meta.deleted ?? Date.now() }, true);
  }

  /**
   * Deletes this LiveWorker and its data for good. Its caller checked that it may, with nothing awaited since: the mark
   * is written before anything else, so no restore gets in while the rest goes. `whole`: the file stays when its attachments
   * can't go (`stays`), to be deleted again.
   */
  async #purge(meta: Meta, whole = false): Promise<Purged> {
    this.#kv.put("meta", { ...meta, purging: true } satisfies Meta);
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
    let stays: string | undefined;
    if (this.#meta())
      await this.#blobs()
        .then((b) => b.idle())
        .then(async () => deleteAllUnder(this.env.BLOBS, await this.#blobPrefix()))
        .catch((e) => {
          log("blobs-clear-error", { message: e instanceof Error ? e.message : String(e) });
          // Nothing else would find them again.
          if (whole) stays = "Its attachments couldn't be deleted.";
        });
    if (stays) return { notEnded, stays };
    await this.#tellStored({ gone: meta });
    this.#saved("attachment", "database");
    this.#blobStore = undefined;
    try {
      this.ctx.facets.delete("app");
    } catch {
      // It never ran.
    }
    this.#dropSpool(this.#kv.get<string>("exporting"));
    await this.ctx.storage.deleteAlarm();
    this.#gone = true;
    await this.ctx.storage.deleteAll().catch((e: unknown) => {
      this.#gone = false;
      throw e;
    });
    return { notEnded };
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
      // Somebody whose account went since: telling the app of them would have the file, and the app's store, know them anew.
      const ids = this.#appIds();
      const gone = (user: string) => !now[user] && !ids[user] && this.#meta()?.owner !== user;
      // What waited then to be told is from then too, and so is whose picture was looked up when.
      kv.put("access-queue", (kv.get<AccessEvent[]>("access-queue") ?? []).filter((e) => !gone(e.user)));
      kv.delete("profile-lookups");
      for (const user of new Set([...Object.keys(was), ...Object.keys(now)])) {
        const [had, has] = [was[user], now[user]];
        if (gone(user)) continue;
        if (had !== has) this.#queueAccess({ type: !has ? "revoked" : had ? "role" : "granted", user, ...(has ? { role: has } : {}), ...(had ? { was: had } : {}), rev: this.#bump(), at: Date.now() });
      }
    });
    log("restore-access-back", { id });
    // The app's rows are from then, and with them what somebody whose account went since had there for themselves alone. The
    // file doesn't know their id any more, so nobody could find it later: it goes before the restore is done.
    if (kv.get("private")) {
      const ids = this.#appIds();
      // Without the owner among them the list can't be right, and everybody's rows would go, for good.
      if (ids[this.#meta()?.owner ?? ""]) log("restore-forgot", { id, rows: await this.#forgetRows((copier) => copier.forgetOthers(Object.values(ids))) });
      else log("restore-forget-error", { id, message: "The file doesn't know its owner's id in the app, so nobody's private rows were deleted. See DELETING-ACCOUNTS.md if somebody on it had their account deleted since." });
    }
    // The build it ran then may have been pruned since: the one it ran last takes over, and its onUpgrade runs from "ran".
    const running = this.#running();
    if (record.running && !(running && (await this.#store(record.file.app).get(running.bundleHash)))) kv.put("running", record.running);
    // The alarm is from then, or none: what its schedules missed runs next.
    this.#schedules.forget();
    const meta = this.#meta();
    if (meta?.deleted === undefined) await this.#schedules.arm();
    // In Trash still, with what others had in it then.
    else if (kv.get("private")) await this.#index(meta, "work");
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
    // A guest's that this runner ended itself isn't missed (#guestAttached).
    const a = isGuest(this.#meta()?.owner ?? "") ? this.#guestAccount() : undefined;
    if (a?.facet) {
      a.facet = undefined;
      this.#kv.put("guest-account", a);
    }
  }

  /** How often this runner ended its facet: a call sees whether another one did meanwhile (#withFacet). */
  #ended = 0;

  /**
   * The last resort for a facet that never stays attached (#withFacet): this whole object starts anew, as a deploy makes
   * it, which ends its open streams. What it keeps is in its storage, queued events and schedules too; an alarm it cuts
   * off is run again by the platform. Once in RESET_EVERY_MS at most, which its storage remembers: if that didn't help,
   * the calls are refused, and the log says so. The calls that find it so never reached the app: they are told so before
   * it ends (CallUnrun), and their next try reaches the new object.
   */
  #startAnew(app: string): Promise<void> {
    return (this.#startingAnew ??= this.#resetOnce(app).finally(() => (this.#startingAnew = undefined)));
  }
  #startingAnew?: Promise<void>;

  /** This object ends in a moment (#resetOnce): a call that comes now is for the next one. */
  #leaving = false;

  async #resetOnce(app: string): Promise<void> {
    const last = this.#kv.get<number>("started-anew");
    if (last !== undefined && Date.now() - last < RESET_EVERY_MS) return this.#sayStuck("facet-stuck-error", app, "A facet doesn't stay attached, and starting the object anew didn't help: its calls are refused.");
    this.#kv.put("started-anew", Date.now());
    this.#sayStuck("facet-stuck-error", app, "A facet doesn't stay attached: the object starts anew.");
    // Before the abort, which drops what isn't written yet.
    await this.ctx.storage.sync();
    // A moment later: the calls that found it so are answered first (CallUnrun), so whoever made them may make them again.
    this.#leaving = true;
    this.ctx.waitUntil(new Promise<void>((done) => setTimeout(() => (done(), this.ctx.abort(new Error(FACET_RESTARTED))), LEAVE_MS)));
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
      // A guest's draft that is only read today, and until when (guest.ts).
      ...(isGuest(meta.owner) && this.#guestAccount()?.state === "reading" ? { guestDay: { state: "reading" as const, until: nextDay() } } : {}),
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
          logFeedFailure(this.#kv, call.app, e);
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
      logFeedFailure(this.#kv, app, undefined);
    } catch (e) {
      logFeedFailure(this.#kv, app, e);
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
    this.#endWait();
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

  /** This file's database being read for a fork or a download, or measured (#asCopier): the app's facet doesn't start meanwhile (#facet). */
  #copying?: Promise<unknown>;

  /** This file's facet as the copier: the platform's own class over the facet's storage, with no app code and no network. */
  #copier(): CopierStub {
    return this.ctx.facets.get("app", async () => {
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
  #stopCopier() {
    try {
      this.ctx.facets.abort("app", new Error(FACET_RESTARTED));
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
    while (this.#copying) await this.#copying.catch(() => {});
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
      // The copy's whole size at once, before anything is copied.
      const use: (StorageUse & { ok: boolean }) | undefined = await this.ctx.exports.Workspace.getByName(meta.owner).storageSet(meta.owner, "files", fileKey(to), await this.#stored(), true).catch(() => undefined);
      if (use && !use.ok) return fail("quota", ownerFull(use), 507);
      const target = this.#runner(to);
      const named = await this.#idsOf([meta.owner, ...Object.keys(this.#ever()), ...(this.#kv.get<string[]>("old-people") ?? [])]);
      // Another app gets the owner's id alone (people.ts), before anything there is about them.
      const own = named[meta.owner]!;
      const ids = app === meta.app ? named : { [meta.owner]: own };
      if (app !== meta.app) await this.#store(app).adoptPerson(meta.owner, own);
      const began: boolean = await target.platformForkBegin(to, meta.owner, record, from, this.#kv.get<Ran>("ran") ?? null, (await this.#blobs()).room().bytes, ids, this.#kv.get<number>("size"));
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
    const made: { title: string } | { error: string; message: string; status: number; hash?: string } | null = await target.platformForkFinish(from, named?.name ?? meta.className, named?.folder, home);
    if (!made) return fail("no-fork", "No such fork is under way.", 404);
    if ("error" in made) return fail(made.error, made.message, made.status, { hash: made.hash });
    log("forked", { app: meta.app, to: app, class: meta.className });
    return json({ id, name: to.className, app, role: "owner", title: made.title }, 201);
  }

  /** A fork's first step, on the new file's runner: it is `to`, `owner`'s, on the build `record`, with the room and the "ran" build of the file it is copied from. False if a file is here already. */
  async platformForkBegin(to: FileName, owner: string, record: Deployed, from: FileName, ran: Ran | null, room: number, ids: Record<string, string> = {}, size?: number): Promise<boolean> {
    if (this.#meta() || this.#gone) return false;
    // For its owner's storage, until it is measured itself (#updateUnmeasured wants that done, so not "size").
    if (size !== undefined) this.#kv.put("copied-size", size);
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
  async platformForkFinish(from: FileName, title: string, folder: string | undefined, home: boolean): Promise<{ title: string } | { error: string; message: string; status: number; hash?: string } | null> {
    const meta = this.#forking(from);
    if (!meta) return null;
    this.#stopCopier();
    const store = this.#store(meta.app);
    const { bundleHash } = this.#running()!;
    if (!(await store.claimLiveWorker(meta.className, meta.name, meta.owner, bundleHash))) {
      const no = await unclaimed(store, bundleHash);
      await this.#purge(meta);
      return no;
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
    if (room > BLOB_LIMITS.totalBytes) await this.#index(file, "room");
    if (home) await store.setHome(meta.owner, meta.className, meta.name).catch(() => {});
    await this.ctx.exports.Inbox.getByName(meta.owner).noteApp(meta.app).catch(() => {});
    return { title: named.name };
  }

  // --- Export data: this file as a .zip (export.ts, zip.ts)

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
        return fail("too-big", "This file has more than 1 GB of attachments, or too many of them, to export in one piece yet.", 413);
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
    this.#keysRefused = Date.now();
    log("build-refused", { app: running.did, version: running.version, error: held.error });
    this.#endFacet(held.message);
    throw new BuildRefused(held);
  }

  /** When the keys were last refused: for a while the store is asked only about them then (#secretsEarly). */
  #keysRefused = -Infinity;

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
    const early = this.#secretsEarly();
    try {
      return await this.#facetWith(early);
    } finally {
      // What this call asked for is for this call: a start later on, by another or by the runtime itself, asks anew.
      early.read = undefined;
    }
  }

  /**
   * The app's secrets, asked for beside its build's keys when a start is likely to need them: each is a trip to the app's store,
   * which may be on another continent. Nothing is done with them until the keys hold (#facetWith).
   */
  #secretsEarly(): EarlySecrets {
    if (this.#copying) return { hash: "", at: 0 };
    const { meta, running } = this.#mayRun();
    if (this.#attached || this.#attaching || this.#loadOpen || Date.now() - this.#keysRefused < KEYS_RETRY_MS) return { hash: "", at: 0 };
    const read: Promise<Secrets> = this.#store(meta.app).secrets();
    // Its failure is the start's to hear, which then asks again.
    read.catch(() => {});
    return { hash: running.bundleHash, at: Date.now(), read };
  }

  async #facetWith(early: EarlySecrets): Promise<FacetStub> {
    // A fork or a download is reading this file's database (#asCopier): the app starts again once it is done.
    while (this.#copying) await this.#copying.catch(() => {});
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
    // Again after the waits above: the file may have gone to Trash meanwhile, or the copier may have started.
    this.#mayRun();
    if (this.#copying) return this.#facet();
    this.#facetBuild = build;
    const facet = this.ctx.facets.get("app", async () => {
      // The runtime starts the facet: on its own too, under a supervisor that attached the one before. This one has
      // nothing attached yet. (It can also start again without asking here: runtime.ts FACET_UNATTACHED.)
      this.#attached = false;
      const ended = this.#ended;
      this.#loadOpen = true;
      // One isolate per file: two files of one build never share one, so nothing one keeps in memory reaches another
      // (another owner's, too).
      // The app's server secrets (`alto secrets`, workers/cloud/apps/deployment/secrets.ts), as its server gets them: what a service
      // app's LiveWorker needs to refresh a token, say. A facet keeps the ones it started with; the next one (after an
      // upgrade, a restart, an eviction) gets newer ones. Their revision is in the loader id, so a warm isolate loaded
      // with older ones is not reused.
      // Secrets that don't open (a sealing key gone) leave the env empty, rather than the file unable to start.
      const asked = early.hash === running.bundleHash && Date.now() - early.at < EARLY_MS ? early.read : undefined;
      let checked = asked ? early.at : Date.now();
      const fresh = (): Promise<Secrets> => ((checked = Date.now()), this.#store(this.#meta()!.app).secrets());
      const secrets: Secrets = await (asked ? asked.catch(fresh) : fresh())
        .catch((e: unknown) => {
          log("secrets-unreadable", { app: running.did, message: e instanceof Error ? e.message : String(e) });
          return { rev: -1, values: {} };
        });
      this.#secretsRev = secrets.rev;
      this.#secretsChecked = checked;
      if (secrets.rev >= 0) {
        this.#secretsTriedRev = undefined;
        this.#secretsRetryWait = SECRETS_RECHECK_MS;
        this.#secretsRetryAt = 0;
      }
      // After a load that failed, under another one (loads.ts).
      const name = `alto:${build}:${secrets.rev}:${this.ctx.id.toString()}`;
      const load = loadId(name);
      // One that was ended meanwhile, whose secrets came late, says nothing of the one that starts now.
      if (this.#ended === ended) {
        this.#load = { name, id: load };
        this.#loadOpen = false;
      }
      const worker = this.env.LOADER.get(load, async () => {
        loadAsked(name, load);
        try {
          const code = await within(LOAD_MS, this.#code(running));
          // Before any of it runs, and for good: tables stay when a later build has none (#forgetPrivate).
          if (namesPrivate(code)) this.#kv.put("private", true);
          loadWorked(name, load);
          return {
            ...config(code),
            // The facet's link to its own attach (runtime.ts FACET_ATTACHER): for what reaches it without this supervisor.
            env: { ...secrets.values, [FACET_ATTACHER]: this.ctx.exports.FacetAttach({ props: { name: this.#name() } }) },
            globalOutbound: this.ctx.exports.Gateway({ props: { allow: running.network, app: running.did } }),
            tails: [this.ctx.exports.Tail({ props: { app: running.did } })],
          };
        } catch (e) {
          loadFailed(name, load);
          log("load-failed", { app: running.did, message: e instanceof Error ? e.message : String(e) });
          throw unread(e);
        }
      });
      // With an update due, the constructor has its room too, for this start alone (runtime.ts ROOM_MS).
      const room = this.#updateDue(running) ? this.#updateRoom(running) : 0;
      return { class: worker.getDurableObjectClass(meta.className, { props: { room, at: Date.now(), ...(isGuest(meta.owner) ? this.#guestStarts() : {}) } }) };
    });
    if (!this.#attached) await this.#attach(facet);
    return facet;
  }

  /** The app's backend code, as its store has it and its record says. */
  async #code(running: Deployed): Promise<string> {
    const stored: { record: Deployed; code: string } | null = await this.#store(this.#meta()!.app).code(running.bundleHash);
    if (!stored || (await sha256Hex(new TextEncoder().encode(stored.code))) !== running.codeHash) {
      throw new Error("The stored backend does not match its verified hash.");
    }
    return stored.code;
  }

  /** What the facet's code was last loaded under (loads.ts). */
  #load?: { name: string; id: string };
  /** A facet starts, and what its code is loaded under isn't known yet. */
  #loadOpen = false;
  /** No line of the app has run in the facet that starts, or was to: nothing it may have done is counted (#guestDue). */
  #codeMissing = () => this.#loadOpen || (!!this.#load && loadPendingOrFailed(this.#load.name, this.#load.id));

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
        // The app's newest DID (did-alias.ts): its files stay under the one they were made under.
        const app = await publicDid(this.ctx.exports, meta.app);
        const info = {
          app,
          owner,
          version: running.version,
          instance: { className: meta.className, name: meta.name, owner },
          // env.alto.origins: the shell pages whose requests reach this file (the runtime adds an app's own page
          // while its direct call runs: x-alto-origin).
          origins: shellOrigins(this.env),
          // env.alto.host: the cloud's one host service, Mint's, for the Mint app (platformHostCall).
          ...(this.#isMint(meta.app) ? { hostCalls: "answers" } : {}),
          // Its owner's storage is full: the runtime keeps its database from growing.
          full: this.#kv.get<string>("stored-full"),
          ...(isGuest(meta.owner) ? this.#guestInfo() : {}),
        };
        let answer: true | { counts: [number, number, number, number]; overran?: number };
        try {
          this.#appStarts = ended;
          answer = await facet.__altoAttach(this.ctx.exports.InstanceApi({ props: { name: this.#name() } }), info);
        } catch (thrown) {
          // Whatever a constructor throws, a string too, is known again as the app's (#appThrew).
          const e: object = typeof thrown === "object" && thrown ? thrown : new Error(String(thrown));
          // The loader may have kept a failure from before this isolate, which knows nothing of it.
          if (this.#load && this.#ended === ended && startFailed(this.#load.name, this.#load.id, e)) {
            const unheard = guestUnheard(this.#guestAccount()?.facet);
            this.#endFacet(FACET_RESTARTED);
            if (unheard) await this.#guestUnsaid();
          }
          if (this.#ended === ended) this.#appThrew.set(e, "start failed");
          // An update's constructor threw, and may have filled the file first.
          if (this.#updateDue(running) && !isRestart(e) && !isUnread(e)) await this.#measureUpdate(undefined, true);
          // A guest's may have written all the draft held, and nothing of it can say so any more. Not where its code didn't come: that start is ended above.
          const a = this.#guestAccount();
          if (this.#ended === ended && a?.day) {
            // With all the draft held, what the facet before this one may not have said is counted, too: not once more.
            a.facet = undefined;
            // Counted from here on, so it no longer runs for the alarm (#guestDue): what it is given next isn't the app's to pay with.
            this.#appStarts = undefined;
            await this.#guestUnsaid();
          }
          throw e;
        } finally {
          if (this.#appStarts === ended) this.#appStarts = undefined;
        }
        if (this.#ended !== ended) return;
        // Before the page sends a command again that was too large, and with what it may write from now on.
        if (typeof answer === "object") {
          await this.#guestAttached(answer);
          if (this.#ended !== ended) return;
          await facet.__altoMay(...guestRows(this.#guestAccount()));
          if (this.#ended !== ended) return;
        }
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
   * The facet's own ask (entrypoints.ts FacetAttach): a WebSocket event reached it with nothing attached, as one the runtime
   * started again on its own is, or a minute after it last asked. It is attached if it wasn't. False: the app may not
   * run (#facet), its facet is ended, and the event doesn't reach it.
   */
  async platformAttach(): Promise<boolean> {
    this.#budget.charge();
    try {
      await this.#withFacet((facet) => facet.__altoSize());
      if (this.#kv.get("stored-full")) void this.#recheckFull();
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
      const ended = this.#ended;
      try {
        answer = await facet.__altoUpgrade(ran.version, running.version, this.#updateRoom(running));
      } catch (e) {
        if (!isRestart(e)) await this.#measureUpdate(facet, true);
        const message = e instanceof Error ? e.message : String(e);
        log("upgrade-hook-failed", { app: running.did, from: ran.version, to: running.version, message });
        const failed = new UpgradeFailed(`The app's onUpgrade(${ran.version}, ${running.version}) failed: ${message}`);
        // Not where this runner ended it.
        if (this.#ended === ended) this.#appThrew.set(failed, "update failed");
        throw failed;
      }
      // A facet the runtime started again answered before any app code ran: #withFacet attaches it and calls again.
      if (isUnattached(answer)) throw new FacetUnattached();
      void this.#measureUpdate(facet, false);
    }
    this.#kv.put("ran", { bundleHash: running.bundleHash, version: running.version, ...(running.build !== undefined && { build: running.build }) } satisfies Ran);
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
      if (this.#leaving) throw new CallUnrun();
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
        if (!this.#starts) {
          this.#starts = true;
          this.#endWait();
        }
        const answer = await fn(facet);
        if (!isUnattached(answer)) return answer;
        if (answer instanceof Response) await answer.body?.cancel().catch(() => {});
      } catch (e) {
        if (!(e instanceof FacetUnattached)) {
          this.#budget.failed(e, which);
          if (this.#ended === ended && e instanceof Error && e.message.includes(FACET_RESTARTED)) {
            this.#attached = false;
            this.#guestFailed("cut");
          } else if (this.#ended === ended) this.#guestFailed("failed");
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
        throw new CallUnrun();
      }
    }
  }

  /** What a start failed with once the app's code was there (#attach), and an onUpgrade (#upgrade): the app's, whatever the words. */
  readonly #appThrew = new WeakMap<object, AppFailed>();
  /** While a facet is asked to attach, which runs the app's constructor: #ended then. What #attach asks of ours before and after isn't the app's. */
  #appStarts?: number;
  /** The app's constructor or its onUpgrade runs. */
  #appRuns = () => !!this.#upgrading || (this.#appStarts === this.#ended && !this.#codeMissing());

  /**
   * As #withFacet, for who has to know whether the app was asked at all, and done within `ms`, if given: Unreached for all
   * that fails or takes too long before that, and whether the app's own code did. Given up on, it isn't asked any more.
   */
  async #asked<T>(fn: (facet: FacetStub) => Promise<T>, ms?: number): Promise<T> {
    let reached = false;
    let over = false;
    const run = this.#withFacet(async (facet) => {
      if (over) return undefined as T;
      reached = true;
      const answer = await fn(facet);
      reached = !isUnattached(answer);
      return answer;
    });
    try {
      return await (ms === undefined ? run : within(ms, run));
    } catch (e) {
      over = true;
      if (reached) throw e;
      throw new Unreached(e, this.#appThrew.get(e as object) ?? (this.#appRuns() ? "runs" : undefined));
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
      const n: unknown = isGuest(this.#meta()?.owner ?? "") ? await this.#guestCounted() : await this.#withFacet((facet) => facet.__altoWrites());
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
  async platformChanged(writes: unknown, heard?: unknown, billed?: unknown, nth?: unknown): Promise<void> {
    if (typeof writes !== "number" || !this.#deliverable()) return;
    this.#guestWrote(nth, writes, typeof heard === "number" ? heard : undefined, typeof billed === "number" ? billed : undefined);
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

  /**
   * For work nobody waits to be answered for (the alarm, a session's event): when the app never got it because this
   * object ends in a moment, waits for that end. It cuts off whoever asked, who comes again at once and finds the next
   * object. Thrown, it would count as a try of the app's, or be put off.
   */
  async #orEnd<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (e) {
      if ((e instanceof Unreached ? e.why : e) instanceof CallUnrun && this.#leaving) return await new Promise<never>(() => {});
      throw e;
    }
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
    if (this.#running() && isGuest(this.#meta()?.owner ?? "")) {
      // At every write: how big it may get depends on what the guest's other drafts hold now.
      const size = Number(await this.#withFacet((facet) => facet.__altoSize()));
      const grew = size !== this.#kv.get<number>("size");
      if (grew) this.#kv.put("size", size);
      else if (Date.now() - this.#guestMeasured < GUEST_ROOM_MS) return;
      this.#guestMeasured = Date.now();
      return void (await this.#tellStored({ again: true }));
    }
    if (this.#kv.get("stored-full")) await this.#recheckFull();
    if (this.#writes++ % 25 === 0 && this.#running()) {
      await this.#sized(Number(await this.#withFacet((facet) => facet.__altoSize())));
    }
  }

  /** What the file holds, just measured: kept for its next update's room (#updateRoom), and told to the Files app and, once it fills up, its owner (best effort). */
  async #sized(size: number) {
    const meta = this.#meta();
    if (!meta) return;
    // Growth since the last measurement may have happened before the refused write.
    const refused = this.#kv.get<RefusalMarker>("refused:database");
    if (refused) {
      const changed = refused === true ? size > (this.#kv.get<number>("size") ?? size) : size !== refused.before;
      if (changed) this.#saved("database");
    }
    this.#kv.put("size", size);
    await this.#store(meta.app).setSize(meta.className, meta.name, size).catch(() => {});
    await this.#storageWarning(meta, size).catch(() => {});
    await this.#tellStored();
  }

  // --- What it counts for in its owner's storage (person-storage.ts)

  /** Everything the file holds: its attachments, those let in and still being written too, and its database as last measured. */
  async #stored(): Promise<number> {
    return (await this.#blobs()).counted() + (this.#kv.get<number>("size") ?? this.#kv.get<number>("copied-size") ?? 0);
  }
  /** One at a time, so what its owner's Workspace hears last is the newest. */
  #telling: Promise<unknown> = Promise.resolve();
  /** What it heard last, from this instance: each wake says it anew, so a restore's (restore.ts) older size is told too. */
  #storedTold?: number;
  /**
   * Tells its owner's Workspace what the file holds, if it said something else last (or `again`). With `ask`, that many
   * bytes more, before they are written: why they may not be, or undefined once `admitted` was called, in this turn of
   * the line, so the next word has them. When the Workspace can't be asked they may: the next word sets it right. `gone`: the file is being deleted for good.
   */
  #tellStored({ ask = 0, admitted, again = false, gone }: { ask?: number; admitted?: () => void; again?: boolean; gone?: Meta } = {}): Promise<string | undefined> {
    const run = this.#telling.then(async () => {
      const meta = gone ?? this.#meta();
      // A fork under way was counted whole before it began.
      if (!meta || (!gone && (meta.forking || meta.purging))) return void admitted?.();
      const bytes = gone ? 0 : (await this.#stored()) + ask;
      if (!ask && bytes === this.#storedTold && !again && !gone) return undefined;
      if (isGuest(meta.owner)) {
        if (gone) return undefined;
        const { ok, used, limit }: { ok: boolean; used: number; limit: number } = await this.ctx.exports.Guest.getByName(meta.owner).room(this.#id(meta), bytes, ask > 0);
        if (!ok) return GUEST_FULL;
        admitted?.();
        // What is left for its database, by what everything else of the guest's holds.
        const most = Math.max(limit - used + (this.#kv.get<number>("size") ?? 0), GUEST.floorBytes);
        if (this.#meta()?.owner !== meta.owner || most === this.#kv.get("guest-most")) return undefined;
        this.#kv.put("guest-most", most);
        if (this.#attached) await this.#withFacet((facet) => facet.__altoMost(most)).catch(() => {});
        return undefined;
      }
      const use: StorageUse & { ok: boolean } = await this.ctx.exports.Workspace.getByName(meta.owner).storageSet(meta.owner, "files", fileKey(meta), bytes, ask > 0);
      if (use.ok) admitted?.();
      if (gone || this.#meta()?.purging) return undefined;
      const full = use.limit !== null && use.used >= use.limit ? OWNER_FULL : undefined;
      if (full !== this.#kv.get("stored-full")) {
        if (full) this.#kv.put("stored-full", full);
        else {
          this.#kv.delete("stored-full");
          this.#saved("attachment", "database");
        }
        // Not while it starts: its attach says it (#attach).
        if (this.#attached) void this.#withFacet((facet) => facet.__altoFull(full)).catch(() => {});
      }
      if (!use.ok) return OWNER_FULL;
      this.#storedTold = bytes;
      return undefined;
    });
    const told = run.catch((e: unknown) => {
      if (!isRestart(e)) log("storage-tell-failed", { message: e instanceof Error ? e.message : String(e) });
      return void admitted?.();
    });
    this.#telling = told;
    return told;
  }
  #fullChecked = 0;
  /** While its owner's storage is full: whether it still is, asked every 10 seconds at most. */
  async #recheckFull(): Promise<void> {
    if (Date.now() - this.#fullChecked < 10_000) return;
    this.#fullChecked = Date.now();
    await this.#tellStored({ again: true });
  }
  /** A write of that kind was saved, or there is room again: the notice that a schedule's wasn't goes (platformRefused). */
  #saved(...kinds: RefusedKind[]) {
    const meta = this.#meta();
    for (const kind of kinds) {
      if (!meta || !this.#kv.get(`refused:${kind}`)) continue;
      this.#kv.delete(`refused:${kind}`);
      this.ctx.waitUntil(this.ctx.exports.Inbox.getByName(meta.owner).remove(refusedNoticeKey(meta.app, this.#id(meta), kind)).catch(() => {}));
    }
  }
  /** Whom Alto told last that a write was refused, and when: each once in REFUSED_AGAIN_MS. */
  #refusedTold = new Map<string, number>();
  /** The runtime's word (runtime.ts sayFull) that a write of `caller`'s was refused: Alto says why in their open pages. */
  async platformRefused(what: unknown, caller: unknown, scheduled = false, attachment = false, before?: unknown): Promise<void> {
    const meta = this.#meta();
    // A guest has no Home that hears it, nor an Inbox: their app says it. Their other drafts may hold less by now.
    if (meta && isGuest(meta.owner)) {
      if (Date.now() - this.#guestMeasured < 1000) return;
      this.#guestMeasured = Date.now();
      return this.platformGuestRoom();
    }
    if (!meta || (what !== "owner" && what !== "file")) return;
    const user = await this.#userOf(caller);
    const now = Date.now();
    if (!user) return;
    // A schedule's, with nobody there to see it, and perhaps again every minute: one notice, kept until #saved.
    if (scheduled) {
      const kind: RefusedKind = attachment ? "attachment" : "database";
      const key = `refused:${kind}`;
      const pending = this.#kv.get<RefusalMarker>(key);
      const baseline = !attachment && typeof before === "number" && Number.isSafeInteger(before) && before >= 0 ? { before } : undefined;
      if (pending) {
        if (baseline && (pending === true || pending.before !== baseline.before)) this.#kv.put(key, baseline);
        return;
      }
      const [named, path] = await Promise.all([this.#named(meta), this.#addressPath(meta)]);
      await this.ctx.exports.Inbox.getByName(meta.owner).add(refusedNotice({ app: meta.app, id: this.#id(meta), name: named?.name, path }, kind, refusedText(what, true), now));
      this.#kv.put(key, baseline ?? true);
      return;
    }
    if (now - (this.#refusedTold.get(user) ?? 0) < REFUSED_AGAIN_MS) return;
    if (this.#refusedTold.size > 1000) this.#refusedTold.clear();
    this.#refusedTold.set(user, now);
    await this.ctx.exports.Drive.getByName(user).say(refusedText(what, user === meta.owner));
  }
  /** The count of all its owner has (Workspace #count): tells what it holds, whatever it said last. */
  async platformStored(owner: string): Promise<void> {
    if (this.#meta()?.owner === owner) await this.#tellStored({ again: true });
  }

  /**
   * A file filling up is told before it refuses writes (workers/cloud/files/storage/storage-warning.ts): at STORAGE_WARN of
   * LIMITS.storageBytes its owner gets one notice in their Alto Inbox, naming the file and opening it when tapped, and
   * the log has a `storage-warning` line; the notice goes once the file is back under STORAGE_WARN_CLEAR, and only then
   * can it come again.
   */
  async #storageWarning(meta: Meta, size: number) {
    const next = storageWarning(size, LIMITS.storageBytes, this.#kv.get<boolean>("storage-warned") === true);
    const inbox = this.ctx.exports.Inbox.getByName(meta.owner);
    if (next === "clear") {
      this.#kv.delete("storage-warned");
      this.#saved("database");
      await inbox.remove(storageNoticeKey(meta.app, this.#id(meta)));
    }
    if (next !== "warn") return;
    this.#kv.put("storage-warned", true);
    log("storage-warning", { app: meta.app, className: meta.className, name: meta.name, size, limit: LIMITS.storageBytes });
    const [named, path] = await Promise.all([this.#named(meta), this.#addressPath(meta)]);
    await inbox.add(storageNotice({ app: meta.app, id: this.#id(meta), name: named?.name, path }, size, LIMITS.storageBytes, Date.now()));
  }

  // --- Sharing (workers/cloud/files/sharing/acl.ts): grants, the link each came by, share links, and what the app hears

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
  /**
   * The calls under way that may share the file, each with whom was taken off since it began, on the file or not: a share
   * that is slower than a removal would undo it. Kept in memory for as long as the call runs: a restart ends both.
   */
  #shares = new Set<Set<string>>();
  async #sharing<T>(share: (removed: ReadonlySet<string>) => Promise<T>): Promise<T> {
    const removed = new Set<string>();
    this.#shares.add(removed);
    try {
      return await share(removed);
    } finally {
      this.#shares.delete(removed);
    }
  }
  #noteRemoved(who: string) {
    for (const removed of this.#shares) removed.add(who);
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

  /** Keeps the links, and tells the app's index until when one works: its owner's file list shows that. */
  async #keepLinks(meta: Meta, links: Record<string, Link>) {
    this.#kv.put("links", links);
    await this.#index(meta, "links");
  }

  async #linkKeyOf(l: Link): Promise<string> {
    return linkKey(this.#linkSecret(), l.id);
  }

  #bump() {
    const rev = this.#rev() + 1;
    this.#kv.put("acl-rev", rev);
    return rev;
  }

  /** Sends one thing the app's index holds of this file, as it is now. */
  async #send(meta: Meta, what: Entry): Promise<void> {
    const store = this.#store(meta.app);
    const { className, name } = meta;
    const as = async <T>(now: () => T, send: (value: T) => Promise<unknown>) => {
      for (;;) {
        const sent = now();
        await send(sent);
        // Changed meanwhile: whichever call came last there, the index ends with this one's. Deleted for good: nothing is to say.
        if (now() === sent || !this.#meta()) return;
      }
    };
    switch (what) {
      case "web":
        return as(() => this.#kv.get("open-web") !== undefined, async (open) => store.setOpenWeb(className, name, open));
      case "links":
        return as(() => linkUntil(this.#kv.get<Record<string, Link>>("links") ?? {}, Date.now()), async (until) => store.setLinkUntil(className, name, until));
      case "room": {
        const blobs = await this.#blobs();
        const bytes = () => blobs.room().bytes;
        return as(() => (bytes() > BLOB_LIMITS.totalBytes ? bytes() : null), async (room) => store.setStorage(className, name, room));
      }
      case "work":
        // Only in Trash, where its app has ended: put back, the index has forgotten it (AppStore restore).
        return as(() => this.#meta()?.deleted, async (deleted) => {
          if (deleted === undefined) return;
          await store.setOthersWork(className, name, true);
          await store.setOthersWork(className, name, await this.#othersWork(meta));
        });
      case "owner":
        return this.#tellOwner();
      case "trash":
        // In its owner's Drive too.
        return as(() => this.#meta()?.deleted, async (deleted) => {
          if (deleted === undefined) return this.#finishRestore(meta);
          const mayHold = this.#kv.get("private") !== undefined;
          await store.trash(meta.app, className, name, meta.owner, this.#pendingIndex.read()?.title ?? null, deleted, mayHold);
          await this.#drive(meta).trash(meta.app, this.#id(meta));
          // Here, not as a fact of its own: a restore that comes late has all of this sent again.
          if (mayHold) await store.setOthersWork(className, name, await this.#othersWork(meta));
        });
      default:
        return as(() => this.#grants().grants[what.user] ?? null, async (role) => {
          await store.setGrant(className, name, what.user, role);
          // So the file is in their files on every device (ShellEntry GET /actors), opened or not.
          if (role !== null) await this.ctx.exports.Inbox.getByName(what.user).noteApp(meta.app);
        });
    }
  }

  /** The same, and then "unindexed" has it no more. False: it couldn't. */
  async #indexed(meta: Meta, what: Entry): Promise<boolean> {
    try {
      await this.#pendingIndex.send(what, () => this.#send(meta, what));
    } catch (e) {
      log("index-error", { app: meta.app, what: typeof what === "string" ? what : "role", message: e instanceof Error ? e.message : String(e) });
      return false;
    }
    return true;
  }

  /**
   * Every change of what the app's index holds of this file goes there through here. When the index can't be told, or a
   * restart comes first, the file sends it again by itself (alarm, constructor): nobody has to make the change again.
   * Called with nothing awaited since the change, so both are one write; a caller that has to wait records the pending entry first.
   * Deleted for good meanwhile, there is no change to tell of (#kv kept none), and the caller hears so.
   */
  async #index(meta: Meta, what: Entry): Promise<void> {
    if (!this.#meta()) throw new FileGone();
    this.#pendingIndex.add(what);
    if (await within(INDEX_SEND_MS, this.#indexed(meta, what)).catch(() => false)) return;
    await this.#wakeForIndex();
  }

  /**
   * The same for a file that goes to Trash or comes back, with its wake in the same write: nobody opens it again after a
   * restart in between, which is what has the rest sent (constructor). The wake holds nobody up, since nobody is in it.
   */
  async #trashUnindexed(title?: string | null): Promise<void> {
    const at = this.#pendingIndex.add("trash", title);
    this.#schedulesOnce?.forget();
    await this.ctx.storage.setAlarm(at);
  }

  /** Wakes the file by when "unindexed" is sent next (alarm). Without one it does nothing. */
  async #wakeForIndex(): Promise<void> {
    if (!this.#pendingIndex.read()) return;
    // Left in a file deleted for good: it would wake for this without end.
    if (!this.#meta()) return void this.#kv.delete("unindexed");
    const set = await this.ctx.storage.getAlarm();
    const next = this.#pendingIndex.read()?.at;
    if (next === undefined || (set !== null && set <= next)) return;
    this.#schedulesOnce?.forget();
    await this.ctx.storage.setAlarm(next);
  }

  /** Why nobody new, or no new role, can be written here now: the file is in Trash or gone, or it is full. */
  #cantGrant(user: string): Refused | undefined {
    if (!this.#isHere()) return { refused: { code: "no-actor", message: new FileGone().message, status: 404 } };
    const { grants } = this.#grants();
    if (user in grants || Object.keys(grants).length < LIMITS.membersPerLiveWorker) return undefined;
    return { refused: { code: "quota", message: `This file has reached its limit of ${LIMITS.membersPerLiveWorker} people.`, status: 507 } };
  }

  /**
   * Writes one person's role (null: none), and tells the app's index and the app. A role is given only by a function, which
   * looks at the file in the same turn as the write: what its caller saw before it waited for anything may be over (an
   * invite withdrawn, a link turned off, the person taken off). It may write along; refused, nothing is written.
   */
  async #setRole(meta: Meta, user: string, give: null | (() => Granted | Refused), how: { type?: AccessType } = {}): Promise<{ role: GrantRole | null } | Refused> {
    const given: { role: GrantRole | null; via?: string } | Refused = give === null ? { role: null } : (this.#cantGrant(user) ?? give());
    if ("refused" in given) return given;
    const { role, via } = given;
    const g = this.#grants();
    const was = g.grants[user];
    const grants = { ...g.grants };
    if (role === null) delete grants[user];
    else grants[user] = role;
    this.#setGrants({ owner: g.owner, grants });
    // In, by whichever way, or taken off: an invite they had waiting is over.
    const { [user]: invite, ...invites } = this.#kv.get<InviteRecords>("invites") ?? {};
    const spent = invite !== undefined;
    if (spent) this.#kv.put("invites", invites);
    // Out: being on it again later doesn't bring the ask back.
    if (role === null && this.#kv.get<HandOver>("hand-over")?.to === user) this.#dropHandOver(meta);
    // In the same write: a restart before the index has it leaves this to say so.
    this.#pendingIndex.add({ user });
    const vias = this.#vias();
    if (role === null) delete vias[user];
    else if (!was || via) vias[user] = { via: via ?? "direct" };
    this.#kv.put("grant-via", vias);
    if ((role !== null || was) && !this.#ever()[user]) this.#kv.put("ever", { ...this.#ever(), [user]: Date.now() });
    const rev = this.#bump();
    const type: AccessType = how.type ?? (role === null ? "revoked" : was ? "role" : "granted");
    const changed = role !== was || type === "revoked" || type === "left";
    // The runner's own steps first: nothing below that fails leaves a way in open.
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
    await this.#index(meta, { user });
    // No longer an editor: the connections they added for the file come off it now (#connectionsNow checks again
    // on every use).
    if (role !== "editor") await this.#sweepConnections(meta);
    if (spent) await this.#clearInvited(meta, user);
    if (changed) await this.#deliverAccess();
    return { role };
  }

  /** The invites waiting on their people (#membersCall), past INVITE_MS left out, and those of people who are on the file. */
  #invites(): Record<string, { role: GrantRole; at: number; expiresAt: number; handle?: string; name?: string }> {
    const now = Date.now();
    const all = this.#kv.get<InviteRecords>("invites") ?? {};
    const { grants } = this.#grants();
    return Object.fromEntries(Object.entries(all).filter(([who, i]) => i.expiresAt > now && !(who in grants)));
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

  /**
   * Whether `who`'s account is being deleted, or was (closing.ts): nothing new is written of them. Asked right before the
   * write: from the lock on it takes over an hour until what there is of them goes (LOCK_MS). Not by their standing, which
   * says "closed" of an account that accounts disabled too, and may be out of date.
   */
  async #closed(who: string): Promise<boolean> {
    const closing: { locked: number | null } | null = await this.ctx.exports.Directory.getByName("all").closingOf(who);
    return !!closing && closing.locked !== null;
  }

  /** Invites `who` as `role` (again: a new role, the same expiry), into their Home's Invited, with a notice the first time. */
  async #sendInvite(meta: Meta, who: string, role: GrantRole, removed: ReadonlySet<string>): Promise<Response | undefined> {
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
    if (await this.#closed(who)) return refusal(CANT_SHARE);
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
    if (!this.#isHere()) {
      // Deleted meanwhile, which ended the invites it knew.
      await inbox.removeInvite(meta.app, id);
      throw new FileGone();
    }
    // They answered it, came by a link, or it was withdrawn meanwhile: put back, it would let them in, or lower them, later.
    const on = who in this.#grants().grants;
    const off = removed.has(who);
    if (on || off || (had && !(who in this.#invites()))) {
      await this.#clearInvited(meta, who);
      if (off) return refusal(TAKEN_OFF);
      return fail("changed", on ? "They joined this file meanwhile, so nothing was changed." : "That invite was answered or withdrawn meanwhile, so nothing was changed.", 409);
    }
    this.#kv.put("invites", { ...this.#invites(), [who]: { role, at, expiresAt, ...(handle ? { handle } : {}), ...(profile?.name ? { name: profile.name } : {}) } });
    if (!had) await inbox.add({ app: meta.app, key: inviteNoticeKey(meta.app, id), title: `${ownerHandle ? `@${ownerHandle}` : "Someone"} invited you to ${fileName(title) ? `“${fileName(title)}”` : "a file"}`, body: "Accept or decline it in Alto Home.", path: "/", at: now } satisfies Notice);
    return undefined;
  }

  /**
   * Whether this file is here, and not in Trash. Asked right before a write of what Trash ends (its invites, the open
   * web), once whatever its caller waited for is in: written after, it would come back with the file.
   */
  #isHere(): boolean {
    const meta = this.#meta();
    return !!meta && meta.deleted === undefined;
  }

  /** Whether this file holds an open invite for `who`: one in their Home that still counts. */
  async platformInviteOpen(who: string): Promise<boolean> {
    await this.#notRestoring();
    return this.#isHere() && who in this.#invites();
  }

  /** Ends every invite of this file, and the ask to take it over, here and in each person's Home: the file was deleted. */
  async #endAllInvites(meta: Meta) {
    const all = this.#kv.get<InviteRecords>("invites") ?? {};
    this.#kv.delete("invites");
    this.#dropHandOver(meta);
    await Promise.all(Object.keys(all).map((who) => this.ctx.exports.Inbox.getByName(who).removeInvite(meta.app, this.#id(meta)).catch(() => {})));
  }

  /** Takes the invite out of `who`'s Home, unless the file has one for them: a newer one. */
  async #clearInvited(meta: Meta, who: string) {
    if (!(who in this.#invites())) await this.ctx.exports.Inbox.getByName(who).removeInvite(meta.app, this.#id(meta));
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
   * Until the role is written the invite stays: one that couldn't be accepted can be answered again.
   */
  async platformAnswerInvite(user: string, accept: boolean): Promise<{ ok: true } | { error: string; message: string; status: number }> {
    if (await this.#shut()) return { error: "restoring", message: new FileRestoring().message, status: 503 };
    const no = ({ code, message, status }: AdminRefusal) => ({ error: code, message, status });
    const meta = this.#meta();
    const invite = () => (this.#isHere() ? this.#invites()[user] : undefined);
    const role = () => this.#grants().grants[user];
    if (!meta || !invite()) {
      if (meta) await this.#endInvite(meta, user);
      // Accepted already, by another device say.
      if (!this.#isHere() || !role()) return no(NO_INVITE);
      return accept ? { ok: true } : no({ ...NO_INVITE, message: "You're on this file already, so there was no invite to decline." });
    }
    if (!accept) {
      await this.#endInvite(meta, user);
      return { ok: true };
    }
    const cant = this.#cantGrant(user);
    if (cant) return no(cant.refused);
    await this.#agree(user);
    const done = await this.#setRole(meta, user, () => {
      const now = invite();
      const on = role();
      if (!now) return on ? { role: on } : { refused: NO_INVITE };
      // As the owner's grant does (#membersCall): an editor role lifts a cap they had from before.
      const caps = this.#joinCaps();
      if (now.role === "editor") delete caps[user];
      else if (user in caps) caps[user] = now.role;
      this.#kv.put("join-cap", caps);
      return { role: now.role };
    });
    // In Trash or gone, its invites are too.
    if ("refused" in done) return no(this.#isHere() ? done.refused : NO_INVITE);
    // Their answer links them to the owner: the owner's next share to them is instant (#linked).
    this.#store(meta.app).acceptInvite(meta.owner, user);
    return { ok: true };
  }

  async #membersCall(request: Request, meta: Meta, call: Call, user: string, isOwner: boolean, removed: ReadonlySet<string>): Promise<Response> {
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
      await this.#setMember(meta, user, null, { left: true });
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
    if (role === null && !(who in g.grants)) this.#noteRemoved(who);
    if (role === null && who in invites && !(who in g.grants)) {
      await this.#endInvite(meta, who);
      return json(await view());
    }
    if (role !== null && !(who in g.grants) && (who in invites || !(await this.#linked(meta, who)))) {
      const refused = await this.#sendInvite(meta, who, role, removed);
      // pending: who was invited by this call (invited, the owner's view, lists every one).
      return refused ?? json({ ...(await view()), pending: who });
    }
    if (role !== null && !(who in g.grants) && (await this.#closed(who))) return refusal(CANT_SHARE);
    if (role === null && !(who in g.grants)) {
      // They left just before, say: a link doesn't bring them back all the same.
      if (who in this.#ever()) this.#kv.put("join-cap", { ...this.#joinCaps(), [who]: null });
      // Out already: their lists hear it again, for a removal from before the runner kept what the index hadn't heard.
      await this.#index(meta, { user: who });
      return json(await view());
    }
    // Still its owner's: the file doesn't change hands during this call (#ownerCalls).
    const done = await this.#setMember(meta, who, role, { before: () => (role !== null && removed.has(who) ? TAKEN_OFF : undefined) });
    if ("refused" in done) return refusal(done.refused);
    const { rotated } = done;
    // The link made in place of one this removal ended, with its key: the Share sheet's to show, never an app's.
    return json({ ...(await view()), ...(rotated && call.shell ? { rotated } : {}) });
  }

  /**
   * The share links that go with what `who` loses as they become `role`: the one they came by, and those there were as they
   * handed the file over (hand-over.ts), whose keys they saw, unless they keep what it gives. A link raises whoever opens it (#join), so an editor's
   * can't stay with someone lowered. Who `left` by themselves keeps the one they came by, and may come back by it.
   */
  #linksLost(who: string, role: GrantRole | null, left = false): Link[] {
    const was = this.#grants().grants[who];
    if (role !== null && !(role === "viewer" && was === "editor")) return [];
    const via = this.#vias()[who]?.via;
    const seen = this.#kv.get<Record<string, string[]>>("hand-links")?.[who];
    return Object.values(this.#kv.get<Record<string, Link>>("links") ?? {}).filter((l) => ((l.id === via && !left) || seen?.includes(l.id)) && l.revokedAt === undefined && (role === null || l.role === "editor"));
  }

  /**
   * Makes `who` a `role` of the file (null: off it), as its owner says or an admin of Alto (platformAdminSet), or as they
   * leave it themselves (`left`), and ends
   * the share links that go with what they lose (#linksLost): a live one is replaced, so there is still one of that role to
   * hand out. Only the new links' keys are waited for. Then everything is one write, with nothing awaited from `before` on,
   * which sees the file as it is written to: it may refuse, or write along. Answers a link that took an old one's place.
   */
  async #setMember(meta: Meta, who: string, role: GrantRole | null, { before, left = false }: { before?: () => AdminRefusal | undefined; left?: boolean } = {}): Promise<{ refused: AdminRefusal } | { rotated?: { id: string; key: string; role: GrantRole } }> {
    const on = () => who in this.#grants().grants;
    const wasOn = on();
    let lost: Link[];
    let made: { link: Link; key: string }[];
    const ids = (links: Link[]) => links.map((l) => l.id).join();
    do {
      lost = this.#linksLost(who, role, left);
      made = await Promise.all(lost.filter((l) => linkState(l, Date.now()) === "live").map((l) => makeLink(this.#linkSecret(), l.role, meta.owner, Date.now(), l)));
      // Another change came in while the keys were made: from the start.
    } while (ids(this.#linksLost(who, role, left)) !== ids(lost));
    // All one write with the role, in the turn it is given in (#setRole).
    const write = (): Refused | undefined => {
      // Off it meanwhile: a changed role would put them back.
      const refused = role !== null && wasOn && !on() ? NOT_ON_IT : before?.();
      if (refused) return { refused };
      const was = this.#grants().grants[who];
      if (lost.length) {
        this.#kv.put("links", { ...this.#kv.get<Record<string, Link>>("links"), ...Object.fromEntries([...lost.map((l) => ({ ...l, revokedAt: Date.now() })), ...made.map((m) => m.link)].map((l) => [l.id, l])) });
        this.#pendingIndex.add("links");
      }
      // What the owner takes away stays away (#joinCaps). Leaving on one's own changes nothing here.
      if (!left) {
        if (role === null) this.#noteRemoved(who);
        const caps = this.#joinCaps();
        if (role === "editor") delete caps[who];
        else if (role === null || was === "editor" || who in caps) caps[who] = role;
        this.#kv.put("join-cap", caps);
      }
      return undefined;
    };
    // Taking somebody off is never refused for how the file is (#cantGrant).
    const no = role === null ? write() : undefined;
    if (no) return no;
    const done = await this.#setRole(meta, who, role === null ? null : () => write() ?? { role }, left ? { type: "left" } : {});
    if ("refused" in done) return done;
    if (lost.length) await this.#index(meta, "links");
    const [one] = made;
    return one ? { rotated: { id: one.link.id, key: one.key, role: one.link.role } } : {};
  }

  // --- Handing it over to somebody on it (hand-over.ts)

  /** The owner's calls under way that change something of the file's own (#handle). */
  #ownerCalls = 0;
  /** Somebody is accepting it. */
  #accepting = false;

  /** The open ask: its owner's still, to somebody still on the file, which isn't in Trash. */
  #handOver(): HandOver | undefined {
    const h = this.#kv.get<HandOver>("hand-over");
    return h && this.#isHere() && h.from === this.#meta()!.owner && h.expiresAt > Date.now() && this.#grants().grants[h.to] ? h : undefined;
  }
  /** The ask ends here at once, and in their Home. */
  #dropHandOver(meta: Meta) {
    const h = this.#kv.get<HandOver>("hand-over");
    if (!h) return;
    this.#kv.delete("hand-over");
    this.ctx.waitUntil(this.ctx.exports.Inbox.getByName(h.to).dropHandOver(meta.app, this.#id(meta), h.id).catch(() => {}));
  }
  /** Why this file can't be handed over now, whoever asks. */
  #cantHandOver(): No | undefined {
    const meta = this.#meta();
    if (!meta || !this.#isHere() || meta.forking || isGuest(meta.owner)) return no("no-file", "That file isn't there, or is in Trash.", 404);
    if (!this.#running()) return STILL;
    return this.platformSignsIn() || this.#running()!.roles?.length ? no("holds-keys", HOLDS_KEYS) : undefined;
  }

  /** What Alto says of the file before its owner asks, or who is asked accepts. */
  async platformHandOverLook(user: string): Promise<HandOverLook | Declined | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    const meta = this.#meta();
    const h = this.#handOver();
    if (meta && this.#isHere() && this.#declined(user)) return { declined: true };
    if (!meta || !this.#isHere() || (meta.owner !== user && h?.to !== user)) return meta?.owner === user ? no("no-file", "That file is in Trash.", 404) : NO_ASK;
    const [bytes, path] = await Promise.all([this.#stored(), this.#addressPath(meta).catch(() => undefined)]);
    const cant = this.#cantHandOver();
    return {
      ...(h ? { ask: { id: h.id, to: h.to, at: h.at, expiresAt: h.expiresAt } } : {}),
      ...(cant ? { cant: cant.message } : {}),
      ...(path ? { path } : {}),
      bytes,
      people: 1 + Object.keys(this.#grants().grants).length,
      openWeb: this.#kv.get("open-web") !== undefined,
      invites: Object.keys(this.#invites()).length,
      connections: Object.values(this.#boundConnections()).filter((by) => by === meta.owner).length,
      agents: this.#agents().list().length,
    };
  }

  /** Whether `user`'s account is open, and not asked to be closed. */
  async #mayTakeOver(user: string): Promise<boolean> {
    const dir = this.ctx.exports.Directory.getByName("all");
    const [standing, closing]: [string | undefined, unknown] = await Promise.all([dir.standing(user, null), dir.closingOf(user)]);
    return standing === "member" && (closing === null || (closing as { done: number | null; locked: number | null }).done !== null && (closing as { locked: number | null }).locked === null);
  }

  /** The owner asks `to` to take it over. Asked again, the ask that is open is sent again. */
  async platformHandOverAsk(user: string, to: string): Promise<{ id: string; expiresAt: number } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    const refused = (): No | undefined => {
      if (this.#meta()?.owner !== user) return no("forbidden", "Only the file's owner can hand it over.", 403);
      const cant = this.#cantHandOver();
      if (cant) return cant;
      if (!this.#grants().grants[to]) return no("not-member", "Share the file with them first.");
      const open = this.#handOver();
      if (open && open.to !== to) return no("asked", "Somebody else is asked already. Take that back first.");
      return this.#declined(to) ? no("declined", "They declined it. You can ask them again a week after that.") : undefined;
    };
    const first = refused();
    if (first) return first;
    if (!(await this.ctx.exports.Inbox.getByName(user).sendHandOver())) return no("rate-limited", `At most ${HAND_OVER.asksPerHour} an hour.`, 429);
    if (!(await this.#mayTakeOver(to))) return no("cant-take", "They can't take it over.");
    const [named, handle]: [DriveFile | null, string | null] = await Promise.all([this.#named(this.#meta()!), this.ctx.exports.Directory.getByName("all").handleOf(user)]);
    const id = randomId(16);
    const again = refused();
    if (again) return again;
    const meta = this.#meta()!;
    const now = Date.now();
    const h: HandOver = this.#handOver() ?? { id, from: user, to, at: now, expiresAt: now + HAND_OVER.askMs };
    this.#kv.put("hand-over", h);
    const inbox = this.ctx.exports.Inbox.getByName(to);
    const put: boolean = await inbox.addHandOver({ ...h, app: meta.app, file: this.#id(meta), ...(handle ? { byHandle: handle } : {}), ...(named?.name ? { title: named.name } : {}) });
    // Taken back, or they left, while it was put there.
    if (this.#handOver()?.id !== h.id) {
      await inbox.dropHandOver(meta.app, this.#id(meta), h.id);
      return no("no-ask", "It was taken back.");
    }
    if (!put) {
      this.#kv.delete("hand-over");
      return no("too-many", "They have too many of these waiting already.");
    }
    log("hand-over-asked", { app: meta.app });
    return { id: h.id, expiresAt: h.expiresAt };
  }

  /** Whether `user`, still on the file, declined it less than HAND_OVER.declinedMs ago. */
  #declined(user: string): true | undefined {
    const at = this.#kv.get<Record<string, number>>("hand-declined")?.[user];
    return at !== undefined && Date.now() < at + HAND_OVER.declinedMs && this.#grants().grants[user] ? true : undefined;
  }

  /** Who declined would take it after all: they may be asked again, and the owner, who read that it stays theirs, decides. */
  async platformHandOverWilling(user: string): Promise<{ ok: true } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    const meta = this.#meta();
    if (!meta || !this.#isHere() || !this.#declined(user)) return NO_ASK;
    const { [user]: _, ...rest } = this.#kv.get<Record<string, number>>("hand-declined") ?? {};
    this.#kv.put("hand-declined", rest);
    await this.#sayHandOver(meta.owner, user, willingNotice);
    return { ok: true };
  }

  /** The owner takes the ask back, or who is asked says no. */
  async platformHandOverEnd(user: string, id: string, how: "back" | "decline"): Promise<{ ok: true } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    const meta = this.#meta();
    const h = this.#kv.get<HandOver>("hand-over");
    if (!meta || h?.id !== id || user !== (how === "back" ? h.from : h.to)) {
      if (how === "decline") return NO_ASK;
      return this.#kv.get("hand-last") === id ? no("handed", "They accepted it already.") : NOT_ASKED;
    }
    this.#dropHandOver(meta);
    if (how === "decline") {
      this.#kv.put("hand-declined", { ...this.#kv.get<Record<string, number>>("hand-declined"), [user]: Date.now() });
      await this.#sayHandOver(h.from, user, declinedNotice);
    }
    return { ok: true };
  }

  /** A notice for `whom` of what became of an ask, which names the `other` of the two. Best effort. */
  async #sayHandOver(whom: string, other: string, notice: typeof declinedNotice): Promise<void> {
    const meta = this.#meta();
    if (!meta) return;
    const [named, handle]: [DriveFile | null, string | null] = await Promise.all([this.#named(meta), this.ctx.exports.Directory.getByName("all").handleOf(other).catch(() => null)]);
    await this.ctx.exports.Inbox.getByName(whom).add(notice({ app: meta.app, file: this.#id(meta), title: named?.name, at: Date.now() }, { id: other, handle })).catch(() => {});
  }

  /**
   * Who is asked accepts: from the one write in here on, the file is `user`'s. `keepOpen`: they saw it is open to the web,
   * and said it stays so.
   */
  async platformHandOverAccept(user: string, id: string, keepOpen: boolean): Promise<{ ok: true } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    // Sent again after an answer that got lost.
    if (this.#kv.get("hand-last") === id && this.#meta()?.owner === user) return { ok: true };
    if (this.#accepting) return STILL;
    this.#accepting = true;
    try {
      const refused = (): No | undefined => {
        const h = this.#handOver();
        return h?.id === id && h.to === user ? this.#cantHandOver() : NO_ASK;
      };
      const first = refused();
      if (first) return first;
      const meta = this.#meta()!;
      if (!(await this.#mayTakeOver(user))) return no("cant-take", "Your account is being closed, so it can't take files over.");
      if (((await this.#store(meta.app).ownedCount(user)) as number) >= LIMITS.liveWorkersPerUser) return no("quota", full(), 507);
      const over = await this.#reserve(meta, user);
      if (over) return over;
      let taken = false;
      try {
        // Owning it is a yes to the app, and its people, knowing who they are, as sharing one is.
        await this.#agree(user);
        const named = await this.#named(meta);
        const until = Date.now() + HAND_OVER.settleMs;
        while (this.#ownerCalls > 0) {
          if (Date.now() > until) return STILL;
          await new Promise((r) => setTimeout(r, 25));
        }
        // Nothing awaits from here until it is written (#changeOwner).
        const again = refused();
        if (again) return again;
        this.#changeOwner(user, id, named, keepOpen);
        taken = true;
        // Everything open was let in under the owner before. These two's sockets close first, with the code that has their
        // pages ask for their role; then the app starts anew, which knew its owner as it started, and ends all others.
        await within(ROLE_CHANGE_MS, Promise.all([meta.owner, user].map((u) => this.#closeConnections(u)))).catch(() => {});
        this.#endFacet(FACET_RESTARTED);
      } finally {
        // What fails here the file does again by itself (#index).
        if (!taken) await this.#unreserve().catch(() => {});
      }
      const now = this.#meta()!;
      await Promise.all([this.#index(now, "owner"), this.#index(now, "web")]);
      this.ctx.waitUntil(Promise.all([meta.owner, user].map((u) => this.#index(now, { user: u }))).then(() => this.#deliverAccess()).catch((e) => log("hand-over-tell-error", { message: e instanceof Error ? e.message : String(e) })));
      return { ok: true };
    } finally {
      this.#accepting = false;
    }
  }

  /** `user`'s storage takes the file, before it is theirs. Kept first: cut off, #tellOwner gives it back. */
  async #reserve(meta: Meta, user: string): Promise<No | undefined> {
    const bytes = await this.#stored();
    this.#kv.put("hand-reserved", user);
    this.#pendingIndex.add("owner");
    await this.#wakeForIndex();
    await this.#store(meta.app).setComing(meta.className, meta.name, user);
    const use: StorageUse & { ok: boolean } = await this.ctx.exports.Workspace.getByName(user).storageSet(user, "files", fileKey(meta), bytes, true);
    if (use.ok) return undefined;
    await this.#unreserve();
    return no("quota", `This file needs ${amount(bytes)}. You have ${amount(Math.max(0, (use.limit ?? 0) - use.used))} left.`, 507);
  }

  /** Gives back a reservation nothing came of. */
  async #unreserve(): Promise<void> {
    const user = this.#kv.get<string>("hand-reserved");
    if (user === undefined) return;
    const meta = this.#meta()!;
    await this.ctx.exports.Workspace.getByName(user).storageSet(user, "files", fileKey(meta), 0);
    await this.#store(meta.app).setComing(meta.className, meta.name, null);
    this.#kv.delete("hand-reserved");
  }

  /** The one write: whose it is, and all that goes with it. Nothing here awaits; what is open is its caller's to end. */
  #changeOwner(user: string, id: string, named: DriveFile | null, keepOpen: boolean) {
    const kv = this.#kv;
    const meta = this.#meta()!;
    const from = meta.owner;
    const { [user]: was, ...grants } = this.#grants().grants;
    kv.put("meta", { ...meta, owner: user } satisfies Meta);
    kv.put("grants", { ...grants, [from]: "editor" });
    const { [user]: _v, ...vias } = this.#vias();
    kv.put("grant-via", { ...vias, [from]: { via: "direct" } });
    const { [user]: _u, [from]: _f, ...caps } = this.#joinCaps();
    kv.put("join-cap", caps);
    if (!this.#ever()[from]) kv.put("ever", { ...this.#ever(), [from]: Date.now() });
    const bound = this.#boundConnections();
    kv.put("connections", Object.fromEntries(Object.entries(bound).filter(([, by]) => by !== from)));
    // What the owner before knew of links: all there were (#linksLost).
    kv.put("hand-links", { ...kv.get<Record<string, string[]>>("hand-links"), [from]: liveLinks(kv.get<Record<string, Link>>("links") ?? {}, Date.now()).map((l) => l.id) });
    if (!keepOpen) for (const key of ["open-web", "hook"]) kv.delete(key);
    const handed: Handed = {
      id,
      from,
      to: user,
      at: Date.now(),
      ...(named ? { name: named.name, named: named.named === true } : {}),
      connections: Object.keys(bound).filter((c) => bound[c] === from),
      invited: Object.keys(kv.get<InviteRecords>("invites") ?? {}),
      agents: this.#agents().revokeAll(),
    };
    kv.put("handed", [...(kv.get<Handed[]>("handed") ?? []), handed]);
    kv.put("hand-last", id);
    // The flows of a sign-in the owner before began, and what was said of their storage.
    for (const [key] of [...kv.list({ prefix: "oauth-" })]) kv.delete(key);
    for (const key of ["invites", "hand-over", "hand-reserved", "hand-declined", "maker", "stored-full", "storage-warned", "refused:attachment", "refused:database", "schedules-held"]) kv.delete(key);
    const at = Date.now();
    this.#queueAccess({ type: "role", user: from, role: "editor", rev: this.#bump(), at });
    this.#queueAccess({ type: "role", user, ...(was ? { was } : {}), rev: this.#bump(), at });
    this.#pendingIndex.add([{ user: from }, { user }, "owner", "web"]);
    this.#refusedTold.clear();
    log("handed-over", { app: meta.app, class: meta.className, from, to: user });
  }

  /**
   * Tells everything else whose the file is now, after it changed hands, perhaps more than once since, and gives back a
   * reservation nothing came of. Each step may be done again.
   */
  async #tellOwner(): Promise<void> {
    const kv = this.#kv;
    const x = this.ctx.exports;
    if (!kv.get("handed")) {
      // Still being accepted: later.
      if (this.#accepting) throw new Error("Somebody is accepting this file.");
      return this.#unreserve();
    }
    for (let all: Handed[]; (all = kv.get<Handed[]>("handed") ?? []).length; ) {
      const meta = this.#meta()!;
      const key = fileKey(meta);
      const file = this.#id(meta);
      const to = meta.owner;
      const inbox = (user: string) => x.Inbox.getByName(user);
      const drive = (user: string) => x.Drive.getByName(user);
      const formers = [...new Set(all.flatMap((h) => [h.from, h.to]))].filter((user) => user !== to);
      await this.#store(meta.app).setOwner(meta.className, meta.name, to);
      // Its name is with whoever was told last that it is theirs.
      let placed: (DriveFile & { with: string }) | undefined;
      for (const user of [...all.map((h) => h.to).reverse(), all[0]!.from]) {
        const [d]: (DriveFile | null)[] = await drive(user).names([{ app: meta.app, id: file }]);
        if (d) {
          placed = { ...d, with: user };
          break;
        }
      }
      const kept = placed ?? [...all].reverse().find((h) => h.name !== undefined);
      if (placed?.with !== to) {
        // When it was made goes along: a restore goes no further back (restore.ts look).
        const made: number | null = placed ? await drive(placed.with).made(meta.app, file) : null;
        await drive(to).add(meta.app, file, kept?.name ?? "Untitled", ROOT, { named: kept?.named === true, ...(made === null ? {} : { made }) });
      }
      for (const user of formers) await drive(user).handOver(meta.app, file);
      // After what was on its way to them (#tellStored).
      const gone = this.#telling.then(() => Promise.all(formers.map((user) => x.Workspace.getByName(user).storageSet(user, "files", key, 0))));
      this.#telling = gone.catch(() => {});
      await gone;
      await this.#tellStored({ again: true });
      await Promise.all(all.flatMap((h) => h.connections.map((id) => this.#connectionsAccount(h.from).removeCustom(id, meta.app, file))));
      const bound = this.#boundConnections();
      for (const user of formers) {
        const { shared }: { shared: { id: string; by: string }[] } = await this.#connectionsAccount(user).summary();
        for (const s of shared.filter((s) => Object.hasOwn(bound, s.id))) {
          if (s.by !== to) await this.#connectionsAccount(to).noteShared(s);
          await this.#connectionsAccount(user).forgetShared(s.id);
        }
      }
      await Promise.all(all.flatMap((h) => [inbox(h.to).dropHandOver(meta.app, file, h.id), ...h.invited.map((user) => inbox(user).removeInvite(meta.app, file))]));
      const old = [storageNoticeKey(meta.app, file), refusedNoticeKey(meta.app, file, "attachment"), refusedNoticeKey(meta.app, file, "database")];
      await Promise.all(formers.flatMap((user) => old.map((k) => inbox(user).remove(k))));
      const last = all.at(-1)!;
      const handles: Record<string, string> = await x.Directory.getByName("all").handlesOf([to, last.from]);
      const who = (id: string) => ({ id, handle: handles[id] ?? null });
      const about = { app: meta.app, file, title: kept?.name, at: last.at };
      await inbox(to).add(yoursNotice(about, who(last.from)));
      await Promise.all(formers.map((user) => inbox(user).add(handedNotice(about, who(to)))));
      const others = [...new Set(all.flatMap((h) => h.agents))].filter((user) => user !== to && !formers.includes(user));
      await Promise.all(others.map((user) => inbox(user).add(agentsNotice(about, who(to)))));
      // It may have changed hands again meanwhile: from the start then.
      const left = (kv.get<Handed[]>("handed") ?? []).filter((h) => !all.some((a) => a.id === h.id));
      if (left.length) kv.put("handed", left);
      else kv.delete("handed");
    }
  }

  /** Everything else hears whose the file is, now: an account is being deleted that was taking it over (operator.ts). Throws while it can't. */
  async platformOwnerTold(): Promise<void> {
    await this.#notRestoring();
    if (this.#meta()) await this.#tellOwner();
  }

  /** What this file is now to an admin of Alto who would make `person` a `role` of it (admin-changes.ts). Not in Trash, and not a draft: its owner can't share it then either. */
  async platformAdminLook(input: AdminAsks): Promise<AdminLook> {
    if (await this.#shut()) return { refused: { code: "restoring", message: new FileRestoring().message, status: 503 } };
    const first = this.#adminLook(input);
    if ("refused" in first) return first;
    const meta = this.#meta()!;
    const [draft, address] = await Promise.all([this.#refuseDraft(meta, "sharing it"), this.#addressPath(meta)]);
    if (draft?.status === 409) return { refused: { code: "draft", message: "Its owner hasn't saved this file yet, so it can't be shared.", status: 409 } };
    // An admin never confirms a file they can't tell from another.
    if (draft || !address) return { refused: { code: "no-address", message: "Alto can't read this file's address right now, so nothing was changed. Try again in a few minutes.", status: 503 } };
    const now = this.#adminLook(input);
    return "refused" in now ? now : { ok: { ...now.ok, address } };
  }
  #adminLook({ app, className, person, role }: AdminAsks): AdminLook {
    const meta = this.#meta();
    if (!meta || !this.#isHere() || meta.app !== app || meta.className !== className) return { refused: { code: "no-file", message: "That file isn't there, or is in Trash, so nothing was changed.", status: 404 } };
    const lost = role === "signer" ? [] : this.#linksLost(person, role);
    return { ok: { owner: meta.owner, role: this.#grants().grants[person] ?? null, ...(lost.some((l) => linkState(l, Date.now()) === "live") ? { link: true as const } : {}) } };
  }

  /**
   * Gives `person` a role, or takes them off, as an admin confirmed it. At once, with no invite: the admin answers for it.
   * It is no yes of the owner's or the person's to the app knowing who they are (#agree). The change's id is in the same
   * write as the role: whoever asks later (platformAdminMade) knows that it was made, whatever came after.
   */
  platformAdminSet(input: { app: string; className: string } & AdminSet): Promise<{ ok: true } | { refused: AdminRefusal }> {
    return this.#sharing((removed) => this.#adminSet(input, removed));
  }
  async #adminSet(input: { app: string; className: string } & AdminSet, removed: ReadonlySet<string>): Promise<{ ok: true } | { refused: AdminRefusal }> {
    const first = await this.platformAdminLook(input);
    if ("refused" in first) return first;
    const { id, person, role, owner, was, link, until } = input;
    if (role === "signer") return { refused: CHANGED_SINCE };
    if (role !== null && (await this.#closed(person))) return { refused: CANT_SHARE };
    const r = await this.#setMember(this.#meta()!, person, role, { before: () => {
      const now = this.#adminLook(input);
      if ("refused" in now) return now.refused;
      if (role !== null && removed.has(person)) return TAKEN_OFF;
      if (Date.now() > until || now.ok.owner !== owner || now.ok.role !== was || now.ok.link !== link) return CHANGED_SINCE;
      try {
        applyGrant(this.#grants(), owner, person, role, LIMITS.membersPerLiveWorker);
      } catch (e) {
        if (e instanceof GrantError) return { code: e.code, message: e.message, status: e.status };
        throw e;
      }
      this.#kv.put("admin-made", withMade(this.#kv.get<AdminMade>("admin-made"), id, Date.now()));
      return undefined;
    } });
    return "refused" in r ? r : { ok: true };
  }

  /** Whether an admin's change was made here (admin-changes.ts); null for a file deleted for good, which took that with it. */
  async platformAdminMade(id: string): Promise<boolean | null> {
    await this.#notRestoring();
    return this.#meta() ? id in (this.#kv.get<AdminMade>("admin-made") ?? {}) : null;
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
      // Again as the Share sheet reads them, for a call that failed before the runner kept what the index hadn't heard
      // (#index). Links last 7 days, so this can go after Jan 2, 2027.
      await this.#index(meta, "links");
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
      // As they are now: one may have ended, or been made, while the body was on its way.
      const now = await this.#links();
      if (!now[id]) return fail("no-link", "No such link.", 404);
      await this.#keepLinks(meta, { ...now, [id]: { ...now[id], revokedAt: now[id].revokedAt ?? Date.now() } });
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
    // As they are now: one may have ended while the key was made.
    await this.#keepLinks(meta, { ...(await this.#links()), [made.link.id]: made.link });
    await this.#agree(user);
    return json({ id: made.link.id, key: made.key, role, expiresAt: made.link.expiresAt }, 201);
  }

  /**
   * POST { key }: what the link gives this person, for the shell to say before they join (ShareOpen): the role they would
   * have, the file's name, and its owner's handle and picture. The same link lets them in to see all of it. It joins no one
   * and notes nothing. A member the link gives no more hears that they are one. A key that opens nothing, whatever became
   * of its link or the file, is answered as for a file that never was (noLink). The owner is their handle, as in an invite
   * (#sendInvite), never a name they chose.
   */
  async #invitation(request: Request, meta: Meta | undefined, user: string): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST { key }.", 405);
    const body = (await jsonBody(request)) as { key?: unknown } | null;
    const link = await linkForKey(meta ? await this.#links() : {}, typeof body?.key === "string" ? body.key : "");
    const now = meta && rolesOf(this.#grants(), user)[0];
    const open = !!link && linkState(link, Date.now()) === "live";
    const cap = this.#joinCaps()[user];
    if (now && !(open && link.role === "editor" && now === "viewer" && cap === undefined)) return json({ member: true, role: now });
    if (!meta || !open) return noLink();
    if (cap === null) return fail("forbidden", REMOVED, 403);
    const [named, handle, profile]: [DriveFile | null, string | null, Profile | null] = await Promise.all([
      this.#named(meta),
      this.ctx.exports.Directory.getByName("all").handleOf(meta.owner).catch(() => null),
      this.ctx.exports.Inbox.getByName(meta.owner).profile().catch(() => null),
    ]);
    // Read again after the wait: it may have been turned off, or the file deleted.
    const still = (await this.#links())[link.id];
    if (!still || linkState(still, Date.now()) !== "live" || this.#meta()?.deleted !== undefined) return noLink();
    const name = cleanText(named?.name, NAME_SHOWN);
    const image = cleanImage(profile?.image);
    return json({ role: cap ?? link.role, ...(name ? { name } : {}), owner: { ...(handle ? { handle } : {}), ...(image ? { image } : {}) } });
  }

  async #join(request: Request, user: string, isMember: boolean): Promise<Response> {
    if (isMember && request.method !== "POST") return json({ joined: true });
    if (request.method !== "POST") return fail("method", "POST { key }.", 405);
    const body = (await jsonBody(request)) as { key?: unknown } | null;
    const given = typeof body?.key === "string" ? body.key : "";
    const link = await linkForKey(await this.#links(), given);
    const role = () => this.#grants().grants[user];
    // What the link gives them now: it may be turned off, or they taken off the file, while this waits.
    const gives = (): Granted | Refused => {
      const now = link && this.#kv.get<Record<string, Link>>("links")?.[link.id];
      if (!now || linkState(now, Date.now()) !== "live") return { refused: NO_LINK };
      const cap = this.#joinCaps()[user];
      if (cap === null) return { refused: { code: "forbidden", message: REMOVED, status: 403 } };
      return { role: cap ?? now.role, via: now.id };
    };
    // A member who opens a link of a higher role is raised to it, as leaving and joining again would; a link never
    // lowers anyone, and what the owner took away (#joinCaps) stays away.
    const raises = (to: Granted) => role() === "viewer" && to.role === "editor";
    const was = role();
    const first = gives();
    if (isMember && ("refused" in first || !raises(first))) return json({ joined: true, ...(was ? { role: was } : {}) });
    const cant = "refused" in first ? first : this.#cantGrant(user);
    if (cant) return refusal(cant.refused);
    const meta = this.#meta()!;
    if (!isMember) await this.#agree(user);
    const done = await this.#setRole(meta, user, () => {
      const to = gives();
      const on = role();
      // On it by another way meanwhile.
      return on && ("refused" in to || !raises(to)) ? { role: on } : to;
    });
    if ("refused" in done) return refusal(done.refused);
    log("joined", { app: meta.app, role: done.role, ...(was ? { raised: true } : {}) });
    return json({ joined: true, role: done.role });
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
   * URL's expiry) when given (workers/cloud/platform/streams.ts).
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

  /**
   * Closes the hibernatable WebSockets whose token has run out, and wakes the file when the next one's does ("sockets-until").
   * Statewire's aren't hibernatable, so a file that has only those is never woken for this.
   */
  async #closeExpired() {
    const meta = this.#deliverable();
    if (meta && isGuest(meta.owner)) return this.#guestDue();
    let next: unknown = null;
    try {
      if (meta) next = await this.#withFacet((facet) => facet.__altoCloseExpired());
    } catch (e) {
      // Not told which have run out: all of them close, with the facet, and dial again.
      log("socket-close-error", { app: meta!.app, message: e instanceof Error ? e.message : String(e) });
      this.#endFacet(FACET_RESTARTED);
    }
    if (typeof next !== "number") return void this.#kv.delete("sockets-until");
    this.#kv.put("sockets-until", next);
    await this.#wakeForSockets();
  }

  /** Wakes the file by "sockets-until" (alarm). Without one it does nothing. */
  async #wakeForSockets(): Promise<void> {
    const set = this.#kv.get("sockets-until") === undefined ? null : await this.ctx.storage.getAlarm();
    const next = this.#kv.get<number>("sockets-until");
    if (next === undefined || (set !== null && set <= next)) return;
    this.#schedulesOnce?.forget();
    await this.ctx.storage.setAlarm(next);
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
    while (kept.length > LIMITS.sessionEventQueue) kept.splice(Math.max(0, kept.findIndex((e) => e.kind === "turn")), 1);
    this.#kv.put("session-events", kept);
  }

  /** Queues what an agent session told the file, and gives the app all it can take. The same event again, while it waits, is one. */
  async #tell(event: SessionEvent) {
    // No file here (never made, or purged): nothing to tell, and nothing is written.
    if (!SESSION_ID.test(event.session) || !this.#meta()) return;
    const waiting = this.#sessionEvents();
    if (!waiting.some((e) => sameEvent(e, event))) this.#keepSessionEvents([...waiting, { ...event, since: Date.now() }]);
    await this.#orEnd(this.#deliverSessionEvents());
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
      if (e instanceof UpgradeFailed || (e instanceof CallUnrun && this.#leaving)) throw e;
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
          // The next object has it as it is: it waits in the queue, no try of it used and nothing put off.
          if (err instanceof UpgradeFailed || (err instanceof CallUnrun && this.#leaving)) throw err;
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
    this.#kv.put("access-queue", [...queue, e].slice(-LIMITS.accessQueue));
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

  // --- env.alto.blobs (workers/cloud/files/storage/blobs.ts): this LiveWorker's files, in R2 under a prefix of its own.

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
      admit: (bytes, admitted) => this.#tellStored({ ask: bytes, admitted }),
    });
    return this.#blobStore;
  }

  // --- More room for files


  /**
   * The shell's _storage { bytes }: Alto's prompt gave this file room for that many bytes of blobs, or App info took
   * it back (any amount up to 1 GB is the 1 GB every file has). Only its owner, never with a CLI's token, and never from
   * a frame (the shell's relay refuses it, packages/protocol/src/shell-calls.ts shellOnlyCall). More room needs a build that declares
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
    const previousBytes = blobs.room().bytes;
    if (bytes > previousBytes && !this.#running()?.storage) return fail("not-declared", "This app's build doesn't declare alto.storage.", 409);
    let room: BlobRoom;
    try {
      room = blobs.setRoom(bytes);
    } catch (e) {
      if (e instanceof BlobError) return json({ error: e.code, message: e.message, most: blobs.room().most }, 409);
      throw e;
    }
    if (room.bytes > previousBytes) this.#saved("attachment");
    await this.#index(meta, "room");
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
    try {
      const put = await this.#blobCall((b) => b.put(key, bytes, (options ?? {}) as { type?: unknown; append?: unknown }));
      this.#saved("attachment");
      return put;
    } finally {
      // Smaller than before, or it failed after it was counted.
      void this.#tellStored();
    }
  }
  platformBlobHead(key: unknown) {
    return this.#blobCall((b) => b.head(key));
  }
  async platformBlobPart(key: unknown, n: unknown): Promise<ArrayBuffer | null> {
    const part = await this.#blobCall((b) => b.part(key, n));
    return part ? (part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer) : null;
  }
  async platformBlobDelete(key: unknown) {
    const deleted = await this.#blobCall((b) => b.delete(key));
    if (deleted) this.#saved("attachment");
    void this.#tellStored();
    return deleted;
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
    if (isGuest(user)) return false;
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
    if (isGuest(user)) return false;
    await this.ctx.exports.Inbox.getByName(user).remove(key!);
    log("notify-remove", { app: meta.app });
    return true;
  }

  /** Who a notice's `user` is, the app's id for them: "" (nobody here) for one it isn't, none for none. */
  async #noticeFor(user: unknown): Promise<unknown> {
    return user === undefined || user === null ? user : ((await this.#userOf(user)) ?? "");
  }

  /** What `user` is here, and whether it is theirs alone: nobody else is in it, asked to it, or can open it by a link or its address (agents/assistant-files.ts). Null where they aren't in it. */
  async platformAssistantLook(user: string): Promise<{ role: Role; alone: boolean } | null> {
    await this.#notRestoring();
    const role = this.#meta() && this.#roleNow(user);
    if (!role) return null;
    const alone = role === "owner" && !Object.keys(this.#grants().grants).length && !Object.keys(this.#invites()).length && !liveLinks(await this.#links(), Date.now()).length && this.#kv.get("open-web") === undefined;
    return { role, alone };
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
      const answer = toRunner(() => appRunner(this.ctx.exports, meta.app, target), request, { whole: true });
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
   *   (workers/cloud/integrations/connections/account.ts). A provider's ("github") is the caller's own, under what they allowed this app.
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
   * env.alto.host.call(name, payload): the cloud offers one, "mint", to the Mint app only (workers/cloud/apps/publishing/mint.ts). It acts for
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
   * Host-owned sign-in (oauth/sign-in.ts): POST { op, client, input? } from the app's own origin with its DBAT token,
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
    if (r.ok) this.#kv.put("signed-in", true);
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
   * first secret (ai-keys.ts firstSecret); undefined while none is set.
   */
  async platformSealKey(): Promise<string | undefined> {
    this.#budget.charge();
    const meta = this.#meta()!;
    const secret = firstSecret(this.env);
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
    await this.#openWebGrant();
    // As it is now: closed, or in Trash, while the index was told, a new key would open it again (#openWebGrant).
    if (!this.#kv.get("open-web")) throw new Error(NOT_OPEN);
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
    if (isGuest(meta.owner)) return undefined;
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
      // A deploy's reset or a dropped connection: the sender retries a 503 (workers/cloud/runtime/runner/runner-reset.ts).
      const cut = isRestart(e);
      log(cut ? "webhook-cut" : "webhook-error", { app: meta.app, message: e instanceof Error ? e.message.slice(0, cut ? 200 : undefined) : String(e) });
      res = cut ? resetAnswer(request.method, e instanceof CallUnrun) : fail("backend-error", "The LiveWorker's webhook handler failed.", 500);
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
    await this.#index(meta, "web");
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
   * App frames never reach it: the shell's relay refuses it, as it does Delete (packages/protocol/src/shell-calls.ts, shellOnlyCall).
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
      if (!this.#isHere()) throw new FileGone();
      if (!this.#kv.get("open-web")) this.#kv.put("open-web", { at: Date.now() });
    } else {
      this.#kv.delete("open-web");
      this.#kv.delete("hook");
      // Its open-web and signed-URL event streams end with it.
      for (const cut of [...(this.#streams.get("web") ?? [])]) cut();
    }
    await this.#index(meta, "web");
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

  // --- Agents: OAuth grants on this file (workers/cloud/files/sharing/agent-grants.ts)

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
   * (the shell's relay refuses it, packages/protocol/src/shell-calls.ts shellOnlyCall).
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
    const missing = ids.filter((u) => !isGuest(u) && !known[u] && (looked[u] ?? 0) < now - LIMITS.profileLookupMs).slice(0, 20);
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
    if (until === null && n % LIMITS.schedulesTold === 0 && !isGuest(meta.owner)) {
      until = await this.ctx.exports.Workspace.getByName(meta.owner).schedulesRan(LIMITS.schedulesTold).catch(() => null);
    }
    if (until === null || this.#kv.get<number>("schedules-held") !== undefined) return;
    this.#kv.put("schedules-held", until);
    log("schedules-held", { app: meta.app, class: meta.className, ran: n });
  }

  /**
   * Facets can't set alarms, so schedules run from the supervisor's. The rules (at least once, retries) are
   * workers/cloud/runtime/schedules/schedules.ts, the same on every host. A LiveWorker in Trash runs nothing: its schedules wait there
   * without a wake until it is restored (#trashCall) or purged.
   */
  async alarm() {
    // The restore's end sets the wake its schedules need.
    if (await this.#shut()) {
      this.#schedules.forget();
      return void (await this.ctx.storage.setAlarm(Date.now() + 60_000));
    }
    // What the app's index hasn't got yet: in Trash too, since what is put back is listed as it was.
    const meta = this.#meta();
    if (meta) await this.#pendingIndex.retry((entries) =>
      within(INDEX_SEND_MS, Promise.all(entries.map((what) => this.#indexed(meta, what)))).catch(() => {}),
    );
    if (Date.now() >= (this.#kv.get<number>("sockets-until") ?? Infinity)) await this.#closeExpired();
    await this.#woken();
    // Whatever wake that left, or none.
    await this.#wakeForIndex();
    await this.#wakeForSockets();
  }

  /** What else the file woke for. */
  async #woken(): Promise<void> {
    // A fork that was never finished (#forkCall): deleted after a day, nothing else runs for it.
    const forking = this.#meta()?.forking;
    if (forking) {
      if (Date.now() - forking.started >= FORK_ABANDONED_MS) await this.platformForkAbandon(forking.from);
      else await this.ctx.storage.setAlarm(forking.started + FORK_ABANDONED_MS);
      this.#schedulesOnce?.forget();
      return;
    }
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
    await loggedAlarm("AppRunner", async () => {
      // "waiting" needs nothing here: the file is in Trash, and its restore arms the wake (#finishRestore), or has no build.
      const end = await this.#schedules.run(
        this.#running() && live()
          ? async (id, data, info) => {
              await this.#scheduleRuns();
              // A guest's pays for its time as a call does, and has no longer: this wake is also what ends what isn't paid.
              const guest = isGuest(this.#meta()?.owner ?? "");
              if (guest && !(await this.#guestPays(Date.now() + GUEST_CALL_MS))) return new NotReached(new Error("Nothing is left of this draft's day."));
              let ended = this.#ended;
              let done = false;
              const run = async (facet: FacetStub): Promise<unknown> => {
                // As it is asked: on the way here the facet may have been ended for a new one.
                ended = this.#ended;
                try {
                  return await facet.__altoScheduled(id, data, info);
                } finally {
                  done = true;
                }
              };
              try {
                await this.#orEnd(this.#asked(run, guest ? GUEST_CALL_MS : undefined));
              } catch (e) {
                // It would run on, and keep the draft awake: so would a start or an onUpgrade, which may have written, too.
                if (e instanceof Unreached) {
                  if (guest && e.app === "runs") {
                    this.#endFacet(FACET_RESTARTED);
                    await this.#guestUnsaid();
                  }
                  return new NotReached(e.why);
                }
                if (guest && !done && this.#ended === ended) this.#endFacet(FACET_RESTARTED);
                throw e;
              }
            }
          : undefined,
        // Moved to Trash while the batch runs: the handler that cut off and what is left wait for the restore.
        live,
      );
      if (end instanceof NotReached) await this.#notStarted(end.why);
    });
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
