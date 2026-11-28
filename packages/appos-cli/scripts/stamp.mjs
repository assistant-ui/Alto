// The CLI's build stamp: when its code last changed (the commit time, in seconds, of the last commit that touched the
// CLI's code or plugin; tests don't count). It refuses nothing (only the CLI contract does, client-gate.ts): a board
// says the stamp of the CLI built beside it, and a CLI installed from a checkout behind it says a newer one is out
// (src/update.ts). Both sides compute it the same way: the CLI's build writes it to dist/stamp.json, the board's actor
// build stamps the same number in.
//   node scripts/stamp.mjs   writes dist/stamp.json (the build runs it)
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");

/** The stamp of the checkout at `root`, or undefined where git or its history isn't there (a tarball, a shallow copy). */
export function cliStamp(at = root) {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%ct", "--", "packages/appos-cli/src", "packages/appos-cli/plugin", "packages/appos-cli/monitor-plugin", ":(exclude)packages/appos-cli/src/**/*.test.ts"], {
      cwd: at,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const n = Number(out);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const stamp = cliStamp();
  const dist = join(here, "../dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "stamp.json"), `${JSON.stringify(stamp === undefined ? {} : { stamp })}\n`);
}
