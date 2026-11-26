// scripts/deploy-plan.mjs: a push that only changes public/ (a Board build) skips the cloud and the sandbox, measured
// from the last run that deployed them, not the previous push.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { BACKEND_STEPS, dashboardOnly, plan } from "../../scripts/deploy-plan.mjs";

type Run = { id: number; head_sha: string; conclusion: string; steps: Record<string, string> };
type File = { filename: string; previous_filename?: string };

const BOARD_BUILD: File[] = [
  { filename: "public/apps/board/did-web/board-0.0.222-222.swbn", previous_filename: "public/apps/board/did-web/board-0.0.217-217.swbn" },
  { filename: "public/apps/board/did-web/board.swbn" },
  { filename: "public/apps/board/did-web/updates.json" },
];
const deployed = { [BACKEND_STEPS[0]]: "success", [BACKEND_STEPS[1]]: "success" };
const dashboardRun = { [BACKEND_STEPS[0]]: "skipped", [BACKEND_STEPS[1]]: "skipped" };

/** A GitHub API stand-in: runs newest first, and the files between two commits. */
function github(runs: Run[], compare: (base: string, head: string) => { status: string; files?: File[] }) {
  const asked: string[] = [];
  const api = async (path: string) => {
    asked.push(path);
    if (path.includes("/actions/workflows/deploy.yml/runs")) return { workflow_runs: runs };
    const jobs = /actions\/runs\/(\d+)\/jobs$/.exec(path);
    if (jobs) {
      const run = runs.find((r) => r.id === Number(jobs[1]))!;
      return { jobs: [{ steps: Object.entries(run.steps).map(([name, conclusion]) => ({ name, conclusion })) }] };
    }
    const cmp = /compare\/(\w+)\.\.\.(\w+)$/.exec(path);
    if (cmp) return compare(cmp[1]!, cmp[2]!);
    throw new Error(`unexpected ${path}`);
  };
  return { api, asked };
}

const go = (api: (p: string) => Promise<unknown>, sha = "head", event = "push") => plan({ api, repo: "o/r", sha, event });

describe("dashboardOnly", () => {
  it("is a Board build: files in public/, a renamed bundle on both sides", () => {
    expect(dashboardOnly(BOARD_BUILD)).toBe(true);
    expect(dashboardOnly([])).toBe(true);
  });
  it("is not anything outside public/, or a file moved out of it", () => {
    expect(dashboardOnly([...BOARD_BUILD, { filename: "cloud/worker.ts" }])).toBe(false);
    expect(dashboardOnly([{ filename: "src/x.json", previous_filename: "public/x.json" }])).toBe(false);
    expect(dashboardOnly([{ filename: "publicity.md" }])).toBe(false);
  });
});

describe("plan", () => {
  it("skips the backend for a Board build after a full deploy", async () => {
    const { api } = github([{ id: 2, head_sha: "full", conclusion: "success", steps: deployed }], () => ({ status: "ahead", files: BOARD_BUILD }));
    expect(await go(api)).toMatchObject({ backend: false, base: "full" });
  });

  it("compares with the last run that deployed the backend, past dashboard-only and stale runs", async () => {
    const { api, asked } = github(
      [
        { id: 5, head_sha: "board2", conclusion: "success", steps: dashboardRun },
        { id: 4, head_sha: "stale", conclusion: "success", steps: { [BACKEND_STEPS[0]]: "skipped" } },
        { id: 3, head_sha: "board1", conclusion: "success", steps: dashboardRun },
        { id: 2, head_sha: "code", conclusion: "success", steps: deployed },
        { id: 1, head_sha: "older", conclusion: "success", steps: deployed },
      ],
      (base) => (base === "code" ? { status: "ahead", files: BOARD_BUILD } : { status: "ahead", files: [{ filename: "cloud/worker.ts" }] }),
    );
    expect(await go(api)).toMatchObject({ backend: false, base: "code" });
    expect(asked.filter((p) => p.includes("/compare/"))).toEqual(["repos/o/r/compare/code...head"]);
  });

  it("deploys the backend when a skipped push in between changed code", async () => {
    // "stale" changed cloud/ and skipped itself as main had moved on: the diff from the last deploy still has it.
    const { api } = github(
      [
        { id: 3, head_sha: "stale", conclusion: "success", steps: { [BACKEND_STEPS[0]]: "skipped", [BACKEND_STEPS[1]]: "skipped" } },
        { id: 2, head_sha: "full", conclusion: "success", steps: deployed },
      ],
      () => ({ status: "ahead", files: [...BOARD_BUILD, { filename: "cloud/worker.ts" }] }),
    );
    const p = await go(api);
    expect(p).toMatchObject({ backend: true, base: "full" });
    expect(p.reason).toContain("cloud/worker.ts");
  });

  it("doesn't count a run whose sandbox failed after the cloud deployed", async () => {
    const { api } = github(
      [
        { id: 3, head_sha: "half", conclusion: "failure", steps: { [BACKEND_STEPS[0]]: "success", [BACKEND_STEPS[1]]: "failure" } },
        { id: 2, head_sha: "full", conclusion: "success", steps: deployed },
      ],
      (base) => ({ status: "ahead", files: base === "full" ? [{ filename: "sandbox/worker.ts" }, ...BOARD_BUILD] : BOARD_BUILD }),
    );
    expect(await go(api)).toMatchObject({ backend: true, base: "full" });
  });

  it("deploys everything when it can't tell", async () => {
    const none = github([{ id: 1, head_sha: "x", conclusion: "success", steps: dashboardRun }], () => ({ status: "ahead", files: [] }));
    expect(await go(none.api)).toMatchObject({ backend: true });
    const behind = github([{ id: 1, head_sha: "newer", conclusion: "success", steps: deployed }], () => ({ status: "behind", files: [] }));
    expect(await go(behind.api)).toMatchObject({ backend: true });
    const many = github([{ id: 1, head_sha: "x", conclusion: "success", steps: deployed }], () => ({
      status: "ahead",
      files: Array.from({ length: 300 }, (_, i) => ({ filename: `public/f${i}` })),
    }));
    expect(await go(many.api)).toMatchObject({ backend: true });
    const failing = async () => {
      throw new Error("GET repos/o/r/actions/workflows/deploy.yml/runs: 403");
    };
    expect(await go(failing)).toMatchObject({ backend: true });
    const manual = github([{ id: 1, head_sha: "x", conclusion: "success", steps: deployed }], () => ({ status: "identical", files: [] }));
    expect(await go(manual.api, "x", "workflow_dispatch")).toMatchObject({ backend: true });
    expect(manual.asked).toEqual([]);
  });

  it("finds its steps in deploy.yml by name", () => {
    const yml = readFileSync(resolve(import.meta.dirname, "../../.github/workflows/deploy.yml"), "utf8");
    for (const name of BACKEND_STEPS) expect(yml).toContain(`- name: ${name}\n`);
  });
});
