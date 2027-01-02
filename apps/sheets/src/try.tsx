// Try numbers: sliders on the sheet's plain numbers, to see at once what they do to its results. All of it is this
// page's own: the numbers tried are laid over the page's copy of the cells (`cells` below) for drawing, nothing goes
// to the file, and nobody else sees it. Keep hands them to the page's perform() as one ordinary change of cells, so it
// is one step to undo; Back, Close or leaving the page forgets them.
//
// What is tried is in one of three states, and everything the panel shows and takes follows from it:
//   trying    sliders and fields work; Keep once a number is other than the sheet's
//   keeping   Keep is on its way to the file: the numbers stand still, compared with the sheet as it was, and only Back
//             works. The file takes them, and the panel closes; or it refuses them. Closed before that, or offline, where
//             they wait with the page's other changes, they are set aside (`away`) until the file answers.
//   refused   as trying, with the reason on top, until a number is changed or Keep is pressed again. Numbers that were
//             set aside come back like this: in the panel, beside those tried there by then.
//
//   A number   a cell with a plain number, its slider's range and step, and the number tried (`to`) once it is moved
//   A result   a formula to follow: what it shows with the numbers tried, and the change from what the sheet has now
//
// The sheet goes on meanwhile. A number nobody is trying follows its cell. One being tried stays as it was put when
// somebody else changes the cell: a line says so, and Keep writes over it, as the last change of a cell always wins.
// What the person writes in the cell themselves takes its slider along (wrote). Cells are followed when rows move, and
// one that is deleted, sorted away or no longer a plain number says so in its place.
import { Cancel01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { Field, Fold, IconButton, Panel, Scrubber, selectAll, TextField } from "alto-ui/kit";
import { useDeferredValue, useEffect, useMemo, useReducer, useRef, useState, type FocusEvent } from "react";
import {
  addr,
  addrAfter,
  display,
  calculator,
  currencies,
  currencyOf,
  formatNumber,
  inRange,
  isFormula,
  literal,
  movesSince,
  parseAddr,
  narrow,
  parseNumber,
  rangeText,
  reads,
  SheetError,
  shift,
  shiftDecimal,
  spelling,
  type Cell,
  type Cells,
  type Changes,
  type Moves,
  type Range,
  type Value,
  type Values,
} from "../shared/sheet";

/** A slider's ends and step, in the cell's own value (5% is 0.05). */
type Ruler = { min: number; max: number; step: number };
/** `key` was the cell's address when the sheet had had `n` row moves. `from`: what the cell held when it was first moved to `to`. `said`: its name and `to`, to say when the cell is gone. */
type Num = Ruler & { id: number; key: string; n: number; to?: number; from?: string; said?: string };
/**
 * `results`: the formulas picked by hand; without, the ones resultsOf finds. `why`: why it was refused. `before`: while
 * keeping, each result shown and what it was, as the sheet has the numbers tried by then.
 */
type Trying = { id: number; state: "trying" | "keeping" | "refused"; why?: string; nums: Num[]; results?: At[]; before?: (At & { was: Value })[] };
type At = { key: string; n: number };
/** What the panel shows, and what was set aside while the file has yet to answer for it, or answered while the panel was keeping others. */
type Tries = { shown?: Trying; away: Trying[] };

/** The sliders a selection of many numbers starts with at most, and the results shown until somebody picks their own. */
const FIRST_NUMS = 6;
const FIRST_RESULTS = 5;

/** The number a cell holds, if it holds one as typed: not a formula's, and not text. */
export function plainNumber(cell: Cell | undefined): number | undefined {
  const v = cell && !isFormula(cell.input) ? literal(cell.input) : undefined;
  return typeof v === "number" ? v : undefined;
}

const isPercent = (cell: Cell) => cell.format === "percent" || (!cell.format && narrow(cell.input).endsWith("%"));
/** Without the last digits a step in binary leaves (0.1 + 0.2). */
const tidy = (n: number) => Number(n.toPrecision(12));

/** `n` typed the way the cell's number was: 6.5% for 5%, $1,300 for $1,200, 1.300,50 € for 1.200,00 €. */
function typed(n: number, like: string): string {
  like = narrow(like);
  const percent = like.endsWith("%");
  const currency = currencyOf(like);
  const was = spelling(like);
  const size = Math.abs(n);
  const grouped = was?.grouped || (!!currency && Math.abs(parseNumber(like) ?? 0) < 1000);
  // Keep needs up to 17 significant digits. Let the formatter scale percentages so even 1e308 reads back unchanged.
  const digits =
    percent || grouped
      ? size.toLocaleString("en-US", {
          style: percent ? "percent" : "decimal",
          maximumSignificantDigits: 17,
          useGrouping: grouped,
          // Match String's cutoffs of 1e21 and 1e-6 after scaling.
          notation: percent && (size >= 1e19 || (size > 0 && size < 1e-8)) ? "scientific" : "standard",
        })
      : size;
  const minus = n < 0 || Object.is(n, -0) ? "-" : "";
  const write = (text: string) => (currency.startsWith(" ") ? `${minus}${text}${currency}` : `${minus}${currency}${text}`);
  // With a fourth decimal where three would be thousands, and with a point where a comma would make it another number.
  const points = [`${digits}`, `${digits}0`];
  const commas = was?.comma ? points.map((text) => text.replace(/[.,]/g, (mark) => (mark === "." ? "," : "."))) : [];
  return [...commas, ...points].map(write).find((text) => parseNumber(text) === n) ?? write(points[0]!);
}

const withNumber = (cell: Cell, n: number): Cell => ({ ...cell, input: typed(n, cell.input) });
/** `n` as the cell would show it. */
const shown = (cell: Cell, n: number) => display(withNumber(cell, n), n);

/** The first round number at or over `n`. */
function round(n: number): number {
  const power = 10 ** Math.floor(Math.log10(n));
  return tidy(([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * power >= n * (1 - 1e-9)) ?? 10) * power);
}

/**
 * A range and a step to start with: from 0 to about twice the number, in a hundred steps or more, on which the number
 * itself lies if up to a thousand allow it. Whole numbers and money of 100 and more go in whole steps; a percentage
 * under 100% stays there.
 */
export function rulerFor(cell: Cell, n: number): Ruler {
  const percent = isPercent(cell);
  const money = cell.format === "currency" || !!currencyOf(cell.input);
  const whole = !percent && Number.isInteger(n) && (money ? Math.abs(n) >= 100 : cell.format !== "number");
  const size = Math.abs(n) || (percent ? 0.05 : 50);
  let max = Math.min(round(2 * Math.max(size, 1e-300)), 1e308);
  if (percent && size < 1) max = Math.min(max, 1);
  if (whole) max = Math.max(max, 10);
  const smallest = whole ? 1 : money ? 0.01 : 0;
  let step: number | undefined;
  for (let power = Math.floor(Math.log10(max / 100)); step === undefined && 10 ** power * 1001 > max / 5; power--)
    for (const k of [5, 2, 1]) {
      const s = tidy(k * 10 ** power);
      if (s > max / 100 || s < smallest || max / s > 1000 + 1e-6) continue;
      if (Math.abs(n / s - Math.round(n / s)) < 1e-6) {
        step = s;
        break;
      }
    }
  const usual = 10 ** Math.floor(Math.log10(max / 100));
  step ??= Math.max(smallest, tidy(([5, 2, 1].find((k) => k * usual <= max / 100 * (1 + 1e-9)) ?? 1) * usual));
  return n < 0 ? { min: -max, max: 0, step } : { min: 0, max, step };
}

/** What `from` changes in the sheet: every formula that reads one of these cells, or one that does, by the sheet's rows; and whether another formula reads a cell. */
function following(cells: Cells, from: string[]): { all: string[]; read: (key: string) => boolean } {
  const byCell = new Map<string, string[]>();
  const byRange = new Map<string, { g: Range; keys: string[] }>();
  for (const [key, cell] of Object.entries(cells))
    for (const { g } of reads(cell.input)) {
      if (g.r1 === g.r2 && g.c1 === g.c2) {
        const at = addr(g.r1, g.c1);
        const keys = byCell.get(at);
        if (keys) keys.push(key);
        else byCell.set(at, [key]);
      } else {
        const name = rangeText(g);
        const range = byRange.get(name);
        if (range) range.keys.push(key);
        else byRange.set(name, { g, keys: [key] });
      }
    }
  const waiting = new Map(byRange);
  const seen = new Set<string>();
  const queue = [...from];
  for (let i = 0; i < queue.length; i++) {
    const at = parseAddr(queue[i]!);
    const next = [...(byCell.get(queue[i]!) ?? [])];
    if (at)
      for (const [name, { g, keys }] of waiting) {
        if (!inRange(g, at.r, at.c)) continue;
        next.push(...keys);
        // Every formula that reads it is on the list now.
        waiting.delete(name);
      }
    for (const key of next) {
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(key);
    }
  }
  const read = (key: string) => {
    const at = parseAddr(key);
    if (byCell.has(key)) return true;
    for (const { g } of byRange.values()) if (at && inRange(g, at.r, at.c)) return true;
    return false;
  };
  return { all: inOrder([...seen].filter((key) => !from.includes(key))), read };
}

function inOrder(keys: string[]): string[] {
  const place = (key: string) => {
    const p = parseAddr(key)!;
    return p.r * 100 + p.c;
  };
  return keys.sort((a, b) => place(a) - place(b));
}

/**
 * The results people most likely look at when these numbers change: formulas that stand alone rather than in a column
 * or row filled with the same one, bold ones first, then those nothing else is worked out from, and last the one such a
 * column begins with. In the sheet's order.
 */
export function resultsOf(cells: Cells, from: string[]): string[] {
  const { all, read } = following(cells, from);
  const alone = all.filter((key) => {
    const { r, c } = parseAddr(key)!;
    return ![[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dr, dc]) => {
      const beside = r + dr! >= 0 && c + dc! >= 0 ? cells[addr(r + dr!, c + dc!)] : undefined;
      return beside && isFormula(beside.input) && shift(beside.input, -dr!, -dc!) === cells[key]!.input;
    });
  });
  const filled = new Set(all);
  for (const key of alone) filled.delete(key);
  /** The first of a column or row that goes on with the same formula: a schedule's first month. */
  const begins = (key: string) => {
    const { r, c } = parseAddr(key)!;
    return filled.has(addr(r + 1, c)) || filled.has(addr(r, c + 1));
  };
  const picks = (alone.length ? alone : all).map((key) => ({ key, rank: cells[key]!.bold ? 0 : begins(key) ? 3 : read(key) ? 2 : 1 }));
  return inOrder(picks.sort((a, b) => a.rank - b.rank).slice(0, FIRST_RESULTS).map(({ key }) => key));
}

/**
 * What to call each cell: the text at its left, or else above it; both where the row holds several numbers, or two of
 * the cells would have the same name. Its address where there is no text.
 */
function namesOf(cells: Cells, values: Values, keys: string[]): Map<string, string> {
  const text = (r: number, c: number) => {
    const v = cells[addr(r, c)] && values(addr(r, c));
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  const found = keys.map((key) => {
    const p = parseAddr(key)!;
    let [left, above]: (string | undefined)[] = [];
    let table = false;
    for (let c = p.c - 1; c >= 0 && !left; c--) {
      left = text(p.r, c);
      table ||= !left && !!cells[addr(p.r, c)];
    }
    for (let r = p.r - 1; r >= 0 && !above; r--) above = text(r, p.c);
    table ||= !!cells[addr(p.r, p.c + 1)] && !text(p.r, p.c + 1);
    return { key, left, above, table };
  });
  return new Map(
    found.map(({ key, left, above, table }) => {
      const twice = found.some((other) => other.key !== key && other.left === left);
      return [key, left && above && (table || twice) ? `${left}, ${above}` : (left ?? above ?? key)];
    }),
  );
}

/** How a result moved, from `was` to `now`: "+$120.00 (+8.20%)", "+1.50 points" for a percentage; what it was, for anything but numbers. */
function change(cell: Cell, was: Value, now: Value, currency?: string): string {
  if (was === now) return "No change";
  if (typeof was !== "number" || typeof now !== "number") {
    const [before, after] = [display(cell, was, currency), display(cell, now, currency)];
    return before === after ? "No change" : `Was ${before || "empty"}`;
  }
  const by = now - was;
  if (!Number.isFinite(by)) return `Was ${display(cell, was, currency)}`;
  const size = Math.max(Math.abs(was), Math.abs(now));
  let delta = Math.abs(by);
  if (delta <= 1e-9 * size && display(cell, was, currency) === display(cell, now, currency)) return "No change";
  if (!cell.format && !Number.isSafeInteger(delta)) {
    // Subtraction loses leading digits. Keep the decimal places the larger result has at 15 significant digits.
    const places = 14 - Math.floor(Math.log10(size));
    const rounded = shiftDecimal(Math.round(shiftDecimal(delta, places)), -places);
    if (rounded > 0 && Number.isFinite(rounded)) delta = rounded;
  }
  const sign = by < 0 ? "-" : "+";
  const amount = `${sign}${display(cell, delta, currency)}`;
  if (cell.format === "percent") return amount.replace("%", " points");
  const ratio = Math.abs(by / was);
  return Number.isFinite(ratio) ? `${amount} (${sign}${formatNumber(ratio, "percent")})` : amount;
}

/** The numbers a refusal gave back are shown as soon as the panel isn't keeping others: alone, or beside those tried in it. */
function shownAgain(tries: Tries, here: (at: At) => string | undefined): Tries {
  const back = tries.shown?.state === "keeping" ? undefined : tries.away.find((t) => t.state === "refused");
  if (!back) return tries;
  const away = tries.away.filter((t) => t !== back);
  if (!tries.shown) return shownAgain({ shown: back, away }, here);
  // A number tried there by now stays; a slider nobody moved yet makes way for the number that came back, and goes with its cell.
  const at = (nums: Num[]) => new Set(nums.flatMap((num) => (num.to === undefined ? [] : (here(num) ?? []))));
  const there = at(tries.shown.nums);
  const nums = back.nums.filter((num) => num.to !== undefined && !there.has(here(num) ?? ""));
  const came = at(nums);
  const stay = tries.shown.nums.filter((num) => num.to !== undefined || (here(num) !== undefined && !came.has(here(num)!)));
  return shownAgain({ shown: { ...tries.shown, state: "refused", why: back.why, nums: [...stay, ...nums] }, away }, here);
}

/** The numbers being tried, and the sheet with them in it, to draw. */
export function useTrying(cells: Cells, values: Values, moves: Moves) {
  const [tries, setTries] = useState<Tries>({ away: [] });
  const trying = tries.shown;
  /** Where a cell is now; undefined when its row was deleted, or sorted with others. */
  const here = ({ key, n }: At) => {
    const since = movesSince(moves, n);
    return since && addrAfter(key, since);
  };
  /** The same as last drawn, for an answer that comes later. */
  const latest = useRef(here);
  latest.current = here;
  const ids = useRef(0);
  /** What was tried and isn't the sheet's. Nothing while keeping: the sheet has it. */
  const put = (t: Trying | undefined): Changes => {
    const changes: Changes = {};
    if (t?.state === "keeping") return changes;
    for (const num of t?.nums ?? []) {
      const key = num.to === undefined ? undefined : here(num);
      const n = key && plainNumber(cells[key]);
      if (key && n !== undefined && n !== num.to) changes[key] = { input: typed(num.to!, cells[key]!.input) };
    }
    return changes;
  };
  // A big sheet takes longer to work out than a slider to move: the slider goes ahead, and the sheet catches up with it.
  const late = useDeferredValue(trying);
  const tried = useMemo(() => {
    const changes = Object.entries(put(late));
    if (!changes.length) return cells;
    const next = { ...cells };
    for (const [key, { input }] of changes) next[key] = { ...cells[key]!, input: input! };
    return next;
  }, [cells, late, moves]);
  const [calculate] = useState(calculator);
  const triedValues = useMemo(() => (tried === cells ? values : calculate(tried)), [tried, cells, values, calculate]);
  const signOf = useMemo(() => currencies(tried), [tried]);
  const changes = put(trying);
  /** Changes what is shown, unless it is on its way: then it stands still. A reason for a refusal goes with the next change. */
  const change = (to: (t: Trying) => Partial<Trying>) =>
    setTries((all) => (all.shown && all.shown.state !== "keeping" ? { ...all, shown: { ...all.shown, state: "trying", why: undefined, ...to(all.shown) } } : all));
  const update = (key: string, to: Partial<Num> | undefined) => change((t) => ({ nums: t.nums.flatMap((num) => (here(num) === key ? (to ? [{ ...num, ...to }] : []) : [num])) }));
  const slider = (key: string): Num => ({ id: ++ids.current, key, n: moves.n, ...rulerFor(cells[key]!, plainNumber(cells[key])!) });
  return {
    trying,
    /** The sheet as it is drawn: with the numbers tried. */
    cells: tried,
    values: triedValues,
    signOf,
    /** What Keep writes: nothing while no number is other than the sheet's. */
    changes,
    changed: Object.keys(changes).length > 0,
    here,
    /** The sheet's count of row moves, which addresses named now are right for. */
    n: moves.n,
    /** Opens with a slider for each plain number among `keys`, up to FIRST_NUMS. */
    start: (keys: string[]) => {
      const nums = keys.filter((key) => plainNumber(cells[key]) !== undefined).slice(0, FIRST_NUMS).map(slider);
      setTries((all) => ({ ...all, shown: { id: ++ids.current, state: "trying", nums } }));
    },
    /** Closes the panel: what was tried is forgotten, or set aside while it is on its way. */
    stop: () => setTries(({ shown, away }) => shownAgain({ away: shown?.state === "keeping" ? [...away, shown] : away }, latest.current)),
    /** Keep: `sent` is the file's answer to what is shown, `before` what its results were. */
    keep: (sent: Promise<unknown>, before: Trying["before"], why: (e: unknown) => string) => {
      if (!trying) return;
      const { id } = trying;
      const now = (t: Trying): Trying => ({ ...t, state: "refused", before: undefined });
      setTries((all) => ({ ...all, shown: { ...trying, state: "keeping", why: undefined, before } }));
      sent.then(
        () => setTries(({ shown, away }) => shownAgain({ shown: shown?.id === id ? undefined : shown, away: away.filter((t) => t.id !== id) }, latest.current)),
        (e: unknown) => {
          const reason = why(e);
          setTries(({ shown, away }) =>
            shownAgain({ shown: shown?.id === id ? { ...now(shown), why: reason } : shown, away: away.map((t) => (t.id === id ? { ...now(t), why: reason } : t)) }, latest.current),
          );
        },
      );
    },
    add: (key: string) => change((t) => ({ nums: [...t.nums, slider(key)] })),
    update,
    follow: (keys: string[]) => change(() => ({ results: keys.map((key) => ({ key, n: moves.n })) })),
    /** Takes off a number whose cell can't be followed any more. */
    drop: (num: Num) => change((t) => ({ nums: t.nums.filter((other) => other !== num) })),
    /** The person wrote these cells themselves: the numbers tried in the ones whose input they changed are over, in whatever state. */
    wrote: (changes: Changes) => {
      const over = (t: Trying): Trying => ({ ...t, nums: t.nums.map((num) => (changes[here(num) ?? ""]?.input === undefined ? num : { ...num, to: undefined, from: undefined })) });
      const hit = (t: Trying) => t.nums.some((num) => num.to !== undefined && changes[here(num) ?? ""]?.input !== undefined);
      setTries(({ shown, away }) => ({ shown: shown && { ...over(shown), ...(shown.state === "refused" && hit(shown) && { state: "trying", why: undefined }) }, away: away.map(over) }));
    },
  };
}

/** The panel with the sliders and what they do. `values`: the sheet's own; `active`: the selected cell, which can be added, unless `pickAgain` says that its row was taken away. */
export function TryPanel({ trial, cells, values, active, pickAgain, canEdit, onKeep, onBack }: { trial: ReturnType<typeof useTrying>; cells: Cells; values: Values; active: string; pickAgain: () => boolean; canEdit: boolean; onKeep: (before: Trying["before"]) => void; onBack: () => void }) {
  const { trying, here, signOf } = trial;
  const keeping = trying?.state === "keeping";
  const [open, setOpen] = useState<string>();
  // A phone's keyboard leaves the panel little room (in Alto the page ends above it, on its own it lies over the page): while
  // a field is typed in, the panel goes up, and its slider to the top. It comes down a moment after, so that a press that
  // ends the typing lands where it was aimed.
  const [typing, setTyping] = useState<Element>();
  const onFocus = (e: FocusEvent) => {
    if (e.target.matches("input[type=text], input:not([type])") && matchMedia("(pointer: coarse)").matches) setTyping(e.target.closest(".try-num") ?? undefined);
    look();
  };
  const [, look] = useReducer((n: number) => n + 1, 0);
  // Whatever ended the typing: another control, the field gone, the numbers on their way.
  const ended = !!typing && !(typing.contains(document.activeElement) && document.activeElement!.matches("input:not([type=range])"));
  useEffect(() => {
    if (!ended) return;
    const down = setTimeout(() => setTyping(undefined), 300);
    return () => clearTimeout(down);
  }, [ended]);
  useEffect(() => void typing?.scrollIntoView({ block: "start" }), [typing]);
  const nums = (trying?.nums ?? []).map((num) => {
    const key = here(num);
    const n = key && plainNumber(cells[key]);
    return { num, key: n === undefined || n === "" ? undefined : key, now: typeof n === "number" ? n : 0 };
  });
  const keys = nums.flatMap(({ key }) => key ?? []);
  const found = useMemo(() => resultsOf(cells, keys), [cells, keys.join()]);
  const results = trying?.before ? trying.before.flatMap((r) => here(r) ?? []).filter((key) => cells[key]) : trying?.results ? trying.results.flatMap((r) => here(r) ?? []).filter((key) => cells[key] && isFormula(cells[key].input)) : found;
  const names = useMemo(() => namesOf(cells, values, [...new Set([...keys, ...results])]), [cells, values, keys.join(), results.join()]);
  /** Tries `to` for a number; back at the sheet's own, it isn't tried any more and follows its cell. */
  const put = (key: string, cell: Cell, num: Num, to: number, more?: Partial<Ruler>) =>
    trial.update(key, to === plainNumber(cell) ? { ...more, to: undefined, from: undefined, said: undefined } : { ...more, to, from: num.to === undefined ? cell.input : num.from, said: `${names.get(key)} ${shown(cell, to)}` });
  /** What a result is compared with: the sheet, or while keeping, the sheet as it was. */
  const was = new Map(trying?.before?.map((r) => [here(r), r.was]));
  const canSlide = !keys.includes(active) && plainNumber(cells[active]) !== undefined;
  const canFollow = !results.includes(active) && !!cells[active] && isFormula(cells[active].input);
  return (
    <Panel
      name="Try numbers"
      top={typing ? "104px" : "46%"}
      onClose={onBack}
      foot={
        canEdit && (
          <>
            <button type="button" className="muted-btn" onClick={onBack}>
              Back
            </button>
            <button type="button" className="solid-btn" disabled={!trial.changed} onClick={() => onKeep(results.map((key) => ({ key, n: trial.n, was: values(key) })))}>
              Keep
            </button>
          </>
        )
      }
    >
      {trying?.why && (
        <p role="alert" className="sheet-error">
          {trying.why}
          {nums.some(({ num }) => num.to !== undefined) && " Your numbers are still here."}
        </p>
      )}
      <section className="panel-part" aria-label="Numbers" inert={keeping} onFocus={onFocus} onBlur={() => setTimeout(look)}>
        {nums.map(({ num, key, now }) => {
          if (!key)
            return (
              <div key={num.id} className="try-gone">
                <p className="panel-none">{num.said ?? num.key}: its cell was deleted or sorted, or isn't a plain number any more.</p>
                <IconButton icon={Cancel01Icon} label="Take off" onClick={() => trial.drop(num)} />
              </div>
            );
          const cell = cells[key]!;
          const name = names.get(key)!;
          const value = num.to ?? now;
          const to = (n: number) => put(key, cell, num, n);
          const isOpen = open === key;
          return (
            <div key={num.id} className="try-num">
              <div className="try-slider">
                <Scrubber
                  label={name}
                  value={value}
                  min={Math.min(num.min, value)}
                  max={Math.max(num.max, value)}
                  step={num.step}
                  format={(n) => shown(cell, n)}
                  onChange={(n) => to(tidy(n))}
                />
                <IconButton icon={MoreHorizontalIcon} label={`Value and range of ${name}`} on={isOpen} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : key)} />
              </div>
              <Fold open={isOpen}>
                <div className="try-range">
                  <div className="panel-two">
                    <Entry label="Value" cell={cell} n={value} minus={num.min < 0} onTake={to} />
                    <Entry label="Step" cell={cell} n={num.step} check={(n) => (n > 0 ? undefined : "Over 0")} onTake={(step) => trial.update(key, { step })} />
                    <Entry label="From" cell={cell} n={num.min} minus check={(n) => (n < num.max ? undefined : `Under ${shown(cell, num.max)}`)} onTake={(min) => (value < min ? put(key, cell, num, min, { min }) : trial.update(key, { min }))} />
                    <Entry label="To" cell={cell} n={num.max} minus={num.min < 0} check={(n) => (n > num.min ? undefined : `Over ${shown(cell, num.min)}`)} onTake={(max) => (value > max ? put(key, cell, num, max, { max }) : trial.update(key, { max }))} />
                  </div>
                  <button type="button" className="muted-btn" onClick={() => trial.update(key, undefined)}>
                    Take {key} off
                  </button>
                </div>
              </Fold>
              {!keeping && num.to !== undefined && num.from !== cell.input && now !== num.to && (
                <p className="panel-none" role="status">
                  {key} was changed to {shown(cell, now)} in the sheet meanwhile.{canEdit && " Keep writes over that."}
                </p>
              )}
            </div>
          );
        })}
        {canSlide && !keeping && (
          <button type="button" className="muted-btn" onClick={() => pickAgain() || trial.add(active)}>
            Add a slider for {active}
          </button>
        )}
      </section>
      {!!results.length && (
        <section className="panel-part" aria-label="Results" inert={keeping}>
          <ul className="try-results">
            {results.map((key) => {
              const cell = cells[key]!;
              const now = trial.values(key);
              return (
                <li key={key}>
                  <span>{names.get(key)}</span>
                  <output className={now instanceof SheetError ? "sheet-error" : undefined}>{display(cell, now, signOf(key))}</output>
                  <small>{key}</small>
                  <small>{change(cell, was.has(key) ? was.get(key)! : values(key), now, signOf(key))}</small>
                  <IconButton icon={Cancel01Icon} label={`Take ${key} off`} onClick={() => trial.follow(results.filter((other) => other !== key))} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="panel-part">
        {canFollow && !keeping && (
          <button type="button" className="muted-btn" onClick={() => pickAgain() || trial.follow([...results, active])}>
            Follow {active}
          </button>
        )}
        <p className="panel-none">
          {keeping ? "On its way to the file." : !keys.length ? "Select a cell with a number to get a slider for it." : !results.length ? "Select a formula to see what the numbers do to it." : canEdit ? "Only you see this until you keep it." : "Only you see this. Nothing is changed in the sheet."}
        </p>
        {typing && <div style={{ height: "50dvh" }} />}
      </section>
    </Panel>
  );
}

/** A number of a slider's, typed as in its cell. In a percent cell 6 is 6%. Taken with Enter or on leaving the field; Escape puts it back. `minus`: it may be under 0, which a phone's number keys can't write. */
function Entry({ label, cell, n, minus, check, onTake }: { label: string; cell: Cell; n: number; minus?: boolean; check?: (n: number) => string | undefined; onTake: (n: number) => void }) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  const percent = isPercent(cell);
  const text = typed(n, percent ? "%" : cell.input);
  const take = () => {
    if (draft === undefined || draft === text) return setDraft(undefined);
    const input = narrow(draft);
    const to = parseNumber(percent && !input.endsWith("%") ? `${input}%` : input);
    const wrong = to === undefined ? "Not a number" : check?.(to);
    setError(wrong);
    if (wrong) return;
    setDraft(undefined);
    onTake(to!);
  };
  return (
    <Field label={label} error={error}>
      <TextField
        value={draft ?? text}
        inputMode={minus ? "text" : "decimal"}
        spellCheck={false}
        onMouseDown={selectAll}
        onFocus={({ target }) => {
          target.select();
          // A tap puts the caret in after the focus.
          setTimeout(() => document.activeElement === target && target.select());
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={take}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !composing(e) && !commitFirst(e)) take();
          else if (escapes(e) && draft !== undefined) {
            // Only the field's own: the panel closes on the next one.
            e.stopPropagation();
            setDraft(undefined);
            setError(undefined);
          }
        }}
      />
    </Field>
  );
}
