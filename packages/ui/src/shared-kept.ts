import { useEffect, useRef, useState } from "react";

/** A document kept in this browser under one localStorage key, as every window that has it open shares it. */
export interface Kept<S> {
  state(): S;
  /** Takes what other windows wrote since; whether anything changed. */
  sync(): boolean;
  /** Changes it: `make` is laid over what is kept now, never over what this window last saw. Whether the browser kept it. */
  change(make: (state: S) => S): boolean;
  /**
   * Lays this window's changes again over what is kept, which another window may have written without them. One still
   * there `older` ms after it was written last is kept for sure: every other window has it by then, and writes over it
   * no more. Whether any is left, to settle later.
   */
  settle(older?: number): boolean;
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
 */
export function keptDocument<S>(key: string, read: (text: string, was: S | undefined) => S | undefined, first: () => S, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): Kept<S> {
  const get = () => {
    try {
      return storage.getItem(key);
    } catch {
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
  /** Reads what is kept, with this window's changes over it; undefined for none, or a text that isn't one. */
  const look = (): string | undefined => {
    text = get();
    const theirs = text === null ? undefined : read(text, state);
    if (theirs === undefined) return undefined;
    seen = true;
    // One written late (a page the browser slowed down) is still written again once.
    const old = performance.now() - GIVES_WAY_MS;
    mine = mine.filter(({ first, again }) => !again || first === undefined || first > old);
    state = mine.reduce<S>((s, { make }) => make(s), theirs);
    if (lacking()) taken = true;
    return text!;
  };
  const write = (): boolean => {
    const made = JSON.stringify(state);
    try {
      storage.setItem(key, made);
    } catch {
      for (const change of mine) change.first = undefined;
      return false;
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
    return true;
  };
  return {
    state: () => state,
    // Gone (moved into a file, say): what is here stays.
    sync: () => get() !== text && look() !== undefined,
    change(make) {
      if (get() !== text) look();
      state = make(state);
      mine.push({ make, at: performance.now() });
      return write();
    },
    settle(older = 0) {
      if (!mine.length) return false;
      const settled = performance.now() - older;
      if (look() === undefined && seen) {
        // Gone since: moved elsewhere with what it held, so it isn't put back.
        mine = [];
        return false;
      }
      // No room: they stay here till the next change.
      if (lacking() && !write()) return false;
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

/** keptDocument in a page: what another window writes shows here as it is written. */
export function useKept<S>(key: string, read: (text: string, was: S | undefined) => S | undefined, first: () => S): [S, (make: (state: S) => S) => boolean] {
  const doc = useRef<Kept<S>>(undefined);
  doc.current ??= keptDocument(key, read, first);
  const [state, setState] = useState(doc.current.state);
  const [change] = useState(() => {
    let waiting = false;
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      waiting = false;
      const left = doc.current!.settle(SETTLE_MS);
      setState(() => doc.current!.state());
      if (left) soon();
    };
    // One window at a time, where the browser has locks.
    const soon = () => {
      if (waiting) return;
      waiting = true;
      void (navigator.locks ? navigator.locks.request(`kept:${key}`, settle).catch(settle) : settle());
    };
    return (make: (state: S) => S) => {
      const kept = doc.current!.change(make);
      setState(() => doc.current!.state());
      soon();
      return kept;
    };
  });
  useEffect(() => {
    const look = () => doc.current!.sync() && setState(() => doc.current!.state());
    const heard = (e: StorageEvent) => (e.key === key || e.key === null) && look();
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
  return [state, change];
}
