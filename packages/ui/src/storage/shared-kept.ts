import { alto } from "@alto-os/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Toast } from "../kit/toasts";

/**
 * Why this browser didn't keep a change: it has no room, or the document isn't kept here any more (it moved into an account
 * or a link, or was deleted). One that is gone stays gone: put back, it would be offered to the account again, with what was
 * deleted there. The change is in this page alone then, which says so (goneNote).
 */
export type Unkept = "full" | "gone";

/** A document kept in this browser under one localStorage key, as every window that has it open shares it. */
export interface Kept<S> {
  state(): S;
  /** Takes what other windows wrote since; whether anything changed. */
  sync(): boolean;
  /**
   * Changes it: `make` is laid over what is kept now, never over what this window last saw. Why the browser didn't keep it, if
   * so. It is laid again over what another window writes since: words it leaves out then are gone, whatever was answered before.
   */
  change(make: (state: S) => S): Unkept | undefined;
  /**
   * Lays this window's changes again over what is kept, which another window may have written without them. One still
   * there `older` ms after it was written last is kept for sure: every other window has it by then, and writes over it
   * no more. Whether any is left, to settle later.
   */
  settle(older?: number): boolean;
  /** Why this browser hasn't kept this window's last change; undefined when it has. */
  unkept(): Unkept | undefined;
}

/** How long a change is written again when other windows' writes take it out. Past that, two windows set the same thing. */
const GIVES_WAY_MS = 1000;

/**
 * `read` makes a state of the kept text, given the state here (so what is unchanged can stay the same objects); undefined
 * for a text that isn't one. `first`: the document while nothing is kept.
 *
 * Every window writes the whole text, so each reads it again right before it writes: a write from what a window last
 * saw would take out what another added since. Two that write at the same moment, faster than the browser tells one of
 * the other, both look again once it has (settle), so `make` may be laid twice and must come to the same. Two that set
 * the same thing would take turns forever, so a change gives way to what is kept GIVES_WAY_MS after it was first
 * written. What this browser had no room for stays in this window, laid over each newer text, and is written with the
 * next change that fits.
 *
 * In locked mode the caller serializes writes and handles storage errors. Its edits can reject conflicts, so they
 * are applied just once under the lock and never replayed.
 */
export function keptDocument<S>(key: string, read: (text: string, was: S | undefined) => S | undefined, first: () => S, storage: Pick<Storage, "getItem" | "setItem"> = localStorage, mode: "shared" | "locked" = "shared"): Kept<S> {
  const get = () => {
    try {
      return storage.getItem(key);
    } catch (e) {
      if (mode === "locked") throw e;
      return null;
    }
  };
  let text = get();
  let state = (text === null ? undefined : read(text, undefined)) ?? first();
  /** This window's changes that may not be kept: no room for them, or another window wrote at the same moment. */
  let mine: {
    make: (state: S) => S;
    /** When it was last written. */
    at: number;
    /** When it was first written; none while there is no room. */
    first?: number;
    /** Whether it was written again since. */
    again?: boolean;
  }[] = [];
  /** Whether a text was ever kept here: missing after that, it was taken elsewhere. */
  let seen = text !== null;
  /** Whether what is kept lacks something of this window's. */
  const lacking = () => text !== JSON.stringify(state);
  /** Another window's text took out something of this one's, which hasn't been written again since. */
  let taken = false;
  /** Once "gone", for good: another document kept under its name later is neither shown over what is here nor written over. */
  let unkept: Unkept | undefined;
  /** Reads what is kept, with this window's changes over it; undefined for none, or a text that isn't one. */
  const look = (): string | undefined => {
    const next = get();
    const theirs = next === null ? undefined : read(next, state);
    text = next;
    if (theirs === undefined) return undefined;
    seen = true;
    // One written late (a page the browser slowed down) is still written again once.
    const old = performance.now() - GIVES_WAY_MS;
    mine = mine.filter(({ first, again }) => !again || first === undefined || first > old);
    state = mine.reduce<S>((s, { make }) => make(s), theirs);
    if (lacking()) taken = true;
    return text!;
  };
  const write = (next: S): Unkept | undefined => {
    if (seen && get() === null) {
      mine = [];
      return (unkept = "gone");
    }
    const made = JSON.stringify(next);
    try {
      storage.setItem(key, made);
    } catch (e) {
      if (mode === "locked") throw e;
      for (const change of mine) change.first = undefined;
      return (unkept = "full");
    }
    text = made;
    seen = true;
    const now = performance.now();
    for (const change of mine) {
      // Written again, with what was taken out: they start over.
      if (taken) {
        change.at = now;
        change.again = change.first !== undefined;
      }
      change.first ??= now;
    }
    taken = false;
    return (unkept = undefined);
  };
  return {
    unkept: () => unkept,
    state: () => state,
    // Gone (moved into a file, say): what is here stays.
    sync: () => unkept !== "gone" && get() !== text && look() !== undefined,
    change(make) {
      if (unkept === "gone") {
        state = make(state);
        return unkept;
      }
      if (get() !== text) look();
      const next = make(state);
      if (mode !== "locked") mine.push({ make, at: performance.now() });
      const why = write(next);
      state = next;
      return why;
    },
    settle(older = 0) {
      if (!mine.length) return false;
      const settled = performance.now() - older;
      // Still what this window wrote: nothing was taken out, so nothing is laid again.
      if (!lacking() && !taken && get() === text) {
        unkept = undefined;
        mine = mine.filter(({ at }) => at > settled);
        return mine.length > 0;
      }
      if (look() === undefined && seen) {
        // Gone since: moved elsewhere with what it held, so it isn't put back.
        mine = [];
        if (unkept) unkept = "gone";
        return false;
      }
      // Another window kept the same meanwhile: nothing of this one's is missing.
      if (!lacking()) unkept = undefined;
      // No room: they stay here till the next change.
      else if (write(state)) return false;
      mine = mine.filter(({ at }) => at > settled);
      return mine.length > 0;
    },
  };
}

/** `next`, with each item that is as it was in `was` the same object, so only what changed is drawn again. */
export function sameItems<T extends { id: string | number }>(next: T[], was: readonly T[] = []): T[] {
  const old = new Map(was.map((item) => [item.id, item]));
  return next.map((item) => {
    const had = old.get(item.id);
    return had && JSON.stringify(had) === JSON.stringify(item) ? had : item;
  });
}

/** How long a browser may take to tell a window what another wrote. */
const SETTLE_MS = 80;

/**
 * keptDocument in a page: what another window writes shows here as it is written. Third, why this browser didn't keep the
 * last change made here, if so: one it had no room for is tried again as soon as another window writes or removes anything.
 */
export function useKept<S>(key: string, read: (text: string, was: S | undefined) => S | undefined, first: () => S): [S, (make: (state: S) => S) => Unkept | undefined, Unkept | undefined] {
  const doc = useRef<Kept<S>>(undefined);
  doc.current ??= keptDocument(key, read, first);
  const [state, setState] = useState(doc.current.state);
  const [unkept, setUnkept] = useState<Unkept>();
  const [{ change, soon }] = useState(() => {
    let waiting = false;
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      waiting = false;
      const left = doc.current!.settle(SETTLE_MS);
      setState(() => doc.current!.state());
      setUnkept(doc.current!.unkept());
      if (left) soon();
    };
    // One window at a time, where the browser has locks.
    const soon = () => {
      if (waiting) return;
      waiting = true;
      void (navigator.locks ? navigator.locks.request(`kept:${key}`, settle).catch(settle) : settle());
    };
    const change = (make: (state: S) => S) => {
      const why = doc.current!.change(make);
      setState(() => doc.current!.state());
      setUnkept(why);
      soon();
      return why;
    };
    return { change, soon };
  });
  useEffect(() => {
    const look = () => doc.current!.sync() && setState(() => doc.current!.state());
    const heard = (e: StorageEvent) => {
      if (e.key === key || e.key === null) look();
      // There may be room now. Settled, not changed again: a document that is gone isn't put back.
      if (doc.current!.unkept()) soon();
    };
    const leave = () => void doc.current!.settle();
    addEventListener("storage", heard);
    addEventListener("pagehide", leave);
    // A page the browser had put to sleep heard nothing meanwhile.
    document.addEventListener("visibilitychange", look);
    look();
    return () => {
      removeEventListener("storage", heard);
      removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", look);
    };
  }, [key]);
  return [state, change, unkept];
}

/**
 * What a page says for as long as this browser hasn't kept its last changes for want of room (Unkept). Signing in leaves the
 * page and takes only what is kept into the account, so room comes first. `what`: "board".
 */
export const fullNote = (what: string) => ({
  text: "This browser has no room left: your last changes stay only while this page is open",
  detail: `Delete something to make room. Once this message is gone, you can sign in to keep the ${what} in your account.`,
});

/**
 * What a page says once a change was made to a document that is gone from this browser (Unkept). Loaded again, the page is
 * where the document is now: Alto and the app look for it anew. `what`: "board".
 */
export const goneNote = (what: string) => ({
  text: `This ${what} isn't in this browser any more: your last changes stay only while this page is open`,
  detail: `It has moved, most likely into your account. Copy what you changed, then reload to open the ${what} where it is now.`,
  action: { label: "Reload", run: () => location.reload() },
});

const FULL_ID = 1;
const GONE_ID = 2;

/**
 * The note of what this browser hasn't kept (`unkept`), for the page's Toasts, and what closes it. Closed, it is back with
 * the next change that isn't kept: the page calls `refused` at each, or what is made after that would go unsaid. The same change tried again is no new one. `what`: "board".
 */
export function useUnkeptNote(what: string, unkept: Unkept | undefined): { note?: Toast; close: (id: number) => void; refused: () => void } {
  useEffect(() => (unkept ? alto.onRestart(() => false) : undefined), [unkept]);
  const [closed, setClosed] = useState(false);
  const note = useMemo<Toast | undefined>(() => (unkept === "gone" ? { id: GONE_ID, problem: true, ...goneNote(what) } : unkept && { id: FULL_ID, problem: true, ...fullNote(what) }), [what, unkept]);
  const close = useCallback((id: number) => void ((id === FULL_ID || id === GONE_ID) && setClosed(true)), []);
  const refused = useCallback(() => setClosed(false), []);
  return { ...(!closed && note && { note }), close, refused };
}
