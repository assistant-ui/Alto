// Builds every example's app with the app's own `build` script, which packs it into app/dist/app.wbn, and copies that bundle
// to the gallery's public/apps/<slug>.wbn, where the example's site (or, for an app alone, the gallery's) loads it.
// `node scripts/build-apps.ts <slug>` builds one.
//
// The bundles are unsigned, so an app's identity is the URL this site serves it from: keep the name stable, or the
// app gets a new origin and empty storage on every build.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { listExamples } from "./list-examples.ts";

const root = resolve(import.meta.dirname, "..");
const only = process.argv[2];
const out = resolve(root, "public/apps");
mkdirSync(out, { recursive: true });
let failed = false;
for (const { folder, slug } of listExamples(resolve(root, "examples"))) {
  if (only && only !== slug) continue;
  const dir = resolve(root, "examples", folder, "app");
  console.log(`${slug}:`);
  try {
    execFileSync("pnpm", ["run", "--silent", "build"], { cwd: dir, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, BUILD_ID: "alto-examples" } });
    cpSync(resolve(dir, "dist/app.wbn"), resolve(out, `${slug}.wbn`));
  } catch (error) {
    failed = true;
    console.error(`${slug}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (failed) process.exit(1);
