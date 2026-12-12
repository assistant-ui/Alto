// The CLI's build stamp: the commit time, in seconds, of the checkout it was built from (any newer commit is a newer
// CLI, so a shallow clone has all it needs). It refuses nothing (only the CLI contract does, client-gate.ts): a CLI
// installed from a checkout behind it says a newer one is out (src/update.ts). The CLI's build writes it to
// dist/stamp.json, and the site's pack (site.mjs) stamps the same number in.
//   node scripts/stamp.mjs   writes dist/stamp.json (the build runs it)
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");

/** The stamp of the checkout at `root`, or undefined where git isn't there (a tarball). */
export function cliStamp(at = root) {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%ct"], {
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
