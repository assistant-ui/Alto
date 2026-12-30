import type { Location, NavigateFunction } from "react-router";
import { cleanAppPath, moveFor, otherLoad, pageAt, type AppPlace } from "./location";
import { countWrite, showInUrl, shows, stepHere, stepNow, waiting } from "./history";
import type { LocationHandler } from "../../../runtime/sandbox/sandbox";
import { setTabPath } from "../tabs";

type Destination = { kind: "frame" } | { kind: "history"; path: string; load: boolean; tries: number; phase?: "leaving" | "asked" };
type Route = { active: boolean; side?: boolean; navigate: NavigateFunction };

/** `keeps`: whether the tab keeps the app's page for its next start. One without a file doesn't: the page may be of one the app was handed. */
export function tabNavigation(id: string, stepKey: string, route: () => Route, keeps: () => boolean) {
  const scrolls = new Map<string, [number, number]>();
  let leftKey: string | undefined;
  let frame: { iframe: HTMLIFrameElement; origin: string } | undefined;
  let at: AppPlace;
  let coming: Destination | undefined;
  // Until the frame acknowledges ownership and reports its destination, a rename must keep the history step's page.
  let handoff: "owner" | "page" | undefined;

  function attach(iframe: HTMLIFrameElement, origin: string): LocationHandler {
    const attached = { iframe, origin };
    frame = attached;
    at = coming = leftKey = handoff = undefined;
    return (path, step) => {
      if (attached !== frame) return;
      const { active, side, navigate } = route();
      // The app's own Back or Forward, never past Alto's first page (React Router counts its steps in `idx`).
      if (step.by) {
        const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
        if (active && shows(id, side) && index + step.by >= 0) window.history.go(step.by);
        return;
      }
      // A page also says that the shell doesn't own its history as its tab goes behind another: the same page still, on the
      // same load. One served by an older sandbox doesn't say which.
      const loadedNow = step.loaded === undefined ? step.owned === false : step.loaded === true;
      const here = stepHere(id);
      const next = coming;
      // On its way to a step, only the page it was on says how far that was scrolled, or the page that loads next does for
      // it. That one says it also as a tab opens again, where it is of no step here.
      const scrolled = leftKey ?? (next?.kind === "history" || (loadedNow && !step.push) ? undefined : stepKey);
      leftKey = undefined;
      if (step.from && scrolled && active) {
        // The newest 200: a step made again goes last.
        scrolls.delete(scrolled);
        scrolls.set(scrolled, step.from);
        if (scrolls.size > 200) scrolls.delete(scrolls.keys().next().value!);
      }
      const now = cleanAppPath(path);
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
          iframe.contentWindow?.postMessage({ type: "alto:own-history", own: true, pages: true, ask: true }, origin);
          return;
        }
        if (!loadedNow && next.phase === "leaving") return;
        if (!loadedNow && next.phase === "asked") {
          next.phase = undefined;
          iframe.contentWindow?.postMessage({ type: "alto:navigate", path: here.path, state: here.state, load: true, own: true }, origin);
          return;
        }
      }
      if (loadedNow || step.push || !active || here?.path === now) coming = undefined;
      const was = at;
      const first = !was;
      // The app's own step to another page. To the same one, it is no step (as in the browser).
      // A page that loaded says it came by one (`push`), or the page before it did as it left. Back since then goes first.
      const push = loadedNow ? (next ? next.kind === "frame" : step.push) && now !== undefined && now !== here?.path : step.push;
      const doc = (push && loadedNow ? undefined : first || loadedNow ? here?.doc : was.doc) ?? crypto.randomUUID();
      // Sent on as it loaded, the page says where it was, on hearing who owns its history, and before that whenever its
      // router moves: the address stays. Its next word is from where it was sent.
      if (handoff === "owner") {
        if (step.owned) handoff = "page";
        at = now === undefined ? null : { path: now, state: was?.state ?? null, doc };
        return;
      }
      handoff = undefined;
      at = now === undefined ? null : { path: now, state: step.state, doc };
      if (keeps()) setTabPath(id, now);
      // The address named another page while the app launched: it goes there, and the address stays.
      const landed = loadedNow && !push && here?.path === now;
      const asked = (first || landed) && at && active ? moveFor(id, stepNow(), at, side) : undefined;
      // Back or Forward loaded the page again: it goes to where it was scrolled.
      const scroll = landed && next ? scrolls.get(stepKey) : undefined;
      // A page that just loaded hasn't heard yet whether the shell owns its history: before a move, which it takes by that.
      const tellsOwner = step.owned !== undefined && step.owned !== active;
      if (tellsOwner)
        iframe.contentWindow?.postMessage({ type: "alto:own-history", own: active, pages: true, scroll }, origin);
      if (asked) {
        const load = otherLoad(asked, { doc });
        handoff = tellsOwner && !load ? "owner" : "page";
        if (load) coming = { kind: "history", path: asked.path, load, tries: 0 };
        iframe.contentWindow?.postMessage({ type: "alto:navigate", path: asked.path, state: asked.state, load, own: true, scroll }, origin);
      } else return showInUrl(id, at, navigate, push, side);
    };
  }

  function follow(location: Location) {
    const { active, side, navigate } = route();
    const left = stepKey;
    stepKey = location.key;
    const now = at;
    if (!active || !frame || !now) return;
    if (keeps()) setTabPath(id, now.path);
    // The address is still on its way to where the app is.
    if (waiting()) return;
    const wanted = moveFor(id, location, now, side);
    if (wanted === undefined) showInUrl(id, now, navigate, false, side);
    else if (wanted) {
      const on = coming;
      const load = otherLoad(wanted, now) || (!!on && (on.kind === "frame" || on.load));
      leftKey = left;
      // Where the frame is from now on: the next step may come before it says so.
      at = { path: wanted.path, state: wanted.state, doc: wanted.doc ?? now.doc };
      coming = { kind: "history", path: wanted.path, load, tries: 0 };
      frame.iframe.contentWindow?.postMessage(
        { type: "alto:navigate", path: wanted.path, state: wanted.state, load, own: true, scroll: scrolls.get(location.key) },
        frame.origin,
      );
    }
  }

  return {
    attach,
    follow,
    detach() {
      frame = undefined;
    },
    path: () => at?.path,
    routePath() {
      const { active, side } = route();
      return (side ? stepHere(id) : active ? pageAt(id, stepNow()) : undefined)?.path;
    },
    ownHistory() {
      frame?.iframe.contentWindow?.postMessage({ type: "alto:own-history", own: route().active, pages: true }, frame.origin);
    },
    renamed() {
      // With no frame (the app is on its way back), or one still on its way to the step, the step's own page is the right one.
      showInUrl(id, !frame || handoff || coming ? undefined : at, route().navigate, false);
    },
  };
}
