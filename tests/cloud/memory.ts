// How much memory the cloud's workerd holds while something runs: the resident size of this run's `wrangler dev` of
// the cloud (playwright.cloud.config.ts starts it with this run's cloud.json) and the workerd processes it started,
// sampled from `ps`. Every LiveWorker of the run shares them, so it measures spikes (a body inflated whole), not
// exact bytes. For the cloud suites; macOS and Linux.
//
// One isolate's own memory can't be read here: Worker Loader isolates (app facets) aren't on workerd's inspector under
// `wrangler dev`, and for a push the whole workerd's RSS is about 2.5x the isolate's heap and ArrayBuffers. For that
// number, run a dedicated workerd with the backend as a plain Durable Object and read Runtime.getHeapUsage over CDP;
// to collect garbage first, use Runtime.evaluate("gc()") with v8Flags --expose-gc (HeapProfiler.collectGarbage never
// answers on workerd's inspector). CodeStorage's pack indexer checks its live memory in a unit test that needs none of
// this (tests/unit/codestorage-pack.test.ts).
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { ports } from "./ports";

const run = promisify(execFile);
const MB = 1024;

/** The pids of this run's cloud workerd processes. */
export function cloudWorkerd(): string[] {
  const config = `test-${ports.dashboard}/cloud.json`;
  const rows = execFileSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,args="], { encoding: "utf8" })
    .split("\n")
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m) => m !== null)
    .map(([, pid, ppid, args]) => ({ pid: pid!, ppid: ppid!, args: args! }));
  const under = new Set(rows.filter((r) => r.args.includes(config)).map((r) => r.pid));
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) {
      if (!under.has(r.ppid) || under.has(r.pid)) continue;
      under.add(r.pid);
      grew = true;
    }
  }
  const pids = rows.filter((r) => under.has(r.pid) && /^\S*\bworkerd\s/.test(r.args)).map((r) => r.pid);
  if (!pids.length) throw new Error(`No workerd under a process naming ${config}: is this run's cloud stack up?`);
  return pids;
}

/** Their resident size together, in MB. */
async function rss(pids: string[]): Promise<number> {
  const { stdout } = await run("ps", ["-o", "rss=", "-p", pids.join(",")]);
  return stdout.split("\n").reduce((n, l) => n + (Number(l.trim()) || 0), 0) / MB;
}

/** Runs `fn`, sampling the cloud's memory every 50 ms meanwhile (and once after): what it was before, and its peak. */
export async function memoryDuring<T>(fn: () => Promise<T>): Promise<{ result: T; before: number; peak: number; grew: number }> {
  const pids = cloudWorkerd();
  const before = await rss(pids);
  let peak = before;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      peak = Math.max(peak, await rss(pids));
      await new Promise((r) => setTimeout(r, 50));
    }
  })();
  try {
    const result = await fn();
    peak = Math.max(peak, await rss(pids));
    return { result, before, peak, grew: peak - before };
  } finally {
    sampling = false;
    await sampler;
  }
}
