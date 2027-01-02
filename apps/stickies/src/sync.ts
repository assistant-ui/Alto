// Stickies' sync and browser storage: Statewire optimistic updates, draft command queue, localStorage persistence, and
// moving a browser-kept board into a live file (alto-ui/move-in).
import type { Sent } from "alto-ui/begun";
import { MOVING, type MoveIn, type MoveWords } from "alto-ui/move-in";
import { sameItems } from "alto-ui/shared-kept";
import type { Thing } from "alto-ui/since";
import { StatewireSendError, type Statewire } from "statewire";
import type { Commands } from "../backend/src/host";
import { changed, place, written, type Note, type Paper, type Position, type State } from "../shared/board";

/** The board's commands, as the page sends them: the file's, or this browser's own. */
export type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<unknown> };

/** What a new board has on it. */
export const BLANK: State = { notes: [] };

/** This page's changes the file hasn't answered yet, made in the board as the file has it: a sticky shows as it is put up, and stays where it is let go. `again`: the board may have the change already, as with a draft's queue. */
export function optimistic(draft: State, command: Statewire.Command<Commands>, sent: { localMeta: unknown }, again = false) {
  if (sent.localMeta === MOVING) return;
  const [id] = command.params;
  if (command.method === "add") {
    const [, color, x, y, text = ""] = command.params;
    if (!draft.notes.some((n) => n.id === id)) draft.notes.push({ id, color, text, ...place(x, y), at: Date.now() });
    return;
  }
  const note = draft.notes.find((n) => n.id === id);
  if (!note) return;
  if (command.method === "write") note.text = written(note, command.params[1], command.params[2], again)?.text ?? note.text;
  if (command.method === "remove") {
    if (changed(note, command.params[2], command.params[1])) return;
    draft.notes = draft.notes.filter((n) => n.id !== id);
  }
  if (command.method === "paint" && note.color !== command.params[1]) {
    if (changed(note, { color: command.params[2] })) return;
    note.color = command.params[1];
  }
  if (command.method === "move") {
    const to = place(command.params[1], command.params[2]);
    if (changed(note, to) && changed(note, command.params[3])) return;
    Object.assign(note, to);
  }
}

/** How a draft's page sends (alto-ui/begun useQueue). Consecutive moves start at the first one's place. */
export const QUEUE = {
  apply: (draft: State, sent: Sent) => optimistic(draft, sent as unknown as Statewire.Command<Commands>, { localMeta: undefined }, true),
  parts: (sent: Sent): Sent[] => [sent],
  fewer(sent: Sent[]): Sent[] {
    const out: Sent[] = [];
    for (const one of sent) {
      const last = out.at(-1);
      const from = one.params[3] as Position | undefined;
      if (one.method === "move" && last?.method === "move" && one.params[0] === last.params[0] && last.params[3] && from?.x === last.params[1] && from?.y === last.params[2]) {
        out[out.length - 1] = { method: "move", params: [...one.params.slice(0, 3), last.params[3]] };
      } else out.push(one);
    }
    return out;
  },
  // A sticky's place is one: a move leaves it where somebody else has put it, also where only one coordinate differs.
  matches: (step: Thing, theirs: Thing, field?: string) => (field === undefined ? ["text", "color", "x", "y"] : field === "x" || field === "y" ? ["x", "y"] : [field]).every((key) => step[key] === theirs[key]),
  things: ({ notes }: State): Thing[] => notes.map(({ id, color, text, x, y }) => ({ id, color, text, x, y })),
  state: (things: Thing[]): State => ({ notes: things.map((thing) => ({ at: 0, ...thing }) as unknown as Note) }),
  touches: ({ params: [id] }: Sent): string[] => [id as string],
  words: "text",
  beside: (thing: Thing): Thing => ({ ...thing, id: crypto.randomUUID(), ...place((thing.x as number) + 24, (thing.y as number) + 24) }),
  make: (add: Thing[], change: Thing[], remove: string[], now: ReadonlyMap<string, Thing>): Sent[] => [
    ...add.map(({ id, color, x, y, text }) => ({ method: "add", params: [id, color, x, y, text] })),
    ...change.flatMap(({ id, text, color, x, y }) => [
      ...(text === undefined ? [] : [{ method: "write", params: [id, text, now.get(id)?.text] }]),
      ...(color === undefined ? [] : [{ method: "paint", params: [id, color, now.get(id)?.color] }]),
      ...(x === undefined && y === undefined ? [] : [{ method: "move", params: [id, x ?? now.get(id)?.x, y ?? now.get(id)?.y, { x: now.get(id)?.x, y: now.get(id)?.y }] }]),
    ]),
    ...remove.map((id) => ({ method: "remove", params: [id, now.get(id)?.text, { x: now.get(id)?.x, y: now.get(id)?.y, color: now.get(id)?.color }] })),
  ],
  past: ({ method, params: [id] }: Sent, before: Sent[]) => (method === "remove" ? before.filter((sent) => sent.params[0] !== id) : undefined),
};
/** The commands that make a board. */
export const wholeOf = ({ notes }: State): Sent[] => notes.map(({ id, color, x, y, text }) => ({ method: "add", params: [id, color, x, y, text] }));

/** The stickies in a kept text, with those that are as they were in `was` the same ones; undefined when it holds none. */
export function boardIn(text: string, was?: State): State | undefined {
  try {
    const state = JSON.parse(text) as State;
    if (Array.isArray(state.notes)) return { notes: sameItems(state.notes, was?.notes) };
  } catch {
    // Nothing kept there.
  }
  return undefined;
}
export const kept = (key: string) => boardIn(localStorage.getItem(key) ?? "");

/** Commands for a board kept in this browser only (alto-ui/shared-kept). */
export function localSend(put: (make: (state: State) => State) => unknown, refused: () => void): Send {
  const change = (next: (notes: Note[]) => Note[]) => {
    if (put((s) => ({ notes: next(s.notes) }))) refused();
  };
  const edit = (id: string, to: Partial<Paper> | undefined, saw?: Partial<Paper>, text?: string) => {
    // Only a refusal reported to the caller sticks. Each replay checks its own board.
    let first = true;
    let why: string | undefined;
    change((notes) => notes.flatMap((n) => {
      if (n.id !== id || why || (to && !changed(n, to))) return n;
      const conflict = changed(n, saw, text);
      if (first) why = conflict;
      return conflict ? n : to ? { ...n, ...to } : [];
    }));
    first = false;
    if (why) throw new StatewireSendError({ fate: "rejected", cause: "server", code: "changed", message: why });
  };
  return {
    add: async (id, color, x, y, text = "") => change((notes) => (notes.some((n) => n.id === id) ? notes : [...notes, { id, color, text, ...place(x, y), at: Date.now() }])),
    write: async (id, text, from) => change((notes) => notes.map((n) => (n.id === id ? { ...n, text: written(n, text, from, true)?.text ?? n.text } : n))),
    paint: async (id, color, from) => edit(id, { color }, { color: from }),
    move: async (id, x, y, from) => edit(id, place(x, y), from),
    remove: async (id, saw, paper) => edit(id, undefined, paper, saw),
  };
}

/** How many stickies go before it is looked at again who can open the board. */
const STEP = 20;

/** How the stickies this browser kept under `keys` move into the file `to` (alto-ui/move-in): oldest first, each under its own id and where it was. */
export function movesOf(keys: string[], to: string, board: () => State, add: (...note: Parameters<Commands["add"]>) => Promise<unknown>): MoveIn[] {
  // They are one person's, so those of one key don't make the board one in use for the next.
  const ours = new Set(keys.flatMap((key) => kept(key)?.notes.map((n) => n.id) ?? []));
  const began = !board().notes.length;
  return keys.map((key) => ({
    key,
    to,
    read: () => {
      const state = kept(key);
      return state && { parts: state.notes.map(({ id, color, x, y, text }) => ({ id, what: { color, x, y, text } })) };
    },
    empty: () => began && board().notes.every((n) => ours.has(n.id)),
    there: (id) => {
      const note = board().notes.find((n) => n.id === id);
      return note && { color: note.color, x: note.x, y: note.y, text: note.text };
    },
    next: (left) => left.slice(0, STEP),
    add: async (parts, got) => {
      for (const { id, what } of parts) {
        const { color, x, y, text } = what as Note;
        await add(id, color, x, y, text);
        got(id);
      }
    },
    copy: ({ id: of, what }, id) => {
      const note = what as Note;
      return [{ of, part: { id, what: { ...note, ...place(note.x + 16, note.y + 16) } } }];
    },
    drop: () => localStorage.removeItem(key),
  }));
}

export const MOVE_WORDS: MoveWords = {
  moving: "Moving your stickies from this device…",
  parts: (n) => `${n} ${n === 1 ? "sticky" : "stickies"}`,
  file: "this board",
  elsewhere: { text: "Some stickies you made signed out may still be only on this device", detail: "To finish, open the board they were moving into in this browser." },
};
