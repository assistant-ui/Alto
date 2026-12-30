// Undo and Redo: what this person did since the page opened, each step with the way back. The file keeps what is there,
// not the steps, so a step goes back by a command like any other, and leaves alone what somebody else has changed since:
// part by part, so that what nobody touched still goes back.
import { useMemo, useRef, useState } from "react";

/** A part of what there is: `now` reads it and `to` sets it. */
export type Piece<T> = { now: () => T; to: (is: T) => Promise<unknown> };
/** A part and what it is to be, as the file keeps it: that is what the step is known by afterwards. */
export type Change = Piece<unknown> & { is: unknown };
export const change = <T>(part: Piece<T>, is: T): Change => ({ ...part, is }) as Change;

/**
 * What one step did, part by part. `n`: its place, later ones have a higher one. `undone`: it was taken back, and the latest
 * place there was then: it can be done again until the file takes a later step, and not while one is on its way.
 */
type Step = { n: number; parts: (Piece<unknown> & { before: unknown; after: unknown })[]; undone?: number };
const undoable = (steps: Step[]) => steps.findLast((one) => one.undone === undefined);
const redoable = (steps: Step[], taken: number) => steps.find(({ undone }) => undone !== undefined && undone >= taken && !steps.some(({ n }) => n > undone));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const MOST = 200;

/** `does` sends the parts that change: a step at once, and none where the file didn't take them. `did`: a step the file took already, by another way: what one part was and is. */
export type History = { does: (changes: Change[]) => Promise<void>; did: <T>(part: Piece<T>, before: T, after: T) => void; undo?: () => void; redo?: () => void; clear: () => void };

/** How a step's way back or forth went: the file took it, the file itself refused it, or it never got there. */
export type Went = "taken" | "refused" | "unsent";

/** `run` sends a command, says why where it couldn't, and answers how it went. `stays`: says that a part of a step was left as it is. */
export function useHistory(run: (work: () => Promise<unknown>) => Promise<Went>, stays: () => void): History {
  /** In the order they were made. What is on its way counts as done: the page shows it at once, and the file takes one after the other. */
  const list = useRef<Step[]>([]);
  /** The place of the last step made, and of the last the file took. */
  const places = useRef({ made: 0, taken: 0 }).current;
  const [, drawn] = useState(0);
  const told = useRef({ run, stays });
  told.current = { run, stays };
  const actions = useMemo(() => {
    const set = (steps: Step[]) => {
      list.current = steps;
      drawn((n) => n + 1);
    };
    const without = (step: Step) => list.current.filter((one) => one !== step);
    const go = (back: boolean) => {
      const step = back ? undoable(list.current) : redoable(list.current, places.taken);
      if (!step) return;
      const [was, will] = back ? (["after", "before"] as const) : (["before", "after"] as const);
      // A part that somebody else has changed since is theirs now, and no longer of this step.
      const left = step.parts.filter((part) => same(part.now(), part[was]));
      if (left.length < step.parts.length) told.current.stays();
      step.parts = left;
      if (!left.length) return set(without(step));
      const had = step.undone;
      step.undone = back ? places.made : undefined;
      drawn((n) => n + 1);
      // One that couldn't be sent is still there to try again; one the file refuses would be refused each time, and is
      // let go, so that the steps under it can be reached.
      void told.current
        .run(() => Promise.all(left.map((part) => part.to(part[will]))))
        .then((went) => {
          if (went === "refused") return set(without(step));
          if (went === "unsent") step.undone = had;
          drawn((n) => n + 1);
        });
    };
    const made = (parts: Step["parts"]) => {
      const step: Step = { n: ++places.made, parts };
      set([...list.current, step].slice(-MOST));
      return step;
    };
    return {
      does: async (changes: Change[]) => {
        const parts = changes.filter(({ now, is }) => !same(now(), is)).map(({ now, to, is }) => ({ now, to, before: now(), after: is }));
        if (!parts.length) return;
        const sent = Promise.all(parts.map((part) => part.to(part.after)));
        const step = made(parts);
        await sent.catch((e: unknown) => {
          set(without(step));
          throw e;
        });
        places.taken = Math.max(places.taken, step.n);
      },
      did: <T>(part: Piece<T>, before: T, after: T) => void (places.taken = made([{ ...(part as Piece<unknown>), before, after }]).n),
      clear: () => set([]),
      undo: () => go(true),
      redo: () => go(false),
    };
  }, [places]);
  return { ...actions, undo: undoable(list.current) ? actions.undo : undefined, redo: redoable(list.current, places.taken) ? actions.redo : undefined };
}
