#!/usr/bin/env node
// Puts the dashboard that was live before the live one back up, on both its Workers, over Cloudflare's API: for when a
// deploy broke alto-os.com. By hand; no deploy does it. Cloud and sandbox stay as they are. Run again, it goes one
// version further back. The next push deploys main again, so take the bad commit back there (git revert) before that.
//   ~/.nomos/coordinator/bin/cloudflare node scripts/back.mjs        says what it would do
//   ~/.nomos/coordinator/bin/cloudflare node scripts/back.mjs --go   does it
// Add --with-older-secrets to confirm the older version's secrets.
import { API, confirmLive, dashboardConfigs, promote } from "./deploy/promote.mjs";

const args = process.argv.slice(2);
const go = args.includes("--go");
const olderSecrets = args.includes("--with-older-secrets");
const token = process.env.CLOUDFLARE_API_TOKEN;
const stop = (why) => {
  console.error(`back: ${why}. Nothing changed.`);
  process.exit(1);
};
if (!token || args.some((a) => a !== "--go" && a !== "--with-older-secrets")) stop("run it as its first lines say");

async function checkRunner(when) {
  const runner = await fetch("http://127.0.0.1:47870/", { signal: AbortSignal.timeout(3_000) }).then((r) => r.json()).catch(() => undefined);
  if (!runner?.running && !runner?.queued) return;
  const state = runner.running ? `A deploy of ${runner.running.sha.slice(0, 8)} is running` : "A deploy is queued";
  if (when === "before") stop(`${state}. Wait for it to finish`);
  console.warn(`back: ${state}. It will put main live again.`);
}
await checkRunner("before");

/** The dashboards Worker `config` had live, by commit, the live one first: { id, sha, time } each. */
async function history(config) {
  const { name, account_id } = config;
  const api = async (path, timeout = 15_000) => {
    const res = await fetch(`${API}/accounts/${account_id}/workers/scripts/${name}/${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeout) });
    const body = await res.json();
    if (!body.success) throw new Error(`${name} ${path}: ${res.status} ${JSON.stringify(body.errors)}`);
    return body.result;
  };
  const [{ deployments }, listed] = await Promise.all([
    api("deployments"),
    api("versions?per_page=50", 5_000).then(({ items }) => items.map(versionInfo)).catch(() => []),
  ]);
  const ids = deployments.filter((d) => d.versions.length === 1).map((d) => d.versions[0].version_id);
  const versions = new Map(listed.map((v) => [v.id, v]));
  const details = new Map();
  const detail = (id) => {
    if (!details.has(id)) details.set(id, api(`versions/${id}`, 5_000).catch(() => undefined));
    return details.get(id);
  };
  // Keep the deployment history usable when the list is short or unavailable.
  await Promise.all([...new Set(ids)].filter((id) => !versions.has(id)).map(async (id) => {
    const v = await detail(id);
    if (!v) throw new Error(`${name}: can't read deployed version ${id}. Can't identify the previous dashboard`);
    versions.set(id, versionInfo(v));
  }));
  // A secret version keeps its own id and runs the code of the preceding upload.
  const ordered = [...versions.values()].sort((a, b) => b.number - a.number);
  for (let i = ordered.length - 2; i >= 0; i--) {
    const v = ordered[i], previous = ordered[i + 1];
    if (v.secret && v.number === previous.number + 1) {
      v.sha = previous.sha;
      v.time = previous.time;
    }
  }
  const all = ids.map((id) => versions.get(id));
  if (!all[0]?.sha || !all[0].time) throw new Error(`${name}: can't tell which commit is live`);
  return { commits: all.filter((v) => v.sha && v.time), listed, detail };
}

function versionInfo({ id, number, annotations = {}, metadata }) {
  const trigger = annotations["workers/triggered_by"];
  return {
    id, number,
    sha: annotations["workers/message"],
    time: Number(annotations["workers/tag"]) || 0,
    secret: trigger ? trigger === "secret" : undefined,
    created: metadata?.created_on,
  };
}

async function secretChanges({ live, to, history: { listed, detail } }) {
  const names = async (id) => {
    const bindings = (await detail(id))?.resources?.bindings;
    if (!Array.isArray(bindings) || bindings.some((b) => !b?.type || !b.name)) return;
    return new Set(bindings.filter((b) => b.type === "secret_text" || b.type === "secret_key").map((b) => b.name));
  };
  const [now, then] = await Promise.all([names(live.id), names(to.id)]);
  const changes = [];
  if (now && then) {
    for (const name of now) if (!then.has(name)) changes.push(`added ${name}`);
    for (const name of then) if (!now.has(name)) changes.push(`removed ${name}`);
  }

  const start = listed.indexOf(live);
  const end = listed.indexOf(to);
  let unknown = !now || !then || start < 0 || end <= start;
  for (let i = start; i >= 0 && i < end; i++) {
    const v = listed[i];
    if (!v.id || v.secret === undefined || v.number !== listed[i + 1].number + 1) unknown = true;
    if (v.secret) changes.push(v.created ? `a secret changed on ${v.created}` : "a secret changed");
  }
  if (unknown) changes.push("can't tell whether all secrets stayed the same");
  return changes;
}

async function put(config, expected, id, message, firstWrite = false) {
  const options = { token, settings: false, message };
  await confirmLive(config, expected);
  if (firstWrite) await checkRunner("before");
  try {
    await promote(config, id, options);
  } catch (e) {
    const refusal = e.errors?.find((error) => error.code === 10220);
    if (!refusal) throw e;
    const reason = refusal.message?.match(/The following secrets have changed:.*/)?.[0] ?? refusal.message;
    if (!olderSecrets) {
      e.message = `${reason} ${confirm}`;
      throw e;
    }
    console.log(`${config.name}: ${reason}`);
    await confirmLive(config, expected);
    if (firstWrite) await checkRunner("before");
    const timer = setTimeout(() => console.log(`${config.name}: rollback waits for a yes in the vault.`), 2_000);
    try {
      await promote(config, id, { ...options, olderSecrets: true });
    } finally {
      clearTimeout(timer);
    }
  }
}

const CONFIGS = await dashboardConfigs();
const histories = await Promise.all(CONFIGS.map(history)).catch((e) => stop(e.message));
const each = histories.map((h) => h.commits);
// One commit for both, older than the newer of the two that are live: run again after only one Worker went back, it
// takes the other there too.
const newest = each.map(([live]) => live).reduce((a, b) => (b.time > a.time ? b : a));
const target = each[0].filter((v) => v.time < newest.time && each[1].some((o) => o.sha === v.sha)).reduce((a, b) => (a && a.time >= b.time ? a : b), undefined);
if (!target) stop("can't tell which older dashboard to restore from the available history");
const say = ({ sha, time }) => `${sha.slice(0, 8)}, from ${new Date(time * 1000).toISOString()}`;
console.log(`Live: ${say(newest)}. Before it: ${say(target)}.`);
const todo = CONFIGS.map((config, i) => ({
  config, history: histories[i], live: each[i][0], to: each[i].find((v) => v.sha === target.sha),
})).filter(({ live }) => live.sha !== target.sha);
const warnings = (await Promise.all(todo.map(async (worker) => {
  const changes = await secretChanges(worker);
  if (changes.length) return `${worker.config.name} since the older version: ${changes.join(", ")}.`;
}))).filter(Boolean);
const confirm = "Going back restores the older secrets. To proceed, use --go --with-older-secrets.";
if (warnings.length) {
  for (const warning of warnings) console.log(warning);
  console.log(confirm);
  if (go && !olderSecrets) stop("older secrets were not confirmed");
}
if (!go) console.log(warnings.length ? "Nothing changed." : "Nothing changed. With --go it puts that one live.");
else {
  let first;
  for (const worker of todo) {
    const { config, to } = worker;
    try {
      await put(config, worker.live.id, to.id, `back from ${newest.sha.slice(0, 8)}, by hand`, !first);
      first = worker;
    } catch (e) {
      console.error(`back: ${config.name}: ${e.message}`);
      if (first) {
        // Restore the pair only if the second Worker stayed put and the first still has our version.
        try {
          await confirmLive(config, worker.live.id);
          await put(first.config, first.to.id, first.live.id, "restore previous dashboard");
          console.error(`Restored ${first.config.name} to its original version.`);
        } catch (error) {
          console.error(`Could not restore ${first.config.name}: ${error.message}. Check both live versions.`);
        }
      }
      await checkRunner("after");
      process.exit(1);
    }
  }
  console.log(`${target.sha.slice(0, 8)} is live; within a minute everywhere. The next push deploys main again: take the bad commit back there first.`);
  await checkRunner("after");
}
