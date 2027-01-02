import { z } from "zod";
import { MAX_SHORTCUTS, readShortcuts, shortcut, type Library, type Shortcut, type Step } from "./model.ts";

const fields = shortcut.omit({ id: true }).partial();
const edit = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("add"), shortcut }),
  z.strictObject({ kind: z.literal("change"), id: shortcut.shape.id, before: fields, after: fields }),
  z.strictObject({ kind: z.literal("remove"), before: shortcut }),
  z.strictObject({ kind: z.literal("moveIn"), shortcuts: z.array(shortcut).max(MAX_SHORTCUTS) }),
]);
export type Edit = z.infer<typeof edit>;
export type Commands = { edit(change: Edit): { rev: number } };

// Zod may reorder object fields. Only the order of the steps and shortcuts matters.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)));
}

type Field = keyof Omit<Shortcut, "id">;

/** Send only the fields being changed and what the editor saw in them. */
export function change(s: Shortcut, values: Partial<Omit<Shortcut, "id">>): Edit {
  const keys = (Object.keys(values) as Field[]).filter((key) => !same(s[key], values[key]));
  const pick = (from: typeof values) => Object.fromEntries(keys.map((key) => [key, from[key]]).filter(([, value]) => value !== undefined));
  return { kind: "change", id: s.id, before: pick(s), after: pick(values) };
}

/** Which step of `was` each one of `now` is, by what they say. Undefined for a new one, and where it could be either of two alike. */
export function origins(was: Step[], now: Step[]): (number | undefined)[] {
  const more = now.length - was.length;
  const least = Math.min(was.length, now.length);
  let top = 0;
  while (top < least && same(was[top], now[top])) top++;
  let end = 0;
  while (end < least && same(was.at(-1 - end), now.at(-1 - end))) end++;
  // At most one changed where it stands, as by typing.
  if (!more && top + end >= least - 1) return now.map((step, i) => (step.kind === was[i]!.kind ? i : undefined));
  // Only added or only removed. Steps counted both from the top and from the end are alike: any of them may be the new or the removed one.
  if (top + end >= least) return now.map((_, i) => (i < least - end ? i : i >= now.length - least + top ? i - more : undefined));
  const only = (steps: Step[], step: Step) => {
    const at = steps.flatMap((other, i) => (same(other, step) ? i : []));
    return at.length === 1 ? at[0] : undefined;
  };
  // Two moves can swap identical rows even at an unchanged end. Require a change in what the list contains.
  const count = (steps: Step[], step: Step) => steps.filter((other) => same(other, step)).length;
  const changed = more !== 0 || was.some((step) => count(was, step) !== count(now, step));
  // Keep the order only if every copy lies in the same unchanged prefix or suffix.
  return now.map((step, i) => {
    const matches = (other: Step) => same(other, step);
    if (changed && i < top && !was.slice(top).some(matches) && !now.slice(top).some(matches)) return i;
    if (changed && i >= now.length - end && !was.slice(0, -end).some(matches) && !now.slice(0, -end).some(matches)) return i - more;
    return only(now, step) === undefined ? undefined : only(was, step);
  });
}

/** Write a single edited step over other changes only when we can still identify its row. */
function written(s: Shortcut, { before, after }: Extract<Edit, { kind: "change" }>): typeof after {
  const [was, typed] = [before.steps, after.steps];
  if (!was || !typed || same(s.steps, was)) return after;
  const i = typed.findIndex((step, i) => !same(step, was[i]));
  if (i < 0 || !same(typed.with(i, was[i]!), was)) return after;
  const places = (steps: Step[], step: Step) => steps.flatMap((other, at) => (same(other, step) ? at : []));
  // If the new words were already there, a retry can look just like a deletion. Require an exact match.
  if (places(was, typed[i]!).length) return after;
  const to = places(s.steps, typed[i]!);
  // Undo a possible retry before matching rows, then check that the words are in the matched row.
  if (to.length > 1) return after;
  const current = to.length ? s.steps.with(to[0]!, was[i]!) : s.steps;
  const alike = places(current, was[i]!);
  if (alike.length !== places(was, was[i]!).length) return after;
  // The only one that says this is the one, wherever it went.
  const at = alike.length === 1 ? alike[0]! : origins(was, current).indexOf(i);
  if (at < 0) return after;
  if (to.length) return to[0] === at ? { ...after, steps: s.steps } : after;
  return { ...after, steps: s.steps.with(at, typed[i]!) };
}

/** Apply just the changed fields so typing in a note doesn't broadcast the whole library. */
export function applyEdit(draft: Library, edit: Edit) {
  switch (edit.kind) {
    case "add":
      if (!draft.shortcuts.some((s) => s.id === edit.shortcut.id)) draft.shortcuts.push(edit.shortcut);
      break;
    case "change": {
      const item = draft.shortcuts.find((s) => s.id === edit.id);
      if (item) Object.assign(item, written(item, edit));
      break;
    }
    case "remove":
      draft.shortcuts = draft.shortcuts.filter((s) => s.id !== edit.before.id);
      break;
    case "moveIn":
      if (draft.rev === 0) draft.shortcuts = edit.shortcuts;
      break;
    default:
      edit satisfies never;
      break;
  }
}

/** Pages, agents and device files use the same conflict and size checks. */
export function edited(library: Library, raw: Edit): Library {
  const parsed = edit.safeParse(raw);
  if (!parsed.success) throw new Error("Invalid shortcut edit. Check the fields and their lengths.");
  const input = parsed.data;
  const { rev, shortcuts } = library;
  const conflict = new Error("This shortcut changed elsewhere. Check the latest version before editing it again.");

  switch (input.kind) {
    case "moveIn":
      if (rev !== 0) throw conflict;
      break;
    case "add": {
      const found = shortcuts.find((s) => s.id === input.shortcut.id);
      if (found) {
        if (same(found, input.shortcut)) return library;
        throw conflict;
      }
      if (shortcuts.length >= MAX_SHORTCUTS) throw new Error("This file holds 50 shortcuts. Remove one before adding another.");
      break;
    }
    case "remove": {
      const found = shortcuts.find((s) => s.id === input.before.id);
      if (!found) return library;
      if (!same(found, input.before)) throw conflict;
      break;
    }
    case "change": {
      const found = shortcuts.find((s) => s.id === input.id);
      if (!found) throw conflict;
      const after = written(found, input);
      const keys = Object.keys(after) as Field[];
      if (keys.every((key) => same(found[key], after[key]))) return library;
      // Steps that `written` laid over what is there are no conflict.
      if (keys.some((key) => after[key] === input.after[key] && !same(found[key], input.before[key]) && !same(found[key], after[key]))) throw conflict;
      break;
    }
    default:
      input satisfies never;
      break;
  }
  const next = { rev, shortcuts: shortcuts.map((s) => ({ ...s })) };
  applyEdit(next, input);
  return { rev: rev + 1, shortcuts: readShortcuts(next.shortcuts) };
}
