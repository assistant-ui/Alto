#!/usr/bin/env node
/**
 * @alto-os/cli: the `alto` command from npm. It only leads to the Alto CLI (packages/cli): the first run installs the
 * release alto-os.com serves, once its signature verifies, and every run starts that one, which updates itself from then
 * on (packages/cli/src/self-update.ts). So this package needs a new version only when this file, the install steps
 * (install.ts) or the release keys change.
 * npm Publish puts it on npm when its version changes.
 *
 * A CLI trusts the keys it was built with, so one that never got a release with new keys can't get past the old ones. This
 * package brings them: when it was built after the installed release and pins other keys, it installs the release anew.
 *
 * The release goes in a folder of this account's own, laid out as the CLI's updater leaves an npm global prefix: each
 * release in a folder of its own, a link to the current one. A command still running from an older release keeps it, and
 * the updater removes that folder by its own rule (self-update.ts sweep), never this file.
 * npm's own global folder stays npm's: installing, updating or removing this package never meets a file the CLI wrote.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { cliIn, linkRelease, releasesDir, unpackRelease } from "../../cli/src/install.ts";
import { RELEASE_KEYS, verifyRelease } from "../../cli/src/release.ts";

const SITE = "https://alto-os.com";
/** When the code this package was built from was committed, as a release's dist/stamp.json says it, in seconds (vite.config.ts). */
declare const __STAMP__: number;
const home = join(process.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "alto-cli");
/** The CLI's command in `home`, which an update never leaves missing (install.ts pointAt). */
const command = join(home, "bin/alto");

/** Whether the CLI in `home` is there and trusts the right keys: this package's, or a newer release's own. */
function current(): boolean {
  if (!existsSync(command)) return false;
  try {
    const dist = join(dirname(realpathSync(command)), "../dist");
    const { stamp = 0 } = JSON.parse(readFileSync(join(dist, "stamp.json"), "utf8")) as { stamp?: number };
    if (stamp >= __STAMP__) return true;
    // Its text, not an import: Node would keep the old module for the CLI installed in its place. Each key is an Ed25519 SPKI in base64.
    return String(readFileSync(join(dist, "release.js"), "utf8").match(/MCowBQYDK2VwAyEA[\w+/]{43}=/g)) === String(RELEASE_KEYS);
  } catch {
    return false;
  }
}

async function get(path: string): Promise<Response> {
  const response = await fetch(SITE + path, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${SITE} answered ${response.status}`);
  return response;
}

/** Installs the release the site serves beside those in `home`, then links to it, as the CLI's updater does (install.ts). */
async function install(): Promise<void> {
  const { version, stamp, build, signature } = await (await get("/alto-cli.json?names=alto-cli")).json();
  const bytes = new Uint8Array(await (await get("/alto-cli.tgz")).arrayBuffer());
  if (!verifyRelease(bytes, { name: "alto-cli", version, stamp, build }, signature)) throw new Error(`the signature of the release ${SITE} serves doesn't verify`);
  const cli = cliIn(home, "alto-cli");
  mkdirSync(releasesDir(home), { recursive: true });
  mkdirSync(dirname(cli), { recursive: true });
  const release = await unpackRelease({ bytes, to: { version, stamp }, build }, home, "alto-cli");
  // Another run was faster.
  if (current()) rmSync(release, { recursive: true, force: true });
  else await linkRelease(home, cli, release);
}

if (!current()) {
  const there = existsSync(command);
  if (process.stderr.isTTY) console.error(there ? "alto: installing the Alto CLI from alto-os.com again, for its new release keys." : "alto: getting the Alto CLI from alto-os.com. This happens once.");
  try {
    await install();
  } catch (error) {
    // fetch says why in its cause.
    const { message, cause } = error as Error & { cause?: Error };
    const why = `the Alto CLI couldn't be installed from alto-os.com: ${message}${cause ? ` (${cause.message})` : ""}`;
    if (!existsSync(command)) {
      console.error(`alto: ${why}`);
      process.exit(1);
    }
    // The one there runs meanwhile, and the next run tries again.
    if (process.stderr.isTTY) console.error(`alto: ${why}\nalto: the installed one runs until that works.`);
  }
}
await import(pathToFileURL(realpathSync(command)).href);
