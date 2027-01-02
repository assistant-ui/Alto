// The changes that aren't committed yet, as this device keeps them (store.ts drafts): each person's own, for a repository on
// the server. Whoever uses the browser after them never sees them, and signing out deletes none: there may be hours of work
// in them. The server has them too (there.ts), but this copy may be ahead of that one. Whose they are is what alto-ui/own-kept says (who): the host and the person there.
//
//   "<repository>"             a repository on this device, whose changes are the device's too; or one from before Dec 28,
//                              2026, when nobody noted whose they are
//   "<repository>\n<who>"      a person's
//   "<repository>\n?<page>"    a page's that didn't know who it is, or that nobody is signed in; its own again once it knows
//   any of them\r<page>        what a page still had to add to it as it went: the next to read it adds it
//   "<repository>\nnobody"     from a build of Dec 28, 2026: any number of people's who weren't signed in
//
// Those that no person's name is on are never shown: the person is asked whether they are theirs, once, and hears nothing of
// what is in them. One they said isn't theirs stays as it is, whatever else they claim.
import { inDrafts, PARTING, putParting, type Draft, type Sent } from "./store";
import { hexOf } from "../shared/hex";
import { beside, same } from "../shared/versions";

/** Each changed path with what it is now (null: deleted). */
export type Staged = Map<string, Uint8Array | null>;
export interface Kept {
  changes: Staged;
  bases: Map<string, string | null>;
  message: string;
}
export const nothing = (): Kept => ({ changes: new Map(), bases: new Map(), message: "" });
const keptOf = (d: Draft | undefined): Kept => ({ changes: new Map(d?.changes), bases: new Map(d?.bases), message: d?.message ?? "" });
const holds = (d: Kept) => d.changes.size > 0 || !!d.message;
const put = (all: Map<string, Draft>, id: string, { changes, bases, message }: Kept) =>
  // One that the server has more of stays, to say there what is gone.
  holds({ changes, bases, message }) || all.get(id)?.sent?.files.length || all.get(id)?.sent?.message.text || all.get(id)?.sent?.message.unsure ? all.set(id, { ...all.get(id), id, changes: [...changes], bases: [...bases].filter(([p]) => changes.has(p)), message }) : all.delete(id);

/** What a page changed since it last read `was`: only that is written, so two windows' changes come together. */
export function since(was: Kept, now: Kept) {
  return {
    put: [...now.changes].filter(([p, data]) => !was.changes.has(p) || !same(was.changes.get(p), data) || was.bases.get(p) !== now.bases.get(p)).map(([p, data]) => [p, data, now.bases.get(p), was.changes.get(p)] as const),
    /** With what was there: another window's later change to one stays. */
    drop: [...was.changes].filter(([p]) => !now.changes.has(p)),
    message: now.message !== was.message ? now.message : undefined,
    /** The message this page had before. */
    said: was.message,
  };
}
/** `committed`: what each path is on the head since a commit of this page's. Whatever is changed there again was changed on that. */
type Since = ReturnType<typeof since> & { committed?: ReadonlyMap<string, string | null> };
export const isNothing = (s: Since) => !s.put.length && !s.drop.length && s.message === undefined && !s.committed?.size;

/**
 * The commit message once `said` in it became `now`. Another window's or device's words that weren't seen there yet stay, above it
 * or below as they are: words that were typed on aren't in it twice.
 */
export function retyped(message: string, said: string, now: string): string {
  const below = !!said && message.startsWith(`${said}\n`);
  const above = !!said && !below && message.endsWith(`\n${said}`);
  const other = below ? message.slice(said.length + 1) : above ? message.slice(0, -said.length - 1) : message;
  if (other === said || now.includes(other)) return now;
  // As a line of its own alone: a first letter is in most words, and what is typed next would go in there.
  if (!now || `\n${other}\n`.includes(`\n${now}\n`)) return other;
  return above ? `${other}\n${now}` : `${now}\n${other}`;
}

/** The draft at `at`, with what pages that closed still had to add to it (`notes`) laid over it: the later words. */
function whole(all: Map<string, Draft>, at: string, notes = [...all.keys()].filter((id) => id.startsWith(at + PARTING))): Kept {
  const now = keptOf(all.get(at));
  for (const id of notes) {
    const d = all.get(id)!;
    for (const [p, data] of d.changes) now.changes.set(p, data);
    for (const [p, base] of d.bases ?? []) now.bases.set(p, base);
    if (d.message) now.message = d.said === undefined ? d.message : retyped(now.message, d.said, d.message);
    all.delete(id);
  }
  return now;
}

/** Writes `change` over what is at `at`, and reads what is there then. */
export const write = (repo: string, at: string, change: Since): Promise<Kept> =>
  inDrafts(repo, (all) => {
    const had = all.size;
    const now = whole(all, at);
    if (isNothing(change) && all.size === had) return now;
    for (const [p, data] of change.drop) if (same(now.changes.get(p), data)) now.changes.delete(p);
    for (const [p, data, base, before] of change.put) {
      // Another window's, or another device's (there.ts), that this page hasn't seen yet: it stays beside this one.
      const other = now.changes.get(p);
      if (same(data, before)) {
        // Only what it was changed on is new: whatever text is there by now stays.
        if (now.changes.has(p) && base !== undefined) now.bases.set(p, base);
        continue;
      }
      if (other && !same(other, data) && !same(other, before)) {
        const to = beside(p, "other device", now.changes);
        now.changes.set(to, other);
        now.bases.set(to, null);
      }
      now.changes.set(p, data);
      if (base === undefined) now.bases.delete(p);
      else now.bases.set(p, base);
    }
    for (const [p, base] of change.committed ?? []) if (now.changes.has(p)) now.bases.set(p, base);
    if (change.message !== undefined) now.message = retyped(now.message, change.said, change.message);
    put(all, at, now);
    return now;
  }, at);

/** What is at `at` now, and what of it the server had. */
export const read = (repo: string, at: string): Promise<Kept & { sent?: Sent }> =>
  inDrafts(repo, (all) => {
    const had = all.size;
    const now = whole(all, at);
    if (all.size !== had) put(all, at, now);
    return { ...now, sent: all.get(at)?.sent };
  }, at);
/** Puts what `change` makes of what is at `at`, with what it says anew of what the server has. */
export const settle = (repo: string, at: string, change: (now: Kept, sent: Sent) => { now: Kept; sent: Partial<Sent> }): Promise<void> =>
  inDrafts(repo, (all) => {
    const before = all.get(at)?.sent ?? { files: [], message: { text: "", v: 0 }, last: 0 };
    const { now, sent } = change(whole(all, at), before);
    all.set(at, { ...(all.get(at) ?? { id: at, changes: [], message: "" }), sent: { ...before, ...sent } });
    put(all, at, now);
  }, at);

/** Keeps what of `change` adds something, as page `page` goes. */
export function part(at: string, page: string, change: Since) {
  if (!change.put.length && !change.message) return;
  putParting({ id: at + PARTING + page, changes: change.put.map(([p, data]) => [p, data]), bases: change.put.flatMap(([p, , base]) => (base === undefined ? [] : [[p, base] as [string, string | null]])), message: change.message ?? "", ...(change.message ? { said: change.said } : {}) });
}

/** `along` is kept under another name by now: it leaves `at`, and whatever else is there stays. */
export const movedOut = (repo: string, at: string, along: Kept): Promise<void> =>
  inDrafts(repo, (all) => {
    const left = keptOf(all.get(at));
    for (const [p, data] of along.changes) if (left.changes.has(p) && same(left.changes.get(p), data)) left.changes.delete(p);
    if (left.message === along.message) left.message = "";
    put(all, at, left);
  }, at);

/** Under which a page keeps them that doesn't know yet who it is. It holds a lock of that name while it is open. */
export const DOUBT = "?";
export const pageLock = (page: string) => `codestorage:page:${page}`;
/** The pageLock of each page that is open. */
export const openPages = async (): Promise<ReadonlySet<string | undefined>> => new Set(((await navigator.locks?.query())?.held ?? []).map((l) => l.name));
/** Those of the repository that no person's name is on, but the ones of pages that are open: they may know soon. */
async function free(repo: string): Promise<(id: string) => boolean> {
  const open = await openPages();
  return (part) => {
    const [id] = part.split(PARTING) as [string];
    return id === repo || id === `${repo}\nnobody` || (id.startsWith(`${repo}\n${DOUBT}`) && !open.has(pageLock(id.slice(repo.length + 2))));
  };
}
/**
 * What `who` may be asked about and given, of the drafts that `among` picks: each by its id, with the notes that go over it.
 * Nothing they said isn't theirs is among them. A closed page's note goes only over a draft that they may have too, and of
 * the same page or this device; else it is one of its own, and what is under it stays as it is. Under "nobody" pages of
 * different people wrote.
 */
function mayTake(repo: string, all: ReadonlyMap<string, Draft>, who: string, among: (id: string) => boolean): Map<string, string[]> {
  const may = (id: string) => among(id) && all.has(id) && !all.get(id)!.not?.includes(who);
  const found = new Map<string, string[]>();
  // The drafts come before their notes: "a" < "a\r…".
  for (const id of [...all.keys()].filter(may).sort()) {
    const [of] = id.split(PARTING) as [string];
    if (id !== of && of !== `${repo}\nnobody` && found.has(of)) found.get(of)!.push(id);
    else found.set(id, []);
  }
  return found;
}
/** The ids of those to ask `who` about, now. Their answer is about these alone: one that comes later has a question of its own. */
export async function unclaimed(repo: string, who: string): Promise<string[]> {
  const isFree = await free(repo);
  return inDrafts(repo, (all) => [...mayTake(repo, all, who, isFree)].flat(2).filter((id) => holds(keptOf(all.get(id)))));
}
/** `who` said that these aren't theirs, or (`not` false) takes that answer back: of these, and of none they refused before. */
export const notTheirs = (repo: string, who: string, ids: readonly string[], not: boolean): Promise<void> =>
  inDrafts(repo, (all) => {
    for (const id of ids) {
      const d = all.get(id);
      if (d) all.set(id, { ...d, not: [...(d.not ?? []).filter((w) => w !== who), ...(not ? [who] : [])] });
    }
  });
/**
 * These are `who`'s from now on, beside what they have by now (none: those of the repository as this device had it, which just
 * moved to the server). A file changed in both keeps theirs under its name, and the other beside it.
 */
export async function claim(repo: string, who: string, ids?: readonly string[]): Promise<void> {
  await inDrafts(repo, (all) => {
    const to = `${repo}\n${who}`;
    const now = whole(all, to);
    for (const [id, notes] of mayTake(repo, all, who, (id) => (ids ? ids.includes(id) : id.split(PARTING)[0] === repo))) {
      const more = whole(all, id, notes);
      for (const [p, data] of more.changes) {
        if (now.changes.has(p) && same(now.changes.get(p), data)) continue;
        // One deleted there and changed here is changed.
        if (now.changes.has(p) && data === null) continue;
        const at = now.changes.has(p) ? beside(p, "earlier", now.changes) : p;
        now.changes.set(at, data);
        if (at !== p) now.bases.set(at, null);
        else if (more.bases.has(p)) now.bases.set(p, more.bases.get(p)!);
      }
      if (more.message && !now.message.includes(more.message)) now.message = [now.message, more.message].filter(Boolean).join("\n");
      all.delete(id);
    }
    put(all, to, now);
  });
}
/** What git calls a file with these bytes: a commit's blob, known here without asking. */
export async function blobId(data: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${data.byteLength}\0`);
  const all = new Uint8Array(head.length + data.byteLength);
  all.set(head);
  all.set(data, head.length);
  return hexOf(new Uint8Array(await crypto.subtle.digest("SHA-1", all)));
}
