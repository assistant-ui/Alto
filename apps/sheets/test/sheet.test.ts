// node --test apps/sheets/test/*.test.*
// What formulas compute (backend/src/sheet.ts, which the page and the LiveWorker both run): references and ranges,
// the functions, the errors a cell shows, circular references, numbers as typed and in formats; and what a paste or a
// sort does to a formula's references, the checks a change passes, and copy and paste's tab-separated text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRows, parseRows } from "../src/csv.ts";
import {
  applyChanges,
  checkChanges,
  clearing,
  display,
  evaluate,
  MAX_CHARS,
  MAX_INPUT,
  parseRange,
  rangeText,
  SheetError,
  shift,
  sorting,
  type Cells,
} from "../backend/src/sheet.ts";

/** A sheet from inputs by address. */
const sheet = (inputs: Record<string, string>): Cells => Object.fromEntries(Object.entries(inputs).map(([k, input]) => [k, { input }]));
/** Each address's value: an error as its code. */
function values(cells: Cells, ...keys: string[]) {
  const v = evaluate(cells);
  return keys.map((k) => {
    const x = v(k);
    return x instanceof SheetError ? x.code : x;
  });
}
const error = (cells: Cells, key: string) => {
  const x = evaluate(cells)(key);
  assert.ok(x instanceof SheetError, `${key} is an error`);
  return x;
};

test("references, ranges and arithmetic, in Excel's order", () => {
  const cells = sheet({ A1: "2", A2: "3", A3: "4", B1: "=A1+A2*A3", B2: "=(A1+A2)*A3", B3: "=-A1^2", B4: "=2^3^2", B5: "=A1&A2", B6: "=50%", B7: "=A1:A1*10", B8: '="3"+1' });
  assert.deepEqual(values(cells, "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8"), [14, 20, 4, 64, "23", 0.5, 20, 4]);
});

test("SUM, AVERAGE, MIN, MAX and COUNT take a range's numbers and leave its text and blanks out", () => {
  const cells = sheet({ A1: "10", A2: "x", A4: "30", A5: "TRUE", B1: "=SUM(A1:A5)", B2: "=AVERAGE(A1:A5)", B3: "=MIN(A1:A5)", B4: "=MAX(A:A)", B5: "=COUNT(A1:A5)", B6: "=SUM(A1, 5, TRUE)" });
  assert.deepEqual(values(cells, "B1", "B2", "B3", "B4", "B5", "B6"), [40, 20, 10, 30, 2, 16]);
  assert.deepEqual(values(sheet({ A1: "=AVERAGE(B1:B3)", A2: "=MAX(B1:B3)" }), "A1", "A2"), ["#DIV/0!", 0]);
});

test("IF takes only the branch it needs; ROUND rounds half away from zero as written; CONCAT joins row by row", () => {
  const cells = sheet({ A1: "1", B1: "2", A2: "3", B2: "4", C1: '=IF(A1>0, "yes", 1/0)', C2: "=IF(A1>5, 1)", C3: "=ROUND(1.005, 2)", C4: "=ROUND(-2.5)", C5: "=ROUND(1234, -2)", C6: '=CONCAT(A1:B2, "-", TRUE)', C7: "=concat(A1, B1)" });
  assert.deepEqual(values(cells, "C1", "C2", "C3", "C4", "C5", "C6", "C7"), ["yes", false, 1.01, -3, 1200, "1234-TRUE", "12"]);
});

test("each error shows its code and says why", () => {
  const cells = sheet({ A1: "=1/0", A2: "=NOPE(1)", A3: "=hello", A4: '="a"*2', A5: "=A1001", A6: "=1+", A7: "=IF(1)", A8: "=SUM(A1, 1)", A9: "=10^400", A10: '="unclosed' });
  assert.deepEqual(values(cells, "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"), ["#DIV/0!", "#NAME?", "#NAME?", "#VALUE!", "#REF!", "#ERROR!", "#N/A", "#DIV/0!", "#NUM!", "#ERROR!"]);
  assert.match(error(cells, "A2").message, /no function NOPE/);
  assert.match(error(cells, "A5").message, /A1001 is off the sheet/);
  assert.match(error(cells, "A7").message, /IF takes 2 or 3 arguments, not 1/);
});

test("circular references are #REF!, and so is what reads them; everything else computes", () => {
  const cells = sheet({ A1: "=B1+1", B1: "=C1+1", C1: "=A1+1", D1: "=D1", E1: "=A1*2", F1: "5", G1: "=F1*2", H1: "=SUM(H2:H3)", H2: "=H1" });
  assert.deepEqual(values(cells, "A1", "B1", "C1", "D1", "E1", "G1", "H1", "H2"), ["#REF!", "#REF!", "#REF!", "#REF!", "#REF!", 10, "#REF!", "#REF!"]);
  assert.equal(error(cells, "A1").message, "Circular reference: A1, B1, C1 read each other.");
  assert.equal(error(cells, "E1").message, "Circular reference: A1, B1, C1 read each other.", "a cell that reads the circle says which");
  assert.match(error(cells, "D1").message, /D1 reads itself/);
});

test("a chain of a thousand formulas computes, either way it runs", () => {
  const down: Record<string, string> = { A1: "1" };
  const up: Record<string, string> = { B1000: "1" };
  for (let r = 2; r <= 1000; r++) down[`A${r}`] = `=A${r - 1}+1`;
  for (let r = 999; r >= 1; r--) up[`B${r}`] = `=B${r + 1}+1`;
  assert.deepEqual(values(sheet({ ...down, ...up }), "A1000", "B1"), [1000, 1000]);
});

test("a cell shows its number as typed, a formula's to ten digits, and a format's way", () => {
  const cells: Cells = {
    A1: { input: "1,234.5" },
    A2: { input: "=0.1+0.2" },
    A3: { input: "1234.5", format: "number" },
    A4: { input: "0.125", format: "percent" },
    A5: { input: "=-1234.5", format: "currency" },
    A6: { input: "'00123" },
    A7: { input: "12%" },
    A8: { input: "=1/3" },
  };
  const v = evaluate(cells);
  assert.deepEqual(
    ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8"].map((k) => display(cells[k], v(k))),
    ["1,234.5", "0.3", "1,234.50", "12.50%", "-$1,234.50", "00123", "12%", "0.3333333333"],
  );
  assert.deepEqual([v("A1"), v("A6"), v("A7")], [1234.5, "00123", 0.12]);
});

test("a pasted or sorted formula's references move with it, except the fixed ones; off the sheet is #REF!", () => {
  assert.equal(shift("=A1+$B$2+C$3+$D4+SUM(A1:B2)+A:A", 1, 1), "=B2+$B$2+D$3+$D5+SUM(B2:C3)+B:B");
  assert.equal(shift("=A1*2", -1, 0), "=#REF!*2");
  assert.equal(shift('="A1"&A1', 2, 0), '="A1"&A3');
  assert.equal(shift("plain A1", 1, 1), "plain A1");
});

test("sort moves whole rows by a column's values, blanks last, formulas moved with their rows", () => {
  const cells = sheet({ A1: "Name", B1: "Price", A2: "tea", B2: "3", C2: "=B2*2", A3: "Cake", B3: "10", C3: "=B3*2", A4: "bun", B4: "1", C4: "=B4*2", A5: "jam" });
  const g = parseRange("A2:C5")!;
  applyChanges(cells, sorting(cells, g, 1));
  assert.deepEqual(["A2", "A3", "A4", "A5"].map((k) => cells[k]?.input), ["bun", "tea", "Cake", "jam"]);
  assert.deepEqual(["C2", "C3", "C4"].map((k) => cells[k]?.input), ["=B2*2", "=B3*2", "=B4*2"]);
  assert.deepEqual(values(cells, "C2", "C3", "C4"), [2, 6, 20]);
  assert.equal(cells.A1?.input, "Name", "rows outside the range stay");
  const byName = sheet({ A1: "b", A2: "B", A3: "a", A4: "2" });
  applyChanges(byName, sorting(byName, parseRange("A1:A4")!, 0, true));
  assert.deepEqual(["A1", "A2", "A3", "A4"].map((k) => byName[k]?.input), ["b", "B", "a", "2"], "text before numbers, case aside, ties kept in order");
});

test("a change sets only the fields it names; an emptied cell goes", () => {
  const cells: Cells = { A1: { input: "x", bold: true } };
  assert.deepEqual(applyChanges(cells, { A1: { input: "y" }, B1: { format: "currency" } }), { A1: { input: "y", bold: true }, B1: { input: "", format: "currency" } });
  assert.deepEqual(applyChanges(cells, { A1: { input: "", bold: false } }), { A1: null });
  assert.equal(cells.A1, undefined);
  assert.deepEqual(applyChanges(cells, clearing(cells, parseRange("B:B")!)), { B1: null });
  assert.deepEqual(cells, {});
});

test("a change past the limits is refused, every problem named at once", () => {
  const { problems } = checkChanges({}, { ZZ1: "x", A1001: "x", B2: { input: "1", bold: "yes", format: "pink", color: "red" }, C3: "x".repeat(MAX_INPUT + 1), D4: [] });
  assert.deepEqual(problems, [
    `"ZZ1" isn't a cell on the sheet: write an address from A1 to Z1000.`,
    `"A1001" isn't a cell on the sheet: write an address from A1 to Z1000.`,
    `B2: a cell has input, bold and format, not "color".`,
    "B2: bold is true or false.",
    'B2: format is "number", "percent", "currency" or null, not "pink".',
    `C3: a cell holds at most ${MAX_INPUT} characters; this is ${MAX_INPUT + 1}.`,
    "D4: write a cell as its input (text, a number, true or false) or as { input, bold, format }.",
  ]);
  const full: Cells = {};
  for (let r = 1; r <= Math.ceil(MAX_CHARS / MAX_INPUT); r++) full[`A${r}`] = { input: "x".repeat(MAX_INPUT) };
  assert.match(checkChanges(full, { B1: "one more" }).problems.join(), /at most 1000000 characters in all its cells/);
  assert.deepEqual(checkChanges(full, { A1: "shorter" }).problems, [], "replacing a cell frees what it held");
  assert.deepEqual(checkChanges({}, { a1: 12, B1: true, C1: null }).changes, { A1: { input: "12" }, B1: { input: "TRUE" }, C1: { input: "" } });
});

test("ranges as people write them", () => {
  assert.deepEqual(["b3", "A1:C9", "C9:A1", "A:C", "2:5", "$A$1:$B$2"].map((t) => rangeText(parseRange(t)!)), ["B3", "A1:C9", "A1:C9", "A:C", "2:5", "A1:B2"]);
  assert.deepEqual(["", "A0", "AA1", "A1:B2:C3", "1:1001", "hello"].map(parseRange), [undefined, undefined, undefined, undefined, undefined, undefined]);
});

test("tab-separated text as Google Sheets and Excel copy it, and CSV, in and out", () => {
  assert.deepEqual(parseRows('Name\tNote\r\nTea\t"two\nlines"\r\n\t"say ""hi"""\n', "\t"), [
    ["Name", "Note"],
    ["Tea", "two\nlines"],
    ["", 'say "hi"'],
  ]);
  assert.deepEqual(parseRows('﻿a,b\n"1,5",2', ","), [
    ["a", "b"],
    ["1,5", "2"],
  ]);
  const rows = [
    ["a,b", 'q"', "line\nbreak", " pad", "plain"],
    ["", "", "", "", ""],
  ];
  assert.deepEqual(parseRows(formatRows(rows, ","), ","), rows);
  assert.equal(formatRows([["x", "y\tz"]], "\t"), 'x\t"y\tz"');
});
