import { forgetKeys } from "../../platform/storage/kept";
import { forgetLeftDrafts } from "../../files/drafts/drafts-left";
import { RETURN_ELSEWHERE, RETURN_HASH, PRESSED, TOLD, forgetPerson } from "./sign-in";
import { forgetKept } from "../../lib/person-here";
import { noteSigningOut, notedHere, onSigningOut, signOutNoted } from "./signing-out";
import { loadAccount, onAccountChanged, accountNow, personNow, beginSignOut } from "../session";
import { END_SIGN_IN } from "../../../../../packages/protocol/src/cloud-headers";
import { onAnyPrompt, refuseAll } from "../../lib/prompt-kinds";
import { appsLeave, goWithoutFrames } from "../../runtime/sandbox/leave-frame";

/**
 * Signs out of Alto and of assistant-ui, in two steps. First a fetch (endSignIn), a logout of aui-auth's: the worker revokes
 * this sign-in's refresh token (RFC 7009) and clears its cookies, so that Alto's own ends whatever becomes of this page, which an
 * open app could hold up. Then the page itself goes where the worker says: to accounts' end-session with the token's logout proof,
 * which ends the accounts session (and every app's refresh token under it) and comes back to /api/auth/logout-complete, then the
 * landing page. That has to be the page: accounts' session cookie only goes along on a top-level navigation. With no answer, or
 * from a server that doesn't know the fetch, the whole of it is a form the page posts to /api/auth/logout: once, as a second could
 * sign out whoever signed in meanwhile. A page it didn't take away goes to Alto's address, where watchSignOut takes it up.
 * POST, because link prefetching runs a GET; same-origin, which aui-auth checks.
 */
export function signOut() {
  // Once in a page: a second would end the sign-in of whoever is next. One set aside comes back as a new page (watchSignOut).
  if (leaves) return;
  // The others hold their minting till this tab's next page reads the sign-in (signed out) and says so.
  beginSignOut();
  // Until a page has read that they are (watchSignOut): this may find no network.
  const user = personNow();
  leaves = true;
  // Before all else: whatever fails after this, the next page or another tab goes on with it.
  if (user) noteSigningOut({ user, by: Date.now() });
  cover();
  if (user) forgetLeftDrafts(user);
  // The apps' device keys go with the sign-in (kept.ts): one small IndexedDB clear, in long before the logout's answer
  // replaces this page. Each is kept by person besides, so a key never reaches someone else's sign-in either way.
  void forgetKeys();
  forgetPerson();
  try {
    sessionStorage.removeItem(RETURN_HASH);
    sessionStorage.removeItem(PRESSED);
    sessionStorage.removeItem(TOLD);
    localStorage.removeItem(RETURN_ELSEWHERE);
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
  const pushEnded = import("../../lib/push").then((m) => m.endPushForSignOut()).catch(() => {});
  // What the account alone has on Home goes with it (home-sync.ts).
  const left = import("../../shell/home/home-sync").then((m) => m.leaveHome()).catch(() => {});
  // And what was written to agents.
  try {
    localStorage.setItem(LEFT, JSON.stringify({ at: Date.now(), tries: 0 } satisfies Left));
  } catch {
    // Storage off: then there are no drafts either.
  }
  const written = forgetWritten();
  // The next page goes on with what this one has no time for.
  void forgetLeft(written).catch(() => {});
  const words = written.catch(() => {});
  // The open apps' last words, while the sign-in they go with still counts.
  const apps = appsLeave();
  void Promise.race([Promise.all([pushEnded, left, words, apps]), new Promise((r) => setTimeout(r, SIGN_OUT_PUSH_MS))])
    .then(endSignIn)
    // It cleared as the sign-out began, in every tab; nothing of the time since stays either.
    .finally(forgetKept)
    // An app that still hangs had its time.
    .then((to) => (to ? goWithoutFrames(() => location.assign(to)) : goWithoutFrames(() => form.submit(), () => location.assign("/"))));
}
const SIGN_OUT_PUSH_MS = 1_500;
let over: HTMLDialogElement | undefined;
/**
 * Says so over all of Alto, from the moment it signs out until the page goes: what was theirs is out of sight, and nothing under it can
 * be typed in or pressed. A dialog of the browser's own, not React's, so that no part of Alto that fails takes it along.
 */
function cover(): void {
  if (over?.isConnected) return;
  const it = (over = document.createElement("dialog"));
  it.className = "sign-out-cover m-0 p-0 border-0 w-full h-full max-w-none max-h-none outline-none bg-background text-muted-foreground text-ui leading-ui";
  it.setAttribute("aria-label", "Signing out");
  it.setAttribute("closedby", "none");
  const words = it.appendChild(document.createElement("p"));
  words.className = "m-0 h-full flex items-center justify-center";
  words.setAttribute("role", "status");
  words.textContent = "Signing out…";
  // Escape: a browser without closedby closes it.
  it.addEventListener("close", () => it.isConnected && it.showModal());
  document.body.append(it);
  it.showModal();
  // Nobody can answer what is asked under it, now or while this page goes.
  refuseAll();
  onAnyPrompt(refuseAll);
}
const END_MS = 5_000;
/** Ends Alto's own sign-in: where the page goes to end accounts' as well, or undefined with no answer in END_MS. */
const endSignIn = (): Promise<string | undefined> =>
  fetch(END_SIGN_IN, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(END_MS) })
    .then((res) => (res.ok ? res.json() : undefined))
    .then((said: { to?: unknown } | undefined) => (typeof said?.to === "string" ? said.to : undefined))
    .catch(() => undefined);
/**
 * When somebody signed out, until what they left here is forgotten: that takes longer than their page has (agent-commands.ts,
 * a request that holds a lock; left-in-apps.ts, a page for each app). `apps`: those that didn't answer yet, after `tries`.
 */
const LEFT = "alto-signed-out";
interface Left {
  at: number;
  tries: number;
  apps?: string[];
}
/** An app that never answers (gone, or its sandbox from before it could) is asked this often, and this long. Its own next page clears it still. */
const LEFT_TRIES = 10;
const LEFT_MS = 30 * 24 * 3600_000;
const readLeft = (): Left | undefined => {
  const it = JSON.parse(localStorage.getItem(LEFT) ?? "null") as Left | number | null;
  return typeof it === "number" ? { at: it, tries: 0 } : (it ?? undefined);
};
const forgetWritten = (but?: string) => import("../../agents/sessions/agent-commands").then((m) => m.forgetWords(but));
const forgetLeft = async (written?: Promise<void>) => {
  const left = readLeft();
  if (!left) return;
  // What was written to agents, once (`apps`: a pass has ended), and never that of who is here now: they may have written
  // it since. The page of the sign-out itself clears everybody's.
  const words = written ?? (left.apps ? undefined : forgetWritten(personNow() ?? undefined));
  const [, apps] = await Promise.all([words, import("../../lib/left-in-apps").then((m) => m.forgetInApps(left.at, left.apps))]);
  // Another sign-out since has a note of its own.
  if (readLeft()?.at !== left.at) return;
  // The network went meanwhile: no try either.
  const tries = left.tries + (navigator.onLine ? 1 : 0);
  if (apps.length && tries < LEFT_TRIES && Date.now() - left.at < LEFT_MS) localStorage.setItem(LEFT, JSON.stringify({ at: left.at, tries, apps } satisfies Left));
  else localStorage.removeItem(LEFT);
};
/** Signs out, as the person pressed: what open apps still save goes first (left-in-apps.ts). */
export const signOutPressed = (): void => void import("../../lib/left-in-apps").then((m) => m.signOutOnceSaved()).catch(signOut);
/** This page is on its way out of a sign-in. */
let leaves = false;
/** How long the tab where it was pressed has before the others do it: they stay as they are, for the same person to come back to, where it does. */
const OTHERS_MS = 5_000;
/** As a page starts, and as long as it is open: signs out whoever pressed Sign out, in any tab, once it is time (signing-out.ts). */
export function watchSignOut(): void {
  const began = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(timer);
    const now = personNow();
    const it = signOutNoted();
    if (!it || now === undefined) return;
    // They are signed out, or somebody else is here.
    if (it.user !== now) return void (accountNow().status !== "unavailable" && noteSigningOut(undefined));
    const left = it.by + (notedHere() || it.by <= began ? 0 : OTHERS_MS) - Date.now();
    if (left > 0) return void (timer = setTimeout(look, left));
    if (accountNow().status === "signed-in" && !leaves) signOut();
  };
  look();
  onSigningOut(look);
  onAccountChanged(look);
  // A page set aside had no timer.
  document.addEventListener("visibilitychange", look);
  window.addEventListener("pageshow", (e) => {
    // Back to the page of a sign-out: what it holds is of whoever signed out, so it stays covered and starts anew.
    if (e.persisted && leaves) return location.reload();
    look();
  });
}
/** As a page starts: does the rest of a sign-out. A sign-in that only ended leaves no mark. */
export const finishSignOut = (): void => {
  let ran = false;
  const go = () => {
    // Once in a page, and only with Alto itself in reach: without a network no app answers, and that is no try.
    if (ran || !inReach()) return;
    ran = true;
    void forgetLeft().catch(() => {});
  };
  void loadAccount().then(go);
  // The sign-in is read again, soon after a read that found no network, too.
  onAccountChanged(go);
  window.addEventListener("online", () => void loadAccount(true).then(go));
};
/** Alto has just said who is signed in, or that nobody is: not so without a network, or on one that answers for it (a hotel's sign-in page). */
const inReach = () => navigator.onLine && (accountNow().status === "signed-in" || accountNow().status === "signed-out");
