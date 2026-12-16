// node --test-global-setup=./tests/build-kit.mjs --test …: builds the host kit apposd runs on (`pnpm host:kit`, into
// the repo's dist-host/) once, before any test file imports it, so the tests run this checkout's kit. A plain
// `node --test` script is what scripts/tests.mjs (and so pre-push) runs.
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export function globalSetup() {
  execFileSync(process.execPath, [join(import.meta.dirname, "../../host-kit/build.mjs")], { stdio: ["ignore", "ignore", "inherit"] });
}
