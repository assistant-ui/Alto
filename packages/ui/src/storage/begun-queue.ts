// What a draft's page leaves in browser storage before its file has it, and the queue through which a draft's page sends.
import { useState } from "react";
import { brokeOver, carriedOut, refusedAs } from "../text/error-text";
import { shownInside } from "../files/here";
import { since, type Thing, type Things } from "../text/since";
import { UNSENT, UNSENT_MS, unsentKey } from "./kept-names";
import { afterNote, signedOutAt } from "./signed-out";

/** One command of a page's to its file. */
export interface Sent {
  method: string;
  params: unknown[];
}
/** One that a page before this one left, and when it was done: a page that takes it over goes by that time, not by its own. */
export interface LeftSent extends Sent {
  at: number;
}
/** What a page left of a file as it went, and when. */
interface Left {
  at: number;
  /** When the first of `sent` was done: Alto's erase page goes by it as somebody signed out (signed-out.ts). */
  from?: number;
  sent: Sent[];
  /** The things they change, as they were before. Not there: null. */
  before?: [string, Thing | null][];
}
/**
 * Where a page keeps, as it goes, what its file doesn't have. The commands the file hasn't taken stay in this browser until
 * somebody opens the file again, however the page went (a request it makes as it goes may be dropped): each page's own, since
 * two may go. What would make all that was on a draft whose line was lost, as it may have been deleted, stays in the tab
 * alone, for the way to a sign-in and back.
 */
export const allKey = (file: string) => `left:${file}`;
/** What a page left, unless it is too old to count (UNSENT_MS). */
const leftIn = (storage: () => Storage, key: string): Left | undefined => {
  try {
    const kept = JSON.parse(storage().getItem(key) ?? "null") as Left | null;
    return kept && Array.isArray(kept.sent) && Date.now() - kept.at < UNSENT_MS ? kept : undefined;
  } catch {
    return undefined;
  }
};
/** False when it isn't kept: too much for the storage, or that is off. */
export const leaveIn = (storage: () => Storage, key: string, sent: readonly Sent[], before: ReadonlyMap<string, Thing | undefined> = new Map(), from?: number): boolean => {
  try {
    if (sent.length) storage().setItem(key, JSON.stringify({ at: Date.now(), from, sent: [...sent], before: [...before].map(([id, thing]) => [id, thing ?? null]) } satisfies Left));
    else storage().removeItem(key);
    return true;
  } catch {
    return false;
  }
};
// Reading either throws where storage is blocked.
export const device = () => localStorage;
export const tab = () => sessionStorage;
/** The keys of what the pages of `file` left in this browser. What pages of other files left too long ago goes. */
export const unsentKeys = (file: string): string[] => {
  try {
    const all = Object.keys(localStorage).filter((key) => key.startsWith(UNSENT));
    for (const key of all) if (!leftIn(device, key)) localStorage.removeItem(key);
    return all.filter((key) => key.startsWith(unsentKey(file)));
  } catch {
    return [];
  }
};
const unsentOf = (file: string): Left[] =>
  unsentKeys(file)
    .flatMap((key) => leftIn(device, key) ?? [])
    .sort((a, b) => a.at - b.at);
// Whichever file this page is of.
unsentKeys("");
/** What a page before this one had of `file` that the file doesn't, the first to go first. `anew`: the file isn't made (again), so all that was on it counts. */
export const leftOf = (file: string, anew = false): LeftSent[] => {
  // Nothing is done on a page only shown inside another, so it neither sends nor takes what another left.
  if (shownInside()) return [];
  const timed = ({ at, from = at, sent }: Left): LeftSent[] => sent.map((one) => ({ ...one, at: from }));
  // All that was on it, where a page left that, has what it hadn't sent in it.
  const all = anew ? leftIn(tab, allKey(file)) : undefined;
  return (all ? [all] : unsentOf(file)).flatMap(timed).filter((one) => one.at > signedOutAt(file));
};

/** The most parts of one command that go at once: a draft made without an account takes only so many changes a second. */
export const PARTS = 100;
/** A command it can't take yet goes again after this; one it has no room for, or takes from its new owner alone, after that. */
const AGAIN_MS = 1_500;
const READ_ONLY_MS = 60_000;
/** For the file's newest to be here, before what waits is held against it once more. */
const HOLD_MS = 300;
/** What a file refuses as somebody else was there first. */
const CHANGED = new Set(["not-found", "no-room", "changed"]);
/** Until this long the person isn't told: most waits are over sooner. */
export const TELL_MS = 10_000;

/** `apply`: as the page's optimistic fold does. It and the file take a command twice. */
interface QueueOf<S> extends Things<S> {
  /** A command in parts, each small enough to go at once (PARTS). */
  parts: (sent: Sent) => Sent[];
  /** A batch without the things that only this page may add. */
  without?: (sent: Sent, ids: ReadonlySet<string>) => Sent[];
  /** The same changes in fewer commands, where that can be. */
  fewer?: (sent: Sent[]) => Sent[];
  /** Whether the file left some of a command undone, by its answer: words there was no room for, a thing somebody else wrote in since. */
  undone?: (sent: Sent, answer: unknown) => boolean;
  /** For a command that makes room, `before` as it is to be once this one went before it; undefined for any other command. */
  past: (sent: Sent, before: Sent[]) => Sent[] | undefined;
}

/**
 * Changes the file hasn't answered yet stay on the page (useStatewire's `materialize`) and go to the file in order.
 * If the draft is read-only or full, or an answer was lost, the first change waits for a retry. A change that makes
 * room can go ahead of it.
 */
class Queue<S> {
  sent: Sent[];
  /** Counts the changes to it: useStatewire's `materializeKey`. */
  turn = 0;
  /** Since when the first one waits. */
  waits?: number;
  /** The draft has no room for the first one. */
  full = false;
  /** This browser has no room for what waits: it would go with the page. */
  unkept = false;
  /** The draft is another account's now, or was deleted by the person: nothing more of it is kept here. */
  over = false;
  /** Alto cleared what was kept of the draft as somebody signed out then: what was done up to it is kept no more, what was done since is. */
  private cleared = -Infinity;
  /** Somebody pressed Sign out then. Whether that clears this draft, Alto says later (cleared): till then what was done before and since stay apart. */
  private pressed = -Infinity;
  /** Since when this page has what it shows: with what it took over, since that was done. */
  began: number;
  /** When each was done; one made anew of others, as the oldest that changes the same things. One without a time is as old as can be. */
  private at = new WeakMap<Sent, number>();
  /** New things only this page may send. A retry can put them in the same command as the person's own. */
  private readonly pageOnly = new Set<string>();
  /** Tells this page's part of what is kept from another's. */
  readonly page = Math.random().toString(36).slice(2);
  /** The page is going, or out of sight, where a phone may end it without a word: keeps what the queue has, again after each change to it (words that were still being typed, or a command the file took). */
  leaves?: () => void;
  private busy = false;
  private paused?: ReturnType<typeof setTimeout>;
  private ready = false;
  /** The things that what waits changes: before it, and as the file has them now. */
  private before = new Map<string, Thing | undefined>();
  private now?: Map<string, Thing>;
  /** Others may have changed the file since the first one was made: it was kept by a page before, the line was gone, or it had to wait. */
  private gap = false;
  /** Commands made in such a second comparison, which get no third. */
  private held = new WeakSet<Sent>();
  private heldNext = false;
  private getState: () => S | undefined = () => undefined;
  private askRole: () => void = () => {};
  private invoke: (method: string, params: unknown[]) => Promise<unknown> = () => Promise.reject(new Error("The page isn't there yet."));
  constructor(
    readonly file: string,
    readonly of: QueueOf<S>,
    readonly changed: () => void,
    readonly refused: (e: unknown) => void,
  ) {
    this.began = afterNote(file);
    this.sent = [];
    for (const { before } of unsentOf(file)) for (const [id, thing] of before ?? []) if (!this.before.has(id)) this.before.set(id, thing ?? undefined);
    this.gap = this.before.size > 0;
  }
  readonly materialize = (draft: S) => {
    if (this.before.size) this.now = new Map(this.of.things(draft).flatMap((thing) => (this.before.has(thing.id) ? [[thing.id, JSON.parse(JSON.stringify(thing)) as Thing]] : [])));
    for (const sent of this.sent) this.of.apply(draft, sent);
  };
  private get key() {
    return `${unsentKey(this.file)}${this.page}`;
  }
  /** As the page was told, or as it is noted (signed-out.ts). */
  private get from() {
    return Math.max(this.cleared, signedOutAt(this.file));
  }
  /** Whether all of it may be kept, what the file itself showed too: nobody signed out since the page began. */
  get whole() {
    return !this.over && this.from <= this.began;
  }
  /** Both what waits and the whole board kept in the tab leave out unanswered drawings. */
  forNextPage(sent: Sent[]): Sent[] {
    if (!this.pageOnly.size) return sent;
    return sent.flatMap((one) => {
      if (!this.of.touches(one).some((id) => this.pageOnly.has(id))) return [one];
      const left = this.of.without?.(one, this.pageOnly) ?? [];
      for (const part of left) this.at.set(part, this.when(one));
      return left;
    });
  }
  /** Keeps what waits for the page after this one. */
  keep() {
    if (this.over) return;
    const sent = this.forNextPage(this.after(this.from));
    const ids = new Set(sent.flatMap((one) => this.of.touches(one)));
    this.unkept = !leaveIn(device, this.key, sent, new Map([...this.before].filter(([id]) => ids.has(id))), Math.max(0, Math.min(...sent.map((one) => this.when(one)))));
  }
  /** What was kept up to `before` was cleared, as somebody signed out then. */
  keepSince(before: number) {
    this.cleared = Math.max(this.cleared, before);
    this.leaves?.();
  }
  /** Somebody signs out now. */
  signingOut() {
    this.pressed = Date.now();
  }
  /** Those of `some` that were done after `at`. Not a change to a thing that one from before it waits for as well: it has that one's words in it. */
  private after(at: number, some: Sent[] = this.sent): Sent[] {
    const before = new Set<string>();
    return some.filter((one) => {
      const ids = this.of.touches(one);
      if (this.when(one) > at && !ids.some((id) => before.has(id))) return true;
      for (const id of ids) before.add(id);
      return false;
    });
  }
  private when(one: Sent): number {
    return this.at.get(one) ?? -Infinity;
  }
  /**
   * Makes what waits anew, the same changes: an app may put several things in one command. What was done before somebody
   * signed out and what was done since are made apart, and never change the same thing (after).
   */
  private anew(make: (sent: Sent[]) => Sent[]) {
    const since = this.after(Math.max(this.from, this.pressed));
    const old = this.sent.filter((one) => !since.includes(one));
    this.sent = [old, since].flatMap((some) => (some.length ? this.timed(some, make(some)) : []));
  }
  /** `sent`, made of `from`, with their times. */
  private timed(from: readonly Sent[], sent: Sent[]): Sent[] {
    const was = from.map((one) => ({ at: this.when(one), ids: this.of.touches(one) }));
    for (const one of sent) {
      if (this.at.has(one)) continue;
      const ids = this.of.touches(one);
      const same = was.filter((old) => old.ids.some((id) => ids.includes(id)));
      // One of a thing that none of them named (words laid beside another's): of any of them.
      this.at.set(one, Math.min(...(same.length ? same : was).map((old) => old.at)));
    }
    return sent;
  }
  drop() {
    leaveIn(device, this.key, []);
  }
  /** Tries now whether that will do, as nothing can be said once the page goes. While it is in sight the page has it itself. */
  private keeps() {
    if (this.leaves) return;
    this.keep();
    this.drop();
  }
  private tell() {
    this.turn++;
    this.leaves?.();
    this.changed();
  }
  /** `ready`: the person may write to it, and its line isn't stopped. */
  wire(invoke: Queue<S>["invoke"], ready: boolean, getState: () => S | undefined, askRole: () => void) {
    this.invoke = invoke;
    this.askRole = askRole;
    this.getState = getState;
    const again = ready && !this.ready;
    this.ready = ready;
    if (!again) return;
    this.gap ||= this.sent.length > 0;
    this.unpause();
    void this.next();
  }
  private unpause() {
    clearTimeout(this.paused);
    this.paused = undefined;
  }
  private pause(ms: number) {
    this.paused = setTimeout(() => {
      this.paused = undefined;
      void this.next();
    }, ms);
  }
  /** Answers with the file's answer when the command goes at once. With `keep` off, only this page sends the new items. */
  send(method: string, params: unknown[], keep = true): Promise<unknown> {
    if (!keep) for (const id of this.of.touches({ method, params })) this.pageOnly.add(id);
    return this.add({ method, params, at: Date.now() });
  }
  /** Takes over what a page before this one left. */
  takeOver(left: LeftSent): Promise<unknown> {
    this.began = Math.min(this.began, left.at);
    return this.add(left);
  }
  private add({ method, params, at }: LeftSent): Promise<unknown> {
    const parts = this.of.parts({ method, params });
    const first = !this.sent.length;
    const ids = parts.flatMap((part) => this.of.touches(part)).filter((id) => !this.before.has(id));
    if (ids.length) {
      const state = this.getState();
      const there = new Map(state ? this.of.things(state).map((thing) => [thing.id, thing]) : []);
      for (const id of ids) {
        const thing = there.get(id);
        this.before.set(id, thing);
        // Nothing here waits for it, so that is how the file has it.
        if (thing) this.now?.set(id, thing);
      }
    }
    for (const part of parts) this.at.set(part, at);
    this.sent.push(...parts);
    // Room may come of it, and what waits for room is tried again.
    if (this.full && this.of.past(parts[0]!, [])) this.unpause();
    this.tell();
    // Whoever sent it alone hears of a refusal; of one from the queue the page says so.
    return this.next(first && parts.length === 1) ?? Promise.resolve(undefined);
  }
  private next(direct = false): Promise<unknown> | undefined {
    if (this.busy || this.paused || !this.ready || !this.sent.length) return undefined;
    if (this.gap && this.now) {
      this.gap = false;
      let lost = false;
      this.anew((some) => {
        const ids = new Set(some.flatMap((one) => this.of.touches(one)));
        const made = since(this.of, some, new Map([...this.before].filter(([id]) => ids.has(id))), this.now!);
        lost ||= made.lost;
        return made.sent.flatMap((one) => this.of.parts(one));
      });
      if (this.heldNext) for (const one of this.sent) this.held.add(one);
      this.heldNext = false;
      this.before = new Map(this.sent.flatMap((one) => this.of.touches(one)).map((id) => [id, this.now!.get(id)]));
      // The file took it but its answer was lost, or it was undone while waiting.
      for (const id of this.pageOnly) {
        if (this.now.has(id) || !this.before.has(id)) this.pageOnly.delete(id);
      }
      this.tell();
      if (lost) this.refused(new Error("Somebody else changed the same things since, so some of your last changes aren't there."));
      if (!this.sent.length) return void (this.waits = undefined);
    }
    const { fewer } = this.of;
    if (this.sent.length > 1 && fewer) this.anew((some) => fewer(some));
    if (this.full) {
      const at = this.sent.findIndex((sent) => this.of.past(sent, []));
      if (at > 0) this.sent = this.timed(this.sent, [this.sent[at]!, ...this.of.past(this.sent[at]!, this.sent.slice(0, at))!, ...this.sent.slice(at + 1)]);
    }
    const sent = this.sent[0]!;
    this.busy = true;
    return this.invoke(sent.method, sent.params).then(
      (answer) => {
        if (!direct && this.of.undone?.(sent, answer) && this.holdAgain(sent)) return undefined;
        this.done();
        return answer;
      },
      (e: unknown) => {
        const why = refusedAs(e);
        this.busy = false;
        // Not now ("unavailable": the file can't write a command down yet), or its answer was lost: soon
        // again. No room, or read-only for the rest of the day: once there is some or the person may write again (wire), and now
        // and then, as this page may not have heard of it.
        this.full = brokeOver(e);
        // The line came back as a reader's, and carries no role: the file's answer does, to this page and to Alto.
        if (why === "forbidden") this.askRole();
        if (this.full || why === "forbidden") this.pause(READ_ONLY_MS);
        else if (why === "unavailable" || why === "guest-fast" || carriedOut(e) !== undefined) this.pause(AGAIN_MS);
        else if (!direct && CHANGED.has(why ?? "") && this.holdAgain(sent)) return undefined;
        else {
          this.done();
          if (direct) throw e;
          this.refused(e);
          return undefined;
        }
        this.waits ??= Date.now();
        this.gap = true;
        this.keeps();
        this.tell();
        setTimeout(this.changed, TELL_MS);
        return undefined;
      },
    );
  }
  /** Somebody else changed the same between the comparison and this command: held against the file once more, which keeps the words of both. */
  private holdAgain(sent: Sent): boolean {
    if (this.held.has(sent)) return false;
    this.busy = false;
    this.gap = true;
    this.pause(HOLD_MS);
    this.heldNext = true;
    return true;
  }
  /** The file has this one: what waits after it starts from there. */
  private went(one: Sent) {
    const ids = this.of.touches(one);
    for (const id of ids) this.pageOnly.delete(id);
    const waits = new Set(this.sent.flatMap((sent) => this.of.touches(sent)));
    const still = ids.filter((id) => waits.has(id));
    if (still.length) {
      const board = this.of.state(structuredClone(still.flatMap((id) => this.before.get(id) ?? [])));
      this.of.apply(board, structuredClone(one));
      const there = new Map(this.of.things(board).map((thing) => [thing.id, structuredClone(thing)]));
      for (const id of still) this.before.set(id, there.get(id));
    }
    for (const id of ids) if (!waits.has(id)) this.before.delete(id);
  }
  private done() {
    this.busy = false;
    this.full = false;
    const [went, ...rest] = this.sent;
    this.sent = rest;
    this.went(went!);
    if (!this.sent.length) this.waits = undefined;
    this.tell();
    this.next();
  }
}
/** A page that starts a file, opens a guest draft or takes over queued changes has a queue for useStatewire's `materialize`. */
export function useQueue<S>(file: string | undefined, of: QueueOf<S>): { queue?: Queue<S>; refused?: unknown } {
  const [, draw] = useState(0);
  const [refused, setRefused] = useState<unknown>();
  const [queue] = useState(() => (file && !shownInside() ? new Queue<S>(file, of, () => draw((n) => n + 1), setRefused) : undefined));
  return { queue, refused };
}
