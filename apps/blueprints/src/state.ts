// The screen currently shown in Blueprints and the routes opened onto it, kept drafts of replies, notes and constraints (alto-ui/own-kept), and live
// refreshes when the file changes: rows that come in above keep the one you're reading in place (keepPlace), and nothing replaces the screen
// while you write or an action is on its way.
import { errorText } from "alto-ui/error-text";
import { ownKept, type Own } from "alto-ui/own-kept";
import { keepPlaces, type Places } from "alto-ui/places";
import { flushSync } from "react-dom";
import { isOwner, keepPlace, onNavigate } from "./page";
import { liveRead, load, routeOf, type Asking, type BlueprintShown, type HistoryShown, type Rule, type Shown } from "./routes";

/** The one screen there is: App draws it, and what changes it goes through setShown. */
let shown: Shown | undefined;
const drawn = new Set<() => void>();
export const currentShown = () => shown;
/** A return to the same address is a new visit. Replies belong to the visit that sent them. */
export function thisVisit() {
  const sent = opening ? undefined : visit;
  return () => (!opening && sent === visit ? shown : undefined);
}
/** The page a save began on, while it waits for it. A trip to History and back can leave this very page on screen. A new visit has its own. */
export const saving = (page: BlueprintShown["page"]) => () => (shown?.name === "blueprint" && shown.page === page && shown.busy ? shown : undefined);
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
/** Where each history entry was left (alto-ui/places). */
let places: Places;
/** The route coming is one you were on (Back, Forward, a reload): it goes where you left it, once it is drawn. */
let returning = true;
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
  const inSave = shown?.name === "blueprint" && !shown.front && shown.busy;
  let next: Shown;
  try {
    next = withKept(await load(route));
    if (route.name === "blueprint" && route.send && isOwner() && next.name === "blueprint" && next.front?.proposal.status === "applied" && !next.asking)
      next.asking = { kind: "comment", text: "" };
  } catch (e) {
    next = { name: "problem", text: errorText(e), ...(route.name !== "list" && { back: "/" }) };
  }
  if (n !== visit) return;
  opening = false;
  if (shown?.name === "blueprint" && !shown.front && route.name === "blueprint" && route.id === shown.page.id && route.focus === undefined) {
    // Back before History opened. The save reads the page itself and keeps the words if it fails.
    if (inSave || shown.busy) return arrive(shown);
    // Keep an unsent rule, including the text its author originally saw.
    if (shown.rule) {
      if (next.name === "problem") return arrive({ ...shown, failed: next.text });
      if (next.name === "blueprint") next = { ...next, rule: shown.rule };
    }
  }
  // A problem takes the page's place until "Try again" reads it.
  if (next.name === "problem") return setShown(next);
  arrive(next);
}
/** Shows what the address's route is now, where you left it when you come back to it. */
function arrive(next: Shown) {
  if (!returning) return setShown(next);
  returning = false;
  flushSync(() => setShown(next));
  places.goToPlace();
}
/** Shows the address's route from here on: now, and as it changes. */
export function openRoutes() {
  // The browser would go back before the route is read, so no further than the screen it leaves is long.
  places = keepPlaces({ key: `blueprints:places:${fileId}`, page: () => location.pathname + location.search });
  onNavigate(() => {
    returning = false;
    // The address is the new entry's from here on: its top isn't noted as the place of the one before.
    places.leavePlace();
    void show();
  });
  window.addEventListener("popstate", () => {
    returning = true;
    void show();
  });
  void show();
}

/** The file open here, and the person's own (alto-ui/own-kept), for what's kept of a reply, by proposal, of a constraint, by blueprint, and of a note on a hunch. */
let fileId = "";
let own!: Own;
const askKey = (proposal: number) => `blueprints:ask:${fileId}:${proposal}`;
export function clearAsk(proposal: number, sent: Asking | undefined) {
  const key = askKey(proposal);
  const draft = own.kept<Asking>(key);
  if (draft && draft.kind === sent?.kind && draft.text === sent.text) own.keep(key, undefined);
}

const ruleKey = (blueprint: string) => `blueprints:rule:${fileId}:${blueprint}`;
const keepRule = (blueprint: string, rule?: Rule) => own.keep(ruleKey(blueprint), rule?.text.trim() && rule.text !== rule.was ? rule : undefined, rule ? undefined : "now");
/** The constraint shown as it was kept: until it's typed in here, it may be another window's. */
let offered: Rule | undefined;
/** A constraint sent (`at`) and not known to be saved, or removed (`remove`): `failed` says why not, once that is known. */
type Unsaved = { key: string; rule: Rule; at: number; remove?: true; failed?: string };
/** How long one may be on its way from another window: after that the window may be gone, and nobody knows what became of it. */
const ON_WAY_MS = 60_000;
const unsavedKey = (blueprint: string) => `blueprints:unsaved:${fileId}:${blueprint}`;
/** Those whose save this page still waits for. */
const onWay = new Set<string>();
const changeUnsaved = (blueprint: string, to: (list: Unsaved[]) => Unsaved[]) =>
  own.change<Unsaved[]>(unsavedKey(blueprint), (was) => { const list = to(was ?? []); return list.length ? list : undefined; }, "now");
/** What it asked for is there: it was saved, whatever became of the answer. */
const landed = ({ constraints }: BlueprintShown["page"], { rule, remove }: Unsaved) => {
  const now = constraints.find((c) => c.id === rule.id);
  return remove ? !now : rule.id === undefined ? constraints.some((c) => c.text === rule.text.trim()) : now?.text === rule.text.trim();
};
/** A blueprint's constraints that weren't saved, or that no answer came about: those it has by now, or that are still on their way, left out. */
export const unsaved = (page: BlueprintShown["page"]) => (isOwner() && !page.removed ? (own.kept<Unsaved[]>(unsavedKey(page.id)) ?? []).filter((u) => !onWay.has(u.key) && (u.failed !== undefined || Date.now() - u.at > ON_WAY_MS) && !landed(page, u)) : []);
/** One of them dropped by you, or taken back into the field. */
export function dropUnsaved(blueprint: string, key: string) {
  changeUnsaved(blueprint, (list) => list.filter((u) => u.key !== key));
  if (shown) setShown({ ...shown });
}
/**
 * A constraint on its way isn't offered in the field again, so it can't be added twice: its words are kept beside it (unsaved) until
 * it is known what became of them. Answers the try's id (`key`), and what says so: `done`, saved or cancelled; `back`, not saved and in its field still;
 * `failed`, not saved and its field gone, so the blueprint says it.
 */
export function sendRule(blueprint: string, sent: Rule, remove?: boolean) {
  const text = sent.text.trim();
  const key = sent.tried?.text === text ? sent.tried.key : crypto.randomUUID();
  const again: Rule = { ...sent, tried: { key, text } };
  onWay.add(key);
  changeUnsaved(blueprint, (list) => [...list.filter((u) => u.key !== key), { key, rule: again, at: Date.now(), ...(remove && { remove }) }]);
  if (own.kept<Rule>(ruleKey(blueprint))?.text === sent.text) keepRule(blueprint);
  const done = () => {
    onWay.delete(key);
    changeUnsaved(blueprint, (list) => list.filter((u) => u.key !== key));
  };
  return {
    key,
    again,
    done,
    back() {
      if (!own.kept(ruleKey(blueprint))) keepRule(blueprint, again);
      done();
    },
    failed(why: string) {
      onWay.delete(key);
      changeUnsaved(blueprint, (list) => list.map((u) => (u.key === key ? { ...u, failed: why } : u)));
      if (shown?.name === "blueprint" && shown.page.id === blueprint) setShown({ ...shown });
    },
  };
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
      if (shown?.name === "blueprint") setShown(withKept({ ...shown, asking: undefined, rule: undefined }));
      if (shown?.name === "review") setShown({ ...shown });
    },
    known: (_, now) => {
      if (shown?.name === "blueprint") {
        const key = shown.front ? askKey(shown.front.proposal.id) : ruleKey(shown.page.id);
        setShown(!now.has(key) && own.kept(key) !== undefined ? withKept({ ...shown, asking: undefined, rule: undefined }) : { ...shown });
      }
      if (shown?.name === "review") setShown({ ...shown });
    },
  });
}

/** `s` with the reply kept for its change in front, when it still takes one, or the constraint kept for the blueprint: what was typed before the tab slept. */
export function withKept(s: Shown): Shown {
  if (s.name !== "blueprint") return s;
  const { page } = s;
  if (own.kept<Unsaved[]>(unsavedKey(page.id))?.some((u) => landed(page, u))) changeUnsaved(page.id, (list) => list.filter((u) => onWay.has(u.key) || !landed(page, u)));
  if (s.asking || s.rule) return s;
  if (!s.front) {
    offered = isOwner() && !s.page.removed ? own.kept<Rule>(ruleKey(s.page.id)) : undefined;
    return offered ? { ...s, rule: offered } : s;
  }
  if (s.front.look) return s;
  const p = s.front.proposal;
  const asking = own.kept<Asking>(askKey(p.id));
  const open = p.status === "pending" || (p.edit && p.status === "applied" && asking?.kind === "comment");
  return asking && open ? { ...s, asking } : s;
}

/** The blueprint on screen, changed by `patch` (the review bar's field, a constraint, an action, its failure). */
export function patch(p: Partial<BlueprintShown>) {
  if (shown?.name !== "blueprint") return;
  // What's typed to send back or reject with, or as a constraint, is kept until it's sent or cancelled: Alto may put the tab to sleep.
  if ("asking" in p && shown.front) own.keep(askKey(shown.front.proposal.id), p.asking?.text.trim() ? p.asking : undefined);
  if ("rule" in p) keepRule(shown.page.id, p.rule);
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
  // Added or cancelled in the window that wrote it: it isn't offered here any more.
  if (shown?.name === "blueprint" && shown.rule && shown.rule === offered && !shown.busy && !own.kept(ruleKey(shown.page.id))) return setShown({ ...shown, rule: undefined });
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
