// What Blueprints' page reads for each of its routes (the page draws it): read whole when you open a route, and again
// as the file changes while it is on screen (liveRead).
import type { ReviewSummary } from "../backend/src/reviews-schema";
import type { Blueprint, Constraint, Look, Note, Proposal, VersionMeta } from "../backend/src/schema";
import { call } from "./page";

/** A blueprint's id in a path, as the backend's ID has it. */
const ID = "[a-z0-9][a-z0-9-]{0,39}";
import { loadReview, type ReviewData } from "./review-detail";
import { loadReviews, type ReviewsData } from "./review-list";

export type Listed = Omit<Blueprint, "text"> & { waiting: number; back: number; reads: number; summary: string };
type Removed = Pick<Blueprint, "id" | "title" | "kind" | "version" | "updated">;
export type Summary = Omit<Proposal, "text"> & { title: string; count?: number; authors?: string[]; removal?: true; rule?: string };
export const editLine = (count: number, authors: string[]) => `${count} ${count === 1 ? "edit" : "edits"} by ${authors.join(", ")}`;
export const reasonLine = (p: Summary) => (p.count && p.authors ? editLine(p.count, p.authors) : p.reason);
export type View = { look?: Look; proposal: Proposal; notes: Note[]; conflict: boolean; diff: string; seen: number; since?: string; landing?: { current: number; currentText: string } };
type Page = {
  blueprint: (Omit<Blueprint, "text" | "garden"> & { text?: undefined }) | null;
  id: string;
  version?: number;
  text?: string;
  previous?: string;
  removed?: true;
  constraints: Constraint[];
  open: View[];
  /** What waits for you in this blueprint (none from a backend before it said so). */
  waiting?: Summary[];
  waitingMore?: boolean;
  history: VersionMeta[];
  reviews?: number;
};

// Routing.

type Route =
  | { name: "list" }
  | { name: "blueprint"; id: string; focus?: number; single?: boolean; send?: boolean }
  | { name: "history"; id: string }
  | { name: "version"; id: string; version: number }
  | { name: "reviews" }
  | { name: "review"; id: number };
export function routeOf(loc: Location): Route {
  const p = loc.pathname;
  if (p === "/r") return { name: "reviews" };
  let m = /^\/r\/(\d{1,12})$/.exec(p);
  if (m) return { name: "review", id: Number(m[1]) };
  m = new RegExp(`^/b/(${ID})/history$`).exec(p);
  if (m) return { name: "history", id: m[1]! };
  m = new RegExp(`^/b/(${ID})/v/(\\d{1,9})$`).exec(p);
  if (m) return { name: "version", id: m[1]!, version: Number(m[2]) };
  m = new RegExp(`^/b/(${ID})$`).exec(p);
  if (m) {
    const params = new URLSearchParams(loc.search);
    const f = params.get("p");
    return { name: "blueprint", id: m[1]!, ...(f && /^\d+$/.test(f) && { focus: Number(f), single: params.has("single") || params.has("send"), send: params.has("send") }) };
  }
  return { name: "list" };
}

/** The review bar's open field: a comment, or a rejection's reason. */
export type Asking = { kind: "comment" | "reject"; text: string };
/**
 * A constraint you write, change (`id`, `was`) or take away (`remove`), from its first word until it is saved: an entry of its own
 * (`key`) in what is kept, so no other one and no other window writes over it. `sent`: when it went out; `failed`: why it wasn't saved.
 */
export type Rule = { key: string; attempt?: string; id?: number; text: string; was?: string; remove?: boolean; sent?: number; failed?: string };
/**
 * A blueprint, the change in front, what waits for you (everywhere, in order), and what's open on screen: the review
 * bar's field, a constraint you're writing, an action on its way (its button shows it, nothing spins), what that
 * action said went wrong. `whole`: the whole change in front, not only what's new since you last looked. What came in
 * while you read: `newer`, a version newer than the text on screen; `revised`, the change in front as it is now.
 */
export type BlueprintShown = { name: "blueprint"; page: Page; waiting: Summary[]; waitingMore?: boolean; front?: View; whole?: boolean; asking?: Asking; rule?: Rule; busy?: boolean; failed?: string; newer?: number; revised?: View };
export type HistoryShown = { name: "history"; id: string; page: Page; notTaken: Summary[]; removing?: boolean; busy?: boolean; failed?: string };
/** What a route shows, read whole before it replaces what's on screen. */
export type Shown =
  | { name: "list"; blueprints: Listed[]; waiting: Summary[]; waitingCount: number; waitingMore?: boolean; back: Summary[]; backMore?: boolean; removed: Removed[]; reviews: ReviewSummary[]; more?: boolean }
  | BlueprintShown
  | HistoryShown
  | { name: "version"; id: string; version: number; page: Page }
  | ({ name: "reviews" } & ReviewsData)
  | ({ name: "review" } & ReviewData)
  | { name: "problem"; text: string; back?: string };

/**
 * A blueprint's page as it is now, which is a read of it, or at version `at`, which isn't: the
 * gardener looks at a blueprint sooner the more it is read, so only opening one counts.
 */
export const pageOf = (id: string, at?: number) => call<Page>(`/blueprints/${id}${at === undefined ? "" : `?version=${at}`}`);

export async function blueprintShown(id: string, focus?: number, at?: number, single = false): Promise<BlueprintShown> {
  const [page, { waiting, waitingMore }] = await Promise.all([pageOf(id, at), call<{ waiting: Summary[]; waitingMore?: boolean }>("/blueprints")]);
  // The change asked for: an open one, or any other (an edit that waits, one from its history).
  let front = page.open.find((v) => v.proposal.id === focus);
  if (focus !== undefined && !front) {
    const v = await call<View>(`/proposals/${focus}${single ? "" : "?look"}`);
    if (v.proposal.blueprint === id) front = v;
  }
  return { name: "blueprint", page, waiting, waitingMore, ...(front && { front }) };
}

/** What `route` shows; `at`: a blueprint's, or its history's, at that version (liveRead). */
export async function load(route: Route, at?: number): Promise<Shown> {
  switch (route.name) {
    case "list": {
      const [list, { reviews, more }] = await Promise.all([call<{ blueprints: Listed[]; waiting: Summary[]; waitingCount: number; waitingMore?: boolean; back: Summary[]; backMore?: boolean; removed: Removed[] }>("/blueprints"), call<{ reviews: ReviewSummary[]; more?: boolean }>("/reviews")]);
      return { name: "list", ...list, reviews, more };
    }
    case "blueprint":
      return blueprintShown(route.id, route.focus, at, route.single);
    case "history": {
      // Each status by itself: of all, a list answers only the newest, and a spec's many edits would push these out.
      const closed = (status: string) => call<{ proposals: Summary[] }>(`/proposals?status=${status}&blueprint=${route.id}`);
      const [page, rejected, withdrawn] = await Promise.all([pageOf(route.id, at), closed("rejected"), closed("withdrawn")]);
      return { name: "history", id: route.id, page, notTaken: [...rejected.proposals, ...withdrawn.proposals].sort((a, b) => b.updated - a.updated) };
    }
    case "version":
      return { name: "version", id: route.id, version: route.version, page: await pageOf(route.id, route.version) };
    case "reviews":
      return { name: "reviews", ...(await loadReviews()) };
    case "review":
      return { name: "review", ...(await loadReview(route.id)) };
  }
}

/**
 * The route on screen read again for what changed in the file. A blueprint and its history are read at the version on
 * screen (or the first, for one that waits for its first version), so a page left open never counts as reading it. A
 * blueprint's text stays as you opened it, and the change in front stays as you read it: what's newer is one tap away.
 */
export async function liveRead(s: Shown, route: Route): Promise<Shown> {
  const at = s.name === "blueprint" || s.name === "history" ? (s.page.version ?? 1) : undefined;
  const next = await load(route, at);
  return next.name === "blueprint" && s.name === "blueprint" ? mergedIn(s, next) : next;
}

function mergedIn(old: BlueprintShown, fresh: BlueprintShown): BlueprintShown {
  if (old.front) {
    const f = fresh.front;
    // The proposal as it was, landing on the blueprint (or rule) as it was: a newer one under it is a change too.
    const same = f && f.proposal.revision === old.front.proposal.revision && f.proposal.status === old.front.proposal.status && f.landing?.current === old.front.landing?.current && f.landing?.currentText === old.front.landing?.currentText;
    // The same revision, said more about (a reply, a comment from elsewhere): its words show in place. Edits looked at
    // together are as read now while their diff is the same one, but for the notes that came in: Looks good covers those
    // once they were on screen (the review bar's Said), so its `through` stays.
    const was = old.front.look;
    const asRead = was && f?.look?.base === was.base && f.look.version === was.version;
    return { ...old, page: { ...old.page, open: fresh.page.open, waiting: fresh.page.waiting, waitingMore: fresh.page.waitingMore, constraints: fresh.page.constraints }, waiting: fresh.waiting, waitingMore: fresh.waitingMore, ...(same && { front: asRead ? { ...f, look: { ...f.look!, through: was.through } } : { ...old.front, notes: f.notes } }), revised: same ? undefined : f };
  }
  const newer = fresh.page.blueprint?.version;
  if (newer === old.page.version) return { ...fresh, whole: old.whole };
  return { ...old, page: { ...old.page, blueprint: old.page.blueprint && { ...old.page.blueprint, noLook: fresh.page.blueprint?.noLook }, open: fresh.page.open, waiting: fresh.page.waiting, waitingMore: fresh.page.waitingMore }, waiting: fresh.waiting, waitingMore: fresh.waitingMore, newer };
}
