#!/usr/bin/env node
// The "Release" check on a commit, as the Mac mini's release job (launchd com.yonom.nomos.appos-app-release) releases
// it: the same shape and the same poster as the deploy runner's "Deploy" check (infra/deploy-runner/runner.mjs), the
// assistant-ui-harvest GitHub App with an installation token of checks: write alone. The job runs it with the App's
// id and key from nomOS's store: nomos secret run HARVEST_APP_ID HARVEST_APP_PRIVATE_KEY -- node scripts/release-check.mjs …
//
//   start <owner/repo> <sha> [--title <t>]                 an in-progress check; prints its id
//   done <owner/repo> <sha> success|failure --title <t> [--summary <s>] [--id <id>] [--started <unix s>]
//                                                          completes check <id>, or posts a completed one without it
//
// Only node's own modules, so it runs before the checkout's install. A failure exits 1 with one line; the job never
// lets a check it couldn't post fail a release.
import { createSign } from "node:crypto";

const [cmd, repo, sha, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const die = (message) => {
  console.error(`release-check: ${message}`);
  process.exit(1);
};
if (!["start", "done"].includes(cmd) || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") || !/^[0-9a-f]{40}$/.test(sha ?? ""))
  die("usage: release-check.mjs start|done <owner/repo> <sha> …");
const appId = process.env.HARVEST_APP_ID;
const appKey = process.env.HARVEST_APP_PRIVATE_KEY;
if (!appId || !appKey) die("no HARVEST_APP_ID and HARVEST_APP_PRIVATE_KEY in the environment");

async function github(path, { method = "GET", body, token }) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "appos-release-job", ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${answer.message ?? ""}`.trim());
  return answer;
}

/** An installation token for the repo that can write checks and nothing else. */
async function checksToken() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const jwt = `${head}.${createSign("RSA-SHA256").update(head).sign(appKey).toString("base64url")}`;
  const { id } = await github(`/repos/${repo}/installation`, { token: jwt });
  const t = await github(`/app/installations/${id}/access_tokens`, { method: "POST", token: jwt, body: { repositories: [repo.split("/")[1]], permissions: { checks: "write" } } });
  return t.token;
}

try {
  const token = await checksToken();
  const output = (title) => ({ title, summary: flag("summary") ?? title });
  if (cmd === "start") {
    const title = flag("title") ?? "Releasing";
    const run = await github(`/repos/${repo}/check-runs`, { method: "POST", token, body: { name: "Release", head_sha: sha, status: "in_progress", started_at: new Date().toISOString(), output: output(title) } });
    console.log(run.id);
  } else {
    const [conclusion] = rest;
    if (!["success", "failure"].includes(conclusion)) die("done takes success or failure");
    const title = flag("title") ?? (conclusion === "success" ? "Released" : "Failed");
    const body = { status: "completed", conclusion, completed_at: new Date().toISOString(), output: output(title) };
    const id = flag("id");
    if (id && /^\d+$/.test(id)) await github(`/repos/${repo}/check-runs/${id}`, { method: "PATCH", token, body });
    else {
      const started = Number(flag("started"));
      await github(`/repos/${repo}/check-runs`, { method: "POST", token, body: { name: "Release", head_sha: sha, ...(started > 0 && { started_at: new Date(started * 1000).toISOString() }), ...body } });
    }
  }
} catch (error) {
  die(error.message);
}
