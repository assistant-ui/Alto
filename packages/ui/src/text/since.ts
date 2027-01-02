// What a page still has for a file, held against what others did to the file since (alto-ui/begun's queue): a change goes in
// only where the file is as it was before it, or as the page's own changes left it. Where somebody else changed the same,
// theirs stays, and words written here are put beside it.
import type { Sent } from "../storage/begun";
import { layAgain } from "./lay";

/** One thing in a file, by its id: only what a person changes of it. */
export type Thing = { id: string } & Record<string, unknown>;
export interface Things<S> {
  /** Makes a command's change in a state. */
  apply: (draft: S, sent: Sent) => void;
  /** The things in a state, and a state of these alone. */
  things: (state: S) => Thing[];
  state: (things: Thing[]) => S;
  /** The ids of the things a command changes. None: it goes as it is. */
  touches: (sent: Sent) => string[];
  /** Fields compared and sent together, even when only one of them changed. */
  together?: (thing: Thing) => readonly string[] | undefined;
  /** Whether a step matches the file for this field (including any fields that move with it), or for a whole removal. */
  matches?: (step: Thing, theirs: Thing, field?: string) => boolean;
  /** The field with a thing's words. */
  words: string;
  /** The same thing again, near the first, under an id of its own. */
  beside: (thing: Thing) => Thing;
  /**
   * The commands that do this: things put up, fields changed (undefined: taken away), things removed. Those that name the words
   * they were made from name what is in `now`: a command can arrive long after this, and the file holds it against them.
   * `sent` gives the original commands when one depends on another.
   */
  make: (add: Thing[], change: Thing[], remove: string[], now: ReadonlyMap<string, Thing>, sent?: readonly Sent[]) => Sent[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * `sent` as it goes to a file that has `now`, and `lost`: something of it doesn't, as somebody else changed the same.
 * `before`: the things it changes, as they were before it (undefined: not there).
 */
export function since<S>(of: Things<S>, sent: readonly Sent[], before: ReadonlyMap<string, Thing | undefined>, now: ReadonlyMap<string, Thing>): { sent: Sent[]; lost: boolean } {
  /** Each thing as it was before, and after each command: the file may have taken the first few, and its answer was lost. */
  const steps = new Map([...before].map(([id, thing]) => [id, [thing]]));
  const board = of.state(structuredClone([...before.values()].filter((thing) => !!thing)));
  const asIs: Sent[] = [];
  for (const one of sent) {
    const ids = of.touches(one);
    if (!ids.length) {
      asIs.push(one);
      continue;
    }
    of.apply(board, structuredClone(one));
    const there = new Map(of.things(board).map((thing) => [thing.id, thing]));
    for (const id of ids) steps.get(id)?.push(structuredClone(there.get(id)));
  }
  const [add, change, remove]: [Thing[], Thing[], string[]] = [[], [], []];
  let lost = false;
  for (const [id, all] of steps) {
    const [first, mine, theirs] = [all[0], all.at(-1), now.get(id)];
    const wrote = !!mine && !!mine[of.words] && !same(mine[of.words], first?.[of.words]);
    if (!mine) {
      if (!theirs) continue;
      if (all.some((step) => step && (of.matches?.(step, theirs) ?? same(step, { ...step, ...theirs })))) remove.push(id);
      else lost = true;
    } else if (!theirs) {
      // Never there, or somebody removed it: what was written here isn't lost with it.
      if (!first) add.push(mine);
      else if (wrote) add.push(of.beside(mine));
      else lost ||= !same(first, mine);
    } else {
      const patch: Thing = { id };
      let beside = false;
      const together = of.together?.(mine);
      for (const field of new Set([...Object.keys(mine), ...Object.keys(first ?? {})])) {
        const keys = together?.includes(field) ? together : [field];
        if (field !== keys[0]) continue;
        const equal = (a: Thing | undefined, b: Thing) => keys.every((key) => same(a?.[key], b[key]));
        if (equal(mine, theirs) || all.every((step) => equal(step, mine))) continue;
        if (all.some((step) => step && (of.matches?.(step, theirs, field) ?? equal(step, theirs)))) {
          for (const key of keys) patch[key] = mine[key];
        } else if (field === of.words && wrote) beside = layAgain(String(first?.[field] ?? ""), String(mine[field]), String(theirs[field] ?? "")) !== theirs[field];
        // One put up here that the file has already: how it is there is somebody's who came after.
        else lost ||= !!first && !equal(first, mine);
      }
      if (beside) add.push(of.beside(mine));
      if (Object.keys(patch).length > 1) change.push(patch);
    }
  }
  return { sent: [...asIs, ...of.make(add, change, remove, now, sent)], lost };
}
