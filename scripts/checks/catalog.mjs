// Refuses a push to main after which the App Store's catalog disagrees with the apps, or with the entries copied from it
// (workers/dashboard/src/lib/public-apps.ts): the dashboard's build refuses it too (scripts/apps/app-icons.ts
// checkCatalog, which this runs), but only once it is on main, where it stops every deploy.
//   node scripts/checks/catalog.mjs <from> <to>   <from>: main as it is; <to>: the commit pushed to it
// It reads <to>, not the working tree. That is main after the push: git takes only a push that has main's last commit in
// it, and when another came first, pnpm land rebases and pushes again, and this runs again on what that made.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [from, to] = process.argv.slice(2);
const PUBLIC = "workers/dashboard/public";
/** What checkCatalog reads, and the code it runs. */
const READS = [
  `${PUBLIC}/apps`,
  ":(glob)apps/*/manifest.json",
  ":(glob)workers/dashboard/*.ts",
  ":(glob)workers/dashboard/*.json",
  "workers/dashboard/explore/categories.ts",
  "workers/dashboard/src/lib/public-apps.ts",
  "packages/app-bundle/src",
  "scripts/apps/app-icons.ts",
];

/** Whether the push changes any of it. A push that doesn't goes through, also while main is wrong already. */
function touched() {
  try {
    execFileSync("git", ["diff", "--quiet", from, to, "--", ...READS], { stdio: "ignore" });
    return false;
  } catch {
    // Also a <from> that isn't here: then it is checked.
    return true;
  }
}

if (touched()) {
  const dir = mkdtempSync(join(tmpdir(), "alto-catalog-"));
  try {
    const files = execFileSync("git", ["archive", "--format=tar", to, "--", "package.json", ...READS], { maxBuffer: 1 << 29 });
    execFileSync("tar", ["-xf", "-", "-C", dir], { input: files });
    const { checkCatalog } = await import(pathToFileURL(join(dir, "scripts/apps/app-icons.ts")).href);
    process.chdir(dir);
    checkCatalog(PUBLIC);
  } catch (e) {
    if (e.code === "ERR_MODULE_NOT_FOUND") console.error(`pre-push: the catalog's check needs a file it doesn't take along: add it to READS (scripts/checks/catalog.mjs). ${e.message}`);
    else console.error(`pre-push: this would stop every deploy. ${e.message}`);
    process.exitCode = 1;
  } finally {
    process.chdir("/");
    rmSync(dir, { recursive: true, force: true });
  }
}
