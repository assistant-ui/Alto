// What a run of the deploy runner says on GitHub: the "Deploy" check of its commit, and of each push it took the place
// of. GitHub shows a commit's newest check alone, so a commit that went live or failed itself never gets another one
// here, and one left out for a newer commit gets a new one when that commit's result makes the last one untrue.

const short = (sha) => String(sha).slice(0, 8);

/** A run of a commit that was on main: a pre-push GitHub never confirmed says nothing of its commit. */
const onMain = (run) => !(run.prepush && !run.confirmedAt);

/**
 * The checks to post for `record` (runner.mjs deploy), asked for by `reasons`: { sha, conclusion, title, summary } each.
 * `recent`: the runs before it, newest first; `state`: the commit live now (`deployed`) and the one that failed last
 * (`failed`). `times`: how long the run took, and its phases as a table.
 */
export function checksOf(record, reasons, { recent, state, times: { live, phases } }) {
  const before = recent.filter((run) => run !== record && onMain(run));
  const lastLive = before.findIndex((run) => run.ok);
  // The runs since something last went live: what they left out isn't live yet.
  const since = lastLive === -1 ? before : before.slice(0, lastLive);
  const own = new Set([record.sha, state.deployed, state.failed, ...before.filter((run) => run.ok || run.error).map((run) => run.sha)]);
  const pushed = (list) => list.map((r) => r.after).filter(Boolean);
  // Left out by an earlier run for a newer commit than what was live, and said to be: by its own run, or as a push of another's.
  const leftOut = new Set(since.filter((run) => !run.superseded || run.superseded !== before[lastLive]?.sha).flatMap((run) => [...(run.superseded ? [run.sha] : []), ...pushed(run.reasons ?? [])]));
  const now = new Set(pushed(reasons));

  const checks = [];
  if (record.ok) checks.push({ sha: record.sha, conclusion: "success", title: `Live in ${live}`, summary: `${short(record.sha)} is live on https://alto-os.com.\n\n${phases}` });
  else if (record.superseded) checks.push(superseded(record.sha, record.superseded));
  else if (record.error)
    checks.push({ sha: record.sha, conclusion: "failure", title: `Failed at ${Object.keys(record.times).at(-1) ?? "start"}`, summary: `${record.error}\n\nThe runner's log: ~/.alto-deploy-runner/logs/runner/${record.log} on the Mac mini.\n\n${phases}` });

  // A run that failed: neither what it left out nor what waited on it is live. One that went live after a failure
  // carries what that failure left behind. Else only this run's own pushes hear, once.
  const failedSince = since.some((run) => run.error);
  const others = record.error || (record.ok && failedSince) ? new Set([...now, ...leftOut]) : new Set([...now].filter((sha) => !leftOut.has(sha)));
  for (const sha of others) if (!own.has(sha)) checks.push(record.error ? notLive(sha) : superseded(sha, record.superseded ?? record.sha));
  return checks;

  function superseded(sha, by) {
    return record.ok
      ? { sha, conclusion: "success", title: `Live with ${short(by)}`, summary: `${short(by)}, newer, carries this commit and is live.` }
      : { sha, conclusion: "success", title: `Superseded by ${short(by)}`, summary: `${short(by)}, newer, carries this commit and deploys in its place. This check changes if that fails.` };
  }
  function notLive(sha) {
    return { sha, conclusion: "neutral", title: `Not live: ${short(record.sha)}, newer, failed`, summary: `${short(record.sha)} took its place and failed to deploy: its Deploy check says why. This check changes once a newer commit is live.` };
  }
}
