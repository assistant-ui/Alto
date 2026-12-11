// @vitest-environment happy-dom
// appos-ui's diff rows (packages/appos-ui/src/diff.tsx, AUI-766): a diff past DIFF_ROWS draws only that many rows, and
// DIFF_ROWS more each time "Show 2,000 more rows" is pressed, so a big file, or a CodeStorage commit of several, and
// each press stay quick to draw. The button counts rows, hunks' headers too, in both of its numbers. And what a page of
// many files knows before it diffs one (diff-counts.ts): each file's lines, whether it's too large to diff, and the one
// rule for which boxes open. And a patch made elsewhere (a GitHub pull request's file, the Board's diff viewer) read
// into the same rows, and those rows side by side. And what the rows show past the lines (AUI-821, from Blueprints' own
// renderer): a changed line's words marked within a time budget, each row's kind and place in the new text, each hunk's
// header in words, and the tally of lines added and removed, shown one way (LineCounts).
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIFF_ROWS, DiffRows, LineCounts, lineDiff, patchLines, splitRows, tally, type DiffLine } from "appos-ui/diff";
import { collapsedBecause, DIFF_MAX, lineCounts, LONG_LINES, OPEN_FILES, openAtFirst, tooLargeToDiff } from "appos-ui/diff-counts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement;
function draw(before: string, after: string) {
  drawLines(lineDiff(before, after)!);
}
function drawLines(lines: DiffLine[]) {
  drawNode(<DiffRows lines={lines} />);
}
function drawNode(node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
/** Rows drawn: each line, and each hunk's header. */
const rows = () => host.querySelectorAll("[data-kind]").length;
const more = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Show "));
const text = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}\n`).join("");

// lineDiff gives up past its time limit on the clock (DIFF_MS), and on a loaded machine a diff of a few thousand lines
// can take that long. These tests are about the diff once made, so the clock stands still while they run; Bakeoff's
// files test the limit itself (bakeoff-files.test.tsx).
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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

describe("a changed line's words, and what each row says", () => {
  /** Each row of a kind: its text, the words it marks in [brackets]. */
  const marked = (kind: string) =>
    [...host.querySelectorAll(`[data-kind="${kind}"] > :last-child`)].map((e) => [...e.childNodes].map((n) => (n.nodeName === "MARK" ? `[${n.textContent}]` : n.textContent)).join(""));

  it("marks the words only each side of a changed line has, a removed run's lines paired in order with the added run's", () => {
    draw("const answer = 41;\nlet x = a + b;\nkeep\n", "const answer = 42;\nlet x = a - b;\nkeep\n");
    expect(marked("del")).toEqual(["const answer = [41];", "let x = a [+] b;"]);
    expect(marked("add")).toEqual(["const answer = [42];", "let x = a [-] b;"]);
    expect(marked("same")).toEqual(["keep"]);
  });

  it("marks nothing in a pair that kept too little in common, or a line with no pair", () => {
    draw("alpha beta gamma\nshared line here\n", "one two three\nshared line here\nfresh\n");
    expect(marked("del")).toEqual(["alpha beta gamma"]);
    expect(marked("add")).toEqual(["one two three", "fresh"]);
  });

  it("marks a pair whose lines fall in two chunks, on both sides", () => {
    const same = Array.from({ length: DIFF_ROWS - 2 }, (_, i): DiffLine => ({ kind: "same", text: `line ${i}`, old: i + 1, new: i + 1 }));
    const n = DIFF_ROWS - 1;
    drawLines([
      { kind: "hunk", text: `@@ -1,${n + 1} +1,${n + 1} @@` },
      ...same,
      { kind: "del", text: "the old word stays", old: n, at: n },
      { kind: "del", text: "and this one too", old: n + 1, at: n },
      { kind: "add", text: "the new word stays", new: n },
      { kind: "add", text: "and this two too", new: n + 1 },
    ]);
    expect(marked("del")).toEqual(["the [old] word stays"]);
    act(() => more()!.click());
    expect(marked("del")).toEqual(["the [old] word stays", "and this [one] too"]);
    expect(marked("add")).toEqual(["the [new] word stays", "and this [two] too"]);
  });

  it("stops marking a chunk's words once their time is spent, drawing the rest plain", () => {
    // Each look at the clock is 30 ms on: the first pair starts with 20 ms of its 50 left, the second with none.
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 30));
    draw("a b c\nd e f\n", "a B c\nd E f\n");
    expect(marked("del")).toEqual(["a [b] c", "d e f"]);
    expect(marked("add")).toEqual(["a [B] c", "d E f"]);
  });

  it("says each row's kind, and each line's place in the new text: a removed line's, the line after it", () => {
    draw("a\nb\nc\n", "a\nB\nc\nd\n");
    expect([...host.querySelectorAll("[data-kind]")].map((e) => `${e.getAttribute("data-kind")}:${e.getAttribute("data-line") ?? ""}`)).toEqual(["hunk:", "same:1", "del:2", "add:2", "same:3", "add:4"]);
  });

  it("heads each hunk with where it starts in words, keeping a header's context", () => {
    const heads = () => [...host.querySelectorAll('[data-kind="hunk"]')].map((e) => e.textContent);
    draw(text(20), text(20).replace("line 15\n", "line fifteen\n"));
    expect(heads()).toEqual(["Line 13"]);
    act(() => root!.unmount());
    draw("", "new\n");
    expect(heads()).toEqual(["New text"]);
    act(() => root!.unmount());
    draw("old\n", "");
    expect(heads()).toEqual(["All of it removed"]);
    act(() => root!.unmount());
    drawLines(patchLines("@@ -10,1 +12,1 @@ export function a() {\n-x\n+y"));
    expect(heads()).toEqual(["Line 12 · export function a() {"]);
  });

  it("says when there are no line changes", () => {
    drawLines([]);
    expect(host.textContent).toBe("No line changes.");
  });

  it("shows lines added and removed one way: thousands separated, a side left out when it's not given", () => {
    const shown = (props: { add?: number; del?: number }) => {
      act(() => root?.unmount());
      drawNode(<LineCounts {...props} />);
      return [host.textContent, [...host.querySelectorAll("span > span")].map((e) => e.className.split(" ")[0])];
    };
    expect(shown({ add: 1000, del: 3 })).toEqual(["+1,000 −3", ["text-emerald-600", "text-red-600"]]);
    expect(shown({ add: 0, del: 0 })).toEqual(["+0 −0", ["text-emerald-600", "text-red-600"]]);
    expect(shown({ add: 12 })).toEqual(["+12", ["text-emerald-600"]]);
    expect(shown({ del: 12345 })).toEqual(["−12,345", ["text-red-600"]]);
  });

  it("tallies the lines added and removed", () => {
    expect(tally(lineDiff("a\nb\nc\n", "a\nB\nc\nd\n")!)).toEqual({ add: 2, del: 1 });
    expect(tally([])).toEqual({ add: 0, del: 0 });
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
      { kind: "del", text: "old one", old: 11, at: 11 },
      { kind: "del", text: "old two", old: 12, at: 11 },
      { kind: "add", text: "new one", new: 11 },
      { kind: "add", text: "new two", new: 12 },
      { kind: "add", text: "new three", new: 13 },
      { kind: "same", text: "end", old: 13, new: 14 },
      { kind: "hunk", text: "@@ -40 +41,0 @@" },
      { kind: "del", text: "gone", old: 40, at: 41 },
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
    // A side with no lines too: its header says the line before, as a patch's does.
    for (const [b, a] of [["", "x\ny\n"], ["x\ny\n", ""]]) {
      const whole = lineDiff(b!, a!)!;
      expect(whole[0]!.text).toBe(b ? "@@ -1,2 +0,0 @@" : "@@ -0,0 +1,2 @@");
      expect(patchLines(whole.map((l) => (l.kind === "hunk" ? l.text : `${l.kind === "add" ? "+" : "-"}${l.text}`)).join("\n"))).toEqual(whole);
    }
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
