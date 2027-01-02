// Applying board commands to local state (optimistic updates and in-browser boards), and batching/coalescing queued
// changes while a board's file is still being created or offline (alto-ui/begun useQueue).
import { PARTS, type Sent } from "alto-ui/begun";
import { MOVING } from "alto-ui/move-in";
import type { Thing } from "alto-ui/since";
import type { Statewire } from "statewire";
import { addItems, changeItems, changeSettings, itemMark, seenFields, unchanged, DEFAULTS, itemOf, removeItems, settingsOf, type Item, type Observations, type Patch, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { moveBox, type Box } from "../shared/geometry";
import { newId, observed } from "./ops";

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
      changeItems(draft, command.params[0], command.params[1], again, command.params[2], command.params[3]);
      return;
    case "remove":
      removeItems(draft, ...command.params);
      return;
    case "settings": {
      const next = settingsOf(command.params[0]);
      if (typeof next !== "string") changeSettings(draft.settings, next, command.params[1]);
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
export const QUEUE = {
  apply: (draft: State, sent: Sent) => fold(draft, sent as unknown as Statewire.Command<Commands>, undefined, true),
  parts: ({ method, params: [first, ...rest] }: Sent): Sent[] => {
    if (!Array.isArray(first) || first.length <= PARTS) return [{ method, params: [first, ...rest] }];
    return inChunks(first).map((some) => {
      const ids = new Set(some.map((item) => typeof item === "string" ? item : item.id));
      const part = rest.map((all) => all && typeof all === "object" ? Object.fromEntries(Object.entries(all).filter(([id]) => ids.has(id))) : all);
      return { method, params: [some, ...part] };
    });
  },
  fewer: (sent: Sent[]): Sent[] => {
    // Only older changes without a base can be combined this way.
    const plain = ({ method, params }: Sent) => method === "change" && params[1] === undefined && !params[2] && (params[0] as Patch[]).every((patch) => patch.text === undefined);
    const end = sent.findIndex((one) => !plain(one));
    const run = end < 0 ? sent : sent.slice(0, end);
    const by = new Map<string, Patch>();
    for (const { params } of run) for (const patch of params[0] as Patch[]) by.set(patch.id, { ...by.get(patch.id), ...patch });
    const made = inChunks([...by.values()]).map((some) => ({ method: "change", params: [some] }));
    return made.length < run.length ? [...made, ...sent.slice(run.length)] : sent;
  },
  // The board's settings are one thing more. A thing's place in the pile is the file's to say.
  things: ({ items, settings }: State): Thing[] => [...(items as unknown as Thing[]), { ...settings, id: SETTINGS }],
  state: (things: Thing[]): State => ({ items: things.filter(({ id }) => id !== SETTINGS) as unknown as Item[], settings: { ...DEFAULTS, ...things.find(({ id }) => id === SETTINGS), id: undefined } as unknown as State["settings"] }),
  touches: ({ method, params: [first] }: Sent): string[] => (method === "settings" ? [SETTINGS] : method === "image" ? [] : (first as (string | { id: string })[]).map((one) => (typeof one === "string" ? one : one.id))),
  // A draft held against the file after a disconnect keeps the same dependencies as a live command.
  matches: (step: Thing, theirs: Thing, field?: string) => {
    if (field === undefined) return itemMark(step as Item) === itemMark(theirs as Item);
    if (field === "text") return step.text === theirs.text;
    const patch = step.kind === "line" ? { ...step, [field]: step[field] } : { [field]: step[field] };
    return unchanged(theirs, seenFields(step, patch), field);
  },
  words: "text",
  beside: (thing: Thing): Thing => ({ ...thing, id: newId(), x: (thing.x as number) + 24, y: (thing.y as number) + 24 }),
  undone: ({ method, params: [first, words] }: Sent, answer: unknown) => {
    const { ids = [], kept = [] } = (answer ?? {}) as { ids?: string[]; kept?: string[] };
    return kept.length > 0 || (method === "change" && !!words && (first as Patch[]).some(({ id, text }) => text !== undefined && !ids.includes(id)));
  },
  make: (add: Thing[], change: Thing[], remove: string[], now: ReadonlyMap<string, Thing>, sent: readonly Sent[] = []): Sent[] => {
    const words = (ids: string[]) => Object.fromEntries(ids.flatMap((id) => (typeof now.get(id)?.text === "string" ? [[id, now.get(id)!.text]] : [])));
    const patches = change.map((thing) => Object.fromEntries(Object.entries(thing).map(([key, value]) => [key, value ?? null])) as Patch);
    const settings = patches.find(({ id }) => id === SETTINGS);
    const rest = patches.filter(({ id }) => id !== SETTINGS);
    // Keep the dependency on the removal when the queue is remade, even if the removal itself was refused.
    const detaching = new Set(sent.flatMap(({ method, params }) => method === "change" && params[3] ? (params[0] as Patch[]).map(({ id }) => id) : []));
    const items = now as ReadonlyMap<string, Item>;
    // A reconnect compares fields separately. A refit can already have the new x but a different w.
    const boxes = new Map<string, Box>();
    const matched = new Set<string>();
    for (const { method, params } of sent) {
      if (method !== "change") continue;
      for (const { id, x, y, w, h } of params[0] as Patch[]) {
        const item = items.get(id);
        if (item?.kind !== "line" || typeof x !== "number" || typeof y !== "number" || typeof w !== "number" || typeof h !== "number") continue;
        boxes.set(id, { x, y, w, h });
        const saw = (params[2] as Observations | undefined)?.[id];
        if (saw?.free && unchanged(item, saw, "x")) matched.add(id);
      }
    }
    const byId = new Map(rest.map((patch) => [patch.id, patch]));
    for (const [id, box] of boxes) {
      const item = items.get(id)!;
      const patch = byId.get(id);
      if (patch && Object.keys(box).some((key) => key in patch)) Object.assign(patch, moveBox(box));
      else if (matched.has(id) && seenFields(item, box).free !== seenFields({ ...item, ...box }, box).free) rest.push({ id, ...moveBox(box) });
    }
    const changes = (detach: boolean) => {
      const change = rest.filter(({ id }) => detaching.has(id) === detach);
      const was = words(change.flatMap(({ id, text }) => (text === undefined ? [] : [id])));
      return change.length ? [{ method: "change", params: [change, was, observed({ change }, items).seen, detach] }] : [];
    };
    const { saw, marks } = observed({ remove }, items);
    return [
      ...(add.length ? [{ method: "add", params: [add] }] : []),
      ...changes(false),
      ...(settings ? [{ method: "settings", params: [Object.fromEntries(Object.entries(settings).filter(([key]) => key !== "id")), seenFields(now.get(SETTINGS) ?? DEFAULTS, settings)] }] : []),
      ...(remove.length ? [{ method: "remove", params: [remove, saw, marks] }] : []),
      ...changes(true),
    ];
  },
  past: ({ method, params }: Sent, before: Sent[]) => {
    if (method !== "remove") return undefined;
    const gone = new Set(params[0] as string[]);
    // What waited to be put up or changed and is gone now isn't, or it would be back.
    return before.flatMap((sent) => {
      if (sent.method !== "add" && sent.method !== "change") return [sent];
      const left = (sent.params[0] as { id: string }[]).filter(({ id }) => !gone.has(id));
      return left.length ? [{ ...sent, params: [left, ...sent.params.slice(1)] }] : [];
    });
  },
};
