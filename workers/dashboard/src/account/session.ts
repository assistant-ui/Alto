import { noAnswer, noneHere } from "../platform/cloud/refusal";
import { dpopProof, dpopThumbprint, newDpopKey } from "../runtime/live-workers/host-client";
import { useSyncExternalStore } from "react";
import { SESSION_ANSWER_MS } from "../../startup";
import { GUEST_ID_HEADER } from "../../../../packages/protocol/src/cloud-headers";
import type { GuestMade, GuestMake, GuestRefusal } from "../../../../packages/protocol/src/guest-calls";
import { pressedHere, returningToDraft } from "./sign-in/sign-in";
import { signingOutFor } from "./sign-in/signing-out";
import { signedInFetch, CloudError, cloudAnswer } from "../platform/cloud/request";
import { claimOpen } from "../files/drafts/cloud-drafts";
import { dropCloudTreeCache } from "../files/listing/cloud-cache";

export interface AccountUser {
  id: string;
  email: string | null;
  name: string | null;
  image: string | null;
}

export type Account =
  | { status: "loading" }
  /** No sign-in here (a dev dashboard), or, `unreachable`, the sign-in couldn't be read just now (read again soon). */
  | { status: "unavailable"; unreachable?: true }
  /** `guest`: their browser has drafts made without an account, under this id. */
  | { status: "signed-out"; guest?: string }
  /** `guest`: this browser has such drafts still, which the person hasn't said a word about (GuestDraft asks). */
  | { status: "signed-in"; user: AccountUser; guest?: string };

/** Whether who is signed in couldn't be read: nobody is said to be signed out then. It is read again by itself. Whether the person is known all the same: person-here.ts personKnown. */
export const isUnread = (a: Account): boolean => a.status === "unavailable" && !!a.unreachable;
/** What a page that needs the account says then. */
export const UNREAD_WORDS = "Alto can't check your sign-in right now. It tries again by itself.";

/** The guest whose browser this is, while nobody is signed in. */
export const guestOf = (a: Account): string | undefined => (a.status === "signed-out" ? a.guest : undefined);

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
type SignIn = "signing-out" | "signed-in" | "signed-out";
let said: SignIn | undefined;
/** The first person signed in while this page is open. */
let firstHere: string | undefined;
const hearing = new Set<(now: SignIn) => void>();
/**
 * Calls `fn` with what an app may hear of the account while it is open: that the person signs out, in this tab or another,
 * while their pages are still there; and once it is read who is there then, somebody or nobody, whether that is another
 * than before or a sign-out that led nowhere.
 */
export const onSignIn = (fn: (now: SignIn) => void) => (hearing.add(fn), () => void hearing.delete(fn));
function say(now: SignIn) {
  if (said === now) return;
  said = now;
  tell(hearing, now);
}
/** Each hears it, whatever another does with it: one that throws is an error of its own, and never ends the read of the sign-in. */
function tell<T extends unknown[]>(all: Iterable<(...said: T) => void>, ...said: T) {
  for (const fn of all) {
    try {
      fn(...said);
    } catch (e) {
      reportError(e);
    }
  }
}
let byPress = false;
/** Whether whoever was here last pressed Sign out, in any tab, until somebody is signed in again: what is theirs goes from every tab then. After a sign-in that only ended it may stay for them. */
export const leftByPress = (): boolean => byPress;
function holdForSignOut() {
  byPress = true;
  say("signing-out");
  forgetTokens();
  clearTimeout(signingOut);
  // A logout that never came back (its tab closed): read the sign-in again, and mint as it says.
  signingOut = setTimeout(endHold, SIGN_OUT_MS);
}
/** The sign-out is over, however it ended: who is signed in now is read again, and minting may go on. */
function endHold() {
  clearTimeout(signingOut);
  signingOut = undefined;
  forgetTokens();
  void loadAccount(true);
}
if (accountChannel) {
  accountChannel.onmessage = (e: MessageEvent<{ user?: unknown; signingOut?: unknown; guest?: unknown }>) => {
    // Closed to whoever signs out there, it is none of theirs: its apps would drop what they hold for their own person.
    if (e.data?.signingOut === true) return others ? undefined : holdForSignOut();
    if (typeof e.data?.guest === "string") return beGuest(e.data.guest, false);
    const user = e.data?.user;
    if (typeof user !== "string" && user !== null) return;
    // Who is signed in now, as read after any sign-out.
    if (signingOut !== undefined || user !== userOf(account)) endHold();
    // The same person as here: signed in anew, maybe, after a sign-in that ended with no word of it to this page.
    else if (user) signedInAgain();
  };
}

/** Tells the apps that their person is signed in, though nothing changed for this page: one that was refused meanwhile asks again. */
export const signedInAgain = (): void => void (said === "signed-in" && tell(hearing, said));
/** Whose page this is: the first person signed in while it is open. */
export const personOfPage = (): string | undefined => firstHere;
let stays: (() => boolean) | undefined;
let others = false;
/** Whether somebody else than personOfPage is signed in, and this page stays, closed to them (onOther). */
export const othersHere = (): boolean => others;
/** `fn`: somebody else than personOfPage was read as signed in. True: the page stays closed to them, and everything in it takes the sign-in for one that can't be read, which gives no app a token. It is read again by itself. */
export const onOther = (fn: () => boolean): void => void (stays = fn);

function set(next: Account) {
  const was = userOf(account);
  const here = personNow();
  account = next;
  const now = userOf(next);
  // Someone else (or no one) is here now: app tokens minted before, and the files listed, were another person's. Also when
  // the sign-in couldn't be read in between: by who was here last, as personNow has it.
  if (here !== undefined && personNow() !== here) forgetTokens();
  if (now !== undefined && was !== now) accountChannel?.postMessage({ user: now });
  tell(listeners);
  if (now) {
    firstHere ??= now;
    // Not by a read that still finds the sign-in that ends.
    if (signingOut === undefined && !signingOutFor(now)) byPress = false;
  }
  // Until a sign-out is over, a read may still find the sign-in that ends. For another person this page starts again,
  // and its apps never hear of them.
  if (now !== undefined && signingOut === undefined && (!now || now === firstHere)) say(now ? "signed-in" : "signed-out");
}

/** This browser is a guest's from now on: its first draft was made, here or (`tell` false) in another tab. */
function beGuest(guest: string, tell = true) {
  if (account.status !== "signed-out" || account.guest === guest) return;
  set({ status: "signed-out", guest });
  loading = Promise.resolve(account);
  if (tell) accountChannel?.postMessage({ guest });
}

/** A sign-in that couldn't be read is read again by the next ask this long after. */
const SESSION_RETRY_MS = 3_000;
/** And by itself, waiting twice as long each time up to this: nothing on the page may ask again. */
const SESSION_RETRY_MAX_MS = 30_000;
let wait = SESSION_RETRY_MS;
let rereading: ReturnType<typeof setTimeout> | undefined;

async function readAccount(): Promise<Account> {
  // Of this read alone, whether it is answered or not: by the next, somebody else may have signed in.
  const pressed = pressedHere();
  try {
    // Home started the same bounded read in index.html. A backend call can be waiting on it (AUI-323).
    const res = await (globalThis.window?.altoHome?.session ?? signedInFetch("/api/auth/session", { cache: "no-store" }, SESSION_ANSWER_MS));
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("json")) {
      // A temporary error says nothing of who is signed in.
      const none = noneHere(res.status, (await res.clone().json().catch(() => null))?.error);
      return none ? { status: "unavailable" } : { status: "unavailable", unreachable: true };
    }
    const body = (await res.json()) as { user: AccountUser | null };
    const guest = res.headers.get(GUEST_ID_HEADER) ?? undefined;
    if (!body.user) return { status: "signed-out", ...(guest && { guest }) };
    // Deleting the last draft can end the guest cookie too. Its open page kept the board for this return alone.
    const deleted = pressed && returningToDraft();
    if (deleted) {
      try {
        const { beginAgain } = await import("../files/livefile/hosts");
        await beginAgain(deleted.id, deleted.actor, body.user.id);
      } catch (e) {
        (await import("../shell/panels/say")).failed(e);
      }
    }
    // Before anything is asked for the person: a draft open in this tab, where they pressed Sign in just now, is theirs. The
    // others are asked about (GuestDrafts), those open in other tabs too: that sign-in may be anybody's.
    if (guest && pressed) await claimOpen(body.user);
    return { status: "signed-in", user: body.user, ...(guest && { guest }) };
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
  const run: Promise<Account> = readAccount().then((read) => {
    // A forced read (e.g. another tab signed out) supersedes even a response already in flight.
    if (loading !== run) return loading!;
    const closed = others;
    if (read.status === "signed-in") others = !!firstHere && read.user.id !== firstHere && !!stays?.();
    // Its own person is back: said to its apps again, which were told nothing meanwhile.
    if (closed && !others) said = undefined;
    const next: Account = others && read.status === "signed-in" ? { status: "unavailable", unreachable: true } : read;
    reading = false;
    readAt = Date.now();
    reads++;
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

let reads = 0;
/** How often the sign-in was read and answered here. Not every change of the account is a read: a browser that becomes a guest's is said without one. */
export const signInReads = (): number => reads;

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

let lastPerson: string | null | undefined;
let changes = 0;
/**
 * Whoever is signed in, null for nobody. While the sign-in can't be read, whoever it was last: a moment out of reach is
 * no change of person. Undefined before the first read.
 */
export function personNow(): string | null | undefined {
  const now = account.status === "unavailable" && !account.unreachable ? null : userOf(account);
  if (now !== undefined && now !== lastPerson) {
    if (lastPerson !== undefined) changes++;
    lastPerson = now;
  }
  return lastPerson;
}
/** How often another person (or nobody) took the place of the one before in this page. The first read of who is signed in is no change. */
export const personChanges = (): number => (personNow(), changes);

/** The sign-in state, read once; a read that ends before the component subscribes is seen too. */
export function useAccount(): Account {
  return useSyncExternalStore(onAccount, accountNow);
}

/** Whether a sign-out is under way, begun in this tab or another. */
export const signOutUnderWay = (): boolean => signingOut !== undefined;

export function beginSignOut() {
  holdForSignOut();
  accountChannel?.postMessage({ signingOut: true });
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

/**
 * A guest's draft of `did`, made at the first change to a file that was in its page alone: the file's id. The answer has the
 * app's token too, so nothing more is asked before the page reaches the file. `once`: the same for the same file, so a
 * second ask finds the first's draft. Throws the cloud's refusal: guest-drafts, guest-limit, guest-off.
 */
export async function makeGuestDraft(did: string, name: string, hash: string, once: string): Promise<string> {
  const { jkt } = await keyOfTokens();
  const epoch = tokenEpoch;
  const res = await signedInFetch(
    "/api/cloud/guest/drafts",
    { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: did, class: name, hash, jkt, once } satisfies GuestMake) },
    DRAFT_MS,
  ).catch(() => {
    throw new CloudError("unreachable", noAnswer());
  });
  // A limit, or drafts being off, in the cloud's own words whatever its status (readRefusal takes a 503 for one that is down).
  const no = res.ok ? undefined : ((await res.clone().json().catch(() => null)) as { [K in keyof GuestRefusal]?: unknown } | null);
  if (typeof no?.error === "string" && no.error.startsWith("guest-")) throw new CloudError(no.error, String(no.message), { ...(typeof no.until === "number" && { until: no.until }) });
  // No lost answer: asked again under the same `once`, the cloud gives the same draft.
  const { id, guest, token, exp, lifetime } = await cloudAnswer<GuestMade>(res, false).catch((e: unknown) => {
    // Signed in meanwhile, in another tab.
    if (e instanceof CloudError && e.code === "signed-in") void loadAccount(true);
    throw e;
  });
  if (epoch === tokenEpoch) tokens.set(did, { token, exp, user: guest, ahead: lifetime ? (exp - lifetime) * 1000 - Date.now() : 0 });
  beGuest(guest);
  return id;
}
const DRAFT_MS = 15_000;

/** An app token for `did`, minted by the cloud for the signed-in person, or for a guest with a draft of it. */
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
      const minted = await cloudAnswer<Omit<AppToken, "ahead"> & { lifetime?: number }>(res, false);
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
