// @vitest-environment happy-dom
// appos-ui's diff rows (packages/appos-ui/src/diff.tsx, AUI-766): a diff past DIFF_ROWS draws only that many rows, and
// DIFF_ROWS more each time "Show 2,000 more rows" is pressed, so a big file, or a CodeStorage commit of several, and
// each press stay quick to draw. The button counts rows, hunks' headers too, in both of its numbers. And what a page of
// many files knows before it diffs one (diff-counts.ts): each file's lines, whether it's too large to diff, and the one
// rule for which boxes open. And a patch made elsewhere (a GitHub pull request's file, the Board's diff viewer) read
// into the same rows, and those rows side by side.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIFF_ROWS, DiffRows, lineDiff, patchLines, splitRows } from "appos-ui/diff";
import { collapsedBecause, DIFF_MAX, lineCounts, LONG_LINES, OPEN_FILES, openAtFirst, tooLargeToDiff } from "appos-ui/diff-counts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement;
function draw(before: string, after: string) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<DiffRows lines={lineDiff(before, after)!} />));
}
/** Rows drawn: each line, and each hunk's header. */
const rows = () => host.querySelector(".min-w-max")!.children.length;
const more = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Show "));
const text = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}\n`).join("");

// lineDiff gives up past its time limit on the clock (DIFF_MS), and on a loaded machine a diff of a few thousand lines
// can take that long. These tests are about the diff once made, so the clock stands still while they run; Bakeoff's
// files test the limit itself (bakeoff-files.test.tsx).
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));

afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("appos-ui's diff rows", () => {
  it("draws a diff past DIFF_ROWS that far, and DIFF_ROWS more on each press", () => {
    draw("", text(5000)); // a hunk's header and 5,000 lines: 5,001 rows
    expect(rows()).toBe(DIFF_ROWS);
    expect(more()!.textContent).toBe("Show 2,000 more rows, of 3,001 left");
    act(() => more()!.click());
    expect(rows()).toBe(2 * DIFF_ROWS);
    expect(more()!.textContent).toBe("Show 1,001 more rows, of 1,001 left");
    expect(host.textContent).not.toContain("line 4999");
    act(() => more()!.click());
    expect(rows()).toBe(5001);
    expect(more()).toBeUndefined();
    expect(host.textContent).toContain("line 4999");
  });

  it("counts rows in both of the button's numbers, on a diff of many hunks", () => {
    // 4,000 lines, every 12th changed: 334 hunks, each a header row and up to eight lines: 3,003 rows.
    const after = Array.from({ length: 4000 }, (_, i) => (i % 12 ? `line ${i}\n` : `changed ${i}\n`)).join("");
    expect(lineDiff(text(4000), after)!.filter((l) => l.kind === "hunk").length).toBe(334);
    draw(text(4000), after);
    expect(rows()).toBe(DIFF_ROWS);
    expect(more()!.textContent).toBe("Show 1,003 more rows, of 1,003 left");
    act(() => more()!.click());
    expect(rows()).toBe(DIFF_ROWS + 1003);
    expect(more()).toBeUndefined();
  });

  it("draws a diff within DIFF_ROWS whole, with nothing more to show", () => {
    draw("", text(DIFF_ROWS - 1));
    expect(rows()).toBe(DIFF_ROWS);
    expect(more()).toBeUndefined();
  });
});

describe("what a page of many changed files knows before it diffs one", () => {
  it("counts the lines only one side has, without diffing", () => {
    // A repeated line counts each time, a moved one not at all, and a last newline is no line of its own.
    expect(lineCounts("a\nb\nb\n", "b\na\nc\n")).toEqual({ add: 1, del: 1 });
    expect(lineCounts("", "a\nb")).toEqual({ add: 2, del: 0 });
    expect(lineCounts("a\n", "a")).toEqual({ add: 0, del: 0 });
    // It matches the diff's own count when nothing moved.
    const after = Array.from({ length: 3000 }, (_, i) => (i % 20 ? `line ${i}\n` : `changed ${i}\n`)).join("");
    const diff = lineDiff(text(3000), after)!;
    expect(lineCounts(text(3000), after)).toEqual({ add: diff.filter((l) => l.kind === "add").length, del: diff.filter((l) => l.kind === "del").length });
  });

  it("knows two texts too large to diff as lineDiff does: past DIFF_MAX characters together", () => {
    const half = "x".repeat(DIFF_MAX / 2);
    expect(tooLargeToDiff(half, half)).toBe(false);
    expect(lineDiff(half, half)).toEqual([]);
    expect(tooLargeToDiff(half, `${half}y`)).toBe(true);
    expect(lineDiff(half, `${half}y`)).toBeUndefined();
    expect(tooLargeToDiff("", `${half}${half}y`)).toBe(true);
    expect(lineDiff("", `${half}${half}y`)).toBeUndefined();
  });

  it("opens the first OPEN_FILES files in the page's order that aren't lockfiles, generated, uncounted, too large or long", () => {
    const small = (path: string) => ({ path, add: 2, del: 1 });
    const files = [
      { path: "pnpm-lock.yaml", add: 3, del: 3 },
      { path: "src/api.gen.ts", add: 1, del: 0, generated: true },
      { path: "logo.png" },
      { path: "dist/app.min.js", add: 1, del: 1, tooLarge: true },
      { path: "src/big.ts", add: LONG_LINES, del: 1 },
      ...Array.from({ length: OPEN_FILES + 3 }, (_, i) => small(`src/f${i}.ts`)),
    ];
    expect(files.slice(0, 5).map(collapsedBecause)).toEqual(["lockfile", "generated", "uncounted", "too large", "large"]);
    expect(collapsedBecause({ path: "src/edge.ts", add: LONG_LINES, del: 0 })).toBeUndefined();
    expect([...openAtFirst(files)]).toEqual(Array.from({ length: OPEN_FILES }, (_, i) => `src/f${i}.ts`));
    expect(openAtFirst([])).toEqual(new Set());
  });
});

describe("a patch made elsewhere, and rows side by side", () => {
  const PATCH = ["@@ -10,4 +10,5 @@ export function a() {", " keep", "-old one", "-old two", "+new one", "+new two", "+new three", " end", "\\ No newline at end of file", "@@ -40 +41,0 @@", "-gone"].join("\n");

  it("reads each hunk's header as written, then its lines with their numbers; the no-newline marker left out", () => {
    expect(patchLines(PATCH)).toEqual([
      { kind: "hunk", text: "@@ -10,4 +10,5 @@ export function a() {" },
      { kind: "same", text: "keep", old: 10, new: 10 },
      { kind: "del", text: "old one", old: 11 },
      { kind: "del", text: "old two", old: 12 },
      { kind: "add", text: "new one", new: 11 },
      { kind: "add", text: "new two", new: 12 },
      { kind: "add", text: "new three", new: 13 },
      { kind: "same", text: "end", old: 13, new: 14 },
      { kind: "hunk", text: "@@ -40 +41,0 @@" },
      { kind: "del", text: "gone", old: 40 },
    ]);
  });

  it("keeps a blank context line as a row, and leaves out anything before the first hunk", () => {
    expect(patchLines("junk\n@@ -1,2 +1,2 @@\n \n+x")).toEqual([
      { kind: "hunk", text: "@@ -1,2 +1,2 @@" },
      { kind: "same", text: "", old: 1, new: 1 },
      { kind: "add", text: "x", new: 2 },
    ]);
  });

  it("numbers a patch's lines as lineDiff numbers the same change", () => {
    const before = text(30);
    const after = before.replace("line 12\n", "line twelve\n").replace("line 20\n", "");
    const made = lineDiff(before, after)!;
    const patch = made.map((l) => (l.kind === "hunk" ? l.text : `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text}`)).join("\n");
    expect(patchLines(patch)).toEqual(made);
  });

  it("pairs removed lines with the added ones after them, in order, the longer run's rest beside nothing", () => {
    const rows = patchLines(PATCH);
    expect(splitRows(rows)).toEqual([
      { hunk: rows[0]!.text },
      { left: rows[1], right: rows[1] },
      { left: rows[2], right: rows[4] },
      { left: rows[3], right: rows[5] },
      { right: rows[6] },
      { left: rows[7], right: rows[7] },
      { hunk: rows[8]!.text },
      { left: rows[9] },
    ]);
  });
});
