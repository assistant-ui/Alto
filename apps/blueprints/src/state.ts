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
/** Until Jan 2, 2027 one was kept alone, with no key. */
const listed = (kept: Rule[] | Rule | undefined): Rule[] => (Array.isArray(kept) ? kept : kept ? [{ ...kept, key: `old ${kept.text}`.slice(0, 64) }] : []);
const rules = (blueprint: string) => listed(own.kept(ruleKey(blueprint)));
const changeRules = (blueprint: string, to: (list: Rule[], there: Rule[]) => Rule[]) =>
  own.change<Rule[] | Rule>(ruleKey(blueprint), (was, there) => { const list = to(listed(was), listed(there)); return list.length ? list : undefined; }, "now");
/** The field's constraint kept as it is now, in place of the one it was. */
const keepRule = (blueprint: string, was: Rule | undefined, rule: Rule | undefined) =>
  changeRules(blueprint, (list) => [...list.filter((r) => r.key !== was?.key && r.key !== rule?.key), ...(rule && (rule.sent || (rule.text.trim() && rule.text !== rule.was)) ? [rule] : [])]);
/** Those being written, not sent: what a field may offer. */
const drafts = (blueprint: string) => rules(blueprint).filter((r) => !r.sent);
/** The constraint shown as it was kept: until it's typed in here, it may be another window's. */
let offered: Rule | undefined;
/** `rule` with what you typed. One that went out, or may be another window's, goes on as a new one. */
export const typed = (rule: Rule, text: string): Rule => ({ id: rule.id, was: rule.was, text, key: rule.sent || rule === offered ? crypto.randomUUID() : rule.key });

/** Those whose save this page waits for. */
const onWay = new Set<string>();
/** How long one may be on its way from another window: after that the window may be gone, and nobody knows what became of it. */
const ON_WAY_MS = 60_000;
export const sending = (rule: Rule) => void onWay.add(rule.key);
/**
 * What became of one that went out: saved, or why not (`failed`). One cancelled meanwhile stays away. Where another window
 * went on writing under its key, that is a draft of its own, and stays as it is. Answers the one that wasn't saved, for its field.
 */
export function sent(blueprint: string, rule: Rule, failed?: string): Rule | undefined {
  const { key } = rule;
  onWay.delete(key);
  const taken = rules(blueprint).some((r) => r.key === key && r.sent !== rule.sent);
  const now = failed === undefined ? undefined : { ...rule, failed, ...(taken && { key: crypto.randomUUID(), attempt: rule.attempt ?? key }) };
  changeRules(blueprint, (list) => list.flatMap((r) => (r.key !== key ? [r] : [...(r.sent === rule.sent ? [] : [r]), ...(now ? [now] : [])])));
  redraw();
  return now;
}
/** What it asked for is there: it was saved, whatever became of the answer. */
const landed = ({ constraints }: BlueprintShown["page"], r: Rule) => {
  const now = constraints.find((c) => c.id === r.id);
  return !!r.sent && (r.remove ? !now : r.id === undefined ? constraints.some((c) => c.text === r.text.trim()) : now?.text === r.text.trim());
};
/** A blueprint's constraints that weren't saved, or that no answer came about, but the one in the field. */
export const unsaved = ({ page, rule }: BlueprintShown) =>
  isOwner() && !page.removed ? rules(page.id).filter((r) => r.key !== rule?.key && !onWay.has(r.key) && (r.failed !== undefined || (r.sent && Date.now() - r.sent > ON_WAY_MS)) && !landed(page, r)) : [];
export function discard(blueprint: string, rule: Rule) {
  keepRule(blueprint, rule, undefined);
  redraw();
}
const redraw = () => shown && setShown({ ...shown });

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
        changeRules(shown.page.id, (list, there) => [...there.filter((r) => !list.some((l) => l.key === r.key)), ...list]);
        const key = shown.front && askKey(shown.front.proposal.id);
        setShown(withKept(key && !now.has(key) && own.kept(key) !== undefined ? { ...shown, asking: undefined } : { ...shown }));
      }
      if (shown?.name === "review") setShown({ ...shown });
    },
  });
}

/** `s` with the reply kept for its change in front, when it still takes one, or the constraint kept for the blueprint: what was typed before the tab slept. */
export function withKept(s: Shown): Shown {
  if (s.name !== "blueprint") return s;
  const { page } = s;
  if (rules(page.id).some((r) => landed(page, r))) changeRules(page.id, (list) => list.filter((r) => onWay.has(r.key) || !landed(page, r)));
  if (s.asking || s.rule) return s;
  if (!s.front) {
    offered = isOwner() && !s.page.removed ? drafts(page.id)[0] : undefined;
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
  if ("rule" in p) keepRule(shown.page.id, shown.rule, p.rule);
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
  if (shown?.name === "blueprint" && shown.rule && shown.rule === offered && !shown.busy && !drafts(shown.page.id).some((r) => r.key === offered!.key)) return setShown({ ...shown, rule: undefined });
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
