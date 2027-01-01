// Board undo/redo history, operation dispatch, and local edit tracking (which items this page
// touched for text fitting, and which items moved locally so they snap instead of gliding).
import { Queued } from "alto-ui/begun";
import { carriedOut, errorText } from "alto-ui/error-text";
import { useRef, useState } from "react";
import { settle, type Item } from "../shared/board";
import type { ById } from "../shared/geometry";
import type { Send } from "./board";
import { batches, changesNothing, inverse, removals, sawIn, unlessChanged, type Op } from "./ops";

/** One step of undo: what was done, and what takes it back. */
export type Step = { undo: Op; redo: Op };

/** What the file answered, where it has. */
const said = <T,>(answer: T | Queued | void): T | undefined => (answer instanceof Queued ? undefined : (answer ?? undefined));

/** What the file says of a change: the items it changed, and those where somebody else's words stand above the first ones from here. */
export type Changed = (ids: string[] | undefined, below: string[] | undefined) => void;

export function useBoardHistory({
  real,
  send,
  flash,
  clearGesture,
}: {
  real: ById;
  send: Send;
  flash: (text: string) => void;
  clearGesture: () => void;
}) {
  // Undo and redo: each step is what was done and what takes it back, as commands.
  const steps = useRef<Step[]>([]);
  const undone = useRef<Step[]>([]);
  const [, setTick] = useState(0);
  /** The items this page changed last: their words are fitted here. */
  const touched = useRef(new Set<string>());
  /** When this page last changed each item itself: what it changed is there at once, where another's change glides. */
  const moved = useRef(new Map<string, number>());

  /** Items on their way to the board, or that it refused: nobody deleted those. */
  const adding = useRef(new Set<string>());
  const add = async (items: Item[]) => {
    for (const { id } of items) adding.current.add(id);
    await send.add(items);
    for (const { id } of items) adding.current.delete(id);
  };

  const push = (step: Step) => {
    steps.current.push(step);
    if (steps.current.length > 200) steps.current.shift();
    undone.current = [];
    setTick((n) => n + 1);
  };

  const sendOp = async (op: Op, onChanged?: Changed) => {
    // One that can't be added keeps nothing else of the step away, and is said at the end.
    const refused: unknown[] = [];
    for (const { id } of op.add ?? []) adding.current.add(id);
    // A step's commands all go at once, in order: one held for an answer would land after an Undo or Redo pressed meanwhile.
    const added: Promise<unknown>[] = [];
    for (const batch of batches(op.add ?? [])) {
      const one = add(batch).catch((e: unknown) => refused.push(e));
      // But a picture's add may be made again with its data (main.tsx withPictures), and the lines joined to it go after that.
      if (batch.some((item) => item.kind === "image")) await one;
      else added.push(one);
    }
    const changed = op.change?.length ? send.change(op.change, op.was).then(said) : undefined;
    const removed = (op.remove?.length ? removals(op.remove, op.saw) : []).map((ids) => {
      const saw = op.saw && Object.fromEntries(ids.flatMap((id) => (op.saw![id] === undefined ? [] : [[id, op.saw![id]!]])));
      return send.remove(ids, saw).then(said);
    });
    const [made, answers] = await Promise.all([changed, Promise.all(removed)]);
    if (changed) onChanged?.(made?.ids, made?.below);
    const kept = answers.flatMap((answer) => answer?.kept ?? []);
    if (kept.length) flash(kept.length > 1 ? "Someone has written in some of those since, so they stay." : "Someone has written in that since, so it stays.");
    await Promise.all(added);
    if (refused.length) throw refused[0];
  };

  /** Does `op`, as one step of undo unless `record` is off, back to the items as they are in `before`. `onChanged`: the items the file says it changed. `say`: gets the error it ended with, in place of the notice. Answers whether the board took it. */
  async function run(op: Op, record = true, before: ById = real, onChanged?: Changed, say?: (e: unknown) => void): Promise<boolean> {
    if (!op.add?.length && !op.change?.length && !op.remove?.length) return true;
    // Someone can delete part of the selection during a drag. Keep changes to items still on their way to the board.
    if (record && op.change) {
      const change = op.change.filter(
        ({ id }) =>
          real.has(id) || adding.current.has(id) || op.add?.some((item) => item.id === id),
      );
      op = { ...op, change };
    }
    if (op.remove?.length) op = settle(op, [...real.values()], real);
    // Let go where it was, or the same color picked again: nothing to send, and no step that would end Redo.
    if (record && changesNothing(op, real)) {
      clearGesture();
      return true;
    }
    const seen = (by: ById) => (op.remove?.length && !op.saw ? { ...op, saw: sawIn(op.remove.flatMap((id) => by.get(id) ?? [])) } : op);
    // Done again it takes away what its undo brought back: the items as they were in `before`.
    if (record) push({ undo: inverse(op, before), redo: seen(before) });
    // What a remove takes away is what its person sees now, unless it says what they saw.
    return carryOut(seen(real), onChanged, say);
  }

  /** What an undo does too, as it is: it doesn't settle, as what it takes away can come back, and a line somebody joined to it is then joined again. */
  async function carryOut(op: Op, onChanged?: Changed, say = (e: unknown) => flash(errorText(e))): Promise<boolean> {
    for (const { id } of [...(op.add ?? []), ...(op.change ?? [])]) {
      touched.current.add(id);
      moved.current.set(id, performance.now());
    }
    try {
      await sendOp(op, onChanged);
      return true;
    } catch (e) {
      // Refused: what the gesture left over the board goes, so nothing that isn't on it stays drawn.
      clearGesture();
      say(e);
      // One still on its way as the connection ended is sent once it is back: it isn't given again.
      return carriedOut(e) === "no";
    }
  }

  function undo(back: boolean, onStep?: (step: Step) => void): string[] | undefined {
    const step = (back ? steps : undone).current.pop();
    if (!step) return undefined;
    onStep?.(step);
    setTick((n) => n + 1);
    const [op, left] = back ? unlessChanged(step.undo, step.redo, real, adding.current) : unlessChanged(step.redo, step.undo, real, adding.current);
    if (op.add?.length || op.change?.length || op.remove?.length) {
      // Only what is done now is there to take back.
      (back ? undone : steps).current.push(Object.assign(step, back ? { undo: op, redo: left } : { undo: left, redo: op }));
      void carryOut(op);
    } else flash("Someone has changed or deleted that since, so it stays as it is.");
    // What it brought back or changed is picked, each once: a line that moved with what it is joined to is in the step twice.
    return [...new Set([...(op.add ?? []), ...(op.change ?? [])].map((i) => i.id))];
  }

  return {
    run,
    undo,
    canUndo: steps.current.length > 0,
    canRedo: undone.current.length > 0,
    push,
    add,
    touch: (id: string) => void touched.current.add(id),
    wasTouched: (id: string) => touched.current.has(id),
    markMoved: (id: string) => void moved.current.set(id, performance.now()),
    isRecent: (id: string) => performance.now() - (moved.current.get(id) ?? -Infinity) < 1000,
    hasStep: (step: Step) => steps.current.includes(step),
    lastStep: () => steps.current.at(-1),
    dropStep: (step: Step) => {
      steps.current = steps.current.filter((s) => s !== step);
    },
    /** Drops the steps, done and undone, that are about this item alone, one that came to nothing. */
    dropItem: (id: string) => {
      for (const stack of [steps, undone]) stack.current = stack.current.filter(({ redo }) => ![...[...(redo.add ?? []), ...(redo.change ?? [])].map((of) => of.id), ...(redo.remove ?? [])].every((of) => of === id));
    },
  };
}

export type BoardHistory = ReturnType<typeof useBoardHistory>;
