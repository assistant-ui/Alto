// The dashboard's side of the Alto cloud: the person's
// assistant-ui sign-in, app tokens for app frames, bundle upload and
// download by hash, and share links.
//
// Everything goes through the dashboard's own worker (workers/dashboard/worker.ts):
// /api/auth/* (aui-auth, host-only cookies the page never reads) and
// /api/cloud/* (forwarded to the cloud with the access token). The Vite dev
// server passes both to that worker and a local cloud (scripts/dev-backend.ts).
import type { EndedWhy } from "../../../cloud/agent-sessions";
import { bundleHash } from "./swbn/verify";
import { uploadParts } from "./swbn/parts";
import { startWork } from "./work";
import { HttpRangeSource } from "./swbn/range";
import { BUNDLE_MAX_BYTES } from "./swbn/updates";
import { bundleUrl } from "./bundle-url";
import { noAnswer, readRefusal } from "./cloud-refusal";
import type { AppRef, HostFile } from "./live-workers/hosts";
import type { Publishing } from "../../../cloud/mint";
import { CLOUD, type Role } from "./live-workers/model";
import { dpopProof, dpopThumbprint, newDpopKey } from "./live-workers/host-client";
import { signedOutOf } from "./live-workers/saved-hosts";
import { FILE_KEY_HEADER } from "../livefile/protocol";
import { forgetKeys } from "./kept";
import { useSyncExternalStore } from "react";
import { SESSION_ANSWER_MS } from "../../startup";
import { fileName } from "./shown-name";
import { RETURN_HASH } from "./sign-in";

/** How long a signed-in request waits for its answer to start before it is sent again. */
const SIGNED_IN_ANSWER_MS = 10_000;

/**
 * A request that goes with the sign-in may renew it: the answer carries the new sign-in cookies, and the refresh
 * token the browser still holds is spent at accounts. If that answer never arrives (a dropped connection, a Mac going
 * to sleep), the browser keeps the spent token, and the next request sends it; accounts takes a spent token as stolen
 * once its 60-second grace is over and ends every Alto sign-in the person has (LIFE-3042: a Board tab's update check
 * on Nov 24, which asked again 95 s later). So the answer's start is waited for SIGNED_IN_ANSWER_MS, and a request
 * that got none, or no connection, is sent once more at once, inside the grace, where the same token gets the same
 * answer. Only the wait for the headers is timed: a large bundle may take as long as it takes to arrive.
 */
export async function signedInFetch(url: string, init: RequestInit = {}, answerMs = SIGNED_IN_ANSWER_MS): Promise<Response> {
  const once = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException("No answer in time.", "TimeoutError")), answerMs);
    try {
      return await fetch(url, { ...init, credentials: "same-origin", signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    return await once();
  } catch {
    return once();
  }
}

interface AccountUser {
  id: string;
  email: string | null;
  name: string | null;
  image: string | null;
}

export type Account =
  | { status: "loading" }
  /** No sign-in here (a dev dashboard), or, `unreachable`, the sign-in couldn't be read just now (read again soon). */
  | { status: "unavailable"; unreachable?: true }
  | { status: "signed-out" }
  | { status: "signed-in"; user: AccountUser };

/** Whether who is signed in couldn't be read: nobody is said to be signed out then. It is read again by itself. */
export const isUnread = (a: Account): boolean => a.status === "unavailable" && !!a.unreachable;
/** What a page that needs the account says then. */
export const UNREAD_WORDS = "Alto can't check your sign-in right now. It tries again by itself.";

let account: Account = { status: "loading" };
const listeners = new Set<() => void>();
let loading: Promise<Account> | undefined;
let reading = false;
let readAt = 0;

const userOf = (a: Account) => (a.status === "signed-in" ? a.user.id : a.status === "signed-out" ? null : undefined);

/**
 * The other tabs of this origin hear who is signed in, as each tab reads it: a sign-out or a new sign-in in one leaves
 * the others' app tokens (minted for the person before) unused, and has them read the sign-in again. A tab that starts
 * signing out says so first ({ signingOut }): until a tab reads who is signed in after it (the signing-out tab's next
 * page, once the logout cleared the cookies), the others mint no app token, since the old sign-in still works.
 */
const accountChannel = globalThis.window?.altoHome?.changes ??
  (typeof BroadcastChannel === "function" ? new BroadcastChannel("alto-account") : undefined);
/** A sign-out under way in some tab: no app token is minted meanwhile (or for SIGN_OUT_MS at most). */
let signingOut: ReturnType<typeof setTimeout> | undefined;
const SIGN_OUT_MS = 60_000;
function holdForSignOut() {
  forgetTokens();
  clearTimeout(signingOut);
  // A logout that never came back (its tab closed): read the sign-in again, and mint as it says.
  signingOut = setTimeout(() => {
    signingOut = undefined;
    void loadAccount(true);
  }, SIGN_OUT_MS);
}
if (accountChannel) {
  accountChannel.onmessage = (e: MessageEvent<{ user?: unknown; signingOut?: unknown }>) => {
    if (e.data?.signingOut === true) return holdForSignOut();
    const user = e.data?.user;
    if (typeof user !== "string" && user !== null) return;
    // Who is signed in now, as read after any sign-out: minting may go on.
    clearTimeout(signingOut);
    signingOut = undefined;
    if (user !== userOf(account)) {
      forgetTokens();
      void loadAccount(true);
    }
  };
}

function set(next: Account) {
  const was = userOf(account);
  account = next;
  const now = userOf(next);
  // Someone else (or no one) is signed in now: app tokens minted before were another person's.
  if (now !== undefined && was !== now) {
    if (was !== undefined) forgetTokens();
    accountChannel?.postMessage({ user: now });
  }
  for (const fn of listeners) fn();
}

/** A sign-in that couldn't be read is read again by the next ask this long after. */
const SESSION_RETRY_MS = 3_000;
/** And by itself, waiting twice as long each time up to this: nothing on the page may ask again. */
const SESSION_RETRY_MAX_MS = 30_000;
let wait = SESSION_RETRY_MS;
let rereading: ReturnType<typeof setTimeout> | undefined;

async function readAccount(): Promise<Account> {
  try {
    // Home started the same bounded read in index.html. A backend call can be waiting on it (AUI-323).
    const res = await (globalThis.window?.altoHome?.session ?? signedInFetch("/api/auth/session", { cache: "no-store" }, SESSION_ANSWER_MS));
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("json")) {
      // A server error is a moment's (a deploy); anything else means there's no sign-in here.
      const configured = (await res.clone().json().catch(() => null))?.error !== "sign-in-not-configured";
      return res.status >= 500 && configured ? { status: "unavailable", unreachable: true } : { status: "unavailable" };
    }
    const body = (await res.json()) as { user: AccountUser | null };
    return body.user ? { status: "signed-in", user: body.user } : { status: "signed-out" };
  } catch {
    return { status: "unavailable", unreachable: true };
  }
}

/** The sign-in state: read once, again on loadAccount(true), and again soon after a read that couldn't reach it. */
export function loadAccount(force = false): Promise<Account> {
  const retry = !reading && account.status === "unavailable" && account.unreachable && Date.now() - readAt >= SESSION_RETRY_MS;
  if (loading && !force && !retry) return loading;
  if (force || retry) delete globalThis.window?.altoHome;
  reading = true;
  const run: Promise<Account> = readAccount().then((next) => {
    // A forced read (e.g. another tab signed out) supersedes even a response already in flight.
    if (loading !== run) return loading!;
    reading = false;
    readAt = Date.now();
    set(next);
    clearTimeout(rereading);
    if (next.status === "unavailable" && next.unreachable) {
      rereading = setTimeout(() => void loadAccount(true), wait);
      wait = Math.min(wait * 2, SESSION_RETRY_MAX_MS);
    } else wait = SESSION_RETRY_MS;
    return next;
  });
  loading = run;
  return run;
}

/** Calls `fn` each time the sign-in is read, until the page goes. */
export const onAccountChanged = (fn: () => void): void => void listeners.add(fn);

/**
 * Calls `fn` with the id of whoever is signed in, at once and each time it is another: what somebody before them left
 * here can go. A sign-in that only ended, and comes back as the same person, changes nothing.
 */
export const onPerson = (fn: (user: string) => void): void => {
  let last: string | undefined;
  const look = () => {
    if (account.status !== "signed-in" || account.user.id === last) return;
    last = account.user.id;
    fn(last);
  };
  look();
  onAccountChanged(look);
};

/** Calls `fn` as the sign-in state changes, read here or told by another tab; reads it when nothing has yet. */
export const onAccount = (fn: () => void) => {
  listeners.add(fn);
  void loadAccount();
  return () => void listeners.delete(fn);
};
/**
 * The sign-in state as last read, with no wait (a page that is closing can't await before its fetch). It never reads
 * again, not even after an unreachable read: callers that need a fresh answer use loadAccount().
 */
export const accountNow = () => account;

/** The sign-in state, read once; a read that ends before the component subscribes is seen too. */
export function useAccount(): Account {
  return useSyncExternalStore(onAccount, accountNow);
}

/**
 * Signs out of Alto and of assistant-ui. A top-level POST to aui-auth's
 * /api/auth/logout, never a fetch: the worker revokes this sign-in's refresh
 * token (RFC 7009) and clears its cookies, then sends the browser to accounts'
 * end-session with the token's logout proof, which ends the accounts session
 * (and every app's refresh token under it) and comes back to
 * /api/auth/logout-complete, then the landing page. A fetch can't follow that redirect:
 * accounts' session cookie only goes along on a top-level navigation, so the
 * accounts session stayed and the next sign-in went straight through.
 * POST, because link prefetching runs a GET; same-origin, which aui-auth checks.
 */
export function signOut() {
  // The others hold their minting till this tab's next page reads the sign-in (signed out) and says so.
  holdForSignOut();
  accountChannel?.postMessage({ signingOut: true });
  // The apps' device keys go with the sign-in (kept.ts): one small IndexedDB clear, in long before the logout's answer
  // replaces this page. Each is kept by person besides, so a key never reaches someone else's sign-in either way.
  void forgetKeys();
  try {
    sessionStorage.removeItem(RETURN_HASH);
  } catch {
    /* storage blocked */
  }
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/api/auth/logout";
  form.hidden = true;
  document.body.append(form);
  // This device's notifications end with the sign-in (src/lib/push.ts), while the account can still drop them: at most
  // SIGN_OUT_PUSH_MS, then the logout goes on regardless. One that didn't end in time ends as the next page starts
  // signed out (startPush), and the account drops it when its next push answers 410.
  const pushEnded = import("./push").then((m) => m.endPushForSignOut()).catch(() => {});
  // What the account alone has on Home goes with it (home-sync.ts).
  const left = import("./home-sync").then((m) => m.leaveHome()).catch(() => {});
  // And what was written to agents.
  try {
    localStorage.setItem(LEFT, "1");
  } catch {
    // Storage off: then there are no drafts either.
  }
  const words = forgetLeft().catch(() => {});
  void Promise.race([Promise.all([pushEnded, left, words]), new Promise((r) => setTimeout(r, SIGN_OUT_PUSH_MS))]).then(() => form.submit());
}
const SIGN_OUT_PUSH_MS = 1_500;
/** A sign-out that hasn't forgotten yet what the person left here: it may be cut off, by a request that holds a lock (agent-commands.ts). */
const LEFT = "alto-signed-out";
const forgetLeft = async () => {
  await (await import("./agent-commands")).forgetWords();
  localStorage.removeItem(LEFT);
};
/** As a page starts: does the rest of a sign-out that was cut off. A sign-in that only ended leaves no mark. */
export const finishSignOut = (): void => {
  try {
    if (localStorage.getItem(LEFT)) void forgetLeft().catch(() => {});
  } catch {
    // Storage off: nothing is left.
  }
};

// --- Bundles


export class CloudError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** Sent to the app's frame next to the code (version, build, hash). */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function cloudJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  return cloudAnswer<T>(await fetch(`/api/cloud${path}`, { credentials: "same-origin", cache: "no-store", ...init }));
}

async function cloudAnswer<T>(res: Response): Promise<T> {
  const type = res.headers.get("content-type") ?? "";
  // A page where JSON should be: no cloud on this shell ("unavailable"), or with a server error, one that is down.
  if (!type.includes("json")) throw new CloudError(res.status >= 500 ? "unreachable" : "unavailable", `The Alto cloud didn't answer as expected (${res.status}). Try again.`);
  const body = (await res.json()) as T;
  if (!res.ok) {
    const { code, message } = readRefusal(res.status, body, "unreachable");
    throw new CloudError(code, message);
  }
  return body;
}

/** Whether this person may add the app (workers/cloud/offers.ts): a CloudError when not. */
export const askOffered = (did: string): Promise<unknown> => cloudJson(`/offers?${new URLSearchParams({ app: did })}`);

// Keyed by app and hash, as the cloud keeps bundles: two apps can share one hash.
const uploaded = new Set<string>();
// A redial while the bundle is still going up waits on that upload instead of sending it again.
const uploading = new Map<string, Promise<void>>();

/** A bundle the shell doesn't keep (an app its host serves): its hash, and its bytes when a host must be sent them. */
export interface LazyBundle {
  hash: string;
  load: () => Promise<ArrayBuffer>;
  /** Where its host serves it by range: one over 32 MB goes to the cloud from there in parts, never loaded whole. */
  url?: string;
}

/**
 * Sends the bundle at `url` to the cloud in parts if it is over 32 MB (src/lib/swbn/parts.ts), read by range a part
 * at a time; the cloud checks it whole against its signature. False for a smaller one, or a host that doesn't say the
 * size by range: that one goes whole.
 */
async function uploadBig(base: string, url: string, hash: string): Promise<boolean> {
  const probe = await fetch(url, { headers: { range: "bytes=0-0" }, credentials: "omit" }).catch(() => undefined);
  // A server that ignores Range is already sending the whole bundle. We only need its headers here.
  void probe?.body?.cancel().catch(() => {});
  const size = Number(/\/(\d+)$/.exec((probe?.status === 206 && probe.headers.get("content-range")) || "")?.[1]);
  if (!(size > BUNDLE_MAX_BYTES)) return false;
  const source = new HttpRangeSource(url);
  const out = await uploadParts<{ hash: string }>(
    (method, query, body) => cloudJson(`${base}/parts?${query}`, { method, body: body as BodyInit }),
    (start, end) => source.read(start, end),
    size,
  ).finally(() => source.stop());
  if (out.hash !== hash) throw new CloudError("bad-hash", "The bundle does not match its hash.");
  return true;
}

/** Forgets that the cloud holds this bundle: it answered bundle-unknown, so the next ensureUploaded asks it again. */
export function forgetUploaded(did: string, hash: string): void {
  uploaded.delete(`${did} ${hash}`);
}

/** Makes sure the cloud holds this bundle (it verifies it); uploads only if unknown. A lazy bundle is fetched only then. */
export async function ensureUploaded(did: string, bundle: ArrayBuffer | LazyBundle): Promise<string> {
  const hash = bundle instanceof ArrayBuffer ? await bundleHash(bundle) : bundle.hash;
  const key = `${did} ${hash}`;
  if (uploaded.has(key)) return hash;
  let pending = uploading.get(key);
  if (!pending) {
    const base = `/bundles/${encodeURIComponent(did)}`;
    // A page reload would cut it off (work.ts).
    const endWork = startWork();
    pending = (async () => {
      try {
        await cloudJson(`${base}/${hash}/info`);
      } catch (e) {
        if (!(e instanceof CloudError) || e.code !== "not-found") throw e;
        if (bundle instanceof ArrayBuffer || !bundle.url || !(await uploadBig(base, bundle.url, hash))) {
          const body = bundle instanceof ArrayBuffer ? bundle : await bundle.load();
          await cloudJson(base, { method: "POST", body, headers: { "content-type": "application/octet-stream" } });
        }
      }
      uploaded.add(key);
    })().finally(() => {
      uploading.delete(key);
      endWork();
    });
    uploading.set(key, pending);
  }
  await pending;
  return hash;
}

/** A bundle the cloud stores, by hash; checked against the hash before it is used. */
export async function fetchCloudBundle(did: string, hash: string): Promise<ArrayBuffer> {
  const res = await fetch(bundleUrl(did, hash), { credentials: "omit" });
  if (!res.ok) throw new CloudError("not-found", "The Alto cloud has no build with that hash.");
  const bytes = await res.arrayBuffer();
  if ((await bundleHash(bytes)) !== hash) throw new CloudError("bad-hash", "The bundle does not match its hash.");
  return bytes;
}

export async function cloudBundleInfo(did: string, hash: string): Promise<{ version: string; build?: number } | undefined> {
  try {
    return await cloudJson<{ version: string; build?: number }>(`/bundles/${encodeURIComponent(did)}/${hash}/info`);
  } catch {
    return undefined;
  }
}

/**
 * The newest build of an app the cloud holds (anyone who ran it uploaded it), if any. None for a store-only app asked
 * about by someone who isn't a member: the answer has no hash (workers/dashboard/worker.ts storeOnlyLatest).
 */
export async function latestCloudBundle(did: string): Promise<{ version: string; build?: number; hash: string; did?: string } | undefined> {
  return latestCloudBundleOrThrow(did).catch(() => undefined);
}

/** latestCloudBundle, but a cloud that couldn't answer throws: undefined only when it holds no build of `did` (404). */
export async function latestCloudBundleOrThrow(did: string): Promise<{ version: string; build?: number; hash: string; did?: string } | undefined> {
  const res = await fetch(`/api/cloud/bundles/${encodeURIComponent(did)}/latest`, { credentials: "same-origin", cache: "no-store" });
  if (res.status === 404) return undefined;
  const latest = await cloudAnswer<{ version: string; build?: number; hash?: string; did?: string }>(res);
  return latest.hash ? { ...latest, hash: latest.hash } : undefined;
}

// --- App tokens

interface AppToken {
  token: string;
  exp: number;
  user: string;
  /** How far the cloud's clock was ahead of this device's when it was minted (ms): proofs are dated by the cloud's. */
  ahead: number;
}
/**
 * This page's key for its app tokens (DPoP, RFC 9449): each token is bound to it, and the cloud takes one only with a
 * proof this key signed for that request. Its private half can't leave WebCrypto, and it lives as long as the page,
 * as the tokens do: a token copied out of the page is no use anywhere else.
 */
let tokenKey: Promise<{ key: CryptoKeyPair; jkt: string }> | undefined;
const keyOfTokens = () => (tokenKey ??= newDpopKey().then(async (key) => ({ key, jkt: await dpopThumbprint(key) })));

/**
 * The proof that goes with `t` on one request, `method` to `url`. Each is good once and lives a minute: sign it right
 * before the request that carries it, after anything slow (an upload).
 */
export async function appProof(t: AppToken, method: string, url: URL): Promise<string> {
  return dpopProof((await keyOfTokens()).key, method, url.href, t.token, Date.now() + t.ahead);
}

const tokens = new Map<string, AppToken>();
const pendingTokens = new Map<string, Promise<AppToken>>();
/** Bumped as tokens are forgotten: a token minted across a bump is not kept. */
let tokenEpoch = 0;
function forgetTokens() {
  tokenEpoch++;
  tokens.clear();
  pendingTokens.clear();
  dropCloudTreeCache();
}

/** An app token for `did`, minted by the cloud for the signed-in person. */
export async function appToken(did: string, fresh = false): Promise<AppToken> {
  if (signingOut) throw new CloudError("signed-out", "Signing out of Alto.");
  const cached = tokens.get(did);
  if (!fresh && cached && cached.exp * 1000 - Date.now() > 120_000) return cached;
  if (!fresh) {
    const inflight = pendingTokens.get(did);
    if (inflight) return inflight;
  }
  let run: Promise<AppToken> | undefined;
  const epoch = tokenEpoch;
  run = (async () => {
    try {
      // Goes with the sign-in, which it may renew; bounded like the sign-in read, since every backend call waits on it.
      const res = await signedInFetch(
        "/api/cloud/token",
        { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: did, jkt: (await keyOfTokens()).jkt }) },
        SESSION_ANSWER_MS,
      ).catch(() => {
        throw new CloudError("unreachable", "Alto can't reach the cloud right now.");
      });
      const minted = await cloudAnswer<Omit<AppToken, "ahead"> & { lifetime?: number }>(res);
      // The cloud's clock, from the token it just dated: a device whose own is off still dates its proofs right.
      const t: AppToken = { ...minted, ahead: minted.lifetime ? (minted.exp - minted.lifetime) * 1000 - Date.now() : 0 };
      // Kept only while it is the signed-in person's (forgetTokens may have run while it was minted).
      if (epoch !== tokenEpoch || signingOut) throw new CloudError("signed-out", "The sign-in changed while this app's token was made.");
      if (account.status !== "signed-in" || account.user.id === t.user) tokens.set(did, t);
      return t;
    } catch (e) {
      if (e instanceof CloudError && e.code === "signed-out") void loadAccount(true);
      throw e;
    } finally {
      if (pendingTokens.get(did) === run) pendingTokens.delete(did);
    }
  })();
  pendingTokens.set(did, run);
  return run;
}

/** A folder in the person's cloud files (workers/cloud/drive.ts). `parent` is "" at the top. */
export interface CloudFolder {
  id: string;
  name: string;
  parent: string;
  /** How its picture looks (alto-ui/folder). */
  color?: string;
  icon?: string;
}

const CLOUD_TREE_TTL_MS = 5_000;
/** A file in the person's cloud Trash, of any app (GET /actors' `trash`): `app`, where to get it on a device without it. */
export interface CloudTrashed {
  id: string;
  title?: string;
  deleted: number;
  app: AppRef;
}

/** An agent session in the person's Trash (GET /actors' `trashedSessions`): it is no app's. */
export type TrashedSession = { id: string; name: string; deleted: number; why?: EndedWhy };

type CloudTree = { files: HostFile[]; folders: CloudFolder[]; trash: CloudTrashed[]; /** Null: they couldn't be read. */ sessions: TrashedSession[] | null };

/** The tree as far as it is read: the folders and trashed sessions at once, then each app's files as its store answers. */
export interface CloudTreeSoFar extends CloudTree {
  /** The apps the person has files of, by DID. */
  apps: ReadonlySet<string>;
  /** Each DID those have had, to the one in `apps`: an app in none has no files here. Unset where the cloud didn't say. */
  dids?: ReadonlyMap<string, string>;
  /** The ones still being asked. */
  waiting: ReadonlySet<string>;
  /** The ones whose store didn't answer: what is there isn't known. */
  silent: ReadonlySet<string>;
}

/** One reading of the tree, which every caller of its time joins. */
interface TreeRead {
  user: string;
  /** Undefined until the folders are in. */
  now?: CloudTreeSoFar;
  /** Every app's. Throws when the tree, or an app's store, didn't answer. */
  whole: Promise<CloudTree>;
  /** When it ended, whole. */
  at?: number;
  /** Who hears of each part. */
  heard: Set<() => void>;
}
let treeRead: TreeRead | undefined;

/** Counts the drops below: a listing kept from before the last one is no longer how things are (files.ts currentRound). */
let treeDrops = 0;
export const cloudTreeDrops = () => treeDrops;

/** Drops the short-lived `/api/cloud/actors` tree memo after a file, folder, handle, or sign-in change. */
export function dropCloudTreeCache(): void {
  treeDrops++;
  treeRead = undefined;
}

/** A line of GET /actors?parts (workers/cloud/file-list.ts): the first has the folders, the agent sessions in Trash (null: unread) and the apps, each other one an app's files. */
type TreeLine = { folders: CloudFolder[]; trashedSessions: TrashedSession[] | null; apps: string[]; dids?: Record<string, string[]> } | { app: string; files: HostFile[]; trash: CloudTrashed[] } | { app: string; silent: true };
/** The cloud gives up on a store before this: with nothing heard for so long, the connection is gone. */
const TREE_QUIET_MS = 20_000;

async function readTree(got: (tree: CloudTreeSoFar) => void): Promise<void> {
  const abs = <T extends { app: AppRef }>(f: T): T => ({ ...f, app: { ...f.app, src: new URL(f.app.src, location.origin).href } });
  // It goes with the sign-in, which it may renew: given up on only as signedInFetch does.
  const res = await signedInFetch("/api/cloud/actors?parts", { cache: "no-store" });
  if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("ndjson")) {
    // A refusal, or a cloud from before the parts, for the minutes a deploy takes.
    const { files, folders, trash, trashedSessions } = await cloudAnswer<{ files: HostFile[]; folders?: CloudFolder[]; trash?: CloudTrashed[]; trashedSessions?: TrashedSession[] | null }>(res);
    return got({ files: files.map(abs), folders: folders ?? [], trash: (trash ?? []).map(abs), sessions: trashedSessions ?? null, apps: new Set(files.map((f) => f.app.did)), waiting: new Set(), silent: new Set() });
  }
  let tree: CloudTreeSoFar | undefined;
  const take = (line: TreeLine) => {
    if ("folders" in line) tree = { files: [], folders: line.folders, trash: [], sessions: line.trashedSessions, apps: new Set(line.apps), ...(line.dids ? { dids: new Map(Object.entries(line.dids).flatMap(([app, all]) => all.map((did) => [did, app] as const))) } : {}), waiting: new Set(line.apps), silent: new Set() };
    else if (tree) {
      const waiting = new Set(tree.waiting);
      waiting.delete(line.app);
      tree = "silent" in line ? { ...tree, waiting, silent: new Set([...tree.silent, line.app]) } : { ...tree, waiting, files: [...tree.files, ...line.files.map(abs)], trash: [...tree.trash, ...line.trash.map(abs)] };
    }
  };
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const quiet = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new CloudError("unreachable", noAnswer())), TREE_QUIET_MS)));
    const { value, done } = await Promise.race([reader.read(), quiet])
      .catch((e: unknown) => {
        void reader.cancel().catch(() => {});
        throw e;
      })
      .finally(() => clearTimeout(timer));
    if (done) break;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line) take(JSON.parse(line) as TreeLine);
    if (tree) got(tree);
  }
  // Cut off on its way.
  if (!tree || tree.waiting.size) throw new CloudError("unreachable", noAnswer());
}

/** The reading of the person's tree going on now, or a whole one from the last few seconds; else a new one. */
function currentTree(user: string): TreeRead {
  const had = treeRead?.user === user ? treeRead : undefined;
  if (had && (had.at === undefined || Date.now() - had.at < CLOUD_TREE_TTL_MS)) return had;
  const heard = new Set<() => void>();
  const read: TreeRead = {
    user,
    heard,
    whole: readTree((now) => {
      read.now = now;
      for (const hear of [...heard]) hear();
    }).then(
      () => {
        if (read.now!.silent.size) throw filesUnread();
        read.at = Date.now();
        return read.now!;
      },
    ),
  };
  // One that failed isn't kept: the next caller asks again.
  read.whole.catch(() => treeRead === read && (treeRead = undefined));
  return (treeRead = read);
}

/** The person's tree as it comes: `now()` is undefined until the folders are in, `got` hears of each part, and `whole` settles once every app is in. */
export function cloudTreeSoFar(user: string, got?: () => void): { now(): CloudTreeSoFar | undefined; whole: Promise<unknown> } {
  const read = currentTree(user);
  if (got) read.heard.add(got);
  return { now: () => read.now, whole: read.whole };
}

/** What of the tree a caller needs, so that it doesn't wait for the other apps' stores. */
export type Enough = (tree: CloudTreeSoFar) => boolean;
export const FOLDERS: Enough = () => true;
/** Every app's: for a caller that shows them all. */
export const WHOLE: Enough = () => false;
/** The DID the tree has an app by, whichever of its own this device runs it as: null when the person has no files of it, undefined where the cloud didn't say. */
export const appIn = (t: CloudTreeSoFar, did: string): string | null | undefined => (t.apps.has(did) ? did : t.dids ? (t.dids.get(did) ?? null) : undefined);
/** One app's files. */
export const filesOfApp = (did: string): Enough => (t) => {
  const app = appIn(t, did);
  return app === null || (app !== undefined && !t.waiting.has(app) && !t.silent.has(app));
};
export const hasFile = (id: string): Enough => (t) => t.files.some((f) => f.id === id);

/**
 * The signed-in person's cloud LiveWorkers of every app, each with its app (src: its newest build here), its name
 * and folder, and their folders, as soon as it has `enough`. Throws when it can't be read (ownCloudTree's
 * empty tree is no answer to a lookup).
 */
export async function cloudTree(user: string, enough: Enough): Promise<CloudTree> {
  const read = currentTree(user);
  const tree = await new Promise<CloudTree>((resolve, reject) => {
    const look = () => {
      if (!read.now || !enough(read.now)) return;
      read.heard.delete(look);
      resolve(read.now);
    };
    read.heard.add(look);
    look();
    read.whole.then(resolve, reject);
  });
  return { files: tree.files.slice(), folders: tree.folders.slice(), trash: tree.trash.slice(), sessions: tree.sessions && tree.sessions.slice() };
}

/** Who is in a shared cloud file, its owner first: the first few, of `peopleCount` (GET /api/cloud/actors/people). */
export interface FilePeople {
  people: { name: string; image?: string; role: Role; you?: true }[];
  peopleCount: number;
}
/** What is known of the people in the person's shared cloud files, by the file's id. */
export interface PeopleRead {
  user: string;
  drops: number;
  began: number;
  ended?: number;
  /** The last answer's until this one comes. */
  files: Record<string, FilePeople>;
}
let peopleRead: PeopleRead | undefined;
/** After this long (the cloud answers in 2 s) the people aren't said to be on their way any more: the next listing has them. */
const PEOPLE_WAIT_MS = 3_000;

/**
 * Who is in the signed-in person's shared cloud files, as far as it is known now; asks when it isn't, or no longer is.
 * Never waited for (`peopleComing`): a listing goes on without it, and one that failed, or a cloud without the route, names nobody.
 */
export function cloudPeople(user: string): PeopleRead {
  const had = peopleRead?.user === user ? peopleRead : undefined;
  if (had && had.drops === treeDrops && (had.ended === undefined || Date.now() - had.ended < CLOUD_TREE_TTL_MS)) return had;
  const read: PeopleRead = { user, drops: treeDrops, began: Date.now(), files: had?.files ?? {} };
  void (async () => {
    read.files = (await cloudAnswer<{ files: PeopleRead["files"] }>(await signedInFetch("/api/cloud/actors/people", { cache: "no-store" }))).files;
  })()
    .catch(() => {})
    .finally(() => (read.ended = Date.now()));
  return (peopleRead = read);
}
export const peopleComing = (read: PeopleRead): boolean => read.ended === undefined && Date.now() - read.began < PEOPLE_WAIT_MS;

/**
 * The signed-in person's cloud tree, or an empty one (signed out, or when it can't be read just now: a lookup that must
 * tell "not there" from "not reached" reads cloudTree instead), with each file's
 * name, folder and address there by id, and its folders as a host's. `enough`: as cloudTree has it.
 */
export async function ownCloudTree(enough: Enough): Promise<{
  signedIn: boolean;
  /** The sign-in or the tree couldn't be read: empty says nothing of what is there. */
  unread: boolean;
  files: HostFile[];
  folders: CloudFolder[];
  named: Map<string, Pick<HostFile, "title" | "folder" | "path" | "draft">>;
  hostFolders: (CloudFolder & { host: typeof CLOUD })[];
  trash: CloudTrashed[];
}> {
  const acct = await loadAccount().catch(() => ({ status: "unavailable" as const, unreachable: true }));
  const signedIn = acct.status === "signed-in";
  const none: CloudTree = { files: [], folders: [], trash: [], sessions: [] };
  let unread = acct.status === "unavailable" && !!acct.unreachable;
  const { files, folders, trash } = signedIn ? await cloudTree(acct.user.id, enough).catch(() => ((unread = true), none)) : none;
  return {
    signedIn,
    unread,
    files,
    folders,
    trash,
    named: new Map(files.map((f) => [f.id, { title: f.title, folder: f.folder, path: f.path, ...(f.draft ? { draft: true as const } : {}) }])),
    hostFolders: folders.map((f) => ({ ...f, host: CLOUD })),
  };
}

/**
 * What to say when an answer needs what is on the hosts that didn't answer (`missing`, LiveWorkerList), or that refused this
 * shell's sign-in: it names them, for Alto's own pages only. An app gets other words (sandbox.ts told).
 */
export const filesUnread = (missing: readonly string[] = [CLOUD]) => {
  const signedOut = missing.filter(signedOutOf);
  const off = missing.filter((h) => !signedOut.includes(h));
  const names = off.map((h) => (h === CLOUD ? "the Alto cloud" : h));
  const said = [
    signedOut.length && `You're signed out of ${new Intl.ListFormat("en").format(signedOut)}.`,
    off.length && `Alto can't reach ${names.join(" or ")} right now. Try again ${off.includes(CLOUD) ? "in a moment" : `when ${names.length > 1 ? "they're" : "it's"} on`}.`,
  ];
  return new CloudError("unreachable", said.filter(Boolean).join(" "));
};

/** The file a path names (/<handle>/<folders>/<name>), for someone who may open it. Throws CloudError "not-found". */
export function resolvePath(path: string): Promise<{ app: string; id: string; role: string; hash?: string }> {
  return cloudJson(`/path?p=${encodeURIComponent(path)}`);
}

/** One change to the person's cloud files (workers/cloud/drive.ts): rename, move, mkdir, folder, rmdir. Throws the cloud's refusal. */
export async function driveChange(op: Record<string, unknown>): Promise<{ file?: { name: string; folder: string }; folder?: CloudFolder }> {
  dropCloudTreeCache();
  try {
    return await cloudJson("/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(op) });
  } finally {
    dropCloudTreeCache();
  }
}

/** The person's handle (workers/cloud/handles.ts), claimed the first time; null signed out. */
export async function myHandle(): Promise<string | null> {
  return (await cloudJson<{ handle?: string }>("/me")).handle ?? null;
}

export async function setMyHandle(handle: string): Promise<string> {
  const next = (await cloudJson<{ handle: string }>("/me/handle", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle }) })).handle;
  dropCloudTreeCache();
  return next;
}

/** What the person's files take in the Alto cloud, in bytes, and the most they may (null: no limit; workers/cloud/person-storage.ts). */
export const myStorage = (): Promise<{ used: number; limit: number | null }> => cloudJson("/storage");

/** What the person published on alto.town, and under which name (workers/cloud/mint.ts). */
export const publishing = (): Promise<Publishing> => cloudJson("/publish");

/** Publishes for `as` (Publishing `user`) `bytes` (a .wbn) as the next build of `app` (the name in its address), or as a new app, `once` a random number that stays the same when it is sent again: `published` is its DID. `name`: the public name, the first time. */
export async function publishApp(as: string, bytes: Uint8Array, app: { app: string } | { once: string }, name?: string): Promise<Publishing & { published: string }> {
  const q = new URLSearchParams({ as, ...app, ...(name !== undefined ? { name } : {}) });
  const now = await cloudJson<Publishing & { published: string }>(`/publish?${q}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes as BodyInit });
  // A new name is a new handle, which files' addresses start with.
  if (name !== undefined) dropCloudTreeCache();
  return now;
}

export const unpublishApp = (as: string, slug: string): Promise<Publishing> => cloudJson(`/publish?${new URLSearchParams({ as, app: slug })}`, { method: "DELETE" });

/** Who a handle names, to invite them: their id and what Alto shows of them. Throws CloudError "no-person". */
export function personByHandle(handle: string): Promise<{ id: string; handle: string; name?: string; image?: string }> {
  return cloudJson(`/people/${encodeURIComponent(handle.trim().replace(/^@/, ""))}`);
}

/** One of the person's agents in a file: what it is, where, and the file it reaches. */
export interface FileAgent {
  id: string;
  app: string;
  lw: string;
  /** The file's name. */
  file: string;
  name: string;
  /** What a CLI said it is and where it runs, when it signed in with a code. */
  device?: string;
  via: "mcp" | "cli" | "git";
  role: "owner" | "editor" | "viewer";
  resource: string;
  at: number;
  used?: number;
}

/** The Accounts page: the person's agents in files on the Alto cloud, newest first. */
export async function fileAgents(): Promise<FileAgent[]> {
  return (await cloudJson<{ agents: FileAgent[] }>("/oauth/agents")).agents;
}

/** Ends one of them: its tokens are refused from the next request on, and what it has open closes. */
export async function endFileAgent(a: Pick<FileAgent, "app" | "lw" | "id">): Promise<void> {
  await cloudJson("/oauth/agents", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: a.app, lw: a.lw, id: a.id }) });
}

/** Another site's shell the person let open their apps with their account here. */
export interface AllowedShell {
  origin: string;
  at: number;
}
export const allowedShells = async (): Promise<AllowedShell[]> => (await cloudJson<{ shells: AllowedShell[] }>("/shells")).shells;
/** Takes that back: the shell gets no more tokens for the person's apps, and has to ask again. */
export async function removeShell(origin: string): Promise<void> {
  await cloudJson("/shells", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ origin }) });
}

/** The provider's host a cloud file's sign-in goes to, as the cloud keeps it (its /dbcr start's `flow`), never as the app says. */
export const signInPage = async (app: string, flow: string): Promise<string> => (await cloudJson<{ host: string }>(`/sign-in-page?${new URLSearchParams({ app, flow })}`)).host;

/** A notice from the cloud (workers/cloud/worker.ts Notice): `path`, a file's address, opens it when tapped. */
export interface CloudNotice {
  app: string;
  title: string;
  body?: string;
  at: number;
  /** One notice per key: a newer one takes its place, and a push's notification closes once its notice is gone (src/lib/push.ts). */
  key?: string;
  path?: string;
  /** Alto's line for an app the person never answered about notifications: what it sent shows once they allow it. */
  held?: true;
  /** Alto's own words, not the app's. */
  own?: true;
}

export async function notifications(): Promise<CloudNotice[]> {
  return (await cloudJson<{ notifications: CloudNotice[] }>("/notifications")).notifications;
}

/** A file someone shared with this person that waits on their answer (workers/cloud/worker.ts Invite). */
export interface Invite {
  app: string;
  id: string;
  role: "editor" | "viewer";
  by: string;
  /** The sender's handle, their verified account. */
  byHandle?: string;
  /** The file's name, as it shows. */
  title?: string;
  at: number;
  expiresAt: number;
}

/** The shares waiting on this person's answer: none where there is no cloud. */
export async function invites(): Promise<Invite[]> {
  return (await cloudJson<{ invites: Invite[] }>("/invites")).invites.map((i) => ({ ...i, title: fileName(i.title) }));
}

/** Accepts (the file is theirs as the role it names) or declines (gone for both sides) one invite. */
export async function answerInvite(i: Pick<Invite, "app" | "id">, accept: boolean): Promise<void> {
  await cloudJson("/invites", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: i.app, id: i.id, accept }) }).catch((e: unknown) => {
    throw e instanceof TypeError ? new CloudError("unreachable", noAnswer()) : e;
  });
  // Accepted, the file is theirs now: the next /actors, Home's relist right after, must include it.
  dropCloudTreeCache();
}

// --- Share links: /a/<app DID>/<LiveWorker id>?h=<bundle hash>#k=<invite key>

export function shareLink(did: string, liveWorker: string, hash: string, key: string): string {
  return `${location.origin}/a/${encodeURIComponent(did)}/${encodeURIComponent(liveWorker)}?h=${hash}#k=${key}`;
}

/** A link that opens the app on a LiveWorker, for people who already hold a role in it: a share link without a key. */
export function liveWorkerLink(did: string, id: string, hash: string): string {
  return `${location.origin}/a/${encodeURIComponent(did)}/${encodeURIComponent(id)}?h=${hash}`;
}

/** The app path a share link lands on: the SDK reads it (alto.liveWorkers.launched()). */
export function liveWorkerStartPath(liveWorker: string, key: string): string {
  return `/#alto-actor=${encodeURIComponent(liveWorker)}&k=${key}`;
}

// --- Live files: /f/<id>#k=<key> (src/livefile/protocol.ts)
//
// No sign-in: the link is the capability. The key stays on this device and
// in the link's #fragment; requests carry it in a header, never in a URL.

/** Makes an ownerless live file of app `did` holding `data`. */
export async function createLiveText(did: string, data: string, hash?: string): Promise<{ id: string; key: string }> {
  return cloudJson<{ id: string; key: string }>("/files", {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ app: did, data, ...(hash ? { hash } : {}) }),
  });
}

/** A live file's app and build hint (and its text), checked with its key. */
export async function liveFileInfo(id: string, key: string): Promise<{ app: string; hash: string | null; rev: number; data: string }> {
  return cloudJson(`/files/${id}`, { credentials: "omit", headers: { [FILE_KEY_HEADER]: key } });
}
