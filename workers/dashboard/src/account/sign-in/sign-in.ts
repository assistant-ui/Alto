// Starting the Alto Cloud sign-in, shared by the shell and the landing page (explore/), so it imports next to nothing.
import { SIGNED_IN_COOKIE } from "../../../../../packages/protocol/src/cloud-headers";
import type { GuestDrafts } from "../../../../../packages/protocol/src/guest-calls";
import { withKeepalive } from "../../../../../packages/protocol/src/keepalive";
import { noteSigningOut } from "./signing-out";

/** In this tab: what the person said to Chat, until Chat has it. */
export const TOLD = "alto:told-assistant";
/** In this tab: the way back, a link's key with it (keepReturn). */
export const RETURN_HASH = "alto:return-hash";

/**
 * Leaves this page, once: Safari starts a navigation for each tap, so a second tap while the first is on its way (a
 * double tap, or one more while accounts redirects back) started a second sign-in, which cut off the first after it
 * had signed in. Taps count again when the page comes back (Back, from the back-forward cache) or the way out was
 * stopped.
 */
let leaving = false;
/** How long taps don't count once the page is on its way out, which may be stopped. Welcome in the page of a first visit goes by it too. */
export const LEAVING_MS = 10_000;
addEventListener("pageshow", () => {
  leaving = false;
});
export function leave(url: string) {
  if (leaving) return;
  leaving = true;
  setTimeout(() => (leaving = false), LEAVING_MS);
  location.assign(url);
}

/** For a way back in another tab than the sign-in began in, one from a mail, say. For good a path alone: its #fragment can be a link's key, which stays in the tab. */
export const RETURN_ELSEWHERE = "alto:sign-in-return";
const RETURN_MS = 60 * 60_000;
type Kept = { path: string; hash?: string; at: number };

/** Keeps the way back to `path` from a sign-in, its #fragment with it, which no redirect carries: for this tab (backTo), and for another without the fragment. */
export function keepReturn(path: string) {
  const url = new URL(path, location.origin);
  unmarked(url);
  const kept: Kept = { path: url.pathname + url.search, at: Date.now() };
  // Asked on the way there (the Discord page), the path has no fragment any more.
  const before = read(sessionStorageOf, RETURN_HASH);
  const hash = url.hash || (before?.path === kept.path ? before.hash : undefined);
  write(sessionStorageOf, RETURN_HASH, { ...kept, hash });
  write(localStorageOf, RETURN_ELSEWHERE, kept);
}

// Reading either throws where storage is blocked: the way back is then what the redirect says.
const sessionStorageOf = () => sessionStorage;
const localStorageOf = () => localStorage;
function read(storage: () => Storage, key: string): Kept | undefined {
  try {
    const kept = JSON.parse(storage().getItem(key) ?? "null") as Kept | null;
    return kept && typeof kept.path === "string" ? kept : undefined;
  } catch {
    return undefined;
  }
}
function write(storage: () => Storage, key: string, kept: Kept | undefined) {
  try {
    if (kept) storage().setItem(key, JSON.stringify(kept));
    else storage().removeItem(key);
  } catch {
    /* blocked */
  }
}

/**
 * The whole way back a sign-in began with, path and #fragment, as a page starts: once, whether the sign-in finished
 * (then this is that path, less its fragment) or `failed`. This tab's own first: another may have begun one since.
 */
export function backTo(failed: boolean): string | undefined {
  const here = read(sessionStorageOf, RETURN_HASH);
  write(sessionStorageOf, RETURN_HASH, undefined);
  if (!failed) return here && here.path === location.pathname + location.search ? here.path + (here.hash ?? "") : undefined;
  const elsewhere = read(localStorageOf, RETURN_ELSEWHERE);
  write(localStorageOf, RETURN_ELSEWHERE, undefined);
  const kept = here ?? (elsewhere && Math.abs(Date.now() - elsewhere.at) < RETURN_MS ? elsewhere : undefined);
  return kept && kept.path + (kept.hash ?? "");
}

/**
 * In this tab: that the person pressed Alto's own Sign in here, and the value that sign-in comes back with, in its way back
 * (MARK). Only a page that brings the value was brought by that sign-in, not by another one while the note lies here: one
 * that was stopped or gone back from leaves it.
 */
export const PRESSED = "alto:sign-in-pressed";
const PRESSED_MS = 10 * 60_000;
const MARK = "alto-signed-in";
/** Whether a sign-in begun in this tab brought this page, until the first read of who is signed in. */
let came = false;
/** Takes the value out of an address, and says what it was. */
function unmarked(url: URL): string | null {
  const value = url.searchParams.get(MARK);
  // The rest as it was written, which backTo() compares: searchParams would write it anew.
  if (value !== null) url.search = url.search.slice(1).split("&").filter((part) => !part.startsWith(`${MARK}=`)).join("&");
  return value;
}
/** As a page starts, before anything reads its address (backFromSignIn). */
export function cameBack() {
  const url = new URL(location.href);
  const value = unmarked(url);
  if (value === null) return;
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  try {
    const pressed = JSON.parse(sessionStorage.getItem(PRESSED) ?? "null") as { value?: unknown; at?: unknown } | null;
    sessionStorage.removeItem(PRESSED);
    came = !!value && pressed?.value === value && typeof pressed.at === "number" && Math.abs(Date.now() - pressed.at) < PRESSED_MS;
  } catch {
    // Storage blocked: asked about, then.
  }
}
/**
 * Whether the sign-in that is read now is one that was begun here, by a press of Alto's own Sign in: asked once, by the first
 * read of who is signed in. Any other may be somebody else's (a session left at accounts, a link somebody sent), and gets
 * nothing of what this browser has without a question.
 */
export function pressedHere(): boolean {
  const was = came;
  came = false;
  return was;
}
/** The way back to `url`, with the value of a press: to a file's page alone, the only one with a draft open (openDrafts). */
function marked(url: URL, pressed: boolean): string {
  const plain = url.pathname + url.search;
  try {
    sessionStorage.removeItem(PRESSED);
    if (!pressed || !(url.pathname.startsWith("/apps/") || url.searchParams.has("side"))) return plain;
    const value = crypto.randomUUID();
    sessionStorage.setItem(PRESSED, JSON.stringify({ value, at: Date.now() }));
    return `${plain}${url.search ? "&" : "?"}${MARK}=${value}`;
  } catch {
    return plain;
  }
}

/** The drafts made without an account that have a page open here, whichever is in front, each by its file with the LiveWorker it is (GuestDraft). */
export const draftPages = new Map<string, string>();
const DRAFTS_AT_SIGN_IN = "alto:drafts-at-sign-in";
type DraftsAtSignIn = [file: string, actor: string][];
/** Those a page of this tab had as it left for a sign-in, whether that was finished or not: what was on them is still in this tab. */
export function draftsAtSignIn(): DraftsAtSignIn {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(DRAFTS_AT_SIGN_IN) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}
/** How long Alto waits, back from a sign-in, for the cloud to say which drafts it has. */
const DRAFTS_MS = 2_000;
/**
 * Those of them that the cloud doesn't have any more: their page may never have heard of it, as after days asleep. Without
 * an answer none, as each may still be there: the next page of this tab asks again.
 */
export async function draftsGone(drafts: DraftsAtSignIn): Promise<DraftsAtSignIn> {
  const there = await fetch("/api/cloud/guest", { cache: "no-store", signal: AbortSignal.timeout(DRAFTS_MS) })
    .then(async (res) => (res.ok ? (((await res.json()) as GuestDrafts)?.drafts ?? []) : undefined))
    .catch(() => undefined);
  if (!there) return [];
  sessionStorage.removeItem(DRAFTS_AT_SIGN_IN);
  return drafts.filter(([, actor]) => !there.some((d) => d.id === actor));
}

/** Whose this device's memory of the cloud was last. */
export const PERSON_KEY = "alto:person";
/** The page leaves for a sign-in or a sign-out: nobody's, until the next page knows whose. */
export function forgetPerson() {
  try {
    localStorage.setItem(PERSON_KEY, JSON.stringify(""));
  } catch {
    /* storage blocked: nothing is kept */
  }
}

/** Whether a sign-in succeeded and nobody has read yet who it was: somebody is here. */
export function signingIn(): boolean {
  try {
    return document.cookie.split("; ").some((c) => c.startsWith(`${SIGNED_IN_COOKIE}=`));
  } catch {
    return false;
  }
}
/** It was read. */
export function signInEnded() {
  try {
    document.cookie = `${SIGNED_IN_COOKIE}=; Path=/; Max-Age=0`;
  } catch {
    /* storage blocked */
  }
}

/** Whether something looks first at what this page holds (keep-open.ts): it then goes on with `leave`, or without this page. None on a page with no apps (the landing page). */
let looks: ((leave: () => void) => boolean) | undefined;
export const beforeSignIn = (fn: NonNullable<typeof looks>): void => void (looks = fn);

/**
 * Starts the Alto Cloud sign-in (assistant-ui accounts); comes back to `path` (its #fragment, which the address of the sign-in never has, by keepReturn).
 * `pressed`: from a press of Alto's own (pressedHere), not because an app asked.
 */
export function signIn(path = location.pathname + location.search + location.hash, pressed = true) {
  // The page is on its way already, with the way back it left with (leave): a second one would have another value.
  if (leaving) return;
  const leave = () => leaveToSignIn(path, pressed);
  if (!looks?.(leave)) leave();
}

function leaveToSignIn(path: string, pressed: boolean) {
  if (leaving) return;
  forgetPerson();
  // Whoever signed out before is, or signs in again now.
  noteSigningOut(undefined);
  const url = new URL(path, location.origin);
  // A step on the way (Discord's start) isn't where the person was going: the page that sends them there has kept that.
  const step = url.pathname.startsWith("/api/auth/");
  // Of a sign-in before this one.
  if (!step) unmarked(url);
  if (!step) keepReturn(path);
  // A sign-in begun in this tab itself, after the one it was opened for was given up: it stays.
  if (!step) besideOver();
  try {
    // Also when there are none, so that none of an earlier sign-in stays. A page with no apps (the Discord question) is on the way, and leaves it.
    if (looks) sessionStorage.setItem(DRAFTS_AT_SIGN_IN, JSON.stringify([...draftPages] satisfies DraftsAtSignIn));
  } catch {
    /* blocked */
  }
  const back = step ? url.pathname + url.search : marked(url, pressed);
  if (ownJar()) handOff(back);
  else leave(`/api/auth/login?return=${encodeURIComponent(back)}`);
}

/** In a tab that was opened for a sign-in alone (keep-open.ts): who it is for. It outlasts the way through accounts. */
export const BESIDE = "alto:sign-in-beside";
/** Whether this tab was opened for the sign-in of `user`, who is signed in now (none: nobody): asked once. For anybody else it is a tab like any other. */
export function besideOver(user?: string): boolean {
  try {
    const beside = sessionStorage.getItem(BESIDE);
    sessionStorage.removeItem(BESIDE);
    return !!user && beside === user;
  } catch {
    return false;
  }
}

/** The installed app's hand-off page: paste the code Safari shows. */
const HANDOFF_PAGE = "/api/auth/handoff";

/**
 * An installed Safari app's sign-in through Safari, from the tap itself: iOS opens
 * another app only from a tap, so Safari opens now, at the hand-off this names, as /start records it for this app (a
 * keepalive post: it lands even as iOS sets the app aside). Then the app shows the page to paste Safari's code in; it
 * signs in here when there is no hand-off to be had, except in Alto Desktop, whose window can't: there a page
 * of its own (/api/auth/handoff/failed) says the sign-in didn't start, with Go back. From no tap (after a wait), Safari may not open: the page has
 * Open Safari.
 */
function handOff(back: string) {
  if (leaving) return;
  leaving = true;
  setTimeout(() => (leaving = false), LEAVING_MS);
  const h = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const here = inDesktop() ? `${HANDOFF_PAGE}/failed?return=${encodeURIComponent(back)}` : `/api/auth/login?return=${encodeURIComponent(back)}`;
  const body = new URLSearchParams({ h, return: back, ...(inDesktop() && { desktop: "1" }) });
  const started = withKeepalive(body.toString(), (keepalive) => fetch(`${HANDOFF_PAGE}/start`, { method: "POST", keepalive, credentials: "same-origin", body }));
  location.href = `x-safari-${location.origin}${HANDOFF_PAGE}/open?h=${h}`;
  started.then(
    (res) => location.assign(res.ok ? HANDOFF_PAGE : here),
    () => location.assign(here),
  );
}

/** In Alto Desktop's window (harness-sdk's alto-desktop), which gives this page window.altoDesktop. */
const inDesktop = () => "altoDesktop" in window;

/**
 * An installed app with cookies of its own, apart from the browser's, where a sign-in finds no Google session: Safari's
 * (any Home Screen web app on iPhone and iPad, and a Mac's Dock web apps), and Alto Desktop, which opens the hand-off in
 * the Mac's default browser. It signs in through that browser instead
 * (the hand-off), and says so to a host it signs in to (authorizeUrl,
 * alto_own_jar). Chrome's installed apps share the browser's cookies, and a tab is the browser.
 */
export function ownJar(): boolean {
  if (inDesktop()) return true;
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const ua = navigator.userAgent;
  return standalone && /AppleWebKit\//.test(ua) && !/(Chrome|Chromium|Edg)\//.test(ua);
}

/**
 * Back to the installed app's hand-off page when one is pending (its cookie marks it; the hand-off itself is in an
 * HttpOnly one): iOS often starts a Home Screen app over at its start page when it comes back from Safari, and the
 * page to paste Safari's code in is gone. Now, and each time the page is shown again.
 */
export function resumeHandoff() {
  const resume = () => {
    if (location.pathname !== HANDOFF_PAGE && /(^|;\s*)(__Host-)?alto\.handoff\.pending=1/.test(document.cookie)) leave(HANDOFF_PAGE);
  };
  resume();
  addEventListener("pageshow", resume);
}
