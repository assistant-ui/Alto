// Statewire sync for Images: optimistic updates while commands are in flight, and history pieces that read and set the
// file's state. Made at module scope, not in the page's component: a step is kept long after, and a closure made inside
// the component would retain everything on the page then, including the painted picture.
import { layComment } from "alto-ui/lay";
import { leftOf } from "alto-ui/as-seen";
import type { Statewire, useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { lookKept, markKept, MAX_TEXT, PLAIN, strokeKept, type Look, type Mark, type MarkEdit, type Note, type Stroke, type Thread } from "../shared/picture";
import { change, type Change, type History, type Piece } from "./history";

const put = <T extends { id: string }>(list: T[], things: T[]) => things.reduce((all, one) => (all.some(({ id }) => id === one.id) ? all.map((was) => (was.id === one.id ? one : was)) : [...all, one]), list);

/** What somebody does shows at once, before the file answers. */
export const optimistic = (me: () => string) => (draft: State, command: Statewire.Command<Commands>) => {
  const inThread = (id: string, change: (thread: Thread) => Thread) => void (draft.threads = draft.threads.map((one) => (one.id === id ? change(one) : one)));
  const note = (id: string, text: string): Note => ({ id, by: { user: me(), agent: false }, at: Date.now(), text, reactions: [] });
  /** It goes to a version that isn't shown any more. */
  const elsewhere = (of?: string) => !!of && of !== draft.picture?.id;
  switch (command.method) {
    case "look":
      if (elsewhere(command.params[1])) return;
      return void (draft.look = { ...draft.look, ...command.params[0] });
    case "paint":
      if (elsewhere(command.params[1])) return;
      return void (draft.strokes = put(draft.strokes, command.params[0]));
    case "unpaint":
      if (elsewhere(command.params[1])) return;
      return void (draft.strokes = draft.strokes.filter(({ id }) => !command.params[0].includes(id)));
    case "mark":
      if (elsewhere(command.params[1])) return;
      return void (draft.marks = put(draft.marks, command.params[0]));
    case "unmark":
      if (elsewhere(command.params[1])) return;
      return void (draft.marks = draft.marks.filter(({ id }) => !command.params[0].includes(id)));
    case "comment": {
      const [place, id, text, agent, of] = command.params;
      return void (!agent && !elsewhere(of) && !draft.threads.some((one) => one.id === id) && (draft.threads = [...draft.threads, { id, ...place, resolved: false, notes: [note(id, text)] }]));
    }
    case "reply": {
      const [thread, id, text] = command.params;
      return inThread(thread, (one) => (one.notes.some((was) => was.id === id) ? one : { ...one, notes: [...one.notes, note(id, text)] }));
    }
    case "edit": {
      const [thread, edit] = command.params;
      try {
        return inThread(thread, (one) => ({ ...one, notes: one.notes.map((was) => (was.id === edit.id ? { ...was, text: layComment(edit, was.text, MAX_TEXT), edited: true as const } : was)) }));
      } catch {
        // The file will say why the words don't fit.
        return;
      }
    }
    case "drop": {
      const [thread, id, saw] = command.params;
      const notes = draft.threads.find((one) => one.id === thread)?.notes ?? [];
      if (notes[0]?.id === id) return void (leftOf(notes, saw).length || (draft.threads = draft.threads.filter((one) => one.id !== thread)));
      return inThread(thread, (one) => ({ ...one, notes: one.notes.filter((was) => was.id !== id) }));
    }
    case "resolve":
      return inThread(command.params[0], (one) => ({ ...one, resolved: command.params[1] }));
    // Uploads, version switches, reactions, and agent previews wait for the file's answer.
    case "begin":
    case "finish":
    case "cancel":
    case "show":
    case "forget":
    case "react":
    case "drawn":
      return;
    default: {
      const _: never = command;
      return void _;
    }
  }
};

export type Live = Pick<ReturnType<typeof useStatewire<State | undefined, Commands>>, "getState" | "commands">;

/** Parts of the look that are set at once go to the file as one. */
let looks: { all: Partial<Look>; sent: Promise<unknown> } | undefined;
const sendLook = (commands: Live["commands"], is: Partial<Look>, of: string) => {
  looks ??= {
    all: {},
    sent: Promise.resolve().then(() => {
      const { all } = looks!;
      looks = undefined;
      return commands.look(all, of);
    }),
  };
  Object.assign(looks.all, is);
  return looks.sent;
};

/** These parts of the look, as one. `of`, here and below: the picture that is shown as the step is made. */
const lookOf = ({ getState, commands }: Live, parts: (keyof Look)[], of = getState()!.picture!.id): Piece<Partial<Look>> => ({
  now: () => Object.fromEntries(parts.map((part) => [part, getState()!.look[part]])) as Partial<Look>,
  to: (is) => sendLook(commands, is, of),
});
/** Where the picture is placed goes back as one, since its size is of its crop and turn. */
const PLACED: (keyof Look)[] = ["crop", "turn", "flip", "size"];
/** A look, or some of it, in the parts that go back by themselves. */
const looksOf = (live: Live, to: Partial<Look>): Change[] => {
  const keys = Object.keys(to) as (keyof Look)[];
  const parts = [keys.filter((key) => PLACED.includes(key)), ...keys.filter((key) => !PLACED.includes(key)).map((key) => [key])];
  return parts.filter((part) => part.length).map((part) => change(lookOf(live, part), Object.fromEntries(part.map((key) => [key, to[key]])) as Partial<Look>));
};
/** The ones of a list with these ids, in their order: one that isn't among those set goes. */
const someOf = <T extends { id: string }>(ids: string[], all: () => T[], put: (things: T[]) => Promise<unknown>, drop: (ids: string[]) => Promise<unknown>): Piece<T[]> => ({
  now: () => ids.flatMap((id) => all().filter((one) => one.id === id)),
  to: (is) => {
    const gone = ids.filter((id) => !is.some((one) => one.id === id));
    return Promise.all([is.length && put(is), gone.length && drop(gone)]);
  },
});
const strokesOf = ({ getState, commands }: Live, ids: string[], of = getState()!.picture!.id) => someOf(ids, () => getState()!.strokes, (strokes) => commands.paint(strokes, of), (gone) => commands.unpaint(gone, of));
const marksOf = ({ getState, commands }: Live, ids: string[], of = getState()!.picture!.id) => someOf(ids, () => getState()!.marks, (marks) => commands.mark(marks, of), (gone) => commands.unmark(gone, of));
/** Those of the ids that are there, as the list has them, so that they come back in its order. */
const there = (all: { id: string }[], ids?: string[]) => all.map(({ id }) => id).filter((id) => !ids || ids.includes(id));

/** Which picture is shown. `own`: the one this page chose. */
export const shownOf = ({ getState, commands }: Live, own: { current?: string }): Piece<string | undefined> => ({
  now: () => getState()?.picture?.id,
  to: (id) => ((own.current = id), commands.show(id!)),
  under: true,
});

/** History-tracked mutations on the file. Each is sent as the file keeps it (lookKept, strokeKept, markKept), which is what its step goes back from. */
export function editsOf(wire: Live, history: History) {
  const mark = (sent: Mark[]) => history.does([change(marksOf(wire, sent.map(({ id }) => id)), sent.map(markKept))]);
  return {
    changeLook: (to: Partial<Look>) => history.does(looksOf(wire, lookKept(to, wire.getState()!.picture!))),
    paint: (one: Stroke) => history.does([change(strokesOf(wire, [one.id]), [strokeKept(one)])]),
    unpaint: (ids: string[]) => history.does([change(strokesOf(wire, there(wire.getState()!.strokes, ids)), [])]),
    mark,
    /** Changes a mark as it is by now. `was` comes back with the change where somebody deleted it meanwhile, and is a new text once it is written. */
    changeMark: (was: Mark, to: MarkEdit) => mark([{ ...(wire.getState()!.marks.find(({ id }) => id === was.id) ?? was), ...to }]),
    unmark: (ids: string[]) => history.does([change(marksOf(wire, there(wire.getState()!.marks, ids)), [])]),
    toOriginal: () => {
      const { picture, strokes, marks } = wire.getState()!;
      return history.does([...looksOf(wire, lookKept(PLAIN, picture!)), change(strokesOf(wire, there(strokes)), []), change(marksOf(wire, there(marks)), [])]);
    },
    /** Shows another version. */
    show: (own: { current?: string }, id: string) => history.does([change(shownOf(wire, own), id)]),
    /** Another picture is shown: a step like the others. Undo shows the one before again. */
    swapped: (own: { current?: string }, before: string, after: string) => history.did(shownOf(wire, own), before, after),
  };
}
