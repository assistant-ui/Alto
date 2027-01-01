import type { NavigateFunction } from "react-router";
import { bringPages, cleanAppPath, keepPage, moveFor, otherLoad, pageAt, pagesToKeep, sameState, type AppPlace } from "./location";
import { byStep, countWrite, showInUrl, shows, stepHere, stepNow, stepShown } from "./history";
import type { LocationHandler, StepReply } from "../../../runtime/sandbox/sandbox";
import { setTabPath } from "../tabs";

/** React Router's key of a step it didn't make. */
const FIRST_KEY = "default";
/** The key of the step the window is on. */
const keyNow = () => (window.history.state as { key?: string } | null)?.key ?? FIRST_KEY;

type Destination = { kind: "frame" } | { kind: "history"; path: string; load: boolean; tries: number; phase?: "leaving" | "asked" };
/** The pane as it was last rendered. The window may have gone on since: `shows`, stepNow and keyNow say where it is. */
type Route = { active: boolean; side?: boolean; navigate: NavigateFunction };

/**
 * How far each page of a tab was scrolled: by the step it was on and its address, and by its address alone for a tab that
 * slept. Two tabs are on one step, side by side, and one step can have had several pages, so all are in the key (scrollKey). Kept for this window over a load of Alto, with the
 * step it showed then (`last`) and the page each entry of an app's history is on (`pages`). An address that is typed opens anew: the steps before it keep theirs, but for the one
 * without a key of its own, which is this one's now.
 */
const KEPT = "alto:scrolls";
type Scroll = [number, number];
const scrolls = new Map<string, Scroll>();
let last: string | undefined;
try {
  const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as { last?: string; all: [string, Scroll][]; pages?: unknown } | null;
  for (const [of, to] of kept?.all ?? []) scrolls.set(of, to);
  last = kept?.last;
  bringPages(kept?.pages);
} catch {
  // Storage off, or not ours: pages start at their top.
}
if ((performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "navigate") {
  for (const key of [...scrolls.keys()]) {
    const of = key.slice(key.indexOf(" ") + 1);
    if (of.startsWith(`${FIRST_KEY} `) || of.startsWith("/")) scrolls.delete(key);
  }
  last = undefined;
}
let saving: ReturnType<typeof setTimeout> | undefined;
let savedAt = -Infinity;
function save() {
  clearTimeout(saving);
  saving = undefined;
  savedAt = performance.now();
  try {
    // Refused, for its size say, none is there: an older one would name pages the apps have left.
    sessionStorage.removeItem(KEPT);
    sessionStorage.setItem(KEPT, JSON.stringify({ last: keyNow(), all: [...scrolls], pages: pagesToKeep() }));
  } catch {
    // As above.
  }
}
/** As a page changes, as soon as its step is written, and at most twice a second: a tab the browser discards has no pagehide. */
const saveSoon = () => void (saving ??= setTimeout(save, savedAt + 500 - performance.now()));
window.addEventListener("pagehide", save);
/** `path`: an address of the app's, which starts with "/". `step`: the step's key; none for the tab's own. */
const scrollKey = (id: string, path: string, step?: string) => `${id} ${step === undefined ? "" : `${step} `}${path}`;
function keepScroll(to: Scroll, ...of: Parameters<typeof scrollKey>) {
  const key = scrollKey(...of);
  // The newest 200: one kept again goes last.
  scrolls.delete(key);
  scrolls.set(key, to);
  if (scrolls.size > 200) scrolls.delete(scrolls.keys().next().value!);
}

/** `keeps`: whether the tab keeps the app's page for its next start. One without a file doesn't: the page may be of one the app was handed. */
export function tabNavigation(id: string, stepKey: string, route: () => Route, keeps: () => boolean) {
  // The step whose page the frame shows, as it said so: what is told of a page's scroll is of this one, however many steps
  // the person has gone since. More than one where the page stayed through steps of the app beside it, and none while the
  // frame shows a page of no step here. `told`: the page has said where it is scrolled since.
  let shown = stepKey === last ? [stepKey] : [];
  let told = false;
  /** The address of the page the frame shows. */
  let shownPath: string | undefined;
  const showsStep = (of?: string) => {
    shown = of === undefined ? [] : [of];
    told = false;
  };
  /** The frame's page hasn't been sent to where it was scrolled: it is the first one of the frame. */
  let unplaced = false;
  let frame: { iframe: HTMLIFrameElement; origin: string } | undefined;
  let at: AppPlace;
  let coming: Destination | undefined;
  // Until the frame acknowledges ownership and reports its destination, a rename must keep the history step's page.
  let handoff: "owner" | "page" | undefined;
  /** The step the app was last shown on. The app hears how far the next one lies from it. */
  let index: number | undefined;
  // The steps the app asked for. The first is under way, to the step `to`. The next starts once that has arrived: WebKit
  // makes one step of two asked for at once.
  const going: { by: number; to?: number; reply?: StepReply }[] = [];
  function cancelSteps() {
    for (const step of going) step.reply?.();
    going.length = 0;
  }
  /** Starts the first of them, counted from the step the window is on. One it can't take is refused, and the next is tried. */
  function startStep() {
    while (going.length) {
      const step = going[0]!;
      const to = (stepShown()?.idx ?? 0) + step.by;
      // Never past Alto's first page, nor past either end, also of what the browser has discarded.
      const entry = to < 0 ? undefined : window.navigation.entries()[window.navigation.currentEntry!.index + step.by];
      if (entry) {
        step.to = to;
        // It may never arrive: another navigation took its place.
        window.navigation.traverseTo(entry.key).committed?.catch(() => step === going[0] && cancelSteps());
        return;
      }
      going.shift();
      step.reply?.();
    }
  }

  function attach(iframe: HTMLIFrameElement, origin: string): LocationHandler {
    cancelSteps();
    const attached = { iframe, origin };
    frame = attached;
    at = coming = handoff = undefined;
    unplaced = true;
    /** The window of the page the frame showed last. */
    let view = iframe.contentWindow;
    return (path, step) => {
      if (attached !== frame) return;
      // The app's last step may not have been rendered yet: the page this comes from, and its scroll, are that step's.
      if (stepKey !== keyNow()) follow();
      const { active, side, navigate } = route();
      // The app's own Back or Forward.
      if (step.by) {
        if (!active || !shows(id, side)) return false;
        if (!window.navigation?.currentEntry) {
          // An older browser doesn't say where its steps end, so none waits for another here.
          if ((stepShown()?.idx ?? 0) + step.by < 0) return false;
          window.history.go(step.by);
          return true;
        }
        going.push({ by: step.by, reply: step.reply });
        if (going.length === 1) startStep();
        return true;
      }
      // A page also says that the shell doesn't own its history as its tab goes behind another: the same page still, on the
      // same load. One served by an older sandbox doesn't say which.
      const loadedNow = step.loaded === undefined ? step.owned === false : step.loaded === true;
      const here = stepHere(id);
      const now = cleanAppPath(path);
      // The browser loaded a page for Back or Forward. As it did so for a step of Alto's, one of the app beside it, this one's
      // page is still what its step says. By itself it was a step of the page's own (inject.ts `taken`), and Alto goes along.
      if (byStep(step.returned) && active && !coming && here && here.path !== now) coming = { kind: "history", path: here.path, load: true, tries: 0 };
      const next = coming;
      /** The page has another address, and is scrolled as it was. */
      const moved = step.replaced && !loadedNow;
      if (step.from) {
        for (const path of moved ? [shownPath, now] : [shownPath ?? now])
          if (path !== undefined) for (const key of shown) keepScroll(step.from, id, path, key);
        told = true;
      }
      // Its tab goes behind another, and may sleep there.
      if (step.from && !active && now !== undefined && (moved || now === at?.path)) keepScroll(step.from, id, now);
      if (!step.leaving) shownPath = now;
      if (now !== at?.path) countWrite();
      // Off to another page of the app's, `path`: that page's first word is the step.
      if (step.leaving) {
        if (!next) coming = { kind: "frame" };
        else if (next.kind === "history" && next.path === now) next.phase = "leaving";
        return;
      }
      if (next?.kind === "history" && active && here && here.path !== now && (loadedNow || !step.push)) {
        // Not yet where the step is. Chromium also puts a page back itself for a step, not always the step's own, and
        // the word to move may have gone to the page before it: asked where it is, it says it leaves if it has heard.
        if (loadedNow && next.tries < 2) {
          next.tries++;
          next.phase = "asked";
          showsStep();
          iframe.contentWindow?.postMessage({ type: "alto:own-history", own: true, pages: true, ask: true }, origin);
          return;
        }
        if (!loadedNow && next.phase === "leaving") return;
        if (!loadedNow && next.phase === "asked") {
          // It may say once more where it is before it hears this.
          next.phase = "leaving";
          iframe.contentWindow?.postMessage({ type: "alto:navigate", path: here.path, state: here.state, load: true, own: true }, origin);
          return;
        }
      }
      // Arrived where it was sent, also when the step doesn't say so: one that Alto's own link made records no page yet.
      if (loadedNow || step.push || !active || here?.path === now || (next?.kind === "history" && next.path === now)) coming = undefined;
      const was = at;
      const first = !was;
      // The app's own step to another page. To the same one, it is no step (as in the browser).
      // A page that loaded says it came by one (`push`), or the page before it did as it left. Back since then goes first.
      const push = loadedNow ? (next ? next.kind === "frame" : step.push) && now !== undefined && now !== here?.path : step.push;
      const same = was?.path === now;
      // A page the app loaded again by itself has the steps it had.
      const again = loadedNow && same && !next && !step.replaced;
      const doc = (push && loadedNow ? undefined : first || (loadedNow && !again) ? here?.doc : was.doc) ?? crypto.randomUUID();
      // The step's page: Alto sent it there or booted its frame again (in a new window), or the app loaded it again. One the
      // app put there itself (a link to where it is, a form, location.replace()) has its own state, and starts at its top.
      const landed = loadedNow && here?.path === now && (next?.kind === "history" || view !== iframe.contentWindow || !(step.push || step.replaced || step.navigated));
      view = iframe.contentWindow;
      // The address named another page while the app launched: it goes there, and the address stays.
      const asked = (first || landed) && now !== undefined && active && shows(id, side) ? moveFor(id, stepNow(), { path: now, state: step.state ?? null, doc }, side) : undefined;
      // A page tells its state once it has heard who owns its history, or at once after one whose history the shell owned
      // (an older sandbox's doesn't). Until then it has what the page before it had at the same address.
      const state = step.state !== undefined ? step.state : (!asked && same ? was?.state : undefined) ?? null;
      // The entry of the app's own history that this is. A new frame starts on the step's, and the app stays on the one it
      // was on, or was sent to: as it comes there, as it replaces that one's page, or with nothing new to say. Any other
      // word is of a step the frame took by itself, as pushState is while its tab is behind another: that is an entry of
      // its own, and the shell's steps keep the one they have.
      const stays = next?.kind === "history" ? loadedNow || next.path === now : !!handoff || step.replaced || (same && (active || sameState(was?.state, state)));
      const on = push ? undefined : first ? asked !== undefined && here : stays && was;
      const entry = (on && on.entry) || crypto.randomUUID();
      if (!active && entry !== was?.entry) showsStep();
      // A step of its own is this one's until the shell has made it (follow).
      if (active && !push && !(shown.includes(stepKey) && !loadedNow)) showsStep(here?.path === now || next?.kind !== "history" ? stepKey : undefined);
      // Sent on as it loaded, the page says where it was, on hearing who owns its history, and before that whenever its
      // router moves: the address stays. Its next word is from where it was sent.
      if (handoff === "owner") {
        if (step.owned) handoff = "page";
        at = now === undefined ? null : { path: now, state: was?.state ?? null, doc, entry };
        return;
      }
      handoff = undefined;
      at = now === undefined ? null : { path: now, state, doc, entry };
      if (keeps()) setTabPath(id, now);
      // Back or Forward loaded the page again, or its frame is a new one: it goes to where it was scrolled.
      const scroll = active && loadedNow && !push && (first || step.returned !== undefined || (landed && next)) ? placed(!asked) : undefined;
      // A page that just loaded hasn't heard yet whether the shell owns its history: before a move, which it takes by that.
      const tellsOwner = step.owned !== undefined && step.owned !== active;
      if (tellsOwner)
        iframe.contentWindow?.postMessage({ type: "alto:own-history", own: active, pages: true, scroll }, origin);
      if (asked) {
        const load = otherLoad(asked, { doc });
        handoff = tellsOwner && !load ? "owner" : "page";
        if (load) coming = { kind: "history", path: asked.path, load, tries: 0 };
        iframe.contentWindow?.postMessage({ type: "alto:navigate", path: asked.path, state: asked.state, by: 0, load, own: true, scroll }, origin);
        return;
      }
      if (at) (keepPage(at), saveSoon());
      return showInUrl(id, at, navigate, push, side);
    };
  }

  /** Where the page the frame shows was scrolled, on its step; with `tab`, else as its tab last went behind another. */
  function placed(tab: boolean): Scroll | undefined {
    const first = unplaced;
    unplaced = false;
    if (!at) return undefined;
    return scrolls.get(scrollKey(id, at.path, stepKey)) ?? (first && tab ? scrolls.get(scrollKey(id, at.path)) : undefined);
  }

  /** Takes the app to the step the window is on. The render this runs after may be of an earlier one: the app would be sent back from the step it has made since. */
  function follow() {
    const { active, side, navigate } = route();
    if (!active || !shows(id, side)) return cancelSteps();
    stepKey = keyNow();
    const { idx = 0 } = stepShown() ?? {};
    const by = idx - (index ?? idx);
    index = idx;
    const now = at;
    if (!frame || !now) return cancelSteps();
    if (keeps()) setTabPath(id, now.path);
    if (by && going[0] && going[0].to !== idx) cancelSteps();
    const reply = by ? going.shift()?.reply : undefined;
    if (by) startStep();
    // Sent on as it loaded, the app isn't on the step's entry before it says so (`handoff`): its page counts.
    let wanted = moveFor(id, stepNow(), handoff ? { ...now, entry: undefined } : now, side);
    if (!wanted) {
      // The app is there: on the step's entry, whose newest page the step shows from now on. One that names none takes the app's.
      const entry = stepHere(id)?.entry;
      at = { ...now, entry: entry ?? now.entry };
      showInUrl(id, entry ? undefined : at, navigate, false, side);
      // A requested step still reaches the app when two entries have the same address and state.
      if (reply) wanted = at;
    }
    if (!wanted) {
      if (coming || shown.includes(stepKey)) return;
      if (told) showsStep(stepKey);
      else shown.push(stepKey);
    } else {
      const on = coming;
      const load = otherLoad(wanted, now) || (!!on && (on.kind === "frame" || on.load));
      unplaced = false;
      // Where the frame is from now on: the next step may come before it says so.
      at = { path: wanted.path, state: wanted.state, doc: wanted.doc ?? now.doc, entry: wanted.entry ?? crypto.randomUUID() };
      coming = { kind: "history", path: wanted.path, load, tries: 0 };
      const move = { type: "alto:navigate", path: wanted.path, state: wanted.state, by, load, own: true, scroll: scrolls.get(scrollKey(id, wanted.path, stepKey)) };
      if (reply) reply(move);
      else frame.iframe.contentWindow?.postMessage({ ...move, id: null }, frame.origin);
    }
  }

  return {
    attach,
    follow,
    detach() {
      cancelSteps();
      frame = undefined;
    },
    path: () => at?.path,
    routePath() {
      const { active, side } = route();
      return (side ? stepHere(id) : active && shows(id) ? pageAt(id, stepNow()) : undefined)?.path;
    },
    ownHistory() {
      const { active } = route();
      // One that loaded behind what showed goes to its place as it shows.
      frame?.iframe.contentWindow?.postMessage({ type: "alto:own-history", own: active, pages: true, scroll: active && unplaced ? placed(true) : undefined }, frame.origin);
    },
    renamed() {
      // With no frame (the app is on its way back), or one still on its way to the step, the step's own page is the right one.
      showInUrl(id, !frame || handoff || coming ? undefined : at, route().navigate, false);
    },
  };
}
