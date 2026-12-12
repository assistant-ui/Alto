/**
 * The appOS CLI keeps itself current from the appOS site (docs/appos-cli.md, "Updates and versions"). The site serves
 * the package at `/appos-cli.tgz` and which release it is at `/appos-cli.json`: `{ name, version, stamp?, build,
 * sha256, signature, url? }` (scripts/site.mjs writes both as the Deploy workflow builds the site). So a deploy is all
 * it takes to ship a CLI change:
 *   - At most once an hour, and when `appos agent` starts, a command starts `appos update --background` beside itself
 *     (detached: the command never waits for it). That asks the site which CLI it serves and installs it when it is
 *     newer than the CLI on disk: by version, then by build stamp (scripts/stamp.mjs: when the CLI's code last
 *     changed). Never an older one, whatever the site serves.
 *   - It installs the way npm's global install was made: `npm install --global --prefix <prefix> <package>`. A
 *     checkout's CLI updates with git pull and a build, and one from anywhere else (npx) with npm: neither updates
 *     itself (update.ts installOf).
 *   - Quiet: the next command says it in one line on stderr, "appos updated to 0.1.1 (Nov 27, 2:05 PM)", and nothing
 *     is said otherwise. An install that fails is said once for that CLI, and tried again a day later.
 *   - `appos update` does it now and says what it did. APPOS_AUTO_UPDATE=0 turns the background one off.
 *   - Safety: only a signed release (release.ts), with no way around it. The site says the release's build number and
 *     signature, and the signature must verify, by a key pinned in release.ts, over the exact bytes npm is then given
 *     and the name, version, stamp and build the site said: so neither the site nor its host can put code of its own
 *     on this machine, nor hand back an older release: never one older than this CLI, and never a build below the one
 *     this machine last updated it to (its high-water mark, update-check.json `releases`). One with no signature isn't
 *     even downloaded. Refused, it is said once ("isn't installed", and why) and this CLI stays as it is. And still:
 *     the package comes from the site's own origin, over https (a site on this machine: its loopback URL), with no
 *     redirect; it is a package named appos-cli, of the version and stamp the site said; and npm installs it with no
 *     install scripts (the CLI needs none).
 *   - One update at a time: a lock in the config folder (update.lock), taken over once its holder is gone.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { isLoopback } from "./auth.ts";
import { configDir, readJson, writeJson } from "./config.ts";
import { RELEASE_KEYS, sha256Of, verifyRelease } from "./release.ts";
import { CLI_DIR, autoUpdateOff, contractOnDisk, installOf, newerVersion, stampOnDisk, updateCommand } from "./update.ts";

/** An appOS CLI: its version (package.json), build stamp (dist/stamp.json) and the Board CLI contract it speaks. */
export type Cli = { version: string; stamp?: number; contract?: number };

/** The package name this installs, and nothing else. */
export const PACKAGE = "appos-cli";
/** The appOS site this CLI updates from (APPOS_SITE: another, such as a site on this machine). */
export const DEFAULT_SITE = "https://appos.assistant-ui.workers.dev";
export const siteOf = (env: NodeJS.ProcessEnv = process.env) => (env.APPOS_SITE || DEFAULT_SITE).replace(/\/+$/, "");
/** The line that installs this CLI from the site, on a machine without it. */
export const installLine = (site = siteOf()) => `npm i -g --allow-remote=all '${site}/appos-cli.tgz'`;
/** How often a command starts a check at most; one that `appos agent` or a refusal forces, at most once a minute. */
export const CHECK_EVERY_MS = 3600_000;
export const FORCED_EVERY_MS = 60_000;
/** A failed install of one CLI is tried again (in the background) after a day. */
export const RETRY_FAILED_MS = 24 * 3600_000;
/** A lock older than this is a holder that died mid-update. */
export const LOCK_STALE_MS = 10 * 60_000;
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024;

const checkFile = () => join(configDir(), "update-check.json");
const newsFile = () => join(configDir(), "update-news.json");
const lockFile = () => join(configDir(), "update.lock");

/** a is newer than b: by version, then by stamp (an unstamped b is older than a stamped a); never of an older contract. */
export function newer(a: Cli, b: Cli): boolean {
  if (a.contract !== undefined && b.contract !== undefined && a.contract < b.contract) return false;
  if (newerVersion(a.version, b.version)) return true;
  if (newerVersion(b.version, a.version)) return false;
  return a.stamp !== undefined && (b.stamp === undefined || a.stamp > b.stamp);
}

/** A CLI as a line says it: `0.1.1 (Nov 27, 2:05 PM)`, the time its code last changed, in this machine's time zone. */
export const cliName = (cli: Cli) =>
  cli.stamp === undefined ? cli.version : `${cli.version} (${new Date(cli.stamp * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })})`;

/** The CLI in `cliDir` now (another process may have updated it since this one started); undefined mid-install. */
export function onDisk(cliDir = CLI_DIR): Cli | undefined {
  try {
    const version = (JSON.parse(readFileSync(join(cliDir, "package.json"), "utf8")) as { version?: unknown }).version;
    if (typeof version !== "string") return undefined;
    const stamp = stampOnDisk(join(cliDir, "dist/stamp.json"));
    const contract = contractOnDisk(join(cliDir, "dist/protocol.js"));
    return { version, ...(stamp !== undefined && { stamp }), ...(contract !== undefined && { contract }) };
  } catch {
    return undefined;
  }
}

/** Whether the package URL the site names is the site's own: its origin, https (or a site on this machine), a .tgz. */
export function fromSite(raw: string, site: string): boolean {
  let url: URL;
  let home: URL;
  try {
    url = new URL(raw);
    home = new URL(site);
  } catch {
    return false;
  }
  if (url.origin !== home.origin || url.username || url.password || !url.pathname.endsWith(".tgz")) return false;
  return url.protocol === "https:" || (url.protocol === "http:" && isLoopback(home.href));
}

// ── The package ──

/** One file of a .tgz, by its path under the package's folder (npm takes the first folder, whatever its name). */
export function fileIn(tgz: Uint8Array, path: string): Buffer | undefined {
  const tar = gunzipSync(tgz, { maxOutputLength: 4 * MAX_PACKAGE_BYTES });
  let found: Buffer | undefined;
  let long: string | undefined;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const text = (start: number, length: number) => header.subarray(start, start + length).toString("utf8").replace(/\0[\s\S]*$/, "");
    const size = Number.parseInt(text(124, 12).trim() || "0", 8);
    if (!Number.isFinite(size) || size < 0) break;
    const type = text(156, 1);
    const prefix = text(345, 155);
    const name = long ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
    long = undefined;
    const body = tar.subarray(at + 512, at + 512 + size);
    if (type === "x") long = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString("utf8"))?.[1];
    else if (type === "L") long = body.toString("utf8").replace(/\0[\s\S]*$/, "");
    else if ((type === "0" || type === "") && name.replace(/^[^/]+\//, "") === path && name.includes("/")) found = Buffer.from(body);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return found;
}

/** What a .tgz is: its package's name and the CLI it holds; undefined when it isn't a package. */
export function packageOf(tgz: Uint8Array): (Cli & { name: string }) | undefined {
  try {
    const pkg = JSON.parse(fileIn(tgz, "package.json")?.toString("utf8") ?? "null") as { name?: unknown; version?: unknown } | null;
    if (typeof pkg?.name !== "string" || typeof pkg.version !== "string") return undefined;
    const stamp = (JSON.parse(fileIn(tgz, "dist/stamp.json")?.toString("utf8") ?? "{}") as { stamp?: unknown }).stamp;
    const contract = /export const CLI_CONTRACT = (\d+)/.exec(fileIn(tgz, "dist/protocol.js")?.toString("utf8") ?? "")?.[1];
    return { name: pkg.name, version: pkg.version, ...(Number.isInteger(stamp) && { stamp: stamp as number }), ...(contract && { contract: Number(contract) }) };
  } catch {
    return undefined;
  }
}

// ── What the site serves ──

/** The site's offer: the CLI it serves, the package's URL and, for a release, its build number and signature (release.ts). */
export type Offer = { from: string; url: string; cli: Cli; build?: number; signature?: string };

const timed = (ms: number): typeof fetch => (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(ms) });

/** What the site serves (`<site>/appos-cli.json`), or why it isn't taken (a URL off the site's origin); undefined when it serves none. */
export async function offerOf(site: string, fetcher: typeof fetch): Promise<Offer | string | undefined> {
  const response = await fetcher(`${site}/appos-cli.json`, { redirect: "error", headers: { accept: "application/json" } });
  if (!response.ok) return undefined;
  const answer = (await response.json().catch(() => undefined)) as { name?: unknown; version?: unknown; stamp?: unknown; build?: unknown; signature?: unknown; url?: unknown } | undefined;
  if (answer?.name !== PACKAGE || typeof answer.version !== "string" || !/^\d+\.\d+\.\d+/.test(answer.version)) return undefined;
  const raw = typeof answer.url === "string" ? answer.url : "appos-cli.tgz";
  const url = URL.canParse(raw, `${site}/`) ? new URL(raw, `${site}/`).href : raw;
  if (!fromSite(url, site)) return `${site} serves its CLI from ${URL.canParse(url) ? new URL(url).origin : "something that isn't a URL"}, not from its own origin over https: not taken.`;
  const int = (n: unknown) => (typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined);
  const stamp = int(answer.stamp);
  const build = int(answer.build);
  const signature = typeof answer.signature === "string" && answer.signature ? answer.signature.slice(0, 200) : undefined;
  return {
    from: site,
    url,
    cli: { version: answer.version.slice(0, 40), ...(stamp !== undefined && { stamp }) },
    ...(build !== undefined && { build }),
    ...(signature && { signature }),
  };
}

// ── One at a time ──

const alive = (pid: unknown) => {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Takes the update lock: its release, or undefined while another process holds it (one that died gives it up). */
export function takeLock(now = Date.now(), file = lockFile()): (() => void) | undefined {
  for (let tries = 0; tries < 2; tries++) {
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, JSON.stringify({ pid: process.pid, at: now }), { flag: "wx", mode: 0o600 });
      return () => {
        if (readJson<{ pid?: unknown }>(file, {}).pid === process.pid) rmSync(file, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return undefined;
      const held = readJson<{ pid?: unknown; at?: unknown }>(file, {});
      if (alive(held.pid) && typeof held.at === "number" && now - held.at < LOCK_STALE_MS) return undefined;
      rmSync(file, { force: true });
    }
  }
  return undefined;
}

// ── When ──

/** A CLI that failed to install or was refused, and when. */
type Failed = Cli & { build?: number; at: number };
/**
 * update-check.json: when the last check started; the CLIs that failed or were refused lately (`failed`); and, by CLI
 * folder, the release this machine last updated it to (`releases`: its build, the high-water mark below which no
 * release is taken again, and the SHA-256 of its package).
 */
type CheckState = { at?: number; failed?: Failed[]; releases?: Record<string, { build: number; sha256: string; at: number }> };

const failedIn = (state: CheckState): Failed[] => (Array.isArray(state.failed) ? state.failed.filter((f) => typeof f?.version === "string" && typeof f.at === "number") : []);
const sameRelease = (a: Cli & { build?: number }, b: Offer) => a.version === b.cli.version && a.stamp === b.cli.stamp && a.build === b.build;

/** Whether a check is due (the last one started `every` ago or more); if so, it is marked started now. */
export function claimCheck(now = Date.now(), every = CHECK_EVERY_MS): boolean {
  const state = readJson<CheckState>(checkFile(), {});
  if (typeof state.at === "number" && state.at <= now && now - state.at < every) return false;
  try {
    writeJson(checkFile(), { ...state, at: now });
  } catch {
    // Not remembered: no check, or every command would start one.
    return false;
  }
  return true;
}

export type Spawner = (command: string, args: string[]) => void;
const detached: Spawner = (command, args) => {
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
};

/**
 * Starts `appos update --background` beside this command when a check is due: an hour since the last (`force`, at
 * `appos agent` start or when a board refused this CLI as too old: a minute). Only a CLI that updates itself. Never
 * waits, never throws; true when it started one.
 */
export function autoUpdate(options: { force?: boolean; now?: number; env?: NodeJS.ProcessEnv; cliDir?: string; spawner?: Spawner } = {}): boolean {
  try {
    const cliDir = options.cliDir ?? CLI_DIR;
    if (autoUpdateOff(options.env) || installOf(cliDir).kind !== "npm") return false;
    if (!claimCheck(options.now, options.force ? FORCED_EVERY_MS : CHECK_EVERY_MS)) return false;
    (options.spawner ?? detached)(process.execPath, [join(cliDir, "bin/appos.js"), "update", "--background"]);
    return true;
  } catch {
    return false;
  }
}

/** What the background update left to say, said once by the next command to read it: one line, or undefined. */
export function newsLine(file = newsFile()): string | undefined {
  const mine = `${file}.${process.pid}`;
  try {
    renameSync(file, mine);
  } catch {
    return undefined;
  }
  const news = readJson<{ updated?: Cli; failed?: Cli & { why?: string }; refused?: Cli & { why?: string } }>(mine, {});
  rmSync(mine, { force: true });
  if (news.updated?.version) return `appos updated to ${cliName(news.updated)}`;
  if (news.refused?.version) return `appos: the newer appOS CLI ${cliName(news.refused)} isn't installed${news.refused.why ? `: ${news.refused.why}` : ""}. This CLI stays as it is.`;
  if (news.failed?.version) return `appos: installing the newer appOS CLI ${cliName(news.failed)} failed${news.failed.why ? `: ${news.failed.why}` : ""}. Try it again: appos update`;
  return undefined;
}

// ── The update ──

export type Npm = (args: string[]) => Promise<void>;

/** npm beside the Node running this (the one that installed it, usually), else the PATH's; its first error line on failure. */
export const runNpm: Npm = (args) =>
  new Promise((resolve, reject) => {
    const windows = process.platform === "win32";
    const beside = join(dirname(process.execPath), windows ? "npm.cmd" : "npm");
    const npm = existsSync(beside) ? beside : windows ? "npm.cmd" : "npm";
    const argv = windows ? args.map((a) => `"${a}"`) : args;
    execFile(windows ? `"${npm}"` : npm, argv, { timeout: 5 * 60_000, shell: windows, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (!error) return resolve();
      const line = String(stderr).split("\n").map((l) => l.replace(/^npm (ERR!|error)\s*/, "").trim()).find((l) => l && !/^(code|errno|syscall)\b/.test(l));
      reject(new Error((error as NodeJS.ErrnoException).code === "ENOENT" ? "npm isn't on the PATH" : `npm: ${(line ?? error.message).slice(0, 200)}`));
    });
  });

export type UpdateResult =
  | { done: "updated"; from: Cli; to: Cli; source: string; release: { build: number; sha256: string }; notes: string[] }
  | { done: "current"; cli: Cli; notes: string[] }
  | { done: "skipped"; why: string; notes: string[] }
  | { done: "failed"; to?: Cli; why: string; notes: string[]; refused?: true };

/** A package this CLI won't install whatever the retry: unsigned, a signature that doesn't verify, or an older one. */
class Refused extends Error {}

/** A verified release, ready to install: its bytes, the CLI they are, its build and their SHA-256. */
type Verified = { bytes: Uint8Array; to: Cli; build: number; sha256: string };

/**
 * `appos update`: installs the CLI the site serves when it is newer than the one on disk and a release signed by one
 * of `keys` (release.ts; tests pass their own). In the background (`background`) it says nothing itself: it leaves
 * the news for the next command (newsLine), and a CLI that failed to install, or was refused, waits a day before it is
 * tried again.
 */
export async function selfUpdate(
  options: { background?: boolean; cliDir?: string; fetcher?: typeof fetch; npm?: Npm; now?: number; keys?: readonly string[]; site?: string } = {},
): Promise<UpdateResult> {
  const cliDir = options.cliDir ?? CLI_DIR;
  const keys = options.keys ?? RELEASE_KEYS;
  const now = options.now ?? Date.now();
  const site = (options.site ?? siteOf()).replace(/\/+$/, "");
  const notes: string[] = [];
  const install = installOf(cliDir);
  if (install.kind === "checkout") return { done: "skipped", why: `This appOS CLI runs from a checkout (${install.root}), which doesn't update itself. Update it: ${updateCommand(cliDir)}`, notes };
  if (install.kind === "other") return { done: "skipped", why: `This appOS CLI isn't npm's global install (it runs from ${cliDir}), so it doesn't update itself. Update it: ${updateCommand(cliDir)}`, notes };
  const release = takeLock(now);
  if (!release) return { done: "skipped", why: "Another appos command is updating this CLI now. Try again in a minute.", notes };
  try {
    const mine = onDisk(cliDir);
    if (!mine) return { done: "failed", why: `The CLI in ${cliDir} can't be read now (being installed?).`, notes };
    const fetcher = options.fetcher ?? timed(20_000);
    const answer = await offerOf(site, fetcher).catch((error: unknown) => `${site} couldn't be reached: ${error instanceof Error ? error.message : String(error)}`);
    if (typeof answer === "string") return { done: "skipped", why: answer, notes };
    if (!answer) return { done: "skipped", why: `${site} serves no appOS CLI to update from.`, notes };
    const offer = answer;
    if (!newer(offer.cli, mine)) return { done: "current", cli: mine, notes };
    const state = readJson<CheckState>(checkFile(), {});
    const failed = failedIn(state).find((f) => sameRelease(f, offer));
    // In the background, one that failed less than a day ago waits.
    if (options.background && failed && now - failed.at < RETRY_FAILED_MS) return { done: "skipped", why: `Installing ${cliName(offer.cli)} failed less than a day ago.`, notes };
    const mark = state.releases?.[cliDir]?.build ?? 0;
    let verified: Verified | undefined;
    let miss: { why: string; refused: boolean } | undefined;
    try {
      verified = await download(offer, mine, mark, fetcher, keys);
    } catch (error) {
      miss = { why: error instanceof Error ? error.message : String(error), refused: error instanceof Refused };
    }
    if (verified) {
      try {
        await install_(verified.bytes, verified.to, install.prefix, options.npm ?? runNpm, cliDir);
      } catch (error) {
        miss = { why: error instanceof Error ? error.message : String(error), refused: false };
      }
    }
    // What was refused or failed is remembered (it waits a day in the background); what installed is the new mark.
    const latest = readJson<CheckState>(checkFile(), {});
    const keep = failedIn(latest).filter((f) => now - f.at < 2 * RETRY_FAILED_MS && !sameRelease(f, offer));
    writeJson(checkFile(), {
      ...latest,
      failed: [...keep, ...(miss ? [{ ...offer.cli, ...(offer.build !== undefined && { build: offer.build }), at: now }] : [])].slice(-20),
      ...(verified && !miss && { releases: { ...latest.releases, [cliDir]: { build: verified.build, sha256: verified.sha256, at: now } } }),
    });
    if (verified && !miss) {
      if (options.background) writeJson(newsFile(), { updated: verified.to });
      return { done: "updated", from: mine, to: verified.to, source: site, release: { build: verified.build, sha256: verified.sha256 }, notes };
    }
    const why = miss!.refused ? `${miss!.why}, so it isn't installed, and this CLI stays ${cliName(mine)}.` : miss!.why;
    // Said once for that CLI: a retry a day later that fails again says nothing more.
    if (options.background && !failed) writeJson(newsFile(), miss!.refused ? { refused: { ...offer.cli, why: miss!.why } } : { failed: { ...offer.cli, why: miss!.why } });
    return { done: "failed", to: offer.cli, why, notes, ...(miss!.refused && { refused: true as const }) };
  } finally {
    release();
  }
}

/**
 * Downloads the site's package and checks it is a release signed by one of `keys` (release.ts) of the CLI and build
 * the site said, over these exact bytes, newer than this CLI and of no earlier build than `mark` (the release this
 * machine last updated to; a build is signed once, so the same build is the same package): the bytes to install, or
 * why not (Refused: never taken).
 */
async function download(offer: Offer, mine: Cli, mark: number, fetcher: typeof fetch, keys: readonly string[]): Promise<Verified> {
  if (!keys.length) throw new Refused(`no release key is pinned in this CLI yet (no release of it can verify)`);
  if (!offer.signature || offer.build === undefined) throw new Refused(`${offer.from} serves it with no release signature`);
  if (offer.build < mark) throw new Refused(`${offer.from} serves it as release build ${offer.build}, older than build ${mark}, which this CLI was updated to`);
  const response = await fetcher(offer.url, { redirect: "error" });
  if (!response.ok) throw new Error(`${offer.from} answered ${response.status} for its CLI package`);
  if (Number(response.headers.get("content-length") ?? 0) > MAX_PACKAGE_BYTES) throw new Error(`${offer.from}'s CLI package is too large`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_PACKAGE_BYTES) throw new Error(`${offer.from}'s CLI package is too large`);
  // Over these bytes, before anything reads inside them: the release the site said, signed by a key this CLI trusts.
  const said = { name: PACKAGE, version: offer.cli.version, ...(offer.cli.stamp !== undefined && { stamp: offer.cli.stamp }), build: offer.build };
  if (!verifyRelease(bytes, said, offer.signature, keys)) throw new Refused(`the release signature ${offer.from} serves with it doesn't verify (the package isn't the one signed, or no key this CLI trusts signed it)`);
  const pkg = packageOf(bytes);
  if (!pkg) throw new Error(`what ${offer.from} served isn't a package`);
  if (pkg.name !== PACKAGE) throw new Error(`${offer.from} served ${pkg.name.slice(0, 80)}, not ${PACKAGE}`);
  const to: Cli = { version: pkg.version, ...(pkg.stamp !== undefined && { stamp: pkg.stamp }), ...(pkg.contract !== undefined && { contract: pkg.contract }) };
  if (to.version !== offer.cli.version || to.stamp !== offer.cli.stamp) throw new Error(`${offer.from} served ${cliName(to)}, not the ${cliName(offer.cli)} it said`);
  // A signed release, but older than this CLI (or of an older contract): never installed.
  if (!newer(to, mine)) throw new Refused(`${offer.from}'s package, ${cliName(to)}, is no newer than this CLI`);
  return { bytes, to, build: offer.build, sha256: sha256Of(bytes) };
}

/** Installs these bytes (download's, verified) where this CLI is, with no install scripts. */
async function install_(bytes: Uint8Array, to: Cli, prefix: string, npm: Npm, cliDir: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "appos-update-"));
  try {
    const file = join(dir, "appos-cli.tgz");
    writeFileSync(file, bytes);
    // A local file, never the URL (npm 11 refuses a URL unless --allow-remote): --allow-file in case its default goes the same way.
    await npm(["install", "--global", "--prefix", prefix, "--allow-file=all", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const after = onDisk(cliDir);
  if (!after || after.version !== to.version || after.stamp !== to.stamp) throw new Error(`npm finished, but the CLI in ${cliDir} is ${after ? cliName(after) : "unreadable"}`);
}
