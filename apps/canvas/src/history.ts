// Board undo/redo history, operation dispatch, and local edit tracking (which items this page
// touched for text fitting, and which items moved locally so they snap instead of gliding).
import { carriedOut, errorText } from "alto-ui/error-text";
import { useRef, useState } from "react";
import { seenFields, settle, type Item } from "../shared/board";
import type { ById } from "../shared/geometry";
import type { Send } from "./board";
import { batches, changesNothing, inverse, leftAlone, observed, removals, unlessChanged, type Op } from "./ops";

/** One step of undo: what was done, and what takes it back. */
export type Step = { undo: Op; redo: Op };

/** What the file says of a change: the items it changed, and those where somebody else's words stand above the first ones from here. */
export type Changed = (ids: string[] | undefined, below: string[] | undefined) => void;

export function useBoardHistory({
  real,
  current = () => real,
  send,
  flash,
  clearGesture,
}: {
  real: ById;
  current?: () => ById;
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

  /**
   * An item is about to stand `h` tall to hold its words. Where the last step restyled them, the height goes back and forth
   * with it, or a note stays tall after Undo. Whether the step then depends on the height is `seenFields`' to say: one
   * that changed the width too doesn't, so somebody else's words, which make the item taller, don't hold its place and size back.
   */
  const fitted = (item: Item, h: number) => {
    const step = steps.current.at(-1);
    const mine = (patch: { id: string }) => patch.id === item.id;
    const patch = step?.redo.change?.find(mine) as Record<string, unknown> | undefined;
    const now: Record<string, unknown> = item;
    if (!patch || !["size", "font", "bold", "italic"].some((key) => key in patch && patch[key] === now[key])) return;
    const was = (step!.undo.change?.find(mine) as { h?: number } | undefined)?.h ?? item.h;
    const also = (op: Op, to: number, from: number): Op => {
      const change = op.change?.map((p) => (mine(p) ? { ...p, h: to } : p));
      const saw = seenFields({ ...op.seen?.[item.id], kind: item.kind, h: from }, change?.find(mine) ?? {});
      return { ...op, change, seen: { ...op.seen, [item.id]: saw } };
    };
    step!.redo = also(step!.redo, h, was);
    step!.undo = also(step!.undo, was, h);
  };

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

  /** The first words of a new text are one step with adding it: Undo would otherwise leave it empty, where nobody sees it. */
  const fold = (id: string, words: Step) => {
    const made = steps.current.find(({ redo }) => redo.add?.some((item) => item.id === id));
    const change = words.redo.change?.[0];
    if (!made || !change || !steps.current.includes(words)) return;
    made.redo = { ...made.redo, add: made.redo.add!.map((item) => (item.id === id ? ({ ...item, ...change } as Item) : item)) };
    made.undo = inverse(made.redo, new Map());
    steps.current = steps.current.filter((step) => step !== words);
    setTick((n) => n + 1);
  };

  const sendOp = async (op: Op, onChanged?: Changed) => {
    // One that can't be added keeps nothing else of the step away, and is said at the end.
    const refused: unknown[] = [];
    for (const { id } of op.add ?? []) adding.current.add(id);
    // A step's commands all go at once, in order: one held for an answer would land after an Undo or Redo pressed meanwhile.
    const added = batches(op.add ?? []).map((batch) => add(batch).catch((e: unknown) => refused.push(e)));
    // Detach lines after the remove, so an item the file kept stays joined.
    const removed = (op.remove?.length ? removals(op.remove, op.saw) : []).map((ids) => {
      const part = (all?: Record<string, string>) => all && Object.fromEntries(ids.flatMap((id) => (typeof all[id] === "string" ? [[id, all[id]]] : [])));
      return send.remove(ids, part(op.saw), part(op.marks)) as Promise<{ kept?: string[] } | undefined>;
    });
    const changed = op.change?.length ? (send.change(op.change, op.was, op.seen, !!removed.length) as Promise<{ ids?: string[]; below?: string[]; kept?: string[] } | undefined>) : undefined;
    const [made, answers] = await Promise.all([changed, Promise.all(removed)]);
    if (changed) onChanged?.(made?.ids, made?.below);
    const kept = leftAlone([...(made?.kept ?? []), ...answers.flatMap((answer) => answer?.kept ?? [])], op);
    if (kept.length) flash(kept.length > 1 ? "Someone has changed some of those since, so they stay." : "Someone has changed that since, so it stays.");
    await Promise.all(added);
    if (refused.length) throw refused[0];
  };

  /** Does `op`, as one step of undo unless `record` is off, back to the items as they are in `before`. `onChanged`: the items the file says it changed. `say`: gets the error it ended with, in place of the notice. Answers whether the board took it. */
  async function run(op: Op, record = true, before?: ById, onChanged?: Changed, say?: (e: unknown) => void): Promise<boolean> {
    if (!op.add?.length && !op.change?.length && !op.remove?.length) return true;
    const now = current();
    before ??= now;
    // Someone can delete part of the selection during a drag. Keep changes to items still on their way to the board.
    if (record && op.change) {
      const change = op.change.filter(
        ({ id }) =>
          now.has(id) || adding.current.has(id) || op.add?.some((item) => item.id === id),
      );
      op = { ...op, change };
    }
    if (op.remove?.length) op = settle(op, [...now.values()], now);
    // Let go where it was, or the same color picked again: nothing to send, and no step that would end Redo.
    if (record && changesNothing(op, now)) {
      clearGesture();
      return true;
    }
    // A text being erased can have unsaved words. Redo takes away what Undo brings back.
    const redo = observed(op, before);
    if (record) push({ undo: inverse(op, before), redo });
    return carryOut(op.remove && before !== now ? observed(op, now) : redo, onChanged, say);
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
    const now = current();
    const [op, left, locked] = back ? unlessChanged(step.undo, step.redo, now, adding.current) : unlessChanged(step.redo, step.undo, now, adding.current);
    if (op.add?.length || op.change?.length || op.remove?.length) {
      // Only what is done now is there to take back.
      (back ? undone : steps).current.push(Object.assign(step, back ? { undo: op, redo: left } : { undo: left, redo: op }));
      void carryOut(op);
      // The rest went back or forth: what didn't is said.
      if (locked) flash("What is locked stays as it is. Unlock it first.");
    } else flash(locked ? "That is locked, so it stays as it is. Unlock it first." : "Someone has changed or deleted that since, so it stays as it is.");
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
    fold,
    touch: (id: string) => void touched.current.add(id),
    wasTouched: (id: string) => touched.current.has(id),
    markMoved: (id: string) => void moved.current.set(id, performance.now()),
    isRecent: (id: string) => performance.now() - (moved.current.get(id) ?? -Infinity) < 1000,
    fitted,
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
