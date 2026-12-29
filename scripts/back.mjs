#!/usr/bin/env node
// Puts the dashboard that was live before the live one back up, on both its Workers, over Cloudflare's API: for when a
// deploy broke alto-os.com. By hand; no deploy does it. Cloud and sandbox stay as they are. Run again, it goes one
// version further back. The next push deploys main again, so take the bad commit back there (git revert) before that.
//   nomos secret run ALTO_DEPLOY_CLOUDFLARE_TOKEN:CLOUDFLARE_API_TOKEN -- node scripts/back.mjs        says what it would do
//   nomos secret run ALTO_DEPLOY_CLOUDFLARE_TOKEN:CLOUDFLARE_API_TOKEN -- node scripts/back.mjs --go   does it
import { readFileSync } from "node:fs";
import { readJsonc } from "./deploy/jsonc.mjs";
import { promote } from "./deploy/promote.mjs";

const CONFIGS = ["workers/dashboard/wrangler.jsonc", "workers/dashboard/wrangler.alto.jsonc"];
const go = process.argv[2] === "--go";
const token = process.env.CLOUDFLARE_API_TOKEN;
const stop = (why) => {
  console.error(`back: ${why}. Nothing changed.`);
  process.exit(1);
};
if (!token || (process.argv.length > 2 && !go)) stop("run it as its first lines say");

const runner = await fetch("http://127.0.0.1:47870/", { signal: AbortSignal.timeout(3_000) }).then((r) => r.json(), () => undefined);
if (runner?.running) stop(`${runner.running.sha.slice(0, 8)} is being deployed and would go live over it: wait for its end`);

/** The dashboards Worker `config` had live, by commit, the live one first: { id, sha, time } each. */
async function history(config) {
  const { name, account_id } = readJsonc(readFileSync(config, "utf8"), config);
  const api = async (path) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID ?? account_id}/workers/scripts/${name}/${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    const body = await res.json();
    if (!body.success) throw new Error(`${name} ${path}: ${res.status} ${JSON.stringify(body.errors)}`);
    return body.result;
  };
  const ids = (await api("deployments")).deployments.filter((d) => d.versions.length === 1).map((d) => d.versions[0].version_id);
  // Its commit and that commit's time (scripts/deploy-dashboard.mjs).
  const all = await Promise.all([...new Set(ids)].map(async (id) => {
    const { annotations = {} } = await api(`versions/${id}`);
    return { id, sha: annotations["workers/message"], time: Number(annotations["workers/tag"]) || 0 };
  }));
  if (!all[0]?.sha || !all[0].time) throw new Error(`${name}'s live version names no commit`);
  return all.filter((v) => v.sha && v.time);
}

const each = await Promise.all(CONFIGS.map(history)).catch((e) => stop(e.message));
// One commit for both, older than the newer of the two that are live: run again after only one Worker went back, it
// takes the other there too.
const newest = each.map(([live]) => live).reduce((a, b) => (b.time > a.time ? b : a));
const target = each[0].filter((v) => v.time < newest.time && each[1].some((o) => o.sha === v.sha)).reduce((a, b) => (a && a.time >= b.time ? a : b), undefined);
if (!target) stop("no older dashboard among the last deployments of both Workers");
const say = ({ sha, time }) => `${sha.slice(0, 8)}, from ${new Date(time * 1000).toISOString()}`;
console.log(`Live: ${say(newest)}. Before it: ${say(target)}.`);
const todo = CONFIGS.map((config, i) => ({ config, live: each[i][0], to: each[i].find((v) => v.sha === target.sha) })).filter(({ live }) => live.sha !== target.sha);
if (!go) console.log("Nothing changed. With --go it puts that one live.");
else {
  const done = await Promise.allSettled(todo.map(({ config, to }) => promote(config, to.id, { token, settings: false, message: `back from ${newest.sha.slice(0, 8)}, by hand` })));
  const failed = done.filter((d) => d.status === "rejected");
  if (failed.length) {
    console.error(`back: ${failed.map((d) => d.reason.message).join("; ")}. ${failed.length === CONFIGS.length ? "Nothing changed" : "Only half of it is done"}: run it again, it goes on to the same commit.`);
    process.exit(1);
  }
  console.log(`${target.sha.slice(0, 8)} is live; within a minute everywhere. The next push deploys main again: take the bad commit back there first.`);
}
