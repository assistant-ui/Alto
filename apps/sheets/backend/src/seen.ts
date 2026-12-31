// What an agent's change would take away unread. It reads, thinks and writes, minutes later perhaps, over what somebody
// typed there meanwhile. So its write says what was in each cell that it replaces (`was`), and its clear and delete_rows
// carry the `rev` of a read of the same range. What it doesn't name, or names as it isn't any more, is refused with what
// is there now (alto-ui/as-seen).
import { markOf, type Unread } from "alto-ui/as-seen";
import { addr, cellsAfter, movesSince, parseAddr, type Cells, type Changes, type Sheet } from "../../shared/sheet";

/** What an agent's call says it saw. The page's commands, which know what they show, carry none. */
export type Saw = { was?: unknown; rev?: unknown };

/** A cell's input as an agent may name it: as read gave it, or as write takes one. */
function inputOf(named: unknown): string {
  const input = typeof named === "object" && named !== null ? (named as { input?: unknown }).input : named;
  if (input === undefined || input === null) return "";
  return typeof input === "boolean" ? String(input).toUpperCase() : String(input);
}

/** Of the cells a write gives another input, those that don't say now what the agent read there. `seen`: the row moves it knew. */
export function unreadCells(sheet: Sheet, changes: Changes, was: unknown, seen: number): Unread[] {
  const named = new Map<string, unknown>();
  const since = movesSince(sheet.moves, seen) ?? [];
  for (const [key, value] of Object.entries((typeof was === "object" && was && cellsAfter(was as Record<string, unknown>, since)) || {})) {
    const p = parseAddr(key);
    if (p) named.set(addr(p.r, p.c), value);
  }
  return Object.entries(changes).flatMap(([at, { input }]): Unread[] => {
    const text = sheet.cells[at]?.input ?? "";
    if (input === undefined || input === text) return [];
    const said = named.has(at) ? inputOf(named.get(at)) : "";
    if (said === text) return [];
    const why = !text ? `${at} is empty now: somebody emptied it since you read it.` : named.has(at) ? `${at} isn't as you read it: somebody has changed it since.` : `${at} has something in it, and this call doesn't say what you read there (\`was\`).`;
    return [{ what: at, named: said, text, why }];
  });
}

/** The inputs in `cells` with their places in them, so the same cells have the same rev after rows moved above them. */
function inputsOf(cells: Cells): { key: string; input: string; at: [number, number] }[] {
  const all = Object.entries(cells).flatMap(([key, { input }]) => {
    const p = input ? parseAddr(key) : undefined;
    return p ? [{ key, input, ...p }] : [];
  });
  all.sort((a, b) => a.r - b.r || a.c - b.c);
  return all.map(({ key, input, r, c }) => ({ key, input, at: [r - all[0]!.r, c] }));
}

/** The receipt for having read all of `cells`. */
export const revOf = (cells: Cells): string => markOf(inputsOf(cells).map(({ at, input }) => [...at, input]));

/** Whether an agent's call may take all of `cells` away: nothing if so, or what it hasn't read. `moved`: rows moved since, and its formulas may read them elsewhere now. */
export function unreadBlock(what: string, cells: Cells, rev: unknown, moved: boolean): Unread[] {
  const there = inputsOf(cells);
  const now = revOf(cells);
  const why = moved && rev !== undefined ? `${what} isn't as you read it: rows have moved since, and somebody may have changed it.` : undefined;
  return !there.length || rev === now ? [] : [{ what, named: rev, now, ...(why && { why }), text: there.map(({ key, input }) => `${key}: ${input}`).join("\n") }];
}
