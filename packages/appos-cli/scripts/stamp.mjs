// The CLI's build stamp: the commit time, in seconds, of the checkout it was built from (any newer commit is a newer
// CLI, so a shallow clone has all it needs). A release keeps the live release's stamp while its package is the same
// (site.mjs), so a released CLI's stamp is the first commit that shipped its code. It refuses nothing: it orders
// releases of one version, as self-update.ts newer() compares them. The CLI's build writes it to dist/stamp.json, and
// the site's pack (site.mjs) stamps the same number in.
//   node scripts/stamp.mjs   writes dist/stamp.json (the build runs it)
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");

/** The stamp of the checkout at `root`, or undefined where git isn't there (a tarball). */
export function cliStamp() {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%ct"], {
      cwd: root,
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
