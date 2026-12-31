// What an agent's change would take away unread. It reads, thinks and writes, minutes later perhaps, over what somebody
// typed there meanwhile. So its write says what was in each cell that it replaces (`was`), and its clear and delete_rows
// carry the `rev` of each read that showed those cells. What it doesn't name, or names as it isn't any more, is refused with what
// is there now (alto-ui/as-seen).
import { markOf, type Unread } from "alto-ui/as-seen";
import { addr, bounds, cellsAfter, inRange, movesSince, parseAddr, rangeAfter, rangeOf, rangeText, type Cells, type Changes, type Range, type Sheet } from "../../shared/sheet";

/** When a rev no longer counts, for the tools' words and the refusal's. */
export const STALE = "A rev no longer counts once a cell changed, or rows were added, removed or moved, in what that read showed: read those cells again.";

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

/** What is in the cells of `g`, each by its place there: the same after rows moved above them. */
const markIn = (cells: Cells, g: Range): string =>
  markOf(
    Object.entries(cells)
      .flatMap(([key, { input }]) => {
        const p = input ? parseAddr(key) : undefined;
        return p && inRange(g, p.r, p.c) ? [[p.r - g.r1, p.c, input] as const] : [];
      })
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
  );

/** The receipt for having read all of `g`: where that was, after how many row moves, and a mark of what was in it. */
export const revOf = (sheet: Sheet, g: Range): string => `${rangeText(g)}~${sheet.moves.n}~${markIn(sheet.cells, g)}`;

/** Where the cells are now that `rev` stands for, if they are as they were read. */
function shownBy(sheet: Sheet, rev: string): Range | undefined {
  const [at, moves, mark] = rev.split("~");
  const since = movesSince(sheet.moves, Number(moves));
  let g: Range | undefined;
  try {
    g = since && rangeAfter(rangeOf(at), since);
  } catch {
    // No rev of a read.
  }
  return g && markIn(sheet.cells, g) === mark ? g : undefined;
}

/** Whether an agent's call may empty the cells at `keys`: nothing if the reads that `revs` names, with spaces between, showed them all as they are. */
export function unreadBlock(sheet: Sheet, what: string, keys: string[], revs: unknown): Unread[] {
  const filled = keys.filter((key) => sheet.cells[key]?.input);
  const shown = typeof revs === "string" ? revs.split(/\s+/).flatMap((rev) => shownBy(sheet, rev) ?? []) : [];
  const isShown = (key: string) => {
    const p = parseAddr(key);
    return !!p && shown.some((g) => inRange(g, p.r, p.c));
  };
  if (filled.every(isShown)) return [];
  const why = revs === undefined ? undefined : `The revs you named don't stand for all of ${what}. ${STALE}`;
  return [{ what, named: revs, now: revOf(sheet, bounds(filled)!), ...(why && { why }), text: filled.map((key) => `${key}: ${sheet.cells[key]!.input}`).join("\n") }];
}
