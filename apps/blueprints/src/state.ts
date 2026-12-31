// The screen currently shown in Blueprints and the routes opened onto it, kept drafts of replies and notes (alto-ui/own-kept), and live
// refreshes when the file changes: rows that come in above keep the one you're reading in place (keepPlace), and nothing replaces the screen
// while you write or an action is on its way.
import { errorText } from "alto-ui/error-text";
import { ownKept, type Own } from "alto-ui/own-kept";
import { keepPlace, onNavigate } from "./page";
import { liveRead, load, routeOf, type Asking, type BlueprintShown, type HistoryShown, type Shown } from "./routes";

/** The one screen there is: App draws it, and what changes it goes through setShown. */
let shown: Shown | undefined;
const drawn = new Set<() => void>();
export const currentShown = () => shown;
/** A return to the same address is a new visit. Replies belong to the visit that sent them. */
export function thisVisit() {
  const sent = opening ? undefined : visit;
  return () => (!opening && sent === visit ? shown : undefined);
}
export function setShown(next: Shown) {
  shown = next;
  for (const draw of drawn) draw();
  void catchUp();
}
/** For App's useSyncExternalStore, with currentShown. */
export function onShown(draw: () => void) {
  drawn.add(draw);
  return () => void drawn.delete(draw);
}

/** Counts the times a route was opened: only the newest one's answer shows. */
let visit = 0;
/** A route is being read, and the screen is still the one before it. */
let opening = false;
/**
 * Reads the address's route whole and shows it: at the start, on a step in the page (go), on Back and Forward, and when
 * you ask for what's newer. What's on screen stays until then.
 */
export async function show() {
  const n = ++visit;
  opening = true;
  // Read from here on, it has every change heard so far.
  behind = false;
  const route = routeOf(location);
  const saving = shown?.name === "blueprint" && !shown.front && shown.busy;
  let next: Shown;
  try {
    next = withKept(await load(route));
  } catch (e) {
    next = { name: "problem", text: errorText(e), ...(route.name !== "list" && { back: "/" }) };
  }
  if (n !== visit) return;
  opening = false;
  if (shown?.name === "blueprint" && !shown.front && route.name === "blueprint" && route.id === shown.page.id && route.focus === undefined) {
    // Back before History opened. The save reads the page itself and keeps the words if it fails.
    if (saving || shown.busy) return catchUp();
    // Keep an unsent rule, including the text its author originally saw.
    if (shown.rule) {
      if (next.name === "problem") return setShown({ ...shown, failed: next.text });
      if (next.name === "blueprint") next = { ...next, rule: shown.rule };
    }
  }
  setShown(next);
}
/** Shows the address's route from here on: now, and as it changes. */
export function openRoutes() {
  onNavigate(show);
  window.addEventListener("popstate", show);
  void show();
}

/** The file open here, and the person's own (alto-ui/own-kept), for what's kept of a reply, by proposal, and of a note on a hunch. */
let fileId = "";
let own!: Own;
const askKey = (proposal: number) => `blueprints:ask:${fileId}:${proposal}`;
export function clearAsk(proposal: number, sent: Asking | undefined) {
  const key = askKey(proposal);
  const draft = own.kept<Asking>(key);
  if (draft && draft.kind === sent?.kind && draft.text === sent.text) own.keep(key, undefined);
}

/** A note typed on a hunch and not saved, by its review and `at` (noteOf). Nobody typed one that is `carried`, from the answer before, or `replaced`, saved with this answer until the other one was given: a note saved with this answer since comes first. */
type Draft = { text: string; carried?: true; replaced?: true };
const noteKey = (review: number, at: string) => `blueprints:note:${fileId}:${review}:${at}`;
export const keptNote = (review: number, at: string) => own.kept<Draft>(noteKey(review, at));
export const keepNote = (review: number, at: string, draft?: Draft) => own.keep(noteKey(review, at), draft?.text.trim() ? draft : undefined);
/** A hunch the review missed, typed and not added, by its review. */
type Missed = { text: string; principle: string };
const missKey = (review: number) => `blueprints:miss:${fileId}:${review}`;
export const keptMiss = (review: number) => own.kept<Missed>(missKey(review));
export const keepMiss = (review: number, miss?: Missed) => own.keep(missKey(review), miss?.text.trim() ? miss : undefined);
/** Counts the sign-outs: after one, what a review's fields hold starts over. */
let signOuts = 0;
export const signedOut = () => signOuts;

export function initKept(id: string) {
  fileId = id;
  own = ownKept({
    left: () => {
      signOuts++;
      if (shown?.name === "blueprint") setShown(withKept({ ...shown, asking: undefined }));
      if (shown?.name === "review") setShown({ ...shown });
    },
    known: (_, now) => {
      if (shown?.name === "blueprint" && shown.front && !now.has(askKey(shown.front.proposal.id)) && own.kept(askKey(shown.front.proposal.id)) !== undefined) setShown(withKept({ ...shown, asking: undefined }));
      if (shown?.name === "review") setShown({ ...shown });
    },
  });
}

/** `s` with the reply kept for its change in front, when it still takes one: what was typed before the tab slept. */
export function withKept(s: Shown): Shown {
  if (s.name !== "blueprint" || !s.front || s.asking) return s;
  const p = s.front.proposal;
  const asking = own.kept<Asking>(askKey(p.id));
  const open = p.status === "pending" || (p.edit && p.status === "applied" && asking?.kind === "comment");
  return asking && open ? { ...s, asking } : s;
}

/** The blueprint on screen, changed by `patch` (the review bar's field, a constraint, an action, its failure). */
export function patch(p: Partial<BlueprintShown>) {
  if (shown?.name !== "blueprint") return;
  // What's typed to send back or reject with is kept until it's sent or cancelled: Alto may put the tab to sleep.
  if ("asking" in p && shown.front) own.keep(askKey(shown.front.proposal.id), p.asking?.text.trim() ? p.asking : undefined);
  setShown({ ...shown, ...p });
}

export function patchHistory(p: Partial<HistoryShown>) {
  if (shown?.name === "history") setShown({ ...shown, ...p });
}

/**
 * What changed in the file while it is on screen, read in without moving what you're reading: rows that came in above
 * keep the one you're on in place (keepPlace). Nothing is read in while you write, an action is on its way or a route is
 * being opened: the change waits (behind), and is read in with the first screen that can take it. One read at a time: a
 * change heard during one reads once more after it, so an older answer never has the last word.
 */
let behind = false;
let reading = false;
const holding = (s: Shown) => s.name === "problem" || (s.name === "blueprint" && !!(s.busy || s.asking || s.rule)) || (s.name === "history" && !!(s.busy || s.removing));
export function refresh() {
  behind = true;
  void catchUp();
}
async function catchUp() {
  if (reading) return;
  reading = true;
  try {
    while (behind && !opening && shown && !holding(shown)) {
      behind = false;
      await readIn(shown);
    }
  } finally {
    reading = false;
  }
}
async function readIn(s: Shown) {
  const n = visit;
  let next: Shown;
  try {
    next = await liveRead(s, routeOf(location));
  } catch {
    // Quiet: the next change reads again.
    return;
  }
  // A route opened since was read after this.
  if (n !== visit) return;
  // The screen changed meanwhile (a field opened, an action): it's read again onto that one, once it can be.
  if (shown !== s) behind = true;
  else keepPlace(() => setShown(next));
}
