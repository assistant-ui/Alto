// An agent's edit of a document made of blocks (Docs, Pages, and the assistant in Pages): it goes only over the blocks it
// read. read gives each block's rev; a block it puts in place of one carries that, and `revs` has it for those it removes.
import type { Unread } from "../storage/as-seen";
import { fromTable } from "./from-table";

/** What an agent sends beside the edit itself: the rev each block of `put` was read at, and `revs` for the ids of `remove`. */
type Sent = { put?: unknown; place?: unknown; look?: unknown; revs?: unknown } | null | undefined;
const recordOf = (value: unknown): Record<string, unknown> => (typeof value === "object" && value ? (value as Record<string, unknown>) : {});

/**
 * The blocks an agent's `edit` would write over or remove without having read them as they are. One that is there already
 * as it is sent, whole, is its own call, sent again. `edit` is what was made of what it `sent`. `shown`: a block as it reads it.
 */
export function unreadBlocks<B extends { id: string }>(
  blocks: Readonly<Record<string, B>>,
  edit: { put?: readonly B[]; remove?: readonly string[] },
  sent: Sent,
  of: { revOf(block: B): string; says(block: B): string; shown?(block: B): object },
): Unread[] {
  const named = { ...recordOf(sent?.revs) };
  for (const b of Array.isArray(sent?.put) ? sent.put : []) {
    const { id, rev } = recordOf(b);
    if (typeof id === "string" && rev !== undefined) named[id] = rev;
  }
  const to = new Map((edit.put ?? []).map((b) => [b.id, of.revOf(b)]));
  const gone = new Set(edit.remove);
  return [...new Set([...to.keys(), ...gone])].flatMap((id): Unread[] => {
    const there = fromTable(blocks, id);
    // It was there as the agent read it: put there now, what somebody has deleted would be back.
    if (!there) return to.has(id) && !gone.has(id) && named[id] !== undefined ? [{ what: `Block ${id}`, named: named[id], text: "", gone: true }] : [];
    const now = of.revOf(there);
    return !of.says(there) || now === named[id] || (!gone.has(id) && now === to.get(id)) ? [] : [{ what: `Block ${id}`, named: named[id], now, text: JSON.stringify(of.shown?.(there) ?? there) }];
  });
}

const says = (value: unknown): boolean => (typeof value === "string" || Array.isArray(value) ? value.length > 0 : value === true || (typeof value === "number" && value > 0));
type Items = { items: { properties: object } };
function unknownField(name: string, value: unknown, fields: object) {
  const wrong = Object.keys(recordOf(value)).find((key) => !Object.hasOwn(fields, key));
  if (wrong !== undefined) return `${name} has no ${JSON.stringify(wrong)}. Nothing of the edit was done. Its fields are ${Object.keys(fields).join(", ")}.`;
}

/**
 * What of an edit an agent `sent` would be left out: an unknown name in the edit, look, a place or a block,
 * a value the block's kind doesn't take, one of two blocks under the same id, or a block it removes too. A place without `after` would go first.
 * `edit` is what was made of it, and `fields` are those the tool takes.
 */
export function strayField(sent: Sent, edit: { put?: readonly object[]; remove?: readonly string[] }, fields: { put: Items; place: Items; look?: { properties: object } }): string | undefined {
  const wrong = unknownField("An edit", sent, fields) ?? (fields.look && unknownField("look", sent?.look, fields.look.properties));
  if (wrong) return wrong;
  for (const p of Array.isArray(sent?.place) ? sent.place : []) {
    const stray = unknownField("A place", p, fields.place.items.properties);
    if (stray) return stray;
    if (recordOf(p).after === undefined) return "Each of place needs after: another block's id, or null for first. Nothing of the edit was done.";
  }
  const blocks = Object.keys(fields.put.items.properties);
  const made = (edit.put ?? []).map(recordOf);
  // The last would be kept. One sent twice as it is loses nothing.
  const twice = made.find((m) => {
    const first = made.find(({ id }) => id === m.id);
    return first !== m && JSON.stringify(first) !== JSON.stringify(m);
  });
  if (twice) return `Block ${twice.id} is in put twice, and not the same. Nothing of the edit was done. Send one block for each id, and give a new block an id of its own.`;
  const both = edit.remove?.find((gone) => Array.isArray(sent?.put) && sent.put.some((b) => recordOf(b).id === gone));
  if (both) return `Block ${both} is in put and in remove. Nothing of the edit was done. To replace a block, send it in put alone.`;
  for (const b of Array.isArray(sent?.put) ? sent.put.map(recordOf) : []) {
    const stray = Object.keys(b).find((key) => !blocks.includes(key));
    if (stray !== undefined) return `Block ${b.id} was sent with ${JSON.stringify(stray)}, which no block has. Nothing of the edit was done. A block's fields are ${blocks.join(", ")}.`;
    // None where the app left the block out on purpose, and more where its id was sent twice.
    const its = made.filter((m) => m.id === b.id && m.kind === b.kind && m.type === b.type);
    const lost = its.length ? Object.keys(b).find((key) => key !== "rev" && says(b[key]) && !its.some((m) => says(m[key]))) : undefined;
    if (lost) return `Block ${b.id} was sent as a ${b.kind ?? b.type}, which doesn't take that ${lost}. Nothing of the edit was done. Leave the ${lost} out, or send another ${b.kind ? "kind" : "type"} of block.`;
  }
  return undefined;
}

/** The ids an edit takes away or places that are neither in the document nor in its `put`, for its answer: asked before the edit is made. */
export function missingIn(blocks: Readonly<Record<string, unknown>>, { put = [], place = [], remove = [] }: { put?: readonly { id: string }[]; place?: readonly { id: string; after: string | null }[]; remove?: readonly string[] }): { missing?: string[] } {
  const named = new Set([...remove, ...place.flatMap(({ id, after }) => (after === null ? [id] : [id, after]))]);
  const missing = [...named].filter((id) => !Object.hasOwn(blocks, id) && !put.some((b) => b.id === id));
  return missing.length ? { missing } : {};
}

/** The revs of the blocks an edit put there, by id, for its answer: with them an agent can change its own again. None for one that isn't as it was sent. */
export const revsAfter = <B extends { id: string }>(blocks: Readonly<Record<string, B>>, edit: { put?: readonly B[] }, revOf: (block: B) => string): Record<string, string> =>
  Object.fromEntries((edit.put ?? []).flatMap((sent) => (Object.hasOwn(blocks, sent.id) && revOf(blocks[sent.id]!) === revOf(sent) ? [[sent.id, revOf(sent)]] : [])));
