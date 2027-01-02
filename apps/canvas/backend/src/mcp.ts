import { StatewireReject, type StatewireHost } from "statewire/host";
import { tool, type StatewireMcp } from "statewire/mcp";
import { markOf, mayGo, nameFew, notDone } from "alto-ui/as-seen";
import type { McpCommands } from "../../../shared/mcp";
import { endsOf, middle, turn, type Pt } from "../../shared/geometry";
import { COLORS, DEFAULTS, fieldsOf, FILLS, itemOf, KINDS, settle, SHAPES, type Item, type Kind, type Patch, type Settings, type State } from "../../shared/board";
import type { Commands } from "./host";

/**
 * Where an agent's cursor is once it changed `ids`: on the corner of the last of them, as if dragged open by hand, so its
 * name covers no words. A line alone has it at its middle, since its ends are at what it joins. Undefined when none is there.
 */
export function tipOf(ids: readonly string[], items: readonly Item[]): Pt | undefined {
  const of = items.filter((i) => ids.includes(i.id));
  const item = of.filter((i) => i.kind !== "line").at(-1) ?? of.at(-1);
  if (!item) return undefined;
  const ends = item.kind === "line" ? endsOf(item, new Map(items.map((i) => [i.id, i]))) : undefined;
  const at = ends ? { x: (ends.a.x + ends.b.x) / 2, y: (ends.a.y + ends.b.y) / 2 } : turn({ x: item.x + item.w, y: item.y + item.h }, middle(item), item.rot);
  return { x: Math.round(at.x), y: Math.round(at.y) };
}

/** An item as an agent is told of it: a stroke with the count of its points, which `get` gives. */
export const brief = (item: Item) => (item.kind === "pen" ? { ...item, points: item.points.length / 2 } : item);
/** An item as an agent reads it: one with words has a rev, which it names to write over them or to take it off. */
const withRev = <T extends object>(item: T): T => ("text" in item && typeof item.text === "string" ? { ...item, rev: markOf(item.text) } : item);

export const ITEM = {
  type: "object",
  description: "An item of the board, as board items are described in this server's instructions.",
  properties: { id: { type: "string" }, kind: { type: "string", enum: KINDS } },
  required: ["kind"],
  // known() refuses another name, in words of its kind.
  additionalProperties: true,
} as const;

const HELP = `Every item has id, kind, x and y (its top left corner in board pixels, y growing down), w and h (its size), rot (degrees clockwise about its middle), z (its place in the pile, higher is nearer), and maybe group (items sharing one move together) and lock (true keeps it as it is: change and remove refuse it until it is unlocked with lock: null). By kind:
- shape: shape (${SHAPES.join(", ")}), fill (${FILLS.join(", ")}), stroke (none, ${COLORS.join(", ")}), sw (line width), dash (solid, dash, dot), and words.
- note: a sticky note. fill, and words.
- text: words on the board itself, as wide as w.
- line: from (x, y) to (x + w, y + h). from and to: ids of the items its ends are joined to, which it then follows, so x, y, w and h needn't be sent. route (straight, elbow, curve), start and end (none, arrow, dot), color, sw, dash.
- pen: a stroke. points ([x0, y0, x1, y1, ...], each 0 to 1 across its box), color, sw, hl (true for a highlighter).
- image: a picture a person put there; its data is kept beside the board, and agents can't add a new one.
Words are text, size (pixels), font (sans, serif, mono), bold, italic, align (left, center, right) and color (auto, ${COLORS.join(", ")}).`;

export const MCP_INSTRUCTIONS = `A board without edges, holding shapes, sticky notes, text, lines and arrows between things, pen strokes and pictures. list reads it, get reads items in full, add puts items on it, change changes fields of items by id, remove takes items off, settings reads or changes the board's settings. wait_for_events waits for added, a new item from the page or another agent.\n\n${HELP}`;

export function canvasMcpTools({
  state,
  worked,
  commands,
  pictures,
  sent,
}: {
  state: State;
  worked: (caller: StatewireHost.Caller, ids: string[], at?: Pt) => void;
  commands: McpCommands<Commands, "add" | "change" | "remove" | "settings">;
  /** The pictures whose data the board has, by name. */
  pictures: () => string[];
  /** The list an agent sent, or the command's own refusal: asked for before anything here goes through it. */
  sent: <T>(caller: StatewireHost.Caller, does: string, list: unknown, what: string) => T[];
}) {
  /**
   * An agent's change of items' words, or their removal: only over the words it read, each by its rev; one that isn't as it
   * read it stops the whole call. `text`: what it writes; words that are there already are its own call, sent again.
   */
  const asRead = (named: { id: string; rev?: unknown; text?: unknown }[]) => {
    const stale = named.flatMap(({ id, rev, text: to }) => {
      const item = state.items.find((i) => i.id === id);
      return item && "text" in item && item.text && !mayGo({ text: item.text, rev: markOf(item.text) }, rev, typeof to === "string" ? to : undefined) ? [{ id, rev, text: item.text }] : [];
    });
    if (stale.length) throw new StatewireReject(notDone(...stale.map(({ id, rev, text }) => ({ what: `Item ${id}`, named: rev, now: markOf(text), text }))), { code: "stale" });
  };
  /**
   * An agent changes or removes a locked item only once it unlocks it, in the same change or an earlier one: else the whole
   * call stops, and names each. A change to what is there already is its own call, sent again.
   */
  const unlocked = (named: ({ id: string } & Record<string, unknown>)[], removes = false) => {
    const freed = new Set<string>();
    const held = new Set<string>();
    for (const one of named) {
      const item = one && (state.items.find((i) => i.id === one.id) as (Item & Record<string, unknown>) | undefined);
      if (!item?.lock) continue;
      if ("lock" in one && !one.lock) freed.add(one.id);
      else if (!freed.has(one.id) && (removes || Object.entries(one).some(([key, value]) => key !== "rev" && JSON.stringify(value ?? null) !== JSON.stringify(item[key] ?? null)))) held.add(one.id);
    }
    if (!held.size) return;
    const [is, them, each] = held.size > 1 ? ["are", "them", "each"] : ["is", "it", "it"];
    throw new StatewireReject(`Nothing was done. ${nameFew([...held])} ${is} locked, to stay as ${held.size > 1 ? "they are" : "it is"}. If you mean to ${removes ? `remove ${them}, call change with lock: null for ${each} first` : `change ${them}, send lock: null for ${each} too, in the same change`}.`, { code: "locked" });
  };
  /** Refuses another kind than the item's, and a field that items of its kind don't have: it would be left out without a word, and the agent believe it done. */
  const known = (kind: Kind | undefined, sent: object, done: "added" | "changed") => {
    if (kind && "kind" in sent && sent.kind !== kind) throw new StatewireReject(`A ${kind} can't be made another kind. Nothing was ${done}. Remove it and add a new item instead.`, { code: "invalid" });
    const strange = kind && Object.keys(sent).find((key) => key !== "rev" && key !== "kind" && !fieldsOf(kind).includes(key));
    if (strange) throw new StatewireReject(`A ${kind} has no ${strange}. Nothing was ${done}. Its fields are ${fieldsOf(kind).join(", ")}.`, { code: "invalid" });
  };
  return {
    list: tool({
      description: "The board: its items, lowest in the pile first, and its settings. An item with words has a rev, which change and remove ask for. A pen stroke comes with the count of its points instead of the points; get answers them.",
      parameters: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: () => ({ items: state.items.map((i) => withRev(brief(i))), settings: state.settings }),
    }),
    get: tool({
      description: "Items in full, by their ids, pen strokes with their points.",
      parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
      annotations: { readOnlyHint: true },
      execute: ({ ids }) => ({ items: state.items.filter((i) => (ids as string[]).includes(i.id)).map(withRev) }),
    }),
    add: tool({
      description: "Puts items on the board. Each needs its kind; the rest is filled in when left out: an id, a place at the board's middle, a usual size and look, and the top of the pile. To join two items, add a line with from and to as their ids. Answers the ids added or already there as sent, in order, and revs by id for their words, which change and remove ask for. If a different item, there or among yours, has an id you sent, yours and any lines you sent with that id as from or to are left out. kept lists all the ids left out. Read the existing item with get before adding yours under a new id.",
      parameters: { type: "object", properties: { items: { type: "array", items: ITEM } }, required: ["items"], additionalProperties: false },
      execute: async ({ items }, { caller }) => {
        const named = sent(caller, "add to it", items, "the items").map((item) => ({ ...(item as object), id: (item as { id?: string } | null)?.id ?? crypto.randomUUID() })) as Item[];
        const first = new Map(state.items.map((i) => [i.id, i]));
        const taken = new Set<string>();
        for (const item of named) {
          known(KINDS.find((kind) => kind === item.kind), item, "added");
          if (item.kind === "image" && !pictures().includes(item.image)) throw new StatewireReject("That picture isn't on the board. An image item can only show a picture a person has already put there.", { code: "no-image" });
          // Compare as the board keeps it. The page fits the height to the words and the board gives it a place in the pile.
          const there = first.get(item.id);
          if (!there) first.set(item.id, item);
          else if (JSON.stringify(itemOf({ ...item, h: item.h ?? there.h, z: item.z ?? there.z })) !== JSON.stringify(itemOf(there))) taken.add(item.id);
        }
        const kept: string[] = [];
        const adding: Item[] = [];
        for (const item of named) {
          const blocked = item.kind === "line" && ((item.from && taken.has(item.from)) || (item.to && taken.has(item.to)));
          if (taken.has(item.id) || blocked) kept.push(item.id);
          else adding.push(item);
        }
        const done = commands.as(caller).add(adding);
        const revs = Object.fromEntries(adding.flatMap((item) => "text" in item && item.text && state.items.some((i) => i.id === item.id && "text" in i && i.text === item.text) ? [[item.id, markOf(item.text)]] : []));
        await done;
        const ids = adding.map((i) => i.id);
        worked(caller, ids);
        return { ids, revs, ...(kept.length && { kept }) };
      },
    }),
    change: tool({
      description: "Changes items: { changes: [{ id, x, y }, { id, rev, text }] }, each change an item's id and the fields to change, as list shows them. One with text needs rev, the one list, get, add or change answered for the item: where somebody has changed its words since, the whole call is refused, with what they say now. null takes group, lock, from or to away. A locked item refuses the whole call, unless its change, or an earlier one in the call, has lock: null. A change for an item that is gone does nothing. Answers the ids changed, and the new revs of those rewritten, by id.",
      parameters: { type: "object", properties: { changes: { type: "array", items: { type: "object", description: "The item's id, and the fields to change: any that list shows of it.", properties: { id: { type: "string" }, x: { type: "number" }, y: { type: "number" }, text: { type: "string", description: "Its new words. Send rev with them." }, rev: { type: "string", description: "The item's, as you read it." } }, required: ["id"], additionalProperties: true } } }, required: ["changes"], additionalProperties: false },
      annotations: { idempotentHint: true },
      execute: async ({ changes }, { caller }) => {
        const all = sent<Patch & { rev?: unknown }>(caller, "change it", changes, "the changes");
        for (const c of all) known(c && state.items.find((i) => i.id === c.id)?.kind, c, "changed");
        unlocked(all);
        const rewritten = all.filter((c) => c && "text" in c);
        asRead(rewritten);
        const done = commands.as(caller).change(all.map((c) => (c && typeof c === "object" ? (({ rev: _, ...patch }) => patch as Patch)(c) : c)));
        // Before anything is waited for: another call may change them.
        const revs = Object.fromEntries(rewritten.flatMap(({ id, text }) => state.items.flatMap((i) => (i.id === id && "text" in i && typeof i.text === "string" && i.text === text ? [[id, markOf(i.text)]] : []))));
        const made = await done;
        worked(caller, made.ids);
        return { ...made, ...(rewritten.length && { revs }) };
      },
    }),
    remove: tool({
      description: "Takes items off the board, by their ids. They are gone for everyone on it. A locked item refuses the whole call: unlock it with change first. revs: for each item with words, by its id, the rev list, get, add or change answered for it. Where somebody has changed the words of one since, the whole call is refused, with what it says now.",
      parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, revs: { type: "object", additionalProperties: { type: "string" } } }, required: ["ids"], additionalProperties: false },
      annotations: { destructiveHint: true, idempotentHint: true },
      execute: async ({ ids: list, revs }, { caller }) => {
        const ids = sent<string>(caller, "remove from it", list, "the ids");
        unlocked(ids.map((id) => ({ id })), true);
        asRead(ids.map((id) => ({ id, rev: (revs as Record<string, unknown> | undefined)?.[id] })));
        const at = tipOf(ids, state.items);
        // The lines joined to them let go, at once with it: nothing is waited for between what was read and the remove.
        const { change } = settle({ remove: ids }, state.items, new Map(state.items.map((i) => [i.id, i])));
        const [removed] = await Promise.all([commands.as(caller).remove(ids), change && commands.as(caller).change(change)]);
        worked(caller, [], at);
        return removed;
      },
    }),
    settings: tool({
      description: "The board's settings, after changing those sent: bg (plain, dots, grid, lines), grid (its step), snap, guides, and what new items start as (penColor, penSize, markerColor, markerSize, fill, stroke, strokeSize, noteFill, textSize, font, lineColor, lineRoute, lineEnd). With none sent it only reads them.",
      parameters: { type: "object", properties: Object.fromEntries(Object.keys(DEFAULTS).map((name) => [name, {}])), additionalProperties: false },
      annotations: { idempotentHint: true },
      execute: (patch, { caller }) => commands.as(caller).settings(patch as Partial<Settings>),
    }),
  } satisfies StatewireMcp.Tools;
}
