import { forgetKeys } from "../../platform/storage/kept";
import { forgetLeftDrafts } from "../../files/drafts/drafts-left";
import { RETURN_ELSEWHERE, RETURN_HASH, PRESSED, TOLD, beforeSignIn, besideOver, forgetPerson } from "./sign-in";
import { forgetDrafts } from "../../agents/sessions/agent-drafts";
import { forgetKept } from "../person-here";
import { noteSigningOut, notedHere, onSigningOut, signOutNoted } from "./signing-out";
import { forgetEnded, forgetHere, watchEnded } from "./ended";
import { loadAccount, onAccountChanged, accountNow, othersHere, personNow, personOfPage, beginSignOut, holdForSignOut, onSignIn, signOutUnderWay } from "../session";
import { END_SIGN_IN } from "../../../../../packages/protocol/src/cloud-headers";
import { onAnyPrompt, refuseAll } from "../../runtime/permissions/prompt-kinds";
import { appsLeave, goWithoutFrames } from "../../runtime/sandbox/leave-frame";
import { say } from "../../shell/panels/say";
import type { Work } from "../../apps/updates/saved-work";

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
  leaves = true;
  beginSignOut();
  // Until a page has read that they are (watchSignOut): this may find no network.
  const user = personNow();
  // Before all else: whatever fails after this, the next page or another tab goes on with it.
  if (user) noteSigningOut({ user, by: Date.now() });
  // Signed out, and not a sign-in that ended by itself (ended.ts).
  forgetHere();
  // Until this page is gone.
  if (!covered) covered = cover("Signing out…");
  if (user) forgetLeftDrafts(user);
  // The apps' device keys go with the sign-in: one small IndexedDB clear, in long before the logout's answer
  // replaces this page. Each is kept by person besides, so a key never reaches someone else's sign-in either way.
  void forgetKeys();
  forgetPerson();
  try {
    sessionStorage.removeItem(RETURN_HASH);
    sessionStorage.removeItem(PRESSED);
    sessionStorage.removeItem(TOLD);
    localStorage.removeItem(RETURN_ELSEWHERE);
    localStorage.setItem(LAST_PRESS, THIS_WINDOW);
  } catch {
    /* storage blocked */
  }
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/api/auth/logout";
  form.hidden = true;
  document.body.append(form);
  // This device's notifications end with the sign-in, while the account can still drop them: at most
  // SIGN_OUT_PUSH_MS, then the logout goes on regardless. One that didn't end in time ends as the next page starts
  // signed out (startPush), and the account drops it when its next push answers 410.
  const pushEnded = import("../../runtime/capabilities/push").then((m) => m.endPushForSignOut()).catch(() => {});
  // What the account alone has on Home goes with it.
  const left = import("../../shell/home/home-sync").then((m) => m.leaveHome()).catch(() => {});
  // And what everybody left here unsent.
  forgetDrafts();
  try {
    localStorage.setItem(LEFT, JSON.stringify({ at: Date.now() + LEAVE_MS, tries: 0 } satisfies Left));
  } catch {
    // Storage off: then there are no drafts either.
  }
  // Until this page goes nobody writes anything new under its cover, and its apps' pages keep what they have as they go.
  const pressed = Date.now();
  window.addEventListener("pagehide", () => stillLeft(pressed), { once: true });
  // The next page goes on with what this one has no time for.
  const words = forgetLeft().then((left) => left?.words).catch(() => {});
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
let covered: ReturnType<typeof cover> | undefined;
const ALONE = ":is(dialog, [popover]):not(.sign-out-cover) { display: none !important } @media print { body > :not(.sign-out-cover) { display: none !important } }";
/**
 * Says `text` over all of Alto, from the moment it signs out until the page goes, or while somebody else is signed in (keep-open.ts), until
 * `off`: what was theirs is out of sight, and nothing under it can be typed in or pressed. A dialog of the browser's own, not
 * React's, so that no part of Alto that fails takes it along. Styled here, inline: an app by itself starts without Alto's
 * stylesheet, and a cover has to cover. No dialog or notice shows over it, and nothing under it is in a print or a PDF:
 * the shell's rule for paper (tailwind.css) is stronger than the one here, and holds only without `.sign-out-cover`.
 */
export function cover(text: string): { words: HTMLElement; off: () => void } {
  const it = document.createElement("dialog");
  it.className = "sign-out-cover";
  it.style.cssText = "margin:0;padding:0;border:0;width:100%;height:100%;max-width:none;max-height:none;outline:none;background:var(--bg,var(--mini-ground,Canvas));color:var(--muted,var(--kit-ink-2,CanvasText));font:13px/18px var(--font-sans,system-ui,-apple-system,sans-serif)";
  it.setAttribute("aria-label", text);
  it.setAttribute("closedby", "none");
  it.appendChild(document.createElement("style")).textContent = ALONE;
  const middle = it.appendChild(document.createElement("div"));
  middle.style.cssText = "box-sizing:border-box;height:100%;padding:0 16px;display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;text-align:center";
  const words = middle.appendChild(document.createElement("p"));
  words.style.cssText = "margin:0;max-width:360px";
  words.setAttribute("role", "status");
  words.textContent = text;
  // Escape: a browser without closedby closes it.
  it.addEventListener("close", () => it.isConnected && !it.open && it.showModal());
  // One opened later, hidden as it is, would take every press from this one: back on top.
  const later = new MutationObserver((all) => all.some(({ target }) => target !== it && target instanceof HTMLDialogElement && target.open) && (it.close(), it.showModal()));
  later.observe(document, { attributes: true, attributeFilter: ["open"], subtree: true });
  document.body.append(it);
  it.showModal();
  // Nobody can answer what is asked under it, now or while this page goes.
  refuseAll();
  const ask = onAnyPrompt(refuseAll);
  return { words, off: () => (ask(), later.disconnect(), it.remove()) };
}
const END_MS = 5_000;
/** Ends Alto's own sign-in: where the page goes to end accounts' as well, or undefined with no answer in END_MS. */
const endSignIn = (): Promise<string | undefined> =>
  fetch(END_SIGN_IN, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(END_MS) })
    .then((res) => (res.ok ? res.json() : undefined))
    .then((said: { to?: unknown } | undefined) => (typeof said?.to === "string" ? said.to : undefined))
    .catch(() => undefined);
/**
 * When somebody signed out, until what was here then is forgotten: that takes longer than their page has (the agents' commands,
 * a request that holds a lock; what is left in apps, a page for each app). `apps`: those that didn't answer yet, after `tries`.
 * What is written after `at` stays, whoever wrote it: they may have signed in again, and out, before this is through.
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
/** How long the apps' pages may take to keep what they have, once they are sent away. */
const LEAVE_MS = 2_000;
/** How long the page of a sign-out takes to go: SIGN_OUT_PUSH_MS, END_MS and its way out. */
const GOES_MS = 10_000;
const readLeft = (): Left | undefined => {
  const it = JSON.parse(localStorage.getItem(LEFT) ?? "null") as Left | number | null;
  return typeof it === "number" ? { at: it, tries: 0 } : (it ?? undefined);
};
/** The page of a sign-out goes only now: what its apps' pages kept meanwhile is from before it too. One that hangs on for longer isn't waited for: they may be signed in again. */
const stillLeft = (pressed: number) => {
  try {
    const left = readLeft();
    if (left) localStorage.setItem(LEFT, JSON.stringify({ ...left, at: Math.max(left.at, Math.min(Date.now(), pressed + GOES_MS) + LEAVE_MS) } satisfies Left));
  } catch {
    // Storage off: as above.
  }
};
const forgetLeft = async () => {
  const left = readLeft();
  if (!left) return;
  const { forgetUnsent } = await import("./left-in-apps");
  const { words, missed } = forgetUnsent("signed-out", [], left.at, left.apps);
  void Promise.all([missed, words]).then(([apps]) => {
    // Another sign-out since has a note of its own.
    if (readLeft()?.at !== left.at) return;
    // The network went meanwhile: no try either.
    const tries = left.tries + (navigator.onLine ? 1 : 0);
    if (apps.length && tries < LEFT_TRIES && Date.now() - left.at < LEFT_MS) localStorage.setItem(LEFT, JSON.stringify({ at: left.at, tries, apps } satisfies Left));
    else localStorage.removeItem(LEFT);
  }).catch(() => {});
  return { words };
};
/** What the press needs, and one of Sign in after a sign-in that ended: the look for unsaved work, and the question's own part. */
const pressParts = () => Promise.all([import("./left-in-apps"), import("../../runtime/permissions/permission-prompts"), import("./keep-open")]);
/**
 * Signs out, as the person pressed: what open apps still save goes first. The parts it needs are kept
 * in the browser ahead of the press (keepAhead); where they still can't be had (no network, and never loaded here), nobody is
 * signed out without that look or its question: it is said, and the press does nothing more.
 */
export const signOutPressed = (): void =>
  void pressParts().then(
    ([m]) => void m.signOutOnceSaved(),
    () => say("Alto can't sign you out right now: a part of it didn't load, so it can't check for unsaved work. Check your connection and try again.", true),
  );

/** As a page starts: Sign in looks first at what a page of somebody's holds, whose sign-in ended while it was open. And a tab opened for that sign-in alone closes, its work done. */
function keepAtSignIn(): void {
  beforeSignIn((leave) => {
    if (!personOfPage()) return false;
    void pressParts().then(
      ([, , m]) => void m.signInKeeping(leave),
      () => say("Alto can't sign you in right now: a part of it didn't load, so it can't check for unsaved work. Check your connection and try again.", true),
    );
    return true;
  });
  void loadAccount().then((now) => {
    // Not known who: this may still be that sign-in's page. Nobody: it was given up, and the tab is one like any other.
    if (now.status === "unavailable" || !besideOver(now.status === "signed-in" ? now.user.id : undefined)) return;
    // The other tabs have to hear of the sign-in first.
    setTimeout(() => {
      window.close();
      // Where the browser doesn't let it.
      setTimeout(() => say("You're signed in. Your other tab goes on where you were."), 500);
    }, 100);
  });
}

/** Asks for the parts of the press once the page is quiet, and not before `after`, for somebody signed in: there when the network isn't. */
function keepAhead(after: Promise<void>): void {
  let asked = false;
  const ask = () => {
    if (asked || accountNow().status !== "signed-in") return;
    asked = true;
    const load = () => void pressParts().catch(() => (asked = false));
    if (typeof requestIdleCallback === "function") requestIdleCallback(load, { timeout: 10_000 });
    else setTimeout(load, 3_000);
  };
  void after.then(() => {
    ask();
    onAccountChanged(ask);
  });
}

/** Where the windows of this browser ask each other for unsaved work as one of them signs out (left-in-apps.ts workElsewhere). */
export const UNSAVED_ASK = "alto-sign-out-unsaved";
/** This window, among them: its own question comes back to it on that channel, and isn't its to answer. */
export const THIS_WINDOW = crypto.randomUUID();
// A cached page may miss both a sign-out and a sign-in as the same person.
const LAST_PRESS = "alto-last-sign-out";
function lastPress() {
  try { return localStorage.getItem(LAST_PRESS); } catch { return null; }
}
const openedAt = lastPress();
/** Held by every window of Alto while it is open: how many there are to hear from. */
export const WINDOW_LOCK = "alto-window";
/** What this window last answered. As Sign out is pressed after that, the apps here drop what they hold, and would say that all is saved. */
let answered: Work = "saved";
/** Answers another window that signs out: whether the work here is saved, in the open apps and in Alto's own pages (workHere). */
function answerUnsaved(): void {
  if (navigator.locks) void navigator.locks.request(WINDOW_LOCK, { mode: "shared" }, () => new Promise<never>(() => {})).catch(() => {});
  if (typeof BroadcastChannel !== "function") return;
  const others = new BroadcastChannel(UNSAVED_ASK);
  others.onmessage = (e: MessageEvent<{ ask?: unknown; from?: unknown }>) => {
    const ask = e.data?.ask;
    if (typeof ask !== "string" || e.data.from === THIS_WINDOW) return;
    // `unsaved` is for one of the version before, which hears nothing else: not known is a yes to it, so it asks too.
    // One closed to them (keep-open.ts) holds nothing of whoever signs out, and goes on waiting for its own person.
    void import("./left-in-apps")
      .then((m) => (othersHere() ? "saved" : m.workHere()))
      .catch(() => "unknown" as const)
      .then((work) => others.postMessage({ answer: ask, work: (answered = work), unsaved: work !== "saved" }));
  };
}
/** This page is on its way out of a sign-in. */
let leaves = false;
export const leavingForSignOut = () => leaves;
/** How long another tab gives the one where Sign out was pressed to finish. */
const OTHERS_MS = 5_000;
// In the other tabs let every frame hear the press before sending it away. Only the first tab posts the logout.
onSignIn(async (now) => {
  if (now !== "signing-out" || leaves) return;
  leaves = true;
  await Promise.resolve();
  covered ??= cover("Signing out…");
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  // Give the first tab time to clear the cookie before this address opens again.
  const ended = new Promise<void>((done) => onAccountChanged(() => (!signOutUnderWay() || !signOutNoted()) && done()));
  const account = Promise.race([ended, wait(OTHERS_MS)]);
  keepWork(answered);
  await Promise.all([Promise.race([appsLeave(), wait(SIGN_OUT_PUSH_MS)]), account]);
  goWithoutFrames(() => location.reload());
});
/** Kept in this tab as it signs out by another's press while the work here isn't known to be saved: the next page says so, and not whose or what. */
const LEFT_WORK = "alto-signed-out-unsaved";
const keepWork = (work: Work): void => {
  try {
    if (work === "saved") sessionStorage.removeItem(LEFT_WORK);
    else sessionStorage.setItem(LEFT_WORK, work);
  } catch {
    // Storage off: the next page says nothing.
  }
};
const keptWork = (): Work => {
  try {
    const kept = sessionStorage.getItem(LEFT_WORK);
    return kept === null ? "saved" : kept === "unsaved" ? "unsaved" : "unknown";
  } catch {
    return "saved";
  }
};
/** As a page starts, and as long as it is open: signs out whoever pressed Sign out, in any tab, once it is time. `quiet`: from when the page may fetch what nobody waits for yet (an app by itself: once its app shows). */
export function watchSignOut(quiet: Promise<void> = Promise.resolve()): void {
  keepAhead(quiet);
  keepAtSignIn();
  answerUnsaved();
  const began = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let before = keptWork();
  // Another tab's sign-out is due, and this one's follows: until then what the apps here hold may still be saved.
  let last: object | undefined;
  const callLast = () => {
    if (last) return;
    const mine = (last = {});
    keepWork("unknown");
    void import("./left-in-apps").then((m) => m.lastCall(() => leaves || last !== mine, (work) => keepWork((answered = work)))).catch(() => {});
  };
  const look = () => {
    clearTimeout(timer);
    const now = personNow();
    const it = signOutNoted();
    // The page before this one, in this tab, signed out so. Somebody who is signed in by now doesn't hear of it.
    if (before !== "saved" && now !== undefined && (now ? it?.user !== now : document.visibilityState === "visible")) {
      if (!now) say(before === "unsaved" ? "You were signed out while some of your changes weren't saved. They may be lost." : "You were signed out, and Alto couldn't check whether everything in your open apps was saved.", true);
      before = "saved";
      keepWork("saved");
    }
    // Taken back, or this page wasn't the one to go: what is here still is.
    if (last && !leaves && it?.user !== now) (last = undefined), keepWork("saved");
    if (!it || now === undefined) return;
    // They are signed out, or somebody else is here.
    if (it.user !== now) return void (accountNow().status !== "unavailable" && noteSigningOut(undefined));
    const left = it.by + (notedHere() || it.by <= began ? 0 : OTHERS_MS) - Date.now();
    const due = it.by - Date.now();
    if (!leaves && left > 0 && due <= 0) callLast();
    if (left > 0) return void (timer = setTimeout(look, due > 0 ? due : left));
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
    if (e.persisted) {
      const was = personOfPage() ?? personNow();
      const press = lastPress();
      if (!othersHere() && press && press !== openedAt) holdForSignOut();
      void loadAccount(true).then((now) => {
        // For somebody else it already starts anew (next-person.ts), or is kept closed to them with its person's work (keep-open.ts).
        if (!leaves && was === null && now.status === "signed-in") goWithoutFrames(() => location.reload());
      });
    }
    look();
  });
}
/** As a page starts: does the rest of a sign-out, and of a sign-in that ended without one (ended.ts). */
export const finishSignOut = (): void => {
  let ran = false;
  const go = () => {
    // Once in a page, and only with Alto itself in reach: without a network no app answers, and that is no try.
    if (ran || !inReach()) return;
    ran = true;
    void forgetLeft().catch(() => {});
    void forgetEnded().catch(() => {});
  };
  watchEnded(() => {
    try {
      return readLeft()?.at;
    } catch {
      return undefined;
    }
  });
  void loadAccount().then(go);
  // The sign-in is read again, soon after a read that found no network, too.
  onAccountChanged(go);
  window.addEventListener("online", () => void loadAccount(true).then(go));
};
/** Alto has just said who is signed in, or that nobody is: not so without a network, or on one that answers for it (a hotel's sign-in page). */
const inReach = () => navigator.onLine && (accountNow().status === "signed-in" || accountNow().status === "signed-out");
