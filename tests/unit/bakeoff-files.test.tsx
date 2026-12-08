// @vitest-environment happy-dom
// A Bakeoff run's Files tab against its base (apps/bakeoff/src/files.tsx, AUI-764): a run with no files yet says why,
// never a base's files as removed; and a file's line diff is made only when its box is open, once, and not past
// DIFF_MAX or lineDiff's time limit. Boxes open by appos-ui/diff-counts' rule, at most OPEN_FILES of them,
// and each is diffed and drawn in a task of its own after the page shows (AUI-766).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Detail, File, Run } from "../../apps/bakeoff/backend/src/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every line diff the page makes, by the texts it was asked for; and how many diff rows the page had drawn then. */
const diffs = vi.hoisted(() => [] as [string, string][]);
const drawnAt = vi.hoisted(() => [] as number[]);
vi.mock("appos-ui/diff", async (original) => {
  const real = await original<typeof import("appos-ui/diff")>();
  return {
    ...real,
    lineDiff: (before: string, after: string) => {
      diffs.push([before, after]);
      drawnAt.push(document.querySelectorAll("[data-line]").length);
      return real.lineDiff(before, after);
    },
  };
});

const { Files } = await import("../../apps/bakeoff/src/files");
const { lineDiff } = await import("appos-ui/diff");
const { DIFF_MAX, OPEN_FILES } = await import("appos-ui/diff-counts");

const run = (status: Run["status"]): Run => ({ id: 2, prompt: "p", agent: "claude-code", status, created: 2, files: 0, lines: 0, from: 1 });
const base: Run = { id: 1, prompt: "p", agent: "claude-code", status: "done", created: 1, files: 3, lines: 3 };
const file = (path: string, text: string): File => ({ path, size: text.length, lines: text.split("\n").length - 1, text });
const detail = (files: File[]): Detail => ({ log: [], files, commits: [], trace: [] });

let root: Root | undefined;
let host: HTMLElement;
async function show(r: Run, files: File[], baseFiles: File[]) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Files run={r} runs={[r, base]} detail={detail(files)} base={1} fallback={1} baseRun={base} baseFiles={baseFiles} onBase={() => {}} />));
}
const box = (path: string) => host.querySelector(`section[aria-label="${path}"]`)!;
/**
 * Runs the open boxes' diffs, each its own task. Timers are fake, so none runs before this: on a slow machine a real
 * 0 ms timer can fire while act() still waits, and a test would see a diff made before it looked. The clock (Date)
 * stands still too, so lineDiff's time limit never cuts a diff short on a loaded machine; the test of that limit
 * runs it on the real clock.
 */
const tasks = () => act(() => void vi.runOnlyPendingTimers());
const TASKS = ["setTimeout", "clearTimeout"] as const;
beforeEach(() => void vi.useFakeTimers({ toFake: [...TASKS, "Date"] }));

afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  diffs.length = 0;
  drawnAt.length = 0;
});

describe("A Bakeoff run's files against its base", () => {
  const baseFiles = [file("a.ts", "a\n"), file("b.ts", "b\n"), file("c.ts", "c\n")];

  it("says a run with no files yet waits or works, never that the base's files were removed", async () => {
    for (const [status, says] of [
      ["queued", "The run waits for a runner."],
      ["running", "No files yet. They show here as the agent writes them."],
      ["failed", "The agent left no files."],
    ] as const) {
      await show(run(status), [], baseFiles);
      expect(host.textContent).toContain(says);
      expect(host.textContent).not.toMatch(/removed/);
      act(() => root!.unmount());
    }
    expect(diffs).toEqual([]);
  });

  it("shows a changed file kept without its text as uncounted, and the totals say not every file's lines were", async () => {
    const big = (lines: number): File => ({ path: "data.json", size: lines * 50, lines, skipped: "too-large" });
    await show(run("done"), [file("a.ts", "a\nb\n")], [file("a.ts", "a\n")]);
    expect(host.textContent).toContain("+1");
    act(() => root!.unmount());
    await show(run("done"), [file("a.ts", "a\nb\n"), big(40_001)], [file("a.ts", "a\n"), big(40_000)]);
    await tasks();
    // Never every line rewritten: no count on its box, which starts closed, nor in the totals.
    expect(box("data.json").querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    expect(box("data.json").textContent).toContain("uncounted");
    expect(host.textContent).not.toMatch(/40,00\d/);
    expect(host.textContent).toContain("not every file's lines could be counted");
    expect(box("a.ts").textContent).toContain("+1");
  });

  it("says a binary file is binary, not +0 −0, and opens its box like any counted file", async () => {
    const bin = (size: number): File => ({ path: "logo.png", size, lines: 0, skipped: "binary" });
    await show(run("done"), [file("a.ts", "a\nb\n"), bin(12)], [file("a.ts", "a\n"), bin(10)]);
    await tasks();
    const head = box("logo.png").querySelector("button")!;
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(head.textContent).toContain("binary");
    expect(head.textContent).not.toMatch(/[+−]0|uncounted/);
    expect(box("logo.png").textContent).toContain("A binary file: 10 B before, 12 B now.");
    // In the tree too, and the totals count it as no lines.
    expect(host.querySelector('nav[aria-label="Files"] button[title="logo.png: changed"]')!.textContent).toBe("logo.pngbinary");
    expect(host.textContent).not.toContain("not every file's lines could be counted");
  });

  it("diffs a file only when its box is open, once, and not one too large to diff", async () => {
    const lock = (n: number) => `${Array.from({ length: 500 }, (_, i) => `"dep-${i}": "${n}.0.0",`).join("\n")}\n`;
    const huge = "x".repeat(DIFF_MAX);
    const before = [file("src/app.ts", "one\ntwo\n"), file("package-lock.json", lock(1)), file("same.ts", "s\n"), file("big.txt", `${huge}\n`)];
    const after = [file("src/app.ts", "one\nTWO\n"), file("package-lock.json", lock(2)), file("same.ts", "s\n"), file("big.txt", `${huge}y\n`)];
    await show(run("done"), after, before);
    await tasks();
    // Open: src/app.ts; closed: the lockfile, the unchanged file, and big.txt, past DIFF_MAX (AUI-766).
    expect(box("package-lock.json").querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    expect(box("big.txt").querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    expect(box("big.txt").textContent).toContain("too large");
    expect(diffs.map(([b]) => b.length)).toEqual([before[0]!.text!.length]);
    expect(box("src/app.ts").textContent).toContain("TWO");
    // Opened, big.txt says it's too large to diff.
    await act(async () => (box("big.txt").querySelector("button") as HTMLButtonElement).click());
    await tasks();
    expect(diffs).toHaveLength(2);
    expect(box("big.txt").textContent).toContain("Too large to diff here.");

    // Opening or closing another box makes no diff again for the open ones.
    await act(async () => (box("same.ts").querySelector("button") as HTMLButtonElement).click());
    await tasks();
    expect(diffs).toHaveLength(2);

    // The lockfile's diff comes when it opens.
    await act(async () => (box("package-lock.json").querySelector("button") as HTMLButtonElement).click());
    await tasks();
    expect(diffs).toHaveLength(3);
    expect(diffs[2]![0]).toBe(before[1]!.text);
    expect(lineDiff(huge, "y")).toBeUndefined();
  });

  it("gives up quickly on a file under DIFF_MAX that differs on every line, and says it's too large", async () => {
    vi.useFakeTimers({ toFake: [...TASKS] });
    // Two 300 KB lockfiles of different runs: diffing them in full took 23 s, though they pass the size check.
    const lock = (v: string) => Array.from({ length: 15_000 }, (_, i) => `  dep-${i}@${v}.${i}.0:`).join("\n");
    const before = lock("1");
    const after = lock("2");
    expect(before.length).toBeGreaterThan(290_000);
    expect(before.length + after.length).toBeLessThan(DIFF_MAX);
    await show(run("done"), [file("pnpm-lock.yaml", after)], [file("pnpm-lock.yaml", before)]);
    const t = performance.now();
    await act(async () => (box("pnpm-lock.yaml").querySelector("button") as HTMLButtonElement).click());
    await tasks();
    expect(performance.now() - t).toBeLessThan(1000);
    expect(diffs).toHaveLength(1);
    expect(box("pnpm-lock.yaml").textContent).toContain("Too large to diff here.");
    await act(async () => (box("pnpm-lock.yaml").querySelector("p button") as HTMLButtonElement).click());
    expect(box("pnpm-lock.yaml").textContent).toContain("dep-14999@2.14999.0:");
  });

  it("offers a diff past 20,000 rows as it is now too, beside its first rows", async () => {
    // 25,000 lines added under one kept: a diff it makes quickly, of 25,002 rows.
    const added = Array.from({ length: 25_000 }, (_, i) => `new ${i}\n`).join("");
    await show(run("done"), [file("data.txt", `kept\n${added}`)], [file("data.txt", "kept\n")]);
    await act(async () => (box("data.txt").querySelector("button") as HTMLButtonElement).click());
    await tasks();
    expect(box("data.txt").textContent).toContain("This diff is long. Show it as it is now");
    expect(box("data.txt").textContent).toContain("Show 2,000 more");
    await act(async () => (box("data.txt").querySelector("p button") as HTMLButtonElement).click());
    expect(box("data.txt").textContent).not.toContain("Show 2,000 more");
    expect(box("data.txt").textContent).toContain("new 24999");
  });

  it("opens at most OPEN_FILES of many changed files, each diffed and drawn in a task of its own after the page shows", async () => {
    // 100 files of 3,000 lines, 150 changed in each, all opened at once, drew 119,700 rows in one 3 s freeze.
    const text = (n: number, edit: boolean) => Array.from({ length: 60 }, (_, i) => `const v${n}_${i} = ${edit && i % 20 === 0 ? "changed" : "kept"};\n`).join("");
    const paths = Array.from({ length: 3 * OPEN_FILES }, (_, i) => `src/f${String(i).padStart(2, "0")}.ts`);
    await show(
      run("done"),
      paths.map((p, i) => file(p, text(i, true))),
      paths.map((p, i) => file(p, text(i, false))),
    );
    // The page shows with no file diffed yet: every box's header, the first OPEN_FILES open.
    expect(diffs).toEqual([]);
    expect(host.querySelectorAll('section[aria-label] > button[aria-expanded="true"]')).toHaveLength(OPEN_FILES);
    expect(box(paths[0]!).textContent).toContain("Loading…");
    await tasks();
    expect(diffs).toHaveLength(OPEN_FILES);
    expect(box(paths[OPEN_FILES - 1]!).textContent).toContain("changed");
    expect(box(paths[OPEN_FILES]!).querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    // Each box's rows were drawn before the next box was diffed.
    expect(drawnAt).toEqual(Array.from({ length: OPEN_FILES }, (_, i) => i * drawnAt[1]!));
    expect(drawnAt[1]).toBeGreaterThan(0);
  });

  it("diffs a running run's file again when it changes, showing its last diff until then", async () => {
    const r = run("running");
    const before = [file("a.ts", "one\ntwo\n")];
    await show(r, [file("a.ts", "one\nTWO\n")], before);
    await tasks();
    expect(box("a.ts").textContent).toContain("TWO");
    await act(async () => root!.render(<Files run={r} runs={[r, base]} detail={detail([file("a.ts", "one\nTHREE\n")])} base={1} fallback={1} baseRun={base} baseFiles={before} onBase={() => {}} />));
    expect(box("a.ts").textContent).toContain("TWO");
    await tasks();
    expect(box("a.ts").textContent).toContain("THREE");
    expect(diffs).toHaveLength(2);
  });
});
