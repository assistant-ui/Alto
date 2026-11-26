#!/usr/bin/env node
// Whether a push to main deploys the cloud and the sandbox (.github/workflows/deploy.yml).
//
// The dashboard deploys on every push: it serves public/, the app feeds and bundles (a Board build is
// public/apps/board/). The cloud and the sandbox deploy only when something outside public/ changed since the last
// run that deployed them, because deploying the cloud restarts every actor, and Board builds land dozens of times a
// day. Nothing else bundles public/: the cloud reads the feeds through the dashboard (StoreFiles), and the sandbox
// builds from sandbox/.
//
// "The last run that deployed them", not the previous push: a run skips itself when main has moved on, so the
// previous push may never have deployed. It is the newest run of this workflow whose cloud and sandbox steps both
// succeeded, among the last LOOKBACK. Anything unknown deploys everything: no such run, a failed lookup, a base that
// isn't behind this commit, or a manual run (Actions → Deploy → Run workflow, the way to force a full deploy).
//
//   node scripts/deploy-plan.mjs    in the workflow: writes backend=true|false to $GITHUB_OUTPUT
//   (env: GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_EVENT_NAME, GH_TOKEN)
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** The workflow's steps that deploy the backend: a run whose steps by these names succeeded deployed it. */
export const BACKEND_STEPS = ["Deploy cloud (appos-cloud)", "Deploy sandbox (appos-sandbox)"];
/** Runs searched for the last backend deploy; past them, everything deploys (and that run is the next base). */
export const LOOKBACK = 30;
/** The compare API lists at most this many files: a list that long may be cut, so everything deploys. */
const MAX_FILES = 300;

/** Only files the dashboard serves changed (renames count both names): the backend needn't deploy. */
export function dashboardOnly(files) {
  return files.every((f) => [f.filename, f.previous_filename].every((name) => name === undefined || name.startsWith("public/")));
}

/** Whether a run's job deployed the backend: every BACKEND_STEPS step succeeded. */
export function deployedBackend(jobs) {
  const steps = new Map(jobs.flatMap((j) => j.steps ?? []).map((s) => [s.name, s.conclusion]));
  return BACKEND_STEPS.every((name) => steps.get(name) === "success");
}

/**
 * The plan for `sha`. `api(path)` answers a GitHub REST path (JSON). Returns `{ backend, reason, base? }`;
 * `backend: false` only when the backend surely runs what it would deploy.
 */
export async function plan({ api, repo, sha, event }) {
  if (event === "workflow_dispatch") return { backend: true, reason: "a manual run deploys everything" };
  try {
    const { workflow_runs: runs } = await api(
      `repos/${repo}/actions/workflows/deploy.yml/runs?branch=main&status=completed&exclude_pull_requests=true&per_page=${LOOKBACK}`,
    );
    let base;
    for (const run of runs) {
      if (run.conclusion === "cancelled" || run.conclusion === "skipped") continue;
      const { jobs } = await api(`repos/${repo}/actions/runs/${run.id}/jobs`);
      if (deployedBackend(jobs)) {
        base = run.head_sha;
        break;
      }
    }
    if (!base) return { backend: true, reason: `no backend deploy in the last ${runs.length} runs` };
    const diff = await api(`repos/${repo}/compare/${base}...${sha}`);
    if (diff.status !== "ahead" && diff.status !== "identical") {
      return { backend: true, base, reason: `the last backend deploy (${base.slice(0, 7)}) is ${diff.status}, not behind this commit` };
    }
    const files = diff.files ?? [];
    if (files.length >= MAX_FILES) return { backend: true, base, reason: `${files.length}+ files changed` };
    const outside = files.filter((f) => !dashboardOnly([f])).map((f) => f.filename);
    if (outside.length) {
      return { backend: true, base, reason: `changed since ${base.slice(0, 7)}: ${outside.slice(0, 5).join(", ")}${outside.length > 5 ? ", …" : ""}` };
    }
    return { backend: false, base, reason: `only public/ changed since the last backend deploy (${base.slice(0, 7)}): ${files.length} files` };
  } catch (e) {
    return { backend: true, reason: `lookup failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** GitHub's REST API with a token. */
export function githubApi(token, fetchImpl = fetch) {
  return async (path) => {
    const res = await fetchImpl(`https://api.github.com/${path}`, {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`GET ${path.split("?")[0]}: ${res.status}`);
    return res.json();
  };
}

const main = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (main) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_EVENT_NAME: event, GH_TOKEN: token, GITHUB_OUTPUT: out } = process.env;
  const p = await plan({ api: githubApi(token ?? ""), repo, sha, event });
  console.log(`${p.backend ? "Deploy the cloud and the sandbox" : "Skip the cloud and the sandbox"}: ${p.reason}.`);
  if (!p.backend) console.log(`::notice::Dashboard only: ${p.reason}. The cloud and the sandbox keep running.`);
  if (out) appendFileSync(out, `backend=${p.backend}\n`);
}
