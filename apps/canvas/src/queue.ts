// Applying board commands to local state (optimistic updates and in-browser boards), and batching/coalescing queued
// changes while a board's file is still being created or offline (alto-ui/begun useQueue).
import { PARTS, type Sent } from "alto-ui/begun";
import { MOVING } from "alto-ui/move-in";
import type { Thing } from "alto-ui/since";
import type { Statewire } from "statewire";
import { addItems, changeItems, DEFAULTS, itemOf, removeItems, settingsOf, type Item, type Patch, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { newId } from "./ops";

/**
 * What a command makes of a board, as its host would: this page's changes the file hasn't answered yet, laid
 * over the board as the file has it, so nothing done here waits; and every change to a board kept in this browser.
 * Not what a move sends (`sent`, alto-ui/move-in MOVING): that is on the board once the file says so. `again`: the board
 * may have the change already, as one kept in this browser does (alto-ui/shared-kept).
 */
export function fold(draft: State, command: Statewire.Command<Commands>, sent?: { localMeta: unknown }, again = false) {
  if (sent?.localMeta === MOVING) return;
  switch (command.method) {
    case "add":
      addItems(draft, command.params[0].flatMap((raw) => (typeof itemOf(raw) === "string" ? [] : [itemOf(raw) as Item])));
      return;
    case "change":
      changeItems(draft, command.params[0], command.params[1], again);
      return;
    case "remove":
      removeItems(draft, command.params[0], command.params[1]);
      return;
    case "settings": {
      const next = settingsOf(command.params[0]);
      if (typeof next !== "string") Object.assign(draft.settings, next);
      return;
    }
    // Pictures live outside state; the host stores their bytes separately.
    case "image":
      return;
    default: {
      const _: never = command;
      return void _;
    }
  }
}

/** How a draft's page sends (alto-ui/begun useQueue): a command's change in a board, a command in parts, and changes done over by later ones left out. */
const inChunks = <T,>(all: readonly T[]) => Array.from({ length: Math.ceil(all.length / PARTS) }, (_, i) => all.slice(i * PARTS, (i + 1) * PARTS));
const SETTINGS = "settings";
/** Leave out only these items, even when a retry has put several in one command. */
function without(sent: Sent, gone: ReadonlySet<string>): Sent[] {
  if (sent.method !== "add" && sent.method !== "change") return [sent];
  const [items, was] = sent.params as [{ id: string }[], Record<string, string>?];
  const left = items.filter(({ id }) => !gone.has(id));
  if (!left.length) return [];
  const words = was && Object.fromEntries(Object.entries(was).filter(([id]) => !gone.has(id)));
  return [{ ...sent, params: words ? [left, words] : [left] }];
}
export const QUEUE = {
  without,
  apply: (draft: State, sent: Sent) => fold(draft, sent as unknown as Statewire.Command<Commands>, undefined, true),
  parts: ({ method, params: [first, ...rest] }: Sent): Sent[] => (Array.isArray(first) && first.length > PARTS ? inChunks(first).map((some) => ({ method, params: [some, ...rest] })) : [{ method, params: [first, ...rest] }]),
  fewer: (sent: Sent[]): Sent[] => {
    // Not words: what they were changed from goes with each.
    const plain = ({ method, params }: Sent) => method === "change" && params[1] === undefined && (params[0] as Patch[]).every((patch) => patch.text === undefined);
    const end = sent.findIndex((one) => !plain(one));
    const run = end < 0 ? sent : sent.slice(0, end);
    const by = new Map<string, Patch>();
    for (const { params } of run) for (const patch of params[0] as Patch[]) by.set(patch.id, { ...by.get(patch.id), ...patch });
    const made = inChunks([...by.values()]).map((some) => ({ method: "change", params: [some] }));
    return made.length < run.length ? [...made, ...sent.slice(run.length)] : sent;
  },
  // The board's settings are one thing more. A thing's place in the pile is the file's to say.
  things: ({ items, settings }: State): Thing[] => [...(items as unknown as Thing[]), { id: SETTINGS, ...settings }],
  state: (things: Thing[]): State => ({ items: things.filter(({ id }) => id !== SETTINGS) as unknown as Item[], settings: { ...DEFAULTS, ...things.find(({ id }) => id === SETTINGS), id: undefined } as unknown as State["settings"] }),
  touches: ({ method, params: [first] }: Sent): string[] => (method === "settings" ? [SETTINGS] : method === "image" ? [] : (first as (string | { id: string })[]).map((one) => (typeof one === "string" ? one : one.id))),
  words: "text",
  beside: (thing: Thing): Thing => ({ ...thing, id: newId(), x: (thing.x as number) + 24, y: (thing.y as number) + 24 }),
  undone: ({ method, params: [first, words] }: Sent, answer: unknown) => {
    const { ids = [], kept = [] } = (answer ?? {}) as { ids?: string[]; kept?: string[] };
    return method === "remove" ? kept.length > 0 : method === "change" && !!words && (first as Patch[]).some(({ id, text }) => text !== undefined && !ids.includes(id));
  },
  make: (add: Thing[], change: Thing[], remove: string[], now: ReadonlyMap<string, Thing>): Sent[] => {
    const words = (ids: string[]) => Object.fromEntries(ids.flatMap((id) => (typeof now.get(id)?.text === "string" ? [[id, now.get(id)!.text]] : [])));
    const patches = change.map((thing) => Object.fromEntries(Object.entries(thing).map(([key, value]) => [key, value ?? null])) as Patch);
    const settings = patches.find(({ id }) => id === SETTINGS);
    const rest = patches.filter(({ id }) => id !== SETTINGS);
    return [
      ...(add.length ? [{ method: "add", params: [add] }] : []),
      ...(rest.length ? [{ method: "change", params: [rest, words(rest.flatMap(({ id, text }) => (text === undefined ? [] : [id])))] }] : []),
      ...(settings ? [{ method: "settings", params: [Object.fromEntries(Object.entries(settings).filter(([key]) => key !== "id"))] }] : []),
      ...(remove.length ? [{ method: "remove", params: [remove, words(remove)] }] : []),
    ];
  },
  past: ({ method, params }: Sent, before: Sent[]) => {
    if (method !== "remove") return undefined;
    const gone = new Set(params[0] as string[]);
    // What waited to be put up or changed and is gone now isn't, or it would be back.
    return before.flatMap((sent) => without(sent, gone));
  },
};
