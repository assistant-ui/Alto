// HTML in a page: a box of it, and more beside it and in rows under it as they are added, each a cell with its name and two tabs, what it looks like and its HTML to
// change. What it holds is the block's text (doc.ts's gridText), which main.tsx hands it and takes back whole at every
// change. A cell is drawn as a sandbox's page is (apps/shared/sandbox/frame.tsx), with the kit's styles in it.
import { Add01Icon, ArrowAllDirectionIcon, ArrowDown02Icon, ArrowLeft02Icon, ArrowRight02Icon, ArrowUp02Icon, Copy01Icon, Delete02Icon, InsertColumnLeftIcon, InsertColumnRightIcon, InsertRowDownIcon, InsertRowUpIcon, MoreHorizontalIcon, PlayIcon, StopIcon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Item, Line, Menu, Sub } from "alto-ui/kit";
import kit from "alto-ui/kit/all.css?inline";
import { themed } from "alto-ui/kit/theme";
import { useRefusedCaret } from "alto-ui/refused-caret";
import { useCodeText } from "alto-ui/use-code-text";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { GRID, gridText, MAX, type Cell } from "../shared/doc";
import { gridIn } from "./clip";
import { PIECES } from "./pieces";
import { Frame } from "../../shared/sandbox/frame";
import { LATER, namesOthers, needsRun } from "../../shared/sandbox/still";
import { Tabs } from "./sandbox";
import "./grid.css";

/** What stands around a cell's HTML: the kit, in the page's own light or dark whatever the system's is, and its pieces in the middle. */
const head = (theme: "light" | "dark") =>
  `<style>${themed(kit, theme)}</style><style>body { display: flex; flex-wrap: wrap; place-content: safe center; align-items: center; gap: 8px; box-sizing: border-box; min-height: 100%; height: auto; margin: 0; padding: 16px; background: none; } html { height: 100%; overflow: auto; background: none; }</style>`;
const HEADS = { light: head("light"), dark: head("dark") };

const EMPTY: Cell = { name: "", html: "" };
type Keyed = Cell & { key: number };
let keys = 0;
const newKey = () => ++keys;
/**
 * The boxes of `text`, each with the key it had in `old`, by what it says. The rows above and below a change keep theirs. In between, boxes that say
 * the same keep theirs in their order, the first the first's: which of them came, went or moved can't be told, and a new key would close what is open on all.
 */
function keyed(text: string, old: Keyed[][]): Keyed[][] {
  const rows = gridIn(text);
  const was = old.flat();
  const says = (cells: Cell[]) => cells.map(({ name, html }) => JSON.stringify([name, html]));
  const [before, after] = [says(was), says(rows.flat())];
  // As many as there were, and none that isn't as it was has come elsewhere: boxes were only written in. One like it that was there already is another.
  const inPlace = before.length === after.length && before.every((one, i) => one === after[i] || !after.some((now, j) => now === one && before[j] !== one));
  if (inPlace) return rows.map((row) => row.map((cell) => ({ ...cell, key: was.shift()!.key })));
  const alike = (a?: Cell[], b?: Cell[]) => !!a && !!b && JSON.stringify(says(a)) === JSON.stringify(says(b));
  let top = 0;
  while (alike(old[top], rows[top])) top++;
  let end = 0;
  while (end < Math.min(old.length, rows.length) - top && alike(old.at(-1 - end), rows.at(-1 - end))) end++;
  const left = new Map<string, number[]>();
  const between = old.slice(top, old.length - end).flat();
  says(between).forEach((one, i) => left.set(one, [...(left.get(one) ?? []), between[i]!.key]));
  return rows.map((row, r) => {
    const same = r < top ? old[r] : r >= rows.length - end ? old[r - rows.length + old.length] : undefined;
    return row.map((cell, c) => ({ ...cell, key: same?.[c]?.key ?? left.get(says([cell])[0]!)?.shift() ?? newKey() }));
  });
}
/** A list with `gone` of it at `at` taken out, and these put there. */
const put = <T,>(list: T[], at: number, gone: number, ...these: T[]) => [...list.slice(0, at), ...these, ...list.slice(at + gone)];

/** `text`, `canEdit`, `focus`: as DocTable's. `onWrite`: the boxes as this person just made them; false where the page didn't take them. `onProblem`: a line for the person, about why. `onRemove`: its last box was deleted, and it goes with it. */
export function DocGrid({ text, canEdit, focus, dark, onWrite, onRemove, onProblem }: { text: string; canEdit: boolean; focus?: boolean; dark: boolean; onWrite: (text: string) => boolean; onRemove: () => void; onProblem: (text: string) => void }) {
  // What is shown is this person's own, the moment they type it; what someone else changed meanwhile replaces it. Each
  // has a key of its own here, so one that moves keeps its code open.
  const [rows, setRows] = useState(() => keyed(text, []));
  /** The cells whose code shows: at first the empty ones, which have nothing else to show. */
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set(canEdit ? rows.flat().filter((cell) => !cell.html).map((cell) => cell.key) : []));
  /** The cell whose code takes the keyboard: one this person just made. */
  const [fresh, setFresh] = useState(focus ? rows[0]?.[0]?.key : undefined);
  const mine = useRef(text);
  useEffect(() => {
    if (text === mine.current) return;
    mine.current = text;
    setRows((was) => keyed(text, was));
  }, [text]);
  /** Makes these its boxes; false where the page has no room for them, once the person was told why. */
  const change = (to: typeof rows) => {
    const made = to.filter((row) => row.length);
    const written = gridText(made);
    if (written.length > MAX.text) return onProblem(`HTML holds at most ${MAX.text.toLocaleString("en-US")} characters.`), false;
    const was = mine.current;
    mine.current = written;
    if (!onWrite(written)) return (mine.current = was), false;
    setRows(made);
    return true;
  };
  const full = rows.flat().length >= GRID.cells;
  /** Puts a new box in row `r`, before the one at `c`; with no `c`, in a row of its own before that row. */
  const add = (cell: Cell, r: number, c?: number) => {
    if (full) return onProblem(`HTML holds at most ${GRID.cells} boxes.`);
    const made = { name: cell.name, html: cell.html, key: newKey() };
    const kept = change(c === undefined ? put(rows, r, 0, [made]) : put(rows, r, 1, put(rows[r]!, c, 0, made)));
    if (kept && !cell.html) (show(made.key, true), setFresh(made.key));
  };
  /** Moves a box along its row. */
  const along = (r: number, c: number, to: number) => change(put(rows, r, 1, put(put(rows[r]!, c, 1), to, 0, rows[r]![c]!)));
  /** Moves a box up (-1) or down (1): out of its row into one of its own, or, from one of its own, to the end of the next, or past that where it is full. */
  const across = (r: number, c: number, by: -1 | 1) => {
    const cell = rows[r]![c]!;
    const rest = put(rows[r]!, c, 1);
    if (rest.length) change(put(rows, r, 1, ...(by < 0 ? [[cell], rest] : [rest, [cell]])));
    else if (rows[r + by]!.length < GRID.across) change(put(put(rows, r + by, 1, [...rows[r + by]!, cell]), r, 1));
    else change(put(put(rows, r, 1), r + by, 0, [cell]));
  };
  /** Whether it has nowhere to go that way. */
  const stuck = (r: number, by: -1 | 1) => rows[r]!.length === 1 && !rows[r + by];
  const show = (key: number, code: boolean) => setOpen((was) => new Set(code ? [...was, key] : [...was].filter((k) => k !== key)));
  // A row keeps its name while any box of it is there, so one that comes or goes beside them leaves the others as they are.
  const rowOf = useRef(new Map<number, number>()).current;
  const named = new Set<number>();
  const names = rows.map((row) => {
    const name = row.map((cell) => rowOf.get(cell.key)).find((one) => one !== undefined && !named.has(one)) ?? newKey();
    named.add(name);
    for (const cell of row) rowOf.set(cell.key, name);
    return name;
  });

  return (
    <div className="doc-grid">
      <div className="doc-grid-rows">
        {rows.map((row, r) => (
          <div key={names[r]} className="doc-grid-row">
            {row.map((cell, c) => (
              <GridCell key={cell.key} cell={cell} code={open.has(cell.key)} focus={cell.key === fresh} canEdit={canEdit} dark={dark} onCode={(code) => show(cell.key, code)} onChange={(to) => change(put(rows, r, 1, put(row, c, 1, { ...cell, ...to })))}>
                <Menu label={cell.name || "Box"} width={184} trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
                  <Item icon={InsertColumnLeftIcon} disabled={full || row.length >= GRID.across} onSelect={() => add(EMPTY, r, c)}>
                    Insert box left
                  </Item>
                  <Item icon={InsertColumnRightIcon} disabled={full || row.length >= GRID.across} onSelect={() => add(EMPTY, r, c + 1)}>
                    Insert box right
                  </Item>
                  <Item icon={InsertRowUpIcon} disabled={full} onSelect={() => add(EMPTY, r)}>
                    Insert box above
                  </Item>
                  <Item icon={InsertRowDownIcon} disabled={full} onSelect={() => add(EMPTY, r + 1)}>
                    Insert box below
                  </Item>
                  <Line />
                  <Sub icon={ArrowAllDirectionIcon} label="Move" width={136}>
                    <Item icon={ArrowLeft02Icon} disabled={c === 0} onSelect={() => along(r, c, c - 1)}>
                      Left
                    </Item>
                    <Item icon={ArrowRight02Icon} disabled={c === row.length - 1} onSelect={() => along(r, c, c + 1)}>
                      Right
                    </Item>
                    <Item icon={ArrowUp02Icon} disabled={stuck(r, -1)} onSelect={() => across(r, c, -1)}>
                      Up
                    </Item>
                    <Item icon={ArrowDown02Icon} disabled={stuck(r, 1)} onSelect={() => across(r, c, 1)}>
                      Down
                    </Item>
                  </Sub>
                  <Item icon={Copy01Icon} disabled={full} onSelect={() => (row.length < GRID.across ? add(cell, r, c + 1) : add(cell, r + 1))}>
                    Duplicate
                  </Item>
                  <Line />
                  <Item icon={Delete02Icon} danger onSelect={() => (rows.flat().length === 1 ? onRemove() : change(put(rows, r, 1, put(row, c, 1))))}>
                    Delete
                  </Item>
                </Menu>
              </GridCell>
            ))}
          </div>
        ))}
      </div>
      {canEdit && (
        <Menu
          label="Add a box"
          width={196}
          align="start"
          trigger={
            <button type="button" className="doc-grid-add">
              <Icon name={Add01Icon} />
              Add a box
            </button>
          }
        >
          <Item onSelect={() => add(EMPTY, rows.length)}>Empty</Item>
          <Line />
          {PIECES.map((piece) => (
            <Item key={piece.name} onSelect={() => add(piece, rows.length)}>
              {piece.name}
            </Item>
          ))}
        </Menu>
      )}
    </div>
  );
}

function GridCell({ cell, code, focus, canEdit, dark, onCode, onChange, children }: { cell: Cell; code: boolean; focus: boolean; canEdit: boolean; dark: boolean; onCode: (code: boolean) => void; onChange: (to: Partial<Cell>) => void; children: ReactNode }) {
  // What runs since Run was pressed; else it is shown with no script, a moment after the last key.
  const [ran, setRan] = useState<string>();
  const [shown, setShown] = useState(cell.html);
  useEffect(() => {
    const later = setTimeout(() => setShown(cell.html), 200);
    return () => clearTimeout(later);
  }, [cell.html]);
  const name = useRef<HTMLInputElement>(null);
  useRefusedCaret(name);
  const running = ran !== undefined;
  const others = namesOthers(cell.html);
  const run = () => (setRan(running ? undefined : cell.html), onCode(false));
  return (
    <section className="doc-grid-cell" aria-label={cell.name || "Box"}>
      <div className="doc-grid-head">
        <input ref={name} aria-label="Name" placeholder="Name" value={cell.name} maxLength={GRID.name} readOnly={!canEdit} autoComplete="off" onChange={(e) => onChange({ name: e.target.value })} />
        {(running || others || needsRun(cell.html)) && <IconButton icon={running ? StopIcon : PlayIcon} label={running ? "Stop" : others ? LATER : "Run"} aria-label={running ? "Stop" : "Run"} aria-description={!running && others ? LATER : undefined} onClick={run} />}
        <Tabs label={cell.name || "Box"} code={code} onCode={onCode} />
        {canEdit && children}
      </div>
      {/* It stays, hidden, under the code: what runs goes on running. */}
      <Frame className="doc-grid-stage" title={cell.name || "Box"} html={HEADS[dark ? "dark" : "light"] + (ran ?? shown)} running={running} dark={dark} />
      {code && <GridCode name={cell.name} html={cell.html} canEdit={canEdit} focus={focus} onType={(html) => onChange({ html })} />}
    </section>
  );
}

/** A box's HTML to type in. */
function GridCode({ name, html, canEdit, focus, onType }: { name: string; html: string; canEdit: boolean; focus: boolean; onType: (html: string) => void }) {
  const { area: field, text, type, forget: _, ...own } = useCodeText(html, !canEdit, onType);
  useRefusedCaret(field);
  useEffect(() => {
    if (focus) field.current?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <textarea
      ref={field}
      className="doc-grid-code"
      aria-label={`Code of ${name || "the box"}`}
      placeholder={'<button class="solid-btn">Create</button>'}
      value={text}
      readOnly={!canEdit}
      wrap="off"
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      onChange={(e) => type(e.target.value)}
      {...own}
    />
  );
}
