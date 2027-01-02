// AppRunner: the Durable Object that runs one LiveWorker (a file of an app): its version gate, facet, sharing,
// no-sign-in paths, connections, agents, blobs and storage. Moved out of worker.ts as it was.
import { cut } from "../../../../packages/protocol/src/cut";
import { GUEST_READ_MOST, GUEST_READING_ROWS, GUEST_CPU_SLACK_MS, GUEST_LOST_SLACK_MS, guestBudget, guestMessagesMs, guestExit, guestFacet, guestRows, guestRequest, guestTaken, guestUnheard, guestUnsaidCpu, type GuestAccount, type GuestEnded } from "../../files/guests/account";
import { pendingIndex, type Entry } from "../../files/drive/pending-index";
import { appRunner, appStore, hookQueue, keptDid, publicDid, storageDid, type StorageDid } from "../../identity/did/did-alias";
import { named } from "../../agents/sessions/agentbase";
import { SESSION_ID } from "../../agents/sessions/protocol";
import { randomId } from "../../b64";
import { firstSecret } from "../../ai-keys";
import { DurableObject, type DurableObjectState, type FacetStub } from "cloudflare:workers";
import { releaseLess, releaseOf, type Deployed, storedDeployed } from "../../apps/deployment/deploy";
import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { KEYS_RECHECK_MS } from "../../../../packages/app-bundle/src/swbn/identity";
import { DBAT_TOKEN_S } from "../../identity/auth/dbat-record";
import { fileName } from "../../../../packages/protocol/src/shown-name";
import { instanceName } from "../../routing";
import { declares } from "../../../../packages/app-bundle/src/swbn/manifest";
import { GrantError, liveWorkerId, parseLiveWorkerId, applyGrant, byPerson, grantsFrom, isGrantRole, rolesOf, trashExpired, type GrantRole, type Grants, type Role } from "../../../../packages/protocol/src/live-workers";
import { AgentGrants, PREFIX as AGENT_PREFIX, isRefusal, type AgentGrant, type AgentView, type Refusal as AgentRefusal } from "../../files/sharing/agent-grants";
import { capRole, clientHeader, sha256B64, type ClientKind, type Via as OAuthVia } from "../../identity/oauth/oauth";
import { LIMITS_ACL, addedByName, linkForKey, linkKey, linkState, linkUntil, liveLinks, makeLink, type AccessEvent, type AccessType, type Link, type Via } from "../../files/sharing/acl";
import { loggedAlarm } from "../../alarm-error";
import { CLOUD_BACKEND, COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, FACET_ATTACHER, GUEST_FULL, backendModules, configVersion, isUnattached, noMethod } from "../../runtime";
import { NotReached, SCHEDULE_LIMITS, Schedules } from "../schedules/schedules";
import { GUEST, GUEST_COST, GUEST_NO_MS, GUEST_SLICE_MS, askAgainAt, isGuest, nextDay } from "../../files/guests/guest-id";
import { refusedNoticeKey, storageNoticeKey } from "../../files/storage/storage-warning";
import { LOGIN_HEADER, WORK_MS } from "../facet/platform";
import { overlap } from "../overlap";
import { hookDigest } from "../hook-queue";
import { HOOK_KEY } from "../../names";
import { DAY_OVER, DRAFT_PAGES_FULL } from "../../../../packages/protocol/src/guest-calls";
import { HAND_OVER, HOLDS_KEYS, NO_ASK, NOT_ASKED, NOT_LEFT, OFF, STILL, acceptedNotice, agentsNotice, declinedNotice, handOverOn, handedNotice, leftNotice, no, stoppedNotice, tookBackNotice, willingNotice, yoursNotice, type Declined, type HandOver, type HandOverLook, type Handed, type Left, type No } from "../../files/sharing/hand-over";
import { appNoticeKey, noticeRecipient, noticeText } from "../../push";
import { CHANGED_SINCE, withMade, type AdminLook, type AdminMade, type AdminRefusal, type AdminRole, type AdminSet } from "../../identity/accounts/admin-changes";
import { FACET_BUDGET, FacetBudget } from "./facet-budget";
import { LOAD_MS, isUnread, loadAsked, loadFailed, loadId, loadPendingOrFailed, loadWorked, startFailed, unread } from "./loads";
import { fetchFile } from "./runner-caller-links";
import { CallUnrun, FACET_RESTARTED, FACET_UPGRADED, isOldObject, isRestart, resetAnswer } from "./runner-reset";
import { type cappedStream, leaving, readRequestCapped } from "../../platform/bodies";
import { MAX_AI_REQUEST } from "../../../../packages/protocol/src/ai-call";
import { OWNER_FULL, amount, fileKey, type StorageUse } from "../../files/storage/person-storage";
import { BLOB_LIMITS, Blobs, deleteAllUnder, r2Objects, type BlobInfo } from "../../files/storage/blobs";
import { mintCall, mintReads } from "../../apps/publishing/mint";
import { MintError } from "../../apps/publishing/mint-core";
import { CUSTOM_REFUSALS, MAX_CUSTOM_PER_FILE, textAnswer, type ConnectionInfo, type ConnectionResult, type RefusalCode } from "../../integrations/connections/connections";
import { providerOf } from "../../integrations/connections/providers";
import { ROOT, type DriveFile } from "../../files/drive/tree";
import { addressPath } from "../../../../packages/protocol/src/address";
import { appSealKey, signInKey } from "../../apps/deployment/seal-key";
import { keptSignIns, type SignInRow } from "../../identity/oauth/kept-sign-ins";
import type { Flow } from "../../identity/oauth/sign-in";
import { RunnerOAuth } from "./runner-oauth";
import { SIG_PARAM, canonicalPath, signPath, signedUrlLifetime } from "../../identity/auth/signed-url";
import { drop, endable, isLongLived } from "../../platform/streams";
import { cleanImage, cleanName } from "../../identity/auth/token";
import { draftFail, fail, json } from "../../answers";
import { BUILD_CHANGED, screenRefusal } from "../../../../packages/protocol/src/screen-calls";
import { shellOnlyCall } from "../../../../packages/protocol/src/shell-calls";
import { cleanText } from "../../../../packages/protocol/src/shown-name";
import { FileGone, Unreached, type AppFailed } from "./runner-errors";
import { RunnerStorage } from "./runner-storage";
import { RunnerBlobs } from "./runner-blobs";
import { RunnerExport } from "./runner-export";
import { COPIER, COPIER_CLASS, copyDatabase, namesPrivate, type CopierStub, type CopySink } from "../../apps/store/fork-copy";
import { RESTORING, isShut, readRecord, readShut, startedAt, writeRecord } from "../../identity/recovery/restore";
import type { KeysRefusal } from "../../apps/store/app-builds";
import type { AppPerson } from "../../identity/accounts/people";
import { LIMITS, shellOrigins, type Env } from "../../platform/config";
import { getPublic, readFeeds, trustedFeeds } from "../../apps/store/bundles";
import {
  CALLER_TICKET_MS,
  SHOWN_ONLY,
  agentRefused,
  bodyBytes,
  bodyStream,
  fetchWithBody,
  fromRefused,
  isAgentCall,
  isMcpPath,
  jsonBody,
  readsOnly,
  signedOut,
  storageFull,
  withRole,
  withoutPlatformHeaders,
  type Call,
  type CallerTicket,
} from "../requests";
import { didFetcher } from "../../identity/did/documents";
import { inviteNoticeKey, type Invite, type Notice, type Profile } from "../../files/sharing/inbox";
import { cleanHandle } from "../../../../packages/protocol/src/handles";
import { log } from "../../platform/log";
import { OWN_ASSISTANT } from "../../../../packages/app-bundle/src/app-roles";
import { overFiles } from "../../platform/quota";
import { urlKey } from "../../identity/keys";
import { RunnerUpgrades } from "./runner-upgrades";
import { RunnerEvents } from "./runner-events";
import { RunnerNoSignIn } from "./runner-no-sign-in";
import { forkFile, type ForkSource } from "./runner-fork";
import { copyForkBlobs } from "./runner-fork-blobs";

/** How long a file being deleted waits for its sign-ins to end at their providers. */
const SIGN_OUT_MS = 15_000;

/** What env.alto.webhookUrl() and signUrl() throw for a file its owner hasn't opened to the web (AppRunner #openWebGrant). */
const NOT_OPEN =
  "not-allowed: the file's owner hasn't allowed connections from the open web to it. The app asks with alto.requestOpenWeb() on its page.";

/** The shortest wait before a build's keys are asked about again while a stream or a long-lived socket is open (AppRunner #watchKeys, #closeExpired), or for a wake (alarm). */
const KEYS_RETRY_MS = 60_000;
/** How long a file's sockets stay while its build's keys can't be asked about, a look every KEYS_RETRY_MS (AppRunner #closeExpired). */
const KEYS_UNASKED_MS = 5 * KEYS_RETRY_MS;
/** How long after its start, or a WebSocket's, an app is looked at (AppRunner #lookLater). */
const LOOK_LATER_MS = 5_000;
/** A page's WebSocket is over by then: its token's life, the minute that is taken past its end (facet/environment.ts SKEW_MS), and one for clocks that differ. */
const PAGE_SOCKET_MS = DBAT_TOKEN_S * 1000 + 2 * 60_000;
/** How long schedules wait before a build that may not run is asked about again, and at most before one that doesn't start is tried again (alarm). */
const SCHEDULES_REFUSED_MS = 3600_000;
/** How often a running facet's secrets are compared with the app's newest (AppStore.secretsRev). */
const SECRETS_RECHECK_MS = 60_000;
/** The longest wait between two tries at secrets that didn't open, while their revision stays the same (the wait doubles
 * from SECRETS_RECHECK_MS). */
const SECRETS_RETRY_MAX_MS = 60 * 60_000;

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

/** The person's access changed between a call's check and the moment the app would have got it (AppRunner #handle). */
class AccessChanged extends Error {}
/** The facet that got a screen's call runs another build than the screen: it came while the call waited. */
class BuildChanged extends Error {}

/** Where the supervisor keeps the file's sign-ins (#signIns), by name. */
const SIGN_IN = "sign-in:";
/** The supervisor's rows a restore keeps as they are (platformRewind): whose the file is, who may open it and how, what they connected to it, which of an admin's changes were made to that, and what agent sessions told it that waits. */
const KEPT_ROWS = ["meta", "grants", "grant-via", "join-cap", "ever", "unindexed", "link-secret", "links", "invites", "open-web", "hook", "connections", "agreed", "old-people", "profiles", "acl-rev", "ids", "hand-over", "hand-reserved", "handed", "hand-last", "hand-declined", "hand-links", "hand-none", "hand-left", "session-events", "turn-ended-queue", "session-ended-queue", "admin-made", "private"];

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

/** The facet answered __altoUpgrade with nothing attached (runtime.ts FACET_UNATTACHED): #withFacet attaches it and calls again. */
class FacetUnattached extends Error {}

/** How often a file's object may start anew because its facet doesn't stay attached (AppRunner #startAnew). */
const RESET_EVERY_MS = 60_000;
/** How long an object that starts anew waits for its answers to go out. */
const LEAVE_MS = 100;
/** The webhook deliveries a file remembers that its app took: one whose answer was lost comes again within seconds (hook-queue.ts). */
const HOOKS_TAKEN = 200;
/** How long an update of the app waits for the webhook deliveries its old build has. GitHub gives one up after 10 s. */
const DELIVERIES_MS = 5_000;

/** How often in a row the app didn't start for its schedules, and when it is tried for them again: the supervisor's "not-started". */
type NotStarted = { tries: number; until: number };
/** The try from which AppStore says so as an error (schedulesWait): the app hasn't started for about an hour. */
const NOT_STARTED_SAID = 10;

/** The build that last ran a LiveWorker's facet (its onUpgrade done): the supervisor's "ran". */
export type Ran = { bundleHash: string; version: string; build?: number };

/** What a call notes for its end (#handle): it counts among the owner's (#ownerCalls). */
type Hold = { owner?: true };

/** How long the two whose roles change may keep the app from starting anew as a file changes hands. */
const ROLE_CHANGE_MS = 2_000;

const INVITE_MS = 30 * 86400_000;

/**
 * A file's side of its invites (AppRunner #invites): by person, with the handle its owner typed for them (`typed`), if
 * they typed one. Who the person is, the file never looks up: the owner sees what they typed until it is accepted.
 */
type InviteRecord = { role: GrantRole; at: number; expiresAt: number; typed?: string };

/** What a file's grant store answers an agent's token request (AppRunner platformAgentRedeem, platformAgentRefresh). */
type AgentTokens = { user: string; role: Role; via: OAuthVia; resource: string; refresh: string };

/** A call as #answer passes it on: its app mapped to the DID the file's data is kept under (did-alias.ts). */
export type KeptCall = Call & { app: StorageDid };

export interface Meta {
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
   * A fork still being copied from that file (forkFile): not a file yet. Nothing reaches it but the copy, no list
   * names it, and one left unfinished a day is deleted (alarm). `blobs`: how far the blobs' copy is, `part` parts into `of`.
   */
  forking?: { from: FileName; started: number; blobs?: { after?: { at: number; key: string }; part?: number; of?: { at: number; key: string } } };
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
const unclaimed = async (store: ReturnType<typeof appStore>, hash: string) => ({
  ...((await store.get(hash)) ? { error: "quota", message: full(), status: 507 } : { error: "bundle-unknown", message: "Upload this bundle to the cloud first.", status: 409 }),
  hash,
});

/** How deleting a file went: how many sign-ins in it no provider said it ended, and why the file is still here, if it is. */
export interface Purged {
  notEnded: number;
  stays?: string;
}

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
const today = () => Math.floor(Date.now() / 86_400_000);
/** What a draft's facet answers as it is attached: what it counted (nth, rows changed, messages, rows billed, `busy` (GuestFacet), since when an event runs that isn't in it), and what the one before left, whoever ended it (`overran`: the rows it was billed as it ended itself). */
type GuestAttached = { counts: [number, number, number, number, number?, number?]; overran?: number; ended?: { busy?: unknown; since?: unknown; nth?: unknown; rows?: unknown; writes?: unknown; heard?: unknown } };
/** What a facet answers as it is attached: the revision of the secrets it started with, and of a guest's draft what it counted. */
type Attached = { secrets?: number; draft?: GuestAttached };
/** A guest's use of their draft is written down this often at most. */
const GUEST_SEEN_MS = 10 * 60_000;

function canUseConnections(role: Role | null | undefined): boolean {
  return role === "owner" || role === "editor";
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
  readonly #upgrades = new RunnerUpgrades({
    kv: () => this.#kv,
    meta: () => this.#meta(),
    running: () => this.#running(),
    store: (app) => this.#store(app),
    endWait: () => this.#endWait(),
    trustedFeeds: (running, strict) => trustedFeeds(this.ctx.exports, running, strict),
    readFeeds: (feeds) => readFeeds(this.env, this.ctx.exports, feeds),
    getPublic: (src, max, timeoutMs) => getPublic(this.env, src, max, timeoutMs),
    didFetcher: () => didFetcher(this.ctx.exports),
  });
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
  /** The webhook deliveries the running facet has. Their sender may not send one again (GitHub doesn't by itself). */
  readonly #deliveries = new Set<Promise<unknown>>();
  /** Until when an update waits for them, and the build it is to. */
  #deliveriesUntil?: { bundleHash: string; at: number };
  /** Calls into the facet now running (#withFacet). */
  #busy = 0;
  readonly #pendingIndex = pendingIndex(() => this.#kv);
  readonly #fileExport = new RunnerExport({
    facets: () => this.ctx.facets,
    loader: () => this.env.LOADER,
    kv: () => this.#kv,
    running: () => this.#running(),
    meta: () => this.#meta(),
    blobs: () => this.#blobs(),
    named: (meta) => this.#named(meta),
    asCopier: (read, open) => this.#asCopier(read, open),
    id: (meta) => this.#id(meta),
    publicDid: (app) => publicDid(this.ctx.exports, app),
    idsOf: (users) => this.#idsOf(users),
  });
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
    this.#fileExport.dropSpool(this.#kv.get<string>("exporting"));
    this.#dropCopies();
    void this.#shut();
    if (this.#kv.get("hook") !== undefined) this.#tellHook();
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
    const users = [g.owner, ...Object.keys(g.grants), ...Object.keys(this.#ever())];
    const ids = await this.#idsOf(users);
    const target = id.trim();
    return users.find((u) => ids[u] === target);
  }

  /** Which of `users` said yes to this app knowing who they are (people.ts); kept here once they have. */
  async #agreed(users: string[]): Promise<Set<string>> {
    const kept = () => this.#kv.get<string[]>("agreed") ?? [];
    const known = new Set([...(this.#kv.get<string[]>("old-people") ?? []), ...kept()]);
    const ask = users.filter((u) => !known.has(u));
    if (!ask.length) return known;
    return this.#naming(ask, (async () => {
      // A store that doesn't answer said no yes.
      const got: Record<string, AppPerson> = await this.#store(this.#meta()!.app).peopleOf(ask).catch(() => ({}));
      const now = ask.filter((u) => got[u]?.agreed);
      if (now.length) this.#kv.put("agreed", [...new Set([...kept(), ...now])]);
      for (const u of now) known.add(u);
      return known;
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
        const next = Math.min(own, maker ? maker.at + BLANK_KNOWN_MS : Infinity, this.#pendingIndex.read()?.at ?? Infinity, this.#kv.get<number>("sockets-until") ?? Infinity, this.#handOver()?.due ?? Infinity);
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
    this.#schedulesOnce?.forget();
    if (this.#meta()?.deleted !== undefined) return; // Restore arms the schedules.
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
  /** A row that has something of each person, by their account (byPerson). */
  #ofPeople<T>(key: string): Record<string, T> {
    return byPerson(this.#kv.get<Record<string, T>>(key));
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
    const hook = request.headers.get(HOOK_KEY);
    if (hook !== null) return (await shut) ? restoring() : this.#noSignIn.webhook(request, hook);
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
    const res = await this.#handle(request, call, hold).finally(() => hold.owner && this.#ownerCalls--).catch((thrown) => {
      const e: unknown = thrown instanceof Unreached ? thrown.why : thrown;
      if (e instanceof BuildRefused) return fail(e.refusal.error, e.refusal.message, e.refusal.status);
      if (e instanceof FileGone) return fail("no-actor", e.message, 404);
      if (e instanceof FileRestoring) return fail("restoring", e.message, 503);
      // A deploy reset this object or hasn't reached one it calls, Cloudflare dropped its connection, or its facet was
      // replaced for a new build, mid-request: the edge tries a read again (workers/cloud/runtime/runner/runner-reset.ts). Not an error of the code's.
      if (isRestart(e) || isOldObject(e)) {
        log("runner-cut", { app: call.app, message: (e as Error).message.slice(0, 200) });
        return resetAnswer(request.method, thrown instanceof Unreached || e instanceof CallUnrun);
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
    if (call.open) return this.#noSignIn.openWebRequest(request, call);
    if (call.signed) return this.#noSignIn.signedRequest(request, call);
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
      if (target.call === "_members" && request.method === "DELETE" && !call.shown) {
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
        return this.#blobApi.storageCall(request, meta, call, isOwner);
      case "_agents":
        return this.#agentsCall(request, call, user, isOwner);
      case "_upgrade":
        return this.#upgrades.upgradeCall(request, meta, isOwner);
      case "_fork":
        return forkFile(this.#forkSource(), request, meta, call, isOwner);
      case "_export":
        return this.#fileExport.download(request, meta, isOwner);
      case "_blank":
        if (request.method !== "GET") return fail("method", "GET.", 405);
        return json({ blank: await this.#blank(meta).catch(() => false) });
    }

    // Any request (a CLI's too) that finds the LiveWorker behind its feed moves it first.
    await this.#upgrades.followFeeds(call.app);
    const refused = await this.#upgrades.gate(call, isOwner);
    if (refused) return refused;
    const running = this.#running()!;
    const otherBuild = call.screen && screenRefusal(running, call.client.hash ?? "", call.screen);
    if (otherBuild) return fail(otherBuild.error, otherBuild.message, otherBuild.status);
    if (!running.backend?.classes.includes(meta.className)) {
      return fail("no-class", `This app's backend has no class ${meta.className}.`, 404);
    }
    // The file's MCP server (alto.mcp): /mcp is the platform's. The runtime hands it to the
    // class's onMcp(request), and only for a build that declares it; GET /agent says where it is.
    // Every spelling of that first segment, and what is under it, is the platform's too: only /mcp itself, in a
    // build that declares it, goes on; nothing reaches fetch() there.
    if (target.call === undefined && (isMcpPath(target.path) || target.path === "/agent")) {
      const mcp = running.mcp === true;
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
    await this.#events.deliver();
    const me = await this.#idOf(user);
    const via = agent ? agent.via : call.session || call.beside ? "mcp" : call.from ? "file" : call.via;
    if (request.method !== "GET" && request.method !== "HEAD") await this.#fileStorage.measure();
    if (target.call === "_oauth") return this.#oauth.call(request, meta, call, isOwner);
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
        const result = await this.#asked((facet) => {
          stillAllowed();
          if (call.screen && !this.#facetBuild?.endsWith(`:${call.client.hash}`)) throw new BuildChanged();
          return this.#guestTimed(() => facet.__altoRpc(body.method as string, Array.isArray(body.args) ? body.args : [], { user: me, roles, ...(via ? { via } : {}), ...(ticket ? { ticket } : {}) }), isGuest(user) ? JSON.stringify(body.args ?? null).length : 0);
        }).finally(() => ticket && this.#callerTickets.delete(ticket));
        // A method the class doesn't have: the caller's miss, not the app's error (runtime.ts FACET_NO_METHOD).
        const refused = noMethod(result);
        if (refused !== undefined) return fail("no-method", refused, 404);
        this.#noteChange();
        return json({ result: result === undefined ? null : result });
      } catch (thrown) {
        const e = thrown instanceof Unreached ? thrown.why : thrown;
        if (e instanceof AccessChanged) return access.refused();
        if (e instanceof BuildChanged) return fail(BUILD_CHANGED.error, BUILD_CHANGED.message, BUILD_CHANGED.status);
        if (e instanceof UpgradeFailed || e instanceof BuildRefused || isRestart(e)) throw thrown;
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
    // An agent's grant: its WebSockets are tagged with it, so revoking it closes them (__altoCloseGrant). An app may read
    // this header and take its caller for an agent, so a person's own CLI never has one.
    if (agent) headers.set("x-alto-grant", agent.id);
    else headers.delete("x-alto-grant");
    // A CLI's sign-in, on its WebSocket dials alone: the facet tags the socket with it, so signing out closes it
    // (__altoCloseLogin), and takes the header off before the app gets the request.
    const login = agent || !call.login ? undefined : await this.#loginTag(call.login);
    if (login && request.headers.get("upgrade") !== null) headers.set(LOGIN_HEADER, login);
    else headers.delete(LOGIN_HEADER);
    // The app's own call from its page (Call.direct): AppEntry let it in only from the origin its token was handed to,
    // so env.alto.origins admits that page for this request, as it does the shell's.
    const page = call.direct ? request.headers.get("origin") : null;
    if (page) headers.set("x-alto-origin", page);
    else headers.delete("x-alto-origin");
    // When the token this came with runs out. Statewire's attach and any WebSocket stay open past the request and end then,
    // and their page or program comes back with a new token: Statewire's by itself (@alto-os/sdk/statewire), a WebSocket by
    // the runtime. A page's or a command line's other event streams (an answer being written) go on until the app ends them,
    // or the command line signs out; an agent's end with its token (#track, below).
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
    // An agent's git push (asAgent) streams in up to the limit the build declares for git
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
    // A draft takes a few pages at once: one more waits until one goes.
    const guestFull = () => isGuest(user) && (this.#guestAccount()?.facet?.sockets ?? 0) + this.#open.size >= GUEST.pages;
    if (request.headers.get("upgrade") !== null && guestFull() && !(await this.#guestDisplace())) return draftFail("guest-pages", DRAFT_PAGES_FULL, 429);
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
    // WebSockets it opened end with its token by a wake (#closeExpired).
    if (isGuest(user)) {
      if (isLongLived(res) && res.status !== 101 && guestFull() && !(await this.#guestDisplace())) {
        drop(res);
        return draftFail("guest-pages", DRAFT_PAGES_FULL, 429);
      }
      if (isLongLived(res) && !(await this.#guestPays(Date.now() + GUEST_SLICE_MS))) {
        drop(res);
        return draftFail("try-again", "Alto was interrupted. Try again.", 503);
      }
    } else if (res.status === 101) this.#lookLater();
    // An agent's event stream ends when its token does. All it has open ends when the grant is revoked (#agentGone) or
    // the person's access changes (#closeConnections), and a CLI's when it signs out (platformLoginEnded).
    if (isGuest(user) && isLongLived(res)) this.#guestUsed(meta, false);
    const out = this.#track(agent ? [user, `grant:${agent.id}`] : login ? [user, `login:${login}`] : [user], res, access, agent && call.agent ? call.agent.exp * 1000 : undefined);
    return call.login && isLongLived(out) ? this.#loginOpened(out, user, call.login, res.status === 101 ? exp : undefined) : out;
  }

  /**
   * A CLI opened an event stream or a WebSocket (`until`: when that one's token runs out, epoch seconds): its person's
   * DbatStore notes the file under the sign-in, and has it end what is open when the CLI signs out (platformLoginEnded).
   * One that signed out while this was answered gets nothing. It is open by now, so no sign-out comes in between.
   */
  async #loginOpened(out: Response, user: string, login: string, until: number | undefined): Promise<Response> {
    const meta = this.#meta();
    let signedIn = true;
    try {
      if (meta) signedIn = await this.ctx.exports.DbatStore.getByName(user).loginOpened(login, instanceName(meta.app, meta), until);
    } catch (e) {
      // The store on the build before this, or not answering: what is open stays, as it did before there was a note.
      log("login-note-error", { message: e instanceof Error ? e.message : String(e) });
    }
    if (signedIn) return out;
    await this.platformLoginEnded(login, until !== undefined);
    return signedOut();
  }

  /**
   * What a CLI's device login is called in this file (its streams' list, LOGIN_HEADER, its sockets' tag). The app can read
   * its sockets' tags, so it is another in each file: no two apps learn from it that somebody is the same.
   */
  async #loginTag(login: string): Promise<string> {
    return (await sha256B64(`${login} ${this.ctx.id}`)).slice(0, 16);
  }

  /**
   * A CLI signed out (DbatStore endLogin): its event streams here end, and with `sockets` its WebSockets (4403). Without,
   * the app isn't asked, as that would start one that sleeps. Throws when the app couldn't be asked, so it is told again.
   */
  async platformLoginEnded(login: string, sockets: boolean): Promise<void> {
    const tag = await this.#loginTag(login);
    for (const cut of [...(this.#streams.get(`login:${tag}`) ?? [])]) cut();
    if (sockets && this.#deliverable()) await this.#withFacet((facet) => facet.__altoCloseLogin(tag));
  }

  #streamIn(request: Request, limit: number): Promise<ReturnType<typeof cappedStream> | null | "over"> {
    return bodyStream(request, limit, () => this.#asked((facet) => facet.__altoSize()));
  }

  #fetchIn(url: URL, method: string, headers: Headers, body: BodyInit | ReturnType<typeof cappedStream> | null, before?: () => void): Promise<Response | "over"> {
    return fetchWithBody(body, (init) => this.#asked((facet) => {
      before?.();
      return this.#guestTimed(() => facet.fetch(new Request(url, { method, headers, body: init, redirect: "manual" })), body instanceof Uint8Array ? body.byteLength : 0);
    }));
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
      const title = typeof body?.title === "string" && body.title.trim() ? cut(body.title.trim(), 200) : null;
      // Again on a file in Trash: sent again, for one from before the runner kept what the index hadn't heard (#index).
      const deleted = meta.deleted ?? Date.now();
      if (meta.deleted === undefined) this.#kv.put("meta", { ...meta, deleted });
      const wake = this.#trashUnindexed(title);
      // Trash closes it to the web, as closing does: restored, it is closed, its webhook URL and signed URLs gone.
      this.#kv.delete("open-web");
      this.#endHook();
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
      this.#guestSpend(GUEST_COST.request, GUEST_COST.requestMs);
      paid = await this.#guestPays(Date.now() + GUEST_CALL_MS);
      const now = others();
      if (now) return now;
    }
    const account = this.#guestAccount();
    if (account?.day !== today()) return draftFail("try-again", "Alto was interrupted. Try again.", 503);
    if (account.state !== "open") call.cap = "viewer";
    if (account.state === "closed") {
      const { over, least } = guestBudget(account);
      const until = over ? nextDay() : Math.min((account.no ?? Date.now()) + GUEST_NO_MS, nextDay());
      return draftFail("guest-day", DAY_OVER, 429, { until: askAgainAt(until), needs: Math.ceil(least) });
    }
    // What isn't a page's command has no beginning to be refused at: an agent's call, or one of a method.
    if (account.state === "open" && account.left < guestBudget(account).need && (call.target.call === "_rpc" || (call.target.path === "/mcp" && call.target.call === undefined))) {
      return draftFail("guest-fast", GUEST_FAST, 429);
    }
    // It computed far more than it holds, and was given no more since (#guestOver): its page waits, and asks again.
    if (account.state === "open" && account.left < -GUEST_COST.hold) return draftFail("guest-fast", GUEST_FAST, 429);
    return paid ? undefined : draftFail("try-again", "Alto was interrupted. Try again.", 503);
  }

  /** Today's account of the draft, or an earlier day's: kept each time it is given more, and as the draft goes to rest. */
  #guestAccountNow?: GuestAccount;
  #guestAccount(): GuestAccount | undefined {
    return (this.#guestAccountNow ??= this.#kv.get<GuestAccount>("guest-account"));
  }
  /** Keeps it, and has the facet hear what it may write now (__altoMay). */
  #guestKeep(a: GuestAccount) {
    this.#guestAccountNow = a;
    this.#kv.put("guest-account", a);
    if (a.facet) void this.#withFacet((facet) => facet.__altoMay(...guestRows(a))).catch(() => {});
  }
  /** The draft costs `cost`. Before what it was given runs out it asks for more; with none to have, it is only read, and then closed. `ms`: the computing that is in it. */
  #guestSpend(cost: number, ms = 0) {
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "")) return;
    if (ms) a.cpu = (a.cpu ?? 0) + ms;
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
   * with what it has: then it writes nothing, says so (GUEST_FAST), and asks again soon. `extra`: on top of that.
   */
  #guestAsk(extra = 0): Promise<void> {
    return (this.#guestAsking ??= (async () => {
      const meta = this.#meta()!;
      const was = this.#guestAccount();
      const day = today();
      // A new day begins with nothing spent; what is awake, and until when it is paid for, goes on.
      const fresh = (of: GuestAccount | undefined): GuestAccount => (of?.day === day ? of : { day, state: "open", spent: 0, left: 0, asked: 0, items: of?.items ?? 0, full: of?.full, paid: of?.paid, facet: of?.facet,
        ...(of?.facet && of.build !== undefined && { build: of.build, builds: 1 }) });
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
  /** The calls into the draft's app that run, and how many ever began. */
  #guestCalls = overlap(Date.now);
  #guestBegun = 0;
  /**
   * `run`, a call into the app, in a guest's draft: the time from the call to the answer counts, each moment once however
   * many run (GUEST_COST.cpu). One that ran alone has what a request's price holds already. The clock sees waiting, not
   * computing: that has a price by the `bytes` that go in.
   */
  async #guestTimed<T>(run: () => Promise<T>, bytes = 0): Promise<T> {
    if (!isGuest(this.#meta()?.owner ?? "")) return run();
    const others = this.#guestCalls.begin();
    const nth = ++this.#guestBegun;
    try {
      return await run();
    } finally {
      const alone = !others && nth === this.#guestBegun;
      const ms = Math.max(0, this.#guestCalls.end() - (alone ? GUEST_COST.requestMs : 0)) + (bytes / 1024) * GUEST_COST.writesKbMs;
      if (ms > 0) {
        this.#guestSpend(ms * GUEST_COST.cpu, ms);
        this.#guestOver();
      }
    }
  }
  /**
   * What a draft computed is known only afterwards. One that used far more than it holds, and was given no more meanwhile,
   * is ended: its page is told to wait (GUEST_FAST), and is let in once there is more (#guestRefused).
   */
  #guestOver() {
    const a = this.#guestAccount();
    if (a?.state === "open" && a.left < -GUEST_COST.hold && isGuest(this.#meta()?.owner ?? "")) this.#endFacet(FACET_RESTARTED);
  }
  /**
   * A draft has all its pages connected, and one more comes: the newest wins. A page that is gone gives its place, else the
   * one that was last used the longest ago (the facet's __altoDisplace). Only a socket gives its place: its page is told, and doesn't come back by itself; a
   * stream's would. False: no socket could be taken, and the one that comes waits.
   */
  async #guestDisplace(): Promise<boolean> {
    const a = this.#guestAccount();
    if (a?.facet?.sockets) {
      const nth = a.facet.nth;
      const went: unknown = await this.#asked((facet) => facet.__altoDisplace(), GUEST_ANSWER_MS).catch(() => false);
      if (went === true) {
        // As the facet will say too (platformGuestOpen): the place is free for the call that waits.
        const now = this.#guestAccount();
        if (now?.facet?.nth === nth && now.facet.sockets > 0) now.facet.sockets--;
        return true;
      }
    }
    return false;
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
        // One that doesn't answer may have computed all the time since it last did.
        const held = Math.max(0, last.left, deaf ? guestUnsaidCpu(last.facet) : 0);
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
    log("guest-rest", { app: meta.app, object: this.ctx.id.toString(), dollars: a.spent / 1e6, rows: a.rows ?? 0, ms: Math.round(a.real ?? 0), paid: Math.round(a.cpu ?? 0) });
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
   * which is nothing, or it ended itself in the middle of a command that needed more than the draft held. The
   * new one says so (`overran`), unless its isolate went too: then a call that failed with it does, or that it had only just
   * started. Else, were a page still connected to it, or did a call fail as it went, it wasn't idle. Where its isolate is
   * still there and says that no socket event ran in it, it was taken from outside, and what it had counted is known
   * (guestTaken). Where not, what it wrote last isn't known (#guestUnsaid).
   */
  async #guestAttached({ counts, overran, ended }: GuestAttached): Promise<void> {
    const [nth, writes, heard, billed, busy, since] = counts;
    // Just made, it has no account yet, and its first rows are the making's (GUEST_COST.make).
    let a = (this.#guestAccountNow ??= this.#guestAccount() ?? { day: 0, state: "open", spent: 0, left: 0, asked: 0, items: writes });
    const was = a.facet;
    if (was?.nth !== nth) {
      // What the one before left in the app's isolate, and how it ended: looked at while it is still the one counted.
      const num = (v: unknown) => (typeof v === "number" ? v : undefined);
      const left: GuestEnded | undefined = typeof ended?.busy === "number" ? { busy: ended.busy, since: num(ended.since), nth: num(ended.nth), rows: num(ended.rows), writes: num(ended.writes), heard: num(ended.heard) } : undefined;
      const exit = guestExit(a, was, overran, this.env.VERSION?.id);
      // It ended in the middle of something: what it computed last, it never said. A deploy's is nobody's.
      const unsaid = exit && exit.kind !== "restarted" ? guestUnsaidCpu(was, left) : 0;
      // Ended with no socket event running, and its isolate says what it had counted: it was taken from under its page,
      // which is not the visitor's doing. Its last word is counted as any other, and it is no loss.
      const taken = exit?.kind === "unreported" && guestTaken(was, left);
      if (taken) this.#guestWrote(was!.nth, left!.writes, left!.heard, left!.rows, left!.busy);
      // As it is now: that may have closed it.
      a = this.#guestAccount() ?? a;
      a.facet = guestFacet(nth, this.env.VERSION?.id);
      if (!a.day) Object.assign(a.facet, { writes, heard, billed, busy });
      // Time nobody paid for counts from now. One started without a page's call has as long as a call's.
      let woken: Promise<void> | undefined;
      if ((a.paid ?? 0) <= Date.now()) {
        a.paid = Date.now();
        this.#kv.put("sockets-until", a.paid + GUEST_CALL_MS);
        // Waited for below: while it hung, the alarm would give back what isn't counted yet.
        woken = this.#wakeForSockets();
        woken.catch(() => {});
      }
      this.#guestWrote(nth, writes, heard, billed, busy, since);
      if (exit?.kind === "large") await this.#guestLarge(exit.rows, unsaid);
      else if (exit?.kind === "restarted") log("guest-restarted", { app: this.#meta()?.app, deploy: exit.deploy });
      else if (taken) {
        // No loss, so it isn't in what raises that alert: it has its own, once a day for each draft.
        const now = this.#guestAccount()!;
        now.taken = (now.taken ?? 0) + 1;
        log("guest-taken", { app: this.#meta()?.app, taken: now.taken });
        if (now.taken === GUEST_COST.losses + 1) log("guest-taken-error", { message: `A draft of somebody without an account had its inner object taken from under its page more than ${GUEST_COST.losses} times a day: something of ours or of Cloudflare's ends it` });
      } else if (exit?.kind === "unreported") await this.#guestUnsaid(unsaid);
      await woken;
    } else this.#guestWrote(nth, writes, heard, billed, busy, since);
    this.#kv.put("guest-account", this.#guestAccount()!);
  }
  /** The draft's account, if its code was loaded today and `build` is another than it was loaded under: one more Dynamic Worker. */
  #guestOtherBuild(build: string): GuestAccount | undefined {
    const a = isGuest(this.#meta()?.owner ?? "") ? this.#guestAccount() : undefined;
    return a?.day === today() && a.build !== undefined && a.build !== build ? a : undefined;
  }
  /** Asks for what another build costs, if the draft holds too little to pay it and go on. */
  async #guestAsksToLoad(build: string): Promise<void> {
    const short = () => {
      const a = this.#guestOtherBuild(build);
      return a?.state === "open" && a.left - GUEST_COST.start < guestBudget(a).hold;
    };
    if (!short()) return;
    // One it asked before this was for less.
    await this.#guestAsking;
    if (short()) await this.#guestAsk(GUEST_COST.start);
  }
  /**
   * Whether the draft's code may be loaded under `build` now. Another than it had is paid here, before it is loaded: one
   * that is ended while it starts is billed, too, and says nothing. One that is only read, or had GUEST_COST.starts
   * of them today, is closed. Nothing awaits between this and the load.
   */
  #guestLoads(build: string): boolean {
    const now = isGuest(this.#meta()?.owner ?? "") ? this.#guestAccount() : undefined;
    if (now?.day !== today()) return true;
    if (now.state === "closed") return false;
    const a = this.#guestOtherBuild(build);
    if (!a) {
      // The day's first is in what the draft asked for that day (#guestAsk).
      if (now.build === undefined) this.#kv.put("guest-account", Object.assign(now, { build, builds: 1 }));
      return true;
    }
    const builds = (a.builds ?? 1) + 1;
    if (a.state === "reading" || builds > GUEST_COST.starts) {
      const back = a.state === "open" ? Math.max(0, a.left) : 0;
      this.#endFacet(FACET_RESTARTED);
      this.#guestKeep({ ...this.#guestAccount()!, state: "closed", ...(builds > GUEST_COST.starts && { builds }), paid: undefined, left: a.left - back, no: Date.now() });
      if (back) this.ctx.waitUntil(this.ctx.exports.GuestCount.getByName("all").back(this.#id(this.#meta()!), back, a.day).catch(() => {}));
      return false;
    }
    // The count didn't answer: the call is made again.
    if (a.left < GUEST_COST.start) return false;
    // `asked`, too: it says nothing of how fast the draft uses what it is given.
    Object.assign(a, { build, builds, asked: a.asked + GUEST_COST.start });
    this.#guestSpend(GUEST_COST.start);
    return true;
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
   * What the draft held may all have been used, so none of it is given back: it counts as spent, for the day and for the
   * draft. More than GUEST_COST.losses a day, and we hear of it. It holds no more for it.
   * `computed`: what it may have computed and not said, if that is more.
   */
  async #guestUnsaid(computed = 0): Promise<void> {
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "")) return;
    // Only read, it holds nothing to write with, but a few rows it may (guestRows).
    if (a.state !== "open") return this.#guestSpend(Math.max(GUEST_READ_MOST * GUEST_COST.row, computed));
    const held = Math.max(0, a.left, computed);
    const lost = (a.lost ?? 0) + 1;
    // `asked`, too: it isn't what the draft uses, so it asks for no more because of it.
    this.#guestAccountNow = { ...a, spent: a.spent + held, left: a.left - held, asked: a.asked + held, lost };
    log("guest-lost", { app: this.#meta()?.app, lost, dollars: held / 1e6 });
    // Once a day for each draft; its name makes it a case of nomOS's, one for all.
    if (lost === GUEST_COST.losses + 1) log("guest-lost-error", { message: `Drafts of people without an account lose their inner object more than ${GUEST_COST.losses} times a day with a page connected and no word why: somebody means to, or something of ours ends it` });
    await this.#guestAsking;
    await this.#guestAsk();
  }
  /**
   * A command needed more than the draft held, and nothing of it is kept: what it was billed counts as spent (`rows`; not
   * known, all the draft held), and the draft holds far more for the page's next try. `computed`: what it had computed and
   * not said; with the rows not known, what it may have, if that is more than it held.
   */
  async #guestLarge(rows?: number, computed = 0): Promise<void> {
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "")) return;
    if (a.state !== "open") return this.#guestSpend(rows === undefined ? Math.max(GUEST_READ_MOST * GUEST_COST.row, computed) : rows * GUEST_COST.row + computed);
    const cost = rows === undefined ? Math.max(0, a.left, computed) : rows * GUEST_COST.row + computed;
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

  /**
   * The facet `nth` reports cumulative counts of rows changed, messages heard and rows billed by Cloudflare.
   * `busy` is GuestFacet's; the runner adds the per-message estimate separately with `guestMessagesMs`.
   * Reports can arrive by several routes. Late reports and reports from earlier facets add nothing.
   * Returns whether `nth` is the facet being counted.
   */
  #guestWrote(nth: unknown, writes = 0, heard = 0, billed = 0, busy?: number, running?: number): boolean {
    const meta = this.#meta();
    const a = this.#guestAccount();
    if (!meta || !isGuest(meta.owner) || !a?.facet || nth !== a.facet.nth) return false;
    const f = a.facet;
    const since = (now: number, was: number) => Math.max(0, now - was);
    const rows = since(writes, f.writes);
    const more = since(billed, f.billed);
    const messages = since(heard, f.heard);
    const ran = since(busy ?? 0, f.busy ?? 0);
    // Before the rows below are counted among its things.
    const ms = ran + guestMessagesMs(a, messages) + more * GUEST_COST.rowMs;
    const computed = ms * GUEST_COST.cpu;
    const cost = more * GUEST_COST.row + messages * GUEST_COST.message;
    f.writes += rows;
    f.heard += messages;
    f.billed += more;
    if (ran) f.busy = (f.busy ?? 0) + ran;
    // An event that still runs isn't in what it said: it has said all only up to when that began.
    if (busy !== undefined) f.said = Math.min(Date.now(), running ?? Infinity);
    // One row is no change: a page that comes back says so once a day (@alto-os/sdk's statewire-serve.ts). A command writes two.
    if (rows > 1) this.#guestUsed(meta, true);
    // Each thing on a board was a row it wrote once.
    a.items += rows;
    a.rows = (a.rows ?? 0) + more;
    // And the row that keeps this.
    if (cost || computed) this.#guestSpend(cost + computed + GUEST_COST.row, ms);
    if (computed) this.#guestOver();
    return true;
  }
  /**
   * Cloudflare's word of what the draft's app computed (Tail), some seconds or minutes after: `ms` more. The prices are
   * higher than what was measured, so mostly nothing comes of it. Where one was too low, the difference is paid now, once,
   * so the limit holds for what nobody measured, too; we hear of it, and again each time it is five times as much. A draft
   * at rest (#guestDue) asks for nothing: what comes then counts as it is open again that day.
   * `full`: it logged that the draft is full, which is worth one note, not an error for each try.
   */
  platformGuestSeen(ms: unknown, full: unknown): void {
    const a = this.#guestAccount();
    if (!a || !isGuest(this.#meta()?.owner ?? "")) return;
    if (full === true && !a.full) {
      a.full = true;
      log("guest-full", { app: this.#meta()?.app });
    }
    if (typeof ms === "number" && ms > 0) a.real = (a.real ?? 0) + ms;
    const short = (a.real ?? 0) - (a.cpu ?? 0);
    if (!a.facet || short <= (a.lost || a.more ? GUEST_LOST_SLACK_MS : GUEST_CPU_SLACK_MS)) return this.#kv.put("guest-account", a);
    a.over = (a.over ?? 0) + short;
    if (a.over > 5 * (a.dear ?? 0)) {
      a.dear = a.over;
      log("guest-price-error", { message: "A draft of somebody without an account computed more than it paid for: a price of GUEST_COST is too low. The rest is paid now", app: this.#meta()?.app, ms: Math.round(a.real ?? 0), paid: Math.round(a.cpu ?? 0) });
    }
    this.#guestSpend(short * GUEST_COST.cpu, short);
    this.#guestOver();
  }
  /** Counts what requests wrote, which no message tells of: after each, since a facet that ends takes its count with it. How many rows the facet changed. */
  async #guestCounted(ms?: number): Promise<number> {
    const was = this.#guestAccount()?.facet;
    const gone = was?.gone && was.nth;
    const counts: GuestAttached["counts"] = await this.#asked((facet) => facet.__altoBilled(), ms);
    // Asked after it was taken for gone, it answers: it is still there, whatever the app's error said.
    const a = this.#guestAccount();
    if (gone && a?.facet?.nth === gone) {
      delete a.facet.gone;
      this.#kv.put("guest-account", a);
    }
    this.#guestWrote(...counts);
    return counts[1];
  }
  /** Asks what the guest's other drafts leave this one: one of them went, or a write here was refused. */
  async platformGuestRoom(): Promise<void> {
    if (isGuest(this.#meta()?.owner ?? "")) await this.#tellStored({ again: true });
  }

  /** When its guest last opened it, when it was last changed, if it was used at all, and whether a page has it open now, not forgotten; null when it is gone or isn't a guest's. Starts nothing: with no facet running, nothing is open. */
  async platformGuestUse(): Promise<{ opened: number; open: boolean; changed?: number } | null> {
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta || meta.purging || !isGuest(meta.owner)) return null;
    const changed = this.#kv.get<number>("guest-anew");
    const forgotten = Date.now() - (changed ?? 0) > GUEST.tabMs;
    const a = this.#guestAccount();
    const open = !forgotten && (this.#open.size > 0 || (!!a?.facet?.sockets && (a.paid ?? 0) > Date.now()));
    return { opened: this.#kv.get<number>("guest-opened") ?? 0, open, changed };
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
        const { [from]: _, ...ids } = this.#ofPeople<string>("ids");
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
    await (size === undefined ? this.#tellStored({ again: true }) : this.#fileStorage.sized(size));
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
    if (user in this.#ofPeople("invites")) {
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
      const { [user]: was, ...rest } = this.#ofPeople<unknown>(key);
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
    const left = this.#kv.get<Left>("hand-left");
    if (left?.passed.includes(user)) this.#kv.put("hand-left", { ...left, passed: left.passed.filter((u) => u !== user) } satisfies Left);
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
    return byPerson({ ...Object.fromEntries((this.#kv.get<string[]>("old-people") ?? []).map((u) => [u, u])), ...this.#kv.get<Record<string, string>>("ids") });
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

  /** The app's constructor runs before onUpgrade and may not understand the file's old data. */
  async #revokeSignIns(app: string) {
    let unread = 0;
    try {
      const rows = await this.#asCopier((copier) => copier.legacySignIns());
      if (rows.length) await this.#signIns.adopt(rows, await this.#sealKey());
    } catch {
      // Still end the sign-ins the supervisor already holds.
      log("sign-out-error", { app, message: "Could not read legacy sign-ins." });
      unread = 1;
    }
    const { ended, failed } = await this.#signIns.signOutAll();
    return { ended, failed: failed + unread };
  }

  /** Ends the sign-ins the file holds (env.alto.oauth) at their providers, as it is deleted: best effort, for SIGN_OUT_MS. Answers how many weren't ended there, 1 when it can't say. */
  async #signOutAll(): Promise<number> {
    const running = this.#running();
    if (!running || !this.platformSignsIn()) return 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("The provider took too long.")), SIGN_OUT_MS)));
    try {
      const { ended, failed } = await Promise.race([this.#revokeSignIns(running.did), late]);
      if (ended || failed) log("signed-out-all", { app: running.did, ended, ...(failed ? { failed } : {}) });
      return failed;
    } catch (e) {
      log("sign-out-error", { app: running.did, message: e instanceof Error ? e.message : String(e) });
      return 1;
    } finally {
      clearTimeout(timer);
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
    this.#endHook();
    // Its sign-ins end at their providers, before the storage holding them goes.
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
    // Chat's file: what the account keeps of its conversations goes with them. Those of a file made since it went to Trash stay.
    // A copy that is given up had none.
    if (!meta.forking)
      await storageDid(this.ctx.exports, OWN_ASSISTANT)
        .then(async (chat) => meta.app === chat && (await this.ctx.exports.Workspace.getByName(meta.owner).assistantDeleted({ until: meta.deleted ?? Date.now() })))
        .catch((e) => log("assistant-chats-kept", { message: e instanceof Error ? e.message : String(e) }));
    this.#fileStorage.saved("attachment", "database");
    this.#blobStore = undefined;
    try {
      this.ctx.facets.delete("app");
    } catch {
      // It never ran.
    }
    this.#fileExport.dropSpool(this.#kv.get<string>("exporting"));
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
    type Bookmark = { bookmark: string; error?: never } | { error: string; bookmark?: never };
    const meta = this.#meta();
    if (!meta || meta.purging || meta.forking) throw new Error("There is no such file. One deleted for good can't be taken back.");
    return {
      owner: meta.owner,
      people: Object.keys(this.#grants().grants).length,
      ...(meta.deleted !== undefined ? { inTrash: true } : {}),
      attachments: await this.#blobPrefix(),
      ...(await this.ctx.storage.getBookmarkForTime(at).then<Bookmark, Bookmark>((bookmark) => ({ bookmark }), (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }))),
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
      const told = this.#events.read().filter((e) => (e.since ?? 0) >= startedAt(id));
      const was = this.#grants().grants;
      for (const k of [...KEPT_ROWS, ...[...kv.list({ prefix: AGENT_PREFIX })].map(([k]) => k)]) kv.delete(k);
      for (const [k, v] of record.carried!) kv.put(k, v);
      const waiting = this.#events.read();
      this.#events.keep([...waiting, ...told.filter((e) => !waiting.some((w) => sameEvent(w, e)))]);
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
    this.#secretsRev = undefined;
  }

  /** How long an update to `running` still waits for the deliveries the build before it has: every call waits with it. */
  #deliveriesLeft(running: Deployed): number {
    if (!this.#deliveries.size || !this.#facetBuild || this.#facetBuild.endsWith(`:${running.bundleHash}`)) return 0;
    if (this.#deliveriesUntil?.bundleHash !== running.bundleHash) this.#deliveriesUntil = { bundleHash: running.bundleHash, at: Date.now() + DELIVERIES_MS };
    return this.#deliveriesUntil.at - Date.now();
  }

  /** A delivery the facet has, until it answers. */
  #delivered<T>(delivery: Promise<T>): Promise<T> {
    this.#deliveries.add(delivery);
    const over = () => void this.#deliveries.delete(delivery);
    delivery.then(over, over);
    return delivery;
  }

  /** Ends the running facet, and the streams it answered (#cutStreams). */
  #endFacet(reason: string) {
    this.#ended++;
    this.#stopped = true;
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
  /** It ended its facet, and none was attached since. */
  #stopped = false;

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
    const pending = this.#upgrades.pending();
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

  /** The bundles this LiveWorker runs or waits on its owner to approve: the app's store never prunes them (AppBuilds.#makeRoom). */
  platformBundlesInUse(): string[] {
    return this.#upgrades.platformBundlesInUse();
  }

  /**
   * The app's store saw a new build in a feed (AppStore.#pollFeeds): moves
   * to the newest one this LiveWorker's own trusted feeds list, if any. Throws
   * when a feed can't be read (the store asks again).
   */
  platformFeedCheck(): Promise<"upgraded" | "current" | "idle"> {
    return this.#upgrades.platformFeedCheck();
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

  /** Another file: of this app (meta.app), or of the app a fork goes to, mapped in forkFile (did-alias.ts). */
  #runner(file: FileName & { app: StorageDid }) {
    return appRunner(this.ctx.exports, file.app, file);
  }

  #forkSource(): ForkSource {
    return {
      storageDid: (did) => storageDid(this.ctx.exports, did),
      running: () => this.#running(),
      store: (app) => this.#store(app),
      overFiles: (owner) => overFiles(this.ctx.exports, owner),
      workspace: (owner) => this.ctx.exports.Workspace.getByName(owner),
      stored: () => this.#stored(),
      target: (file) => this.#runner(file),
      idsOf: (users) => this.#idsOf(users),
      ever: () => this.#ever(),
      oldPeople: () => this.#kv.get<string[]>("old-people"),
      ran: () => this.#kv.get<Ran>("ran"),
      blobs: () => this.#blobs(),
      size: () => this.#kv.get<number>("size"),
      copy: (sink) => this.#asCopier((mine) => copyDatabase(mine, sink)),
      named: (meta) => this.#named(meta),
    };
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
    // The forking runner mapped it (forkFile); mapped again here, as any DID this runner is handed.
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
  async platformForkCopy<K extends keyof CopySink>(from: FileName, method: K, args: Parameters<CopySink[K]>): Promise<void> {
    if (!this.#forking(from)) throw new Error("No such fork is under way.");
    return (this.#copier()[method] as (...a: Parameters<CopySink[K]>) => Promise<void>)(...args);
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

  platformForkBlobs(from: FileName, budget: number): Promise<{ done: boolean } | null> {
    return copyForkBlobs({
      forking: (from) => this.#forking(from),
      storageDid: (did) => storageDid(this.ctx.exports, did),
      source: (file) => this.#runner(file),
      bucket: () => this.env.BLOBS,
      blobs: () => this.#blobs(),
      keep: (meta, after, part, of) => this.#kv.put("meta", { ...this.#meta()!, forking: { ...meta.forking!, blobs: { ...(after ? { after } : {}), ...(part ? { part, of } : {}) } } }),
      purging: () => this.#meta()!.purging,
    }, from, budget);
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

  /** The file and its build when app code may run for it: it is here, not in Trash, and not a fork still being copied. */
  #mayRun(): { meta: Meta; running: Deployed } {
    const meta = this.#meta();
    const running = this.#running();
    if (!meta || meta.deleted !== undefined || meta.forking || !running) throw new FileGone();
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
   * running facet without its supervisor asks here first, once a minute (#whenAttached, platformAttach).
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

  /**
   * Ends the running facet when it is near its subrequest cap or its secrets were set again: the next call starts one.
   * A facet this object hasn't attached may still be running, started under the instance before this one (#facetBuild):
   * its secrets are compared all the same, with the ones `early` already asked for when there are any.
   */
  async #restartDue(early?: EarlySecrets) {
    const attached = this.#attached;
    if (!attached && (this.#facetBuild === undefined || this.#loadOpen || this.#attaching)) return;
    const ended = this.#ended;
    // Still the facet looked at: not ended, not starting again, and attached if it was.
    const same = () => this.#ended === ended && !this.#loadOpen && (!attached || this.#attached);
    const started = this.#secretsRev;
    if (this.#budget.restartDue(this.#busy)) {
      // Near or over its subrequest cap: a new facet, which ends the streams the old one was charging.
      log("facet-restarted", { app: this.#meta()!.app, calls: this.#budget.calls });
      this.#endFacet(FACET_RESTARTED);
    } else if (started !== undefined && Date.now() - this.#secretsChecked > SECRETS_RECHECK_MS) {
      const now = (this.#secretsChecked = Date.now());
      const store = this.#store(this.#meta()!.app);
      // The read this call already made of them (#secretsEarly), which either branch takes before a trip of its own.
      const asked = early?.read;
      if (started < 0) {
        // Secrets that didn't open are read again here, the facet left running: only once they open does a new facet
        // start with them. Their revision is compared every minute, and secrets set again (the fix for ones that
        // can't open) are tried at once; the same ones again only after a wait that doubles each time, up to an hour.
        // A read already made is that try, with no other trip: it says nothing of the revision, so the wait stays as it is.
        const rev: number | undefined = asked ? undefined : await store.secretsRev().catch(() => undefined);
        const moved = rev !== undefined && rev !== this.#secretsTriedRev;
        if (asked || moved || now >= this.#secretsRetryAt) {
          const opened = await (asked ?? store.secrets()).then(() => true, () => false);
          if (opened && same() && this.#secretsRev === started) {
            log("facet-restarted", { app: this.#meta()!.app, why: "secrets" });
            this.#endFacet(FACET_RESTARTED);
          } else if (!opened && !asked) {
            if (moved) this.#secretsTriedRev = rev;
            this.#secretsRetryWait = moved ? SECRETS_RECHECK_MS : Math.min(this.#secretsRetryWait * 2, SECRETS_RETRY_MAX_MS);
            this.#secretsRetryAt = now + this.#secretsRetryWait;
          }
        }
      } else {
        // The publisher set new secrets (`alto secrets`): a new facet, with them, within a minute.
        const rev: number = await (asked ? asked.then((secrets) => secrets.rev) : store.secretsRev()).catch(() => started);
        if (rev !== started && same() && this.#secretsRev === started) {
          log("facet-restarted", { app: this.#meta()!.app, why: "secrets" });
          this.#endFacet(FACET_RESTARTED);
        }
      }
    }
  }

  /** What a running facet has to meet, without a call into it: its build's keys hold, and no restart is due. One that doesn't is ended. */
  async #runsOn(running: Deployed) {
    await this.#keysHold(running);
    await this.#restartDue();
  }

  async #facetWith(early: EarlySecrets): Promise<FacetStub> {
    // A fork or a download is reading this file's database (#asCopier): the app starts again once it is done.
    while (this.#copying) await this.#copying.catch(() => {});
    // Whether the file is being restored, asked beside the keys: known before the app starts, and nothing waits between its
    // attach and the call it is for.
    const [shut] = await Promise.all([this.#shut(), this.#keysHold(this.#mayRun().running)]);
    if (shut) throw new FileRestoring();
    const { meta, running } = this.#mayRun();
    const left = this.#deliveriesLeft(running);
    if (left > 0) {
      await within(left, Promise.allSettled(this.#deliveries)).catch(() => {});
      return this.#facet();
    }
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
    await this.#guestAsksToLoad(build);
    if (this.#facetBuild && this.#facetBuild !== build) {
      this.#endFacet(FACET_UPGRADED);
    } else await this.#restartDue(early);
    // Again after the waits above: the file may have gone to Trash meanwhile, or the copier may have started.
    this.#mayRun();
    if (this.#copying) return this.#facet();
    // Its call goes once more, and is told by then that the day is over.
    if (!this.#guestLoads(build)) throw new CallUnrun();
    this.#facetBuild = build;
    const facet = this.ctx.facets.get("app", async () => {
      // Cloudflare can ask for a new facet or ask again for one still running (#spoke). Attach on the next call either way.
      // It can also restart a facet without asking here (runtime.ts FACET_UNATTACHED).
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
      this.#secretsRead = secrets;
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
            tails: [this.ctx.exports.Tail({ props: { app: running.did, ...(isGuest(meta.owner) ? { draft: this.#name() } : {}) } })],
          };
        } catch (e) {
          loadFailed(name, load);
          log("load-failed", { app: running.did, message: e instanceof Error ? e.message : String(e) });
          throw unread(e);
        }
      });
      // With an update due, the constructor has its room too, for this start alone (ROOM_MS).
      const room = this.#updateDue(running) ? this.#updateRoom(running) : 0;
      return { class: worker.getDurableObjectClass(meta.className, { props: { room, at: Date.now(), secrets: secrets.rev, ...(isGuest(meta.owner) ? this.#guestStarts() : {}) } }) };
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

  /**
   * The secrets' revision the facet started with (-1: they didn't open), kept in storage too ("facet-secrets"), as its
   * build is (#facetBuild): a facet can outlive this instance of its supervisor, and is still ended for newer secrets.
   * #secretsChecked: when it was last compared with the store's, by this instance.
   */
  #secretsRevMemo?: number | null;
  get #secretsRev(): number | undefined {
    if (this.#secretsRevMemo === undefined) this.#secretsRevMemo = this.#kv.get<number>("facet-secrets") ?? null;
    return this.#secretsRevMemo ?? undefined;
  }
  set #secretsRev(rev: number | undefined) {
    if (rev === this.#secretsRev) return;
    this.#secretsRevMemo = rev ?? null;
    if (rev === undefined) this.#kv.delete("facet-secrets");
    else this.#kv.put("facet-secrets", rev);
  }
  /** The app's configuration as that facet got it, in its env. */
  #facetConfig?: Record<string, string>;
  /** What the last start that was asked for read of them: that facet's, or nobody's, where Cloudflare asked for the start of one that runs on. */
  #secretsRead?: Secrets;
  /** The facet's own word, as it is attached, of the revision it runs with. */
  #hasSecrets(rev: number | undefined) {
    const read = this.#secretsRead;
    this.#secretsRead = undefined;
    if (read?.rev === rev) this.#facetConfig = read?.values;
    else if (rev !== this.#secretsRev) this.#facetConfig = undefined;
    // There are others already: its next call finds that out at once (#restartDue).
    if (read && read.rev !== rev) this.#secretsChecked = 0;
    this.#secretsRev = rev;
  }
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
          // env.alto.acceptWebSocket. Without it the app accepts its WebSockets itself.
          ...(named(this.env.ALTO_SOCKETS, meta.owner) ? { sockets: true } : {}),
          // Its owner's storage is full: the runtime keeps its database from growing.
          full: this.#kv.get<string>("stored-full"),
          ...(isGuest(meta.owner) ? this.#guestInfo() : {}),
        };
        let answer: Attached;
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
        if (answer.draft) {
          await this.#guestAttached(answer.draft);
          if (this.#ended !== ended) return;
          await facet.__altoMay(...guestRows(this.#guestAccount()));
          if (this.#ended !== ended) return;
        }
        this.#hasSecrets(answer.secrets);
        this.#attached = true;
        this.#stopped = false;
        if (this.#kv.get("sockets-until") === undefined) this.#lookLater();
        this.#limitsHeard(this.#limits(info));
        this.#sayLimits();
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
      if (this.#kv.get("stored-full")) void this.#fileStorage.recheckFull();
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
    // Nothing waits from here through #updateDue. After any new wait, read "ran" again before deciding to run onUpgrade.
    const ran = this.#kv.get<Ran>("ran");
    if (ran?.bundleHash === running.bundleHash) return;
    if (!this.#upgrading) {
      const run = this.#upgrade(facet, running, ran);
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
  async #upgrade(facet: FacetStub, running: Deployed, ran: Ran | undefined): Promise<void> {
    // A newer build's hook ran first: "ran" never goes back.
    if (ran && releaseLess(releaseOf(running), releaseOf(ran))) return;
    if (ran && this.#updateDue(running, ran)) {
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
  #updateDue(running: Deployed, ran = this.#kv.get<Ran>("ran")): boolean {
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
      void this.#fileStorage.sized(await copier.size());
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
   * Measures the file after a try at an update, which may leave it over its quota (RunnerStorage.sized). Never through #withFacet,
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
      if (typeof size === "number") void this.#fileStorage.sized(size);
    } catch (e) {
      log("measure-error", { message: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * One call into the facet, after the running build's onUpgrade (#upgraded). The facet restarts only between such
   * calls (unless it is over its cap), and a call that failed on the cap restarts it before the next one.
   *
   * A facet that answers unattached ran none of the app's code, so the call is made again: once it is
   * attached; then on one this runner ended and started itself. On Dec 24 the runtime gave every call to a file a facet
   * of its own from the moment an update had ended the one before, with no word to this runner, until the object was
   * reset 5 minutes later. If the one started here answers unattached too, the object starts anew (#startAnew).
   */
  async #withFacet<T>(fn: (facet: FacetStub) => Promise<T>): Promise<T> {
    const call = { until: Date.now() + WORK_MS };
    this.#calls.add(call);
    try {
      return await this.#withFacetNow(fn);
    } finally {
      this.#calls.delete(call);
      this.#settled++;
    }
  }

  /** Calls into the facet, those still on their way to it too (#busy: the ones it has). Not #closeExpired's looks, which the app can bring about (platformLateSocket). */
  #calls = new Set<{ until: number }>();
  /** A call that finished during a look may have changed the facet's last use or left work with waitUntil. */
  #settled = 0;

  async #withFacetNow<T>(fn: (facet: FacetStub) => Promise<T>): Promise<T> {
    for (let turn = 0; ; turn++) {
      if (this.#leaving) throw new CallUnrun();
      // The build #facet starts or keeps. One switched to while it started (RunnerUpgrades #upgradeTo) gets a facet of its own on the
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
    if (!this.#spoke() || !this.#facetBuild?.endsWith(`:${this.#running()?.bundleHash}`) || this.#budget.restartDue(this.#busy)) return;
    void (async () => {
      const guest = isGuest(this.#meta()?.owner ?? "");
      const n: unknown = guest ? await this.#guestCounted() : await this.#withFacet((facet) => facet.__altoWrites());
      if (typeof n !== "number" || n === this.#changes) return;
      const seen = this.#changes;
      this.#changes = n;
      // Unknown before (#changesFirst couldn't read it), or the facet started again with nothing written since.
      if (seen === undefined || (n < seen && n === 0)) return;
      // The rows that count for the date since the facet last told them (its __altoDatedSince, which keeps that count):
      // none, and only Statewire's own note of a page's commands was written. A facet from before it has no such
      // count, and a guest's draft is dated by all it writes: both as ever. For the date alone.
      const dated: unknown = guest ? undefined : await this.#withFacet((facet) => facet.__altoDatedSince()).catch(() => undefined);
      if (dated === 0) return;
      this.#changedAt = Date.now();
      this.#tellUpdated();
    })().catch(() => {});
  }

  /**
   * The facet's own word that its WebSockets' messages wrote rows, `writes` in all since it started (#wrote): no request
   * of theirs passes here. What a running facet has to meet is looked at here as at a call into it (#runsOn), and what
   * changed of its limits is said once this is answered (#sayLimits): the facet that calls is never called back meanwhile.
   */
  async platformChanged(writes: unknown, heard?: unknown, billed?: unknown, nth?: unknown, size?: unknown, busy?: unknown, since?: unknown, dated?: unknown): Promise<void> {
    if (typeof writes !== "number" || !this.#deliverable()) return;
    this.#guestWrote(nth, writes, typeof heard === "number" ? heard : undefined, typeof billed === "number" ? billed : undefined, typeof busy === "number" ? busy : undefined, typeof since === "number" ? since : undefined);
    this.#changes = writes;
    // `dated`: the rows since the facet's last word that count for the file's date (its __altoDated); none, and the file
    // is as it was. A facet from before it says nothing, and dates as ever. Only the date goes by it: all below runs at every word.
    if (dated !== 0) {
      this.#changedAt = Date.now();
      this.#tellUpdated();
    }
    this.#reports++;
    try {
      const ended = this.#ended;
      // Couldn't ask: again at the next word.
      await this.#runsOn(this.#mayRun().running).catch(() => {});
      if (this.#ended !== ended) return;
      // A size that shrank would make room: then the facet is asked, not believed.
      const shrank = typeof size === "number" && size < (this.#kv.get<number>("size") ?? 0) && this.#kv.get("stored-full") !== undefined;
      await this.#fileStorage.measure(typeof size === "number" && !shrank ? size : undefined);
    } finally {
      this.#reports--;
    }
    this.#sayLimits();
  }

  /**
   * Whether the facet whose word brought us here still runs, for a call back into it a moment later. Not only when it is
   * attached: Cloudflare may have made this object anew under a facet that runs on, and asks for a running one's start
   * again (#facetWith), which takes it for a new one. The call attaches it. One this object ended may have had a word on
   * its way, and isn't started for that.
   */
  #spoke(): boolean {
    return this.#attached || !this.#stopped;
  }

  /**
   * The facet's word that its sockets had many messages since the last (facet/platform.ts BUSY_MESSAGES). Cloudflare books
   * what an app puts off to a later turn, as Statewire does each change and cursor it sends on, on the last call that came
   * into the facet, and counts its computing limit (LIMITS.cpuMs) with it. The messages of a socket the app accepted
   * itself are no such call: a few minutes' work on a large file used the limit up, and everybody's connection was cut.
   * So one call goes in, once this is answered (#sayLimits says why), and the limit counts anew. No messages, no word, no
   * call. One at a time: in an app that is stuck they would pile up, and it could never be restarted (#budget). It isn't
   * counted in #calls, as the app can bring it about: that would keep an app nobody uses in memory (#closeExpired). Only a
   * facet that runs is called; one that ends just then may be started again by it, as by #noteChange.
   */
  platformBusy(): void {
    this.#budget.charge();
    if (this.#anewTimer !== undefined || this.#anewWaits) return;
    this.#anewTimer = setTimeout(() => {
      this.#anewTimer = undefined;
      if (!this.#spoke() || !this.#facetBuild?.endsWith(`:${this.#running()?.bundleHash}`) || this.#budget.restartDue(this.#busy)) return;
      this.#anewWaits = true;
      const done = () => void (this.#anewWaits = false);
      this.#withFacetNow((facet) => facet.__altoWrites()).then(done, done);
    }, 0);
  }
  #anewTimer?: ReturnType<typeof setTimeout>;
  #anewWaits = false;

  /** Reports of the facet being answered (platformChanged). */
  #reports = 0;
  #limitsTimer?: ReturnType<typeof setTimeout>;
  /** How big the file may get, as the facet is told it: its owner's storage full, and a guest's most. */
  #limits(info?: { full?: string; most?: number }): string {
    const { full, most } = info ?? { full: this.#kv.get<string>("stored-full"), most: this.#kv.get<number>("guest-most") };
    return JSON.stringify([full ?? null, most ?? null]);
  }
  #limitsHeard(limits: string) {
    if (limits !== (this.#kv.get("limits-heard") ?? this.#limits({}))) this.#kv.put("limits-heard", limits);
  }
  /** Tells the running facet its limits, by a call of its own, if it hasn't heard these; when that fails, the next word of the facet's brings it. */
  #sayLimits() {
    if (this.#limitsTimer !== undefined || this.#limits() === (this.#kv.get("limits-heard") ?? this.#limits({}))) return;
    this.#limitsTimer = setTimeout(() => {
      this.#limitsTimer = undefined;
      // Ended meanwhile: its next attach says them.
      if (!this.#spoke()) return;
      const [limits, full, most] = [this.#limits(), this.#kv.get<string>("stored-full"), this.#kv.get<number>("guest-most")];
      this.#withFacet(async (facet) => {
        await facet.__altoFull(full);
        if (most !== undefined) await facet.__altoMost(most);
      }).then(() => this.#limitsHeard(limits), () => {});
    }, 0);
  }

  /** Before a call that may write, the first since this runner started: how many rows the facet wrote, so the call's own writes count. */
  async #changesFirst() {
    if (this.#changes !== undefined) return;
    const n: unknown = await this.#withFacet((facet) => facet.__altoWrites()).catch(() => null);
    if (typeof n === "number") this.#changes = n;
    // The date's count starts here too. Rows a socket wrote that nobody was told of yet are dated now.
    const dated: unknown = await this.#withFacet((facet) => facet.__altoDatedSince()).catch(() => null);
    if (typeof dated === "number" && dated > 0) {
      this.#changedAt = Date.now();
      this.#tellUpdated();
    }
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

  readonly #fileStorage = new RunnerStorage({
    kv: () => this.#kv,
    meta: () => this.#meta(),
    running: () => this.#running(),
    size: () => this.#asked((facet) => facet.__altoSize()),
    store: (app) => this.#store(app),
    tellStored: (options) => this.#tellStored(options),
    id: (meta) => this.#id(meta),
    named: (meta) => this.#named(meta),
    addressPath: (meta) => this.#addressPath(meta),
    userOf: (caller) => this.#userOf(caller),
    guestRoom: () => this.platformGuestRoom(),
    refusedTold: () => this.#refusedTold,
    inbox: (user) => this.ctx.exports.Inbox.getByName(user),
    drive: (user) => this.ctx.exports.Drive.getByName(user),
    waitUntil: (work) => this.ctx.waitUntil(work),
  });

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
        if (this.#attached && !this.#reports) this.#sayLimits();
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
          this.#fileStorage.saved("attachment", "database");
        }
        // Not while it starts: its attach says it (#attach).
        if (this.#attached && !this.#reports) this.#sayLimits();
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

  /** Whom Alto told last that a write was refused, and when. */
  #refusedTold = new Map<string, number>();
  platformRefused(what: unknown, caller: unknown, scheduled = false, attachment = false, before?: unknown): Promise<void> {
    return this.#fileStorage.refused(what, caller, scheduled, attachment, before);
  }

  /** The count of all its owner has (Workspace #count): tells what it holds, whatever it said last. */
  async platformStored(owner: string): Promise<void> {
    if (this.#meta()?.owner === owner) await this.#tellStored({ again: true });
  }

  // --- Sharing (workers/cloud/files/sharing/acl.ts): grants, the link each came by, share links, and what the app hears

  #rev() {
    return this.#kv.get<number>("acl-rev") ?? 0;
  }
  #vias() {
    return this.#ofPeople<Via>("grant-via");
  }
  /**
   * Each person the owner removed or lowered: the most a share link gives them back (#join), null for nothing. It
   * stays until the owner makes them an editor, so a key they read while they had more doesn't undo the owner's change.
   */
  #joinCaps() {
    return this.#ofPeople<"viewer" | null>("join-cap");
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
    return this.#ofPeople<number>("ever");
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
    return byPerson(this.#kv.get<Record<string, Link>>("links"));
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
    const grants = byPerson(g.grants);
    if (role === null) delete grants[user];
    else grants[user] = role;
    this.#setGrants({ owner: g.owner, grants });
    // In, by whichever way, or taken off: an invite they had waiting is over.
    const { [user]: invite, ...invites } = this.#ofPeople<InviteRecord>("invites");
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
  #invites(): Record<string, InviteRecord> {
    const now = Date.now();
    const all = this.#ofPeople<InviteRecord>("invites");
    const { grants } = this.#grants();
    // Field by field: one from before Dec 30, 2026 has the person's name and handle beside these.
    return byPerson(Object.fromEntries(
      Object.entries(all)
        .filter(([who, i]) => i.expiresAt > now && !(who in grants))
        .map(([who, { role, at, expiresAt, typed }]) => [who, { role, at, expiresAt, ...(typed ? { typed } : {}) }]),
    ));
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
  async #sendInvite(meta: Meta, who: string, role: GrantRole, typed: string | undefined, removed: ReadonlySet<string>): Promise<Response | undefined> {
    const all = this.#invites();
    const had = all[who];
    if (!had && Object.keys(this.#grants().grants).length + Object.keys(all).length >= LIMITS.membersPerLiveWorker) return fail("quota", `This file has reached its limit of ${LIMITS.membersPerLiveWorker} people.`, 507);
    if (!(await this.ctx.exports.Inbox.getByName(meta.owner).sendInvite())) return fail("rate-limited", `At most ${LIMITS.invitesPerHour} invites an hour.`, 429);
    const id = this.#id(meta);
    const directory = this.ctx.exports.Directory.getByName("all");
    const [named, ownerHandle]: [(DriveFile | null)[], string | null] = await Promise.all([
      this.ctx.exports.Drive.getByName(meta.owner).names([{ app: meta.app, id }]).catch(() => [null]),
      directory.handleOf(meta.owner),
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
    this.#kv.put("invites", { ...this.#invites(), [who]: { role, at, expiresAt, ...(typed ? { typed } : {}) } });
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
    const all = this.#ofPeople<InviteRecord>("invites");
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
    const all = this.#ofPeople<InviteRecord>("invites");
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
    const body = (await jsonBody(request)) as { user?: unknown; role?: unknown; typed?: unknown } | null;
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
      // The handle the owner typed for them, kept as typed and never checked: theirs to read back, and nobody else's.
      let typed: string | undefined;
      try {
        typed = body!.typed === undefined ? undefined : cleanHandle(body!.typed);
      } catch {
        /* not a handle: the invite shows their id */
      }
      const refused = await this.#sendInvite(meta, who, role, typed, removed);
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
    // The owner's own choice of an editor, kept beside how they came (#heirs): the link they came by stays theirs (#linksLost).
    const came = this.#vias()[who];
    if (role === "editor" && came && came.via !== "direct" && !came.byOwner && this.#grants().grants[who] === "editor") this.#kv.put("grant-via", { ...this.#vias(), [who]: { ...came, byOwner: true } });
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
    const seen = this.#ofPeople<string[]>("hand-links")[who];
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
    const left = this.#left(user);
    // Theirs unasked, and not answered yet: who is out for that chain is out here too (platformPassOn).
    const [heir] = this.#heirs(left ? [...left.passed, user] : []);
    return {
      ...(h ? { ask: { id: h.id, to: h.to, at: h.at, expiresAt: h.expiresAt, ...(h.due === undefined ? {} : { due: h.due }) } } : {}),
      ...(cant ? { cant: cant.message } : {}),
      ...(meta.owner === user && !cant ? { whenGone: this.#kv.get("hand-none") ? { deleted: "asked" as const } : heir ? { to: heir, ...(addedByName(this.#vias()[heir]) ? {} : { byLink: true as const }) } : { deleted: "nobody" as const } } : {}),
      ...(left ? { left: { id: left.id, until: left.until } } : {}),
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
    const at = this.#ofPeople<number>("hand-declined")[user];
    return at !== undefined && Date.now() < at + HAND_OVER.declinedMs && this.#grants().grants[user] ? true : undefined;
  }

  /** Who declined would take it after all: they may be asked again, and the owner, who read that it stays theirs, decides. */
  async platformHandOverWilling(user: string): Promise<{ ok: true } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    const meta = this.#meta();
    if (!meta || !this.#isHere() || !this.#declined(user)) return NO_ASK;
    const { [user]: _, ...rest } = this.#ofPeople<number>("hand-declined");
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
    } else if (h.due !== undefined) {
      // They had accepted, and read that it is theirs in a day.
      await this.#sayHandOver(h.to, user, tookBackNotice);
    }
    return { ok: true };
  }

  /** The owner says whether the file is deleted with their account, or goes to somebody on it then (#heirs). */
  async platformHandOverWhenGone(user: string, deleted: boolean): Promise<{ ok: true } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    if (this.#meta()?.owner !== user) return no("forbidden", "Only the file's owner can say that.", 403);
    if (deleted) this.#kv.put("hand-none", true);
    else this.#kv.delete("hand-none");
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
   * Who is asked accepts: it is theirs HAND_OVER.waitMs later (`due`), and until then either of the two can end it
   * (platformHandOverEnd). `keepOpen`: they saw it is open to the web, and said it stays so.
   */
  async platformHandOverAccept(user: string, id: string, keepOpen: boolean): Promise<{ ok: true; due?: number } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    const refused = (): No | undefined => {
      const h = this.#handOver();
      return h?.id === id && h.to === user ? this.#cantHandOver() : NO_ASK;
    };
    const first = refused();
    // Sent again after an answer that got lost, and it is theirs since.
    if (first) return this.#kv.get("hand-last") === id && this.#meta()?.owner === user ? { ok: true } : first;
    const was = this.#handOver()!;
    if (was.due !== undefined) return { ok: true, due: was.due };
    // What would stop it when it is due, they read now. Nothing is kept for them until then.
    const meta = this.#meta()!;
    if (!(await this.#mayTakeOver(user))) return no("cant-take", "Your account is being closed, so it can't take files over.");
    if (((await this.#store(meta.app).ownedCount(user)) as number) >= LIMITS.liveWorkersPerUser) return no("quota", full(), 507);
    const over = await this.#wontFit(user);
    if (over) return over;
    const again = refused();
    if (again) return again;
    const h = this.#handOver()!;
    if (h.due !== undefined) return { ok: true, due: h.due };
    const due = Date.now() + HAND_OVER.waitMs;
    const expiresAt = due + HAND_OVER.askMs;
    this.#kv.put("hand-over", { ...h, due, expiresAt, ...(keepOpen ? { keepOpen: true as const } : {}) } satisfies HandOver);
    await this.#wakeForHandOver();
    await this.ctx.exports.Inbox.getByName(user).dueHandOver(meta.app, this.#id(meta), id, due, expiresAt);
    await this.#sayHandOver(h.from, user, acceptedNotice);
    log("hand-over-accepted", { app: meta.app });
    return { ok: true, due };
  }

  /** Wakes the file by when an accepted hand-over is due (alarm). Without one it does nothing. */
  async #wakeForHandOver(): Promise<void> {
    const due = this.#handOver()?.due;
    if (due === undefined) return;
    const set = await this.ctx.storage.getAlarm();
    if (set !== null && set <= due) return;
    this.#schedulesOnce?.forget();
    await this.ctx.storage.setAlarm(due);
  }

  /** The accepted hand-over that is due by now: done, tried again soon, or given up, which both hear. */
  async #handOverDue(): Promise<void> {
    const h = this.#handOver();
    // One that ran out goes: nothing would take it away, and nobody is asked any more.
    const kept = this.#kv.get<HandOver>("hand-over");
    if (!h && kept && kept.expiresAt <= Date.now() && this.#meta()) this.#dropHandOver(this.#meta()!);
    if (h?.due === undefined || Date.now() < h.due) return;
    const again = (): void => {
      const now = this.#handOver();
      if (now?.id === h.id) this.#kv.put("hand-over", { ...now, due: Date.now() + HAND_OVER.againMs } satisfies HandOver);
    };
    // Its owner's account is shut, and about to be deleted: whoever deletes it says what becomes of the file (platformPassOn).
    const shut: boolean = await this.ctx.exports.Directory.getByName("all").standing(h.from, null).then((s: string | undefined) => s === "closed", () => true);
    if (shut) return again();
    const r = await this.#takeOver(h.to, h.id, h.keepOpen === true).catch((e: unknown): No => (log("hand-over-due-error", { message: e instanceof Error ? e.message : String(e) }), STILL));
    if ("ok" in r) return;
    if (r.status === 503) return again();
    if (this.#handOver()?.id !== h.id) return;
    this.#dropHandOver(this.#meta()!);
    await Promise.all([this.#sayHandOver(h.from, h.to, (f, who) => stoppedNotice(f, who, "It couldn't be taken over. It's still yours.")), this.#sayHandOver(h.to, h.from, (f, who) => stoppedNotice(f, who, r.message))]);
  }

  /** The ask `id` that `user` accepted is carried out, unless none is any more (OFF): the switch is the way back, also for what was accepted before. */
  #takeOver(user: string, id: string, keepOpen: boolean): Promise<{ ok: true } | No> {
    return this.#give(user, id, keepOpen, () => {
      if (!handOverOn(this.env)) return OFF;
      const h = this.#handOver();
      return h?.id === id && h.to === user ? this.#cantHandOver() : NO_ASK;
    });
  }

  /**
   * From the one write in here on, the file is `user`'s, unless `refused` says why not, asked first and again right before
   * that write. `left`: nobody handed it over (#changeOwner).
   */
  async #give(user: string, id: string, keepOpen: boolean, refused: () => No | undefined, left?: { why: "closed" | "passed"; passed: string[] }): Promise<{ ok: true } | No> {
    if (this.#accepting) return STILL;
    this.#accepting = true;
    try {
      const first = refused();
      if (first) return first;
      const meta = this.#meta()!;
      if (!(await this.#mayTakeOver(user))) return no("cant-take", "Your account is being closed, so it can't take files over.");
      if (((await this.#store(meta.app).ownedCount(user)) as number) >= LIMITS.liveWorkersPerUser) return no("quota", full(), 507);
      // Nobody asked them: a file that doesn't fit leaves no notice of their storage (Workspace storageSet).
      const over = (left && (await this.#wontFit(user))) || (await this.#reserve(meta, user));
      if (over) return over;
      let taken = false;
      try {
        // Owning it is a yes to the app, and its people, knowing who they are, as sharing one is. Who never pressed gave
        // none: theirs is the Keep (platformHandOverLeft), or the app's own question.
        if (!left) await this.#agree(user);
        const named = await this.#named(meta);
        const until = Date.now() + HAND_OVER.settleMs;
        while (this.#ownerCalls > 0) {
          if (Date.now() > until) return STILL;
          await new Promise((r) => setTimeout(r, 25));
        }
        // Nothing awaits from here until it is written (#changeOwner).
        const again = refused();
        if (again) return again;
        this.#changeOwner(user, id, named, keepOpen, left);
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

  /**
   * Who gets the file when its owner's account closes and it is still theirs: its editors, who has been on it longest
   * first (in any role: "ever"), without who declined it or is in `not`. Those the owner put on by name come before
   * those who joined by a share link, whom the owner never chose: a link may have gone to anybody. None when its owner
   * said it is deleted with them, or it can't be handed over. If a file can ever be shared with a whole organization,
   * who has it only that way must not inherit.
   */
  #heirs(not: readonly string[] = []): string[] {
    if (this.#kv.get("hand-none") || this.#cantHandOver()) return [];
    const declined = this.#ofPeople<number>("hand-declined");
    const ever = this.#ever();
    const vias = this.#vias();
    return Object.entries(this.#grants().grants)
      .filter(([user, role]) => role === "editor" && !(user in declined) && !not.includes(user))
      .map(([user]) => user)
      .sort((a, b) => Number(addedByName(vias[b])) - Number(addedByName(vias[a])) || (ever[a] ?? Infinity) - (ever[b] ?? Infinity) || (a < b ? -1 : 1));
  }

  /** The file goes from `from`, whose it is, to the first of #heirs who can take it. Throws while something is being done in it. */
  async #passOn(from: string, not: string[], why: "closed" | "passed"): Promise<{ to: string } | { none: true }> {
    // It can't say just now (no build runs in it yet): that isn't "nobody".
    const cant = this.#cantHandOver();
    if (cant?.status === 503) throw new Error(cant.message);
    for (const to of this.#heirs(not)) {
      const r = await this.#give(to, randomId(16), false, () => (this.#isHere() && this.#meta()!.owner === from && this.#heirs(not).includes(to) ? undefined : no("changed", "The file changed meanwhile.")), { why, passed: not });
      if ("ok" in r) return { to };
      if (r.status === 503) throw new Error(r.message);
      // Their account is closing, or the file doesn't fit: the next.
    }
    return { none: true };
  }

  /**
   * Its owner's account is deleted (operator.ts), and the file is still theirs and not in Trash: it goes to who accepted
   * it, else to an editor (#passOn). Answers who has it now; `none` when nobody could take it, and it is deleted with the
   * rest. Everything else has heard whose it is by then. Throws while it can't: asked again, it goes on.
   */
  async platformPassOn(owner: string): Promise<{ to: string } | { none: true }> {
    await this.#notRestoring();
    const meta = this.#meta();
    if (!meta || meta.forking) return { none: true };
    if (meta.owner === owner) {
      if (!this.#isHere()) return { none: true };
      const h = this.#handOver();
      const taken = h?.due === undefined ? undefined : await this.#takeOver(h.to, h.id, h.keepOpen === true);
      if (taken && !("ok" in taken) && taken.status === 503) throw new Error(taken.message);
      if (!(taken && "ok" in taken)) {
        // Who was asked and didn't answer is asked no more: it is somebody's without an answer now, or gone.
        this.#dropHandOver(meta);
        // It came to them unasked and they hadn't answered: the same people stay out as if they had passed it on.
        const left = this.#left(owner);
        const passed = await this.#passOn(owner, left ? [...left.passed, owner] : [], "closed");
        if ("none" in passed) return passed;
      }
    }
    if (this.#kv.get("handed")) await this.#tellOwner();
    return { to: this.#meta()!.owner };
  }

  /** What the file keeps of having come to `user` as its owner's account closed, while they can still pass it on. */
  #left(user: string): Left | undefined {
    const left = this.#kv.get<Left>("hand-left");
    return left && this.#isHere() && left.to === user && this.#meta()!.owner === user && left.until > Date.now() ? left : undefined;
  }

  /** Who got the file as its owner's account closed keeps it, or passes it on to the next editor who can take it. */
  async platformHandOverLeft(user: string, id: string, how: "keep" | "pass-on"): Promise<{ ok: true } | No> {
    if (await this.#shut()) return no("restoring", RESTORING, 503);
    const left = this.#left(user);
    if (left?.id !== id) return NOT_LEFT;
    const meta = this.#meta()!;
    if (how === "pass-on") {
      const passed = await this.#passOn(user, [...left.passed, user], "passed").catch((): No => STILL);
      if ("error" in passed) return passed;
      if ("none" in passed) return no("nobody", "Nobody else on it can take it. It stays yours: if nobody needs it, move it to Trash.");
    } else {
      // Their yes to the app, and its people, knowing who they are, as an owner's is (#give).
      await this.#agree(user);
      if (this.#left(user)?.id === id) this.#kv.delete("hand-left");
    }
    await this.ctx.exports.Inbox.getByName(user).dropHandOver(meta.app, this.#id(meta), id);
    return { ok: true };
  }

  /** Why the file doesn't fit in `user`'s storage as that is now. Nothing is kept for them. */
  async #wontFit(user: string): Promise<No | undefined> {
    const bytes = await this.#stored();
    const use: StorageUse = await this.ctx.exports.Workspace.getByName(user).storage(user, "files");
    return use.limit !== null && use.used + bytes > use.limit ? no("quota", `This file needs ${amount(bytes)}. You have ${amount(Math.max(0, use.limit - use.used))} left.`, 507) : undefined;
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
  #changeOwner(user: string, id: string, named: DriveFile | null, keepOpen: boolean, left?: { why: "closed" | "passed"; passed: string[] }) {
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
    if (!keepOpen) {
      kv.delete("open-web");
      this.#endHook();
    }
    const handed: Handed = {
      id,
      from,
      to: user,
      at: Date.now(),
      ...(left ? { left: left.why } : {}),
      ...(named ? { name: named.name, named: named.named === true } : {}),
      connections: Object.keys(bound).filter((c) => bound[c] === from),
      invited: Object.keys(this.#ofPeople("invites")),
      agents: this.#agents().revokeAll(),
    };
    kv.put("handed", [...(kv.get<Handed[]>("handed") ?? []), handed]);
    kv.put("hand-last", id);
    // The flows of a sign-in the owner before began, and what was said of their storage.
    for (const [key] of [...kv.list({ prefix: "oauth-" })]) kv.delete(key);
    // Nobody asked them: they may pass it on (platformHandOverLeft).
    // Who said no to it before stays out for as long as it is passed on (#heirs reads "hand-declined", which goes below).
    if (left) kv.put("hand-left", { id, to: user, until: Date.now() + HAND_OVER.leftMs, passed: [...new Set([...left.passed, ...Object.keys(kv.get<Record<string, number>>("hand-declined") ?? {})])].filter((u) => u !== user) } satisfies Left);
    else kv.delete("hand-left");
    for (const key of ["invites", "hand-over", "hand-reserved", "hand-declined", "hand-none", "maker", "stored-full", "storage-warned", "refused:attachment", "refused:database", "schedules-held"]) kv.delete(key);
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
        const { shared } = await this.#connectionsAccount(user).summary();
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
      // Its owner's account closed: the notice names nobody, and Home asks whether they keep it.
      const passable = last.left ? this.#left(to) : undefined;
      if (passable) await inbox(to).addLeft({ id: passable.id, from: "", to, at: last.at, expiresAt: passable.until, app: meta.app, file, ...(kept?.name ? { title: kept.name } : {}), left: last.left! });
      await inbox(to).add(last.left ? leftNotice(about, last.left) : yoursNotice(about, who(last.from)));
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
    const known = this.#ofPeople<Profile>("profiles");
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
   * Closes WebSockets in the facet (wrap tags each with its person and grant), in a call of its own: never
   * behind onAccess, which may throw. A file in Trash runs nothing: its facet ended with its sockets (#trashCall).
   */
  async #closeSockets(fn: (facet: FacetStub) => Promise<unknown>) {
    const meta = this.#deliverable();
    if (!meta) return;
    await this.#withFacet(fn).catch((e) => log("socket-close-error", { app: meta.app, message: e instanceof Error ? e.message : String(e) }));
  }

  /**
   * Closes the WebSockets whose token has run out, and wakes the file when the next one's does ("sockets-until"). A wake
   * set for an earlier end stays, so a socket that ends later writes nothing.
   * due: that wake has come. "sockets-asleep" says what was open at the last look. Only hibernatable ones: the
   * nearest's end, and until then only the keys are asked. Otherwise (0: none, null: others too) the app is asked, as any
   * call asks it, which starts one that is no longer in memory: once, as nobody has used it then, and it is ended again.
   * There is no asking without that: a start that fails ends an app that runs, where the runtime asks for one anyway.
   * Such a wake is set while the app is in memory, sockets or none (#lookLater). One that finds the app unused (the
   * facet's #unusedAt) and nobody on the way to it ends it, as its own timers would keep it there for good: it starts
   * anew at the next call.
   * A socket of either kind that stays open longer than a page's does (a command line's, an agent's) wakes the file as the
   * answer about its build's keys runs out (#keysHeld), as #watchKeys does for a stream: open sockets keep the app's code
   * in memory, where its own timers run with no call, and the call below asks before it reaches the facet (#facet). A
   * page's socket ends with its token within PAGE_SOCKET_MS, and the page's next call asks. While the store can't be
   * asked, the sockets stay and it is asked again in a minute, for KEYS_UNASKED_MS in all ("keys-unasked": since when).
   */
  async #closeExpired(due = false) {
    const meta = this.#deliverable();
    if (meta && isGuest(meta.owner)) return this.#guestDue();
    let next: unknown = null;
    const hibernated = due ? this.#kv.get<number | null>("sockets-asleep") : undefined;
    let asking = false;
    const ended = this.#ended;
    try {
      if (meta) {
        const { running } = this.#mayRun();
        asking = true;
        await this.#keysHold(running);
        asking = false;
        if (this.#kv.get("keys-unasked") !== undefined) this.#kv.delete("keys-unasked");
        const look = () => Math.max(this.#keysHeld?.until ?? 0, Date.now() + KEYS_RETRY_MS);
        if (hibernated && hibernated > Date.now()) next = Math.min(look(), hibernated);
        else {
          const settled = this.#settled;
          const [soonest, ofHibernating, unusedAt]: [number | null, number | null, number | null] = await this.#withFacetNow((facet) => facet.__altoCloseExpired(look(), Date.now() + PAGE_SOCKET_MS, this.#open.size > 0));
          const now = Date.now();
          // Only streams and sockets refresh the facet's idle timer. Count calls still pending after the look
          // until their own deadlines, so a stuck call can't renew its time at every look.
          let pendingUntil = 0;
          for (const call of this.#calls) pendingUntil = Math.max(pendingUntil, call.until);
          if (unusedAt !== null && unusedAt <= now && this.#ended === ended && this.#settled === settled && pendingUntil <= now && !this.#open.size) {
            if (unusedAt) log("app-unused", { app: meta.app });
            this.#endFacet(FACET_RESTARTED);
          } else if (unusedAt === null) next = soonest ?? now + KEYS_RECHECK_MS;
          else if (pendingUntil > unusedAt && pendingUntil > now) next = Math.min(soonest ?? Infinity, pendingUntil, now + KEYS_RECHECK_MS);
          else next = Math.min(soonest ?? Infinity, Math.max(unusedAt, now + KEYS_RETRY_MS));
          if (this.#kv.get("sockets-asleep") !== ofHibernating) this.#kv.put("sockets-asleep", ofHibernating);
        }
      }
    } catch (e) {
      if (asking && !(e instanceof BuildRefused)) {
        const now = Date.now();
        const since = this.#kv.get<number>("keys-unasked");
        if (since === undefined) this.#kv.put("keys-unasked", now);
        if (now - (since ?? now) < KEYS_UNASKED_MS) {
          this.#kv.put("sockets-until", now + KEYS_RETRY_MS);
          return this.#wakeForSockets();
        }
      }
      this.#kv.delete("keys-unasked");
      // Not told which have run out: all of them close, with the facet, and dial again. Another look, or a call, may have
      // ended it already: then the one that runs now isn't it.
      log("socket-close-error", { app: meta!.app, message: e instanceof Error ? e.message : String(e) });
      if (this.#ended === ended) this.#endFacet(FACET_RESTARTED);
    }
    const set = this.#kv.get<number>("sockets-until");
    if (typeof next !== "number") return void (set !== undefined && this.#kv.delete("sockets-until"));
    if (set === undefined || set <= Date.now() || next < set) this.#kv.put("sockets-until", next);
    await this.#wakeForSockets();
  }

  /**
   * A WebSocket was opened, or the app is in memory and no wake is set for it: a look is due (#closeExpired). Not at once:
   * setting a wake holds this object, and somebody waits for an answer now.
   */
  #lookLater() {
    if (this.#lookTimer !== undefined || isGuest(this.#meta()?.owner ?? "")) return;
    this.#lookTimer = setTimeout(() => {
      this.#lookTimer = undefined;
      if (this.#spoke()) this.ctx.waitUntil(this.#closeExpired().catch(() => {}));
    }, LOOK_LATER_MS);
  }
  #lookTimer?: ReturnType<typeof setTimeout>;

  /** The app accepted a socket after the request for it was answered, and so after the look that answer had; or a hibernatable one has closed. */
  platformLateSocket(): void {
    this.#budget.charge();
    this.ctx.waitUntil(this.#closeExpired());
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
    // While the file is restored its list may be an old one: the turn waits, and RunnerEvents #deliverWaiting asks today's.
    if (!this.#meta() || (!(await this.#shut()) && !this.#roleNow(user)) || this.#over(`turn-rate:${user}`, 60_000, LIMITS.turnsPerMinute)) return;
    await this.#tell({ kind: "turn", ...event, user });
  }

  readonly #events = new RunnerEvents({
    kv: () => this.#kv,
    deliverable: () => this.#deliverable(),
    shut: () => this.#shut(),
    roleNow: (user) => this.#roleNow(user),
    dispatch: (kind, event) => this.#withFacet((facet) => (kind === "turn" ? facet.__altoTurnEnded(event) : facet.__altoSessionEnded(event))),
    rethrow: (error) => error instanceof UpgradeFailed || (error instanceof CallUnrun && this.#leaving),
    sayStuck: (event, app, message, once) => this.#sayStuck(event, app, message, once),
    sameEvent,
    within,
  });

  /** Queues what an agent session told the file, and gives the app all it can take. The same event again, while it waits, is one. */
  async #tell(event: SessionEvent) {
    // No file here (never made, or purged): nothing to tell, and nothing is written.
    if (!SESSION_ID.test(event.session) || !this.#meta()) return;
    const waiting = this.#events.read();
    if (!waiting.some((e) => sameEvent(e, event))) this.#events.keep([...waiting, { ...event, since: Date.now() }]);
    await this.#orEnd(this.#events.deliver());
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

  readonly #blobApi = new RunnerBlobs({
    blobs: () => this.#blobs(),
    charge: () => this.#budget.charge(),
    purging: () => this.#meta()?.purging,
    storage: () => this.#running()?.storage,
    indexRoom: (meta) => this.#index(meta, "room"),
    saved: () => this.#fileStorage.saved("attachment"),
    tellStored: () => this.#tellStored(),
  });

  platformBlobPut(key: unknown, bytes: unknown, options: unknown) {
    return this.#blobApi.put(key, bytes, options);
  }
  platformBlobHead(key: unknown) {
    return this.#blobApi.head(key);
  }
  platformBlobPart(key: unknown, n: unknown): Promise<ArrayBuffer | null> {
    return this.#blobApi.part(key, n);
  }
  platformBlobDelete(key: unknown) {
    return this.#blobApi.delete(key);
  }
  platformBlobList(options: unknown) {
    return this.#blobApi.list(options);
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
    const title = cut(noticeText(m.title), 200);
    if (!title) throw new Error("notify({ title, body?, user?, key? })");
    const kept: boolean | undefined = await this.ctx.exports.Inbox.getByName(user).add(
      {
        app: meta.app,
        title,
        ...(typeof m.body === "string" ? { body: cut(noticeText(m.body, true), 1000) } : {}),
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

  /**
   * Whether nothing here can be another's words: it is `user`'s, theirs alone and always was, and nothing outside sends
   * into it (a hook's address, a connection). What an app of its own takes in from outside Alto can't know. "old-people"
   * has some of a file's from before `ever` did, such as whoever left it.
   */
  async platformAlone(user: string): Promise<boolean> {
    const others = [...Object.keys(this.#ever()), ...(this.#kv.get<string[]>("old-people") ?? [])].some((who) => who !== user);
    return !others && (await this.platformAssistantLook(user))?.alone === true && this.#kv.get("hook") === undefined && !Object.keys(this.#boundConnections()).length;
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
      ...(call.shown ? { shown: true as const } : {}),
      calls: 0,
      running: 0,
      waiting: [],
    });
    return ticket;
  }

  #liveTicket(id: string): CallerTicket | undefined {
    const held = this.#callerTickets.get(id);
    return !held || held.exp < Date.now() ? undefined : held;
  }

  platformFileFetch(ticket: unknown, file: unknown, path: unknown, init: unknown): Promise<Response | { refused: string; message: string }> {
    return fetchFile({
      charge: () => this.#budget.charge(),
      meta: () => this.#meta(),
      running: () => this.#running(),
      ticket: (id) => this.#liveTicket(id),
      id: (meta) => this.#id(meta),
      runner: (app, target) => appRunner(this.ctx.exports, app, target),
    }, ticket, file, path, init);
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

  #checkedConnections(meta?: Meta) {
    const entries = Object.entries(this.#boundConnections());
    const kept: [string, string][] = [];
    const stale: string[] = [];
    if (entries.length) {
      const show = meta && meta.deleted === undefined;
      const grants = this.#grants();
      for (const entry of entries) {
        const [id, user] = entry;
        if (!canUseConnections(rolesOf(grants, user)[0] ?? null)) stale.push(id);
        else if (show) kept.push(entry);
      }
    }
    return { now: Object.fromEntries(kept), stale };
  }

  /**
   * The bound connections the file may use now: those whose adder is its owner or an editor at this moment. The role
   * is read on every use, not kept from when the connection was added, and never while the file is in Trash. The
   * others are taken off (#dropConnections), in case the sweep when their adder's role changed didn't finish.
   */
  #connectionsNow(meta: Meta): Record<string, string> {
    const { now, stale } = this.#checkedConnections(meta);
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
    const { stale } = this.#checkedConnections();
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
    if (!canUseConnections(role)) return { error: "no-file", message: "Only a file's owner and editors add connections for it." };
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
    const held = typeof ticket === "string" ? this.#liveTicket(ticket) : undefined;
    if (!held) return refused("no-caller");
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
    const bound = canUseConnections(callerRole) ? this.#connectionsNow(meta) : {};
    if (op === "list") {
      const mine: ConnectionInfo[] = await account(held.user).list({ app: meta.app, declared }, "providers");
      const owners = [...new Set(Object.values(bound))];
      const theirs: ConnectionInfo[][] = await Promise.all(owners.map((o) => account(o).list({ app: meta.app, declared, liveWorker }, "custom")));
      return { list: [...mine, ...theirs.flat().filter((c) => Object.hasOwn(bound, c.id))] };
    }
    if (op !== "fetch") return refused("bad-request");
    // A page that only shows the file: a connection is read for it, and nothing is sent through one.
    if (held.shown && !readsOnly((i.request as { method?: unknown } | null)?.method)) return refused("scope", SHOWN_ONLY);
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
    const held = typeof ticket === "string" ? this.#liveTicket(ticket) : undefined;
    if (!held) return { refused: { code: "no-caller", message: "Mint acts only for the person whose request this is." } };
    // Mint acts on the person's whole store: an agent's grant on this file, or a session's relay, reaches none of it.
    if (held.agent) return { refused: { code: "agent-grant", message: "Mint acts only for the person themselves, never for an agent on their file." } };
    const p = (payload ?? {}) as { op?: unknown; input?: unknown };
    // A page that only shows the file reads the store, and changes nothing in it.
    if (held.shown && !mintReads(p.op)) return { refused: { code: "read-only", message: SHOWN_ONLY } };
    try {
      return { ok: await mintCall(this.ctx.exports, held.user, p.op, p.input) };
    } catch (e) {
      if (e instanceof MintError) return { refused: { code: e.code, message: e.message } };
      throw e;
    }
  }

  readonly #oauth = new RunnerOAuth({
    kv: () => this.#kv,
    meta: () => this.#meta(),
    running: () => this.#running(),
    shellOrigins: () => shellOrigins(this.env),
    store: (app) => this.#store(app),
    signIns: async () => {
      await this.#withFacet((facet) => facet.__altoSignInsMoved());
      return this.#signIns;
    },
    id: (meta) => this.#id(meta),
    storageDid: (app) => storageDid(this.ctx.exports, app),
  });

  oauthPage(input: { user: string; app: string; flow: string }): Promise<string | undefined> {
    return this.#oauth.oauthPage(input);
  }

  oauthStart(input: { user: string | undefined; app: string; flow: string; back?: Flow["back"] }): Promise<{ url: string } | { refused: string }> {
    return this.#oauth.oauthStart(input);
  }

  oauthCallback(input: { user: string | undefined; app: string; state: string; cookie?: string; code?: string; error?: string }): Promise<{ outcome: string; back?: Flow["back"] }> {
    return this.#oauth.oauthCallback(input);
  }

  #signInKeyOf?: { of: string; key: Promise<CryptoKey> };
  /**
   * The file's sign-ins (identity/oauth/kept-sign-ins.ts), held here: in the supervisor's own storage, which the app's
   * code has no way to, under a key nothing hands out (seal-key.ts signInKey), and at the provider through the app's
   * own Gateway. The app's configuration is what its facet got; a call that comes with none running reads the store's.
   */
  readonly #signIns = keptSignIns({
    rows: {
      get: (name) => this.#kv.get<SignInRow>(SIGN_IN + name),
      put: (name, row) => this.#kv.put(SIGN_IN + name, row),
      delete: (name) => void this.#kv.delete(SIGN_IN + name),
      names: (prefix) => [...this.#kv.list({ prefix: SIGN_IN + prefix })].map(([key]) => key.slice(SIGN_IN.length)),
    },
    key: () => {
      const meta = this.#meta()!;
      const of = `${meta.app}\n${meta.owner}`;
      if (this.#signInKeyOf?.of !== of) {
        const secret = firstSecret(this.env);
        if (!secret) throw new Error("unsupported: this host has no sealing secret, so it can't keep a sign-in.");
        this.#signInKeyOf = { of, key: signInKey(Uint8Array.from(atob(secret), (c) => c.charCodeAt(0)), meta.app, meta.owner) };
      }
      return this.#signInKeyOf.key;
    },
    config: async () => this.#facetConfig ?? (await this.#store(this.#meta()!.app).secrets()).values,
    ownClient: (name) => this.#store(this.#meta()!.app).oauthConfig(this.#meta()!.owner, name),
    fetch: (url, init) => {
      const running = this.#running()!;
      // init as the engine made it, its redirect: "manual" above all: a Request follows redirects unless told not to.
      return this.ctx.exports.Gateway({ props: { allow: running.network, app: running.did } }).fetch(new Request(url, init));
    },
  });

  /** env.alto.oauth(def).token(): an access token of the file's sign-in for `def`, none while it has none, or what token() throws. */
  async platformOauthToken(def: unknown): Promise<{ token?: string } | { refused: string }> {
    this.#budget.charge();
    return this.#signIns.token(def);
  }

  /**
   * The runtime's hand-over (facet/oauth.ts) of the sign-ins a build before this one kept in the file's own storage,
   * sealed with the app's sealing key: they are kept here from now on. Only after this answer does the runtime drop its own.
   */
  async platformOauthKeep(rows: unknown): Promise<true> {
    this.#budget.charge();
    await this.#signIns.adopt(rows, await this.#sealKey());
    return true;
  }

  /**
   * env.alto.sealKey(): this app's sealing key for its owner's files here (seal-key.ts), from the cloud's
   * first secret (ai-keys.ts firstSecret); undefined while none is set.
   */
  async platformSealKey(): Promise<string | undefined> {
    this.#budget.charge();
    return this.#sealKey();
  }

  async #sealKey(): Promise<string | undefined> {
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
      this.#tellHook();
      log("webhook-url", { app: meta.app, class: meta.className });
    }
    const origin = shellOrigins(this.env)[0] ?? "";
    return `${origin}/api/cloud/hook/${encodeURIComponent(meta.app)}/${this.#id(meta)}/${key}`;
  }

  /** The webhook URL's end: what is kept of its deliveries goes too. */
  #endHook() {
    if (this.#kv.delete("hook")) this.#tellHook();
  }

  /** The key HookQueue was last told by this object (null: none); undefined while it isn't sure to know. */
  #hookTold?: string | null;
  #hookTelling: Promise<void> = Promise.resolve();
  /**
   * Tells HookQueue the digest of the key as it is then, one call after the other, so the last says what is true. A key
   * it didn't hear of is told again at the next delivery, or as the object starts. An end it didn't hear of isn't: what
   * it keeps then gets this object's 404, and goes.
   */
  #tellHook() {
    const meta = this.#meta()!;
    this.#hookTelling = this.#hookTelling.then(async () => {
      try {
        // Being restored, its rows are another moment's: it starts again after, and tells then.
        if (await this.#shut()) return;
        const key = this.#kv.get<string>("hook") ?? null;
        if (key === this.#hookTold) return;
        this.#hookTold = undefined;
        await hookQueue(this.ctx.exports, meta.app, meta).know(key === null ? null : await hookDigest(key));
        this.#hookTold = key;
      } catch (e) {
        log("hook-tell-failed", { message: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    });
    this.ctx.waitUntil(this.#hookTelling);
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
   * that one path through (atAddress) at any address the file has until then. Only while the file's owner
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

  readonly #noSignIn = new RunnerNoSignIn({
    meta: () => this.#meta(),
    running: () => this.#running(),
    webhookKey: () => this.#kv.get<string>("hook"),
    tellHook: () => this.#tellHook(),
    hooksTaken: {
      has: (id) => !!this.#kv.get<string[]>("hooks-taken")?.includes(id),
      add: (id) => this.#kv.put("hooks-taken", [...(this.#kv.get<string[]>("hooks-taken") ?? []), id].slice(-HOOKS_TAKEN)),
    },
    openWebGrant: () => this.#openWebGrant(),
    over: (key, ms, limit) => this.#over(key, ms, limit),
    deliverAccess: () => this.#deliverAccess(),
    deliverSessionEvents: () => this.#events.deliver(),
    fetch: (request) => this.#asked((facet) => facet.fetch(request())),
    deliver: (request) => this.#asked((facet) => this.#delivered(facet.fetch(request()))),
    webAnswer: (res, at, until) => this.#webAnswer(res, at, until),
    measure: () => this.#fileStorage.measure(),
    streamIn: (request, limit) => this.#streamIn(request, limit),
    changesFirst: () => this.#changesFirst(),
    fetchIn: (url, method, headers, body) => this.#fetchIn(url, method, headers, body),
    noteChange: () => this.#noteChange(),
  });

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
   * Where the open web reaches this LiveWorker: git at its file's address plus ".git" (atAddress). No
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
      this.#endHook();
      // Its open-web and signed-URL event streams end with it.
      for (const cut of [...(this.#streams.get("web") ?? [])]) cut();
    }
    await this.#index(meta, "web");
    log("open-web", { app: meta.app, class: meta.className, open: body.open });
    return json({ openWeb: await this.#openWebState(meta) });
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
    const all = this.#ofPeople<Profile>("profiles");
    const prev = all[user];
    const name = cleanName(profile.name);
    const image = cleanImage(profile.image);
    if (prev && prev.name === name && prev.image === image) return;
    this.#kv.put("profiles", { ...all, [user]: { ...(name ? { name } : {}), ...(image ? { image } : {}) } });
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
    let known = this.#ofPeople<Profile>("profiles");
    const looked = this.#ofPeople<number>("profile-lookups");
    const now = Date.now();
    const missing = ids.filter((u) => !isGuest(u) && !known[u] && (looked[u] ?? 0) < now - LIMITS.profileLookupMs).slice(0, 20);
    if (missing.length) {
      const found = await Promise.all(
        missing.map((u) => (this.ctx.exports.Inbox.getByName(u).profile() as Promise<Profile | null>).catch(() => null)),
      );
      known = this.#ofPeople<Profile>("profiles");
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
    if (Date.now() >= (this.#kv.get<number>("sockets-until") ?? Infinity)) await this.#closeExpired(true);
    await this.#handOverDue();
    await this.#woken();
    // Whatever wake that left, or none.
    await this.#wakeForIndex();
    await this.#wakeForHandOver();
    await this.#wakeForSockets();
  }

  /** What else the file woke for. */
  async #woken(): Promise<void> {
    // A fork that was never finished (forkFile): deleted after a day, nothing else runs for it.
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
    // A build its publisher no longer signs runs none of them, and loses none: they wait for one that may run. With none
    // waiting nobody is asked, and no wake comes again for it.
    const running = this.#running();
    if (running && live() && this.#schedules.waiting()) {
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
                  return await this.#guestTimed(() => facet.__altoScheduled(id, data, info));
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
export interface SessionEndedEvent {
  session: string;
  at: number;
}
/** What an app's onTurnEnded gets: the session it started, the turn (an id of its own), when it ended, and how. */
export interface TurnEndedEvent extends SessionEndedEvent {
  turn: string;
  status: "completed" | "failed" | "interrupted";
}
/** One that waits. `user`: whose session a turn's is. `tries`: how often the app's handler failed on it, `after`: when it may have it again, `since`: when it came here (its `at` is the computer's, and may be long before). */
export type SessionEvent = { kind: "turn" | "ended"; user?: string; tries?: number; after?: number; since?: number; turn?: string; status?: string } & SessionEndedEvent;
/** The same one, told again: a session ends once, and a turn has its own id. */
const sameEvent = (a: SessionEvent, b: SessionEvent) => a.kind === b.kind && a.session === b.session && a.turn === b.turn;

/** What `work` answers, or a refusal once `ms` passed. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error(`Not done in ${ms / 1000} s.`)), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
