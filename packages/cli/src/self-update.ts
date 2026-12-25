/**
 * The Alto CLI keeps itself current from the Alto site. The site serves
 * the package at `/alto-cli.tgz` and which release it is at `/alto-cli.json`, asked as `/alto-cli.json?names=alto-cli`
 * (`/appos-cli.*` before the Alto rename, still served for the CLIs that ask there, and asked here of a site that answers
 * no alto-cli.json): `{ name, version, stamp?, build, sha256, signature }` (scripts/site.mjs writes both as the deploy
 * builds the site). So a deploy is all it takes to ship a CLI change:
 *   - At most once an hour, and when `alto agent` starts, a command starts `alto update --background` beside itself
 *     (detached: the command never waits for it): any command, the Board's too, from one place (alto.ts besideCommand),
 *     but for hooks and event streams. That asks the site which CLI it serves and installs it when it is
 *     newer than the CLI on disk: by version, then by build stamp (scripts/stamp.mjs: the time of the commit that first
 *     packed this package; a deploy that packs the same package serves the live release again, scripts/site.mjs).
 *     Never an older one, whatever the site serves.
 *   - Only npm's global install updates itself. A checkout's CLI updates with git pull and a build, and one from
 *     anywhere else (npx) with npm (update.ts installOf).
 *   - The `alto` command is there throughout, however many agents run it: npm unpacks the release into a folder of its
 *     own (`<prefix>/lib/alto-cli-releases/<build>-…`), it is run once to check it, and only then does
 *     `<prefix>/lib/node_modules/alto-cli` become a link to it, by a rename. A release's folder never changes, so a
 *     command keeps the code it started with. An update that fails or is killed before the rename leaves the CLI there was.
 *   - A release that doesn't start all the same (damaged since, or a Node it can't run on) leaves its commands to the
 *     newest one before it that does (bin/alto.js); that one, updating, takes its place until a release that starts is in.
 *   - Quiet: the next command says it in one line on stderr, "alto updated to 0.1.1 (built Nov 27, 2:05 PM)", and nothing
 *     is said otherwise. An install that fails is said once for that CLI, and tried again a day later.
 *   - `alto update` does it now and says what it did. ALTO_AUTO_UPDATE=0 turns the background one off.
 *   - Safety: only a signed release (release.ts), with no way around it. The site says the release's build number and
 *     signature, and the signature must verify, by a key pinned in release.ts, over the exact bytes npm is then given
 *     and the name, version, stamp and build the site said: so neither the site nor its host can put code of its own
 *     on this machine, nor hand back an older release: never one older than this CLI, and never a build below the one
 *     this machine last updated it to (its high-water mark, update-check.json `releases`). One with no signature isn't
 *     even downloaded. Refused, it is said once ("isn't installed", and why) and this CLI stays as it is. And still:
 *     the package comes from the site's own origin, over https (a site on this machine: its loopback URL), with no
 *     redirect; it is a package named alto-cli (or appos-cli, its name before the Alto rename), of the version and stamp
 *     the site said; and npm installs it with no install scripts (the CLI needs none).
 *   - The package's name: an install under appos-cli moves to alto-cli once the site serves that, at the same version
 *     too (alto-cli installed beside it, taking the `alto` command; the alto-cli CLI then removes the old folder,
 *     retireOldPackage). Never back from alto-cli to appos-cli.
 *   - One update at a time for an install, whatever config folders its commands use: a lock beside the releases, the
 *     operating system's, so it ends with the process that holds it (takeLock).
 */
import { execFile, spawn } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { isLoopback } from "./auth.ts";
import { configDir, readJson, writeJson } from "./config.ts";
import { RELEASES } from "./edition.ts";
import { alive as isAlive } from "./proc.ts";
import { RELEASE_KEYS, sha256Of, verifyRelease } from "./release.ts";
import { refreshPlugin, refreshShim, retireOldPackage } from "./setup.ts";
import { CLI_DIR, RUNNING_DIR, autoUpdateOff, contractOnDisk, installOf, newerVersion, stampOnDisk, updateCommand } from "./update.ts";

/** An Alto CLI: its version (package.json), build stamp (dist/stamp.json) and the Board CLI contract it speaks. */
type Cli = { version: string; stamp?: number; contract?: number };

/**
 * The package names this installs, and nothing else: alto-cli, and appos-cli, its name before the Alto rename (CLIs
 * before 0.1.5 take only that one, so the site serves it too).
 */
const PACKAGE = "alto-cli";
const OLD_PACKAGE = "appos-cli";
const isPackage = (name: unknown): name is string => name === PACKAGE || name === OLD_PACKAGE;
/** The package a CLI folder holds: npm names the folder after it. */
const packageIn = (cliDir: string) => (basename(cliDir) === OLD_PACKAGE ? OLD_PACKAGE : PACKAGE);
/** The Alto site this CLI updates from (ALTO_SITE: another, such as a site on this machine). */
export const DEFAULT_SITE = "https://appos.assistant-ui.workers.dev";
export const siteOf = () => (process.env.ALTO_SITE || DEFAULT_SITE).replace(/\/+$/, "");
/** How often a command starts a check at most; one that `alto agent` or a refusal forces, at most once a minute. */
const CHECK_EVERY_MS = 3600_000;
const FORCED_EVERY_MS = 60_000;
/** A failed install of one CLI is tried again (in the background) after a day. */
const RETRY_FAILED_MS = 24 * 3600_000;
/** The releases kept beside the current one, for the commands still running on them. */
const KEPT_RELEASES = 3;
/** And each for this long after it was replaced: another account's command can't mark the one it runs from (markInUse). */
const KEPT_MS = 2 * 24 * 3600_000;
/** But no more than this many (24 MB each), however many came in that time. */
const MOST_RELEASES = 10;
/** By when a command that has started has loaded its code. */
const LOADED_MS = 5_000;
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024;

const checkFile = () => join(configDir(), "update-check.json");
const newsFile = () => join(configDir(), "update-news.json");
/** Where an install under `prefix` keeps its releases, a folder each, and its update lock. */
const releasesDir = (prefix: string) => join(prefix, "lib", RELEASES);
/** The CLI's folder in a release's: where npm puts it, bin/alto.js looks for it and installedDir (edition.ts) reads it from. */
const cliIn = (release: string, name: string) => join(release, "lib/node_modules", name);

/** a is newer than b: by version, then by stamp (an unstamped b is older than a stamped a); never of an older contract. */
export function newer(a: Cli, b: Cli): boolean {
  if (a.contract !== undefined && b.contract !== undefined && a.contract < b.contract) return false;
  if (newerVersion(a.version, b.version)) return true;
  if (newerVersion(b.version, a.version)) return false;
  return a.stamp !== undefined && (b.stamp === undefined || a.stamp > b.stamp);
}

/** A CLI as a line says it: `0.1.1 (built Nov 27, 2:05 PM)`, the time its code last changed, in this machine's time zone. */
export const cliName = (cli: Cli) =>
  cli.stamp === undefined ? cli.version : `${cli.version} (built ${new Date(cli.stamp * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })})`;

/** The CLI in `cliDir` now (another process may have updated it since this one started); undefined mid-install. */
function onDisk(cliDir = CLI_DIR): Cli | undefined {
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

// ── The package ──

/**
 * One file of a .tgz, by its path under the package's folder (npm takes the first folder, whatever its name). Only the
 * plain 100-byte tar name is read: scripts/site.mjs, which writes every release this CLI installs, writes no other.
 */
export function fileIn(tgz: Uint8Array, path: string): Buffer | undefined {
  const tar = gunzipSync(tgz, { maxOutputLength: 4 * MAX_PACKAGE_BYTES });
  let found: Buffer | undefined;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const text = (start: number, length: number) => header.subarray(start, start + length).toString("utf8").replace(/\0[\s\S]*$/, "");
    const size = Number.parseInt(text(124, 12).trim() || "0", 8);
    if (!Number.isFinite(size) || size < 0) break;
    const type = text(156, 1);
    const name = text(0, 100);
    if ((type === "0" || type === "") && name.replace(/^[^/]+\//, "") === path && name.includes("/")) found = Buffer.from(tar.subarray(at + 512, at + 512 + size));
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

/** The site's offer: the package's name, the CLI it serves, the package's URL and, for a release, its build number and signature (release.ts). */
type Offer = { from: string; name: string; url: string; cli: Cli; build?: number; signature?: string };

const timed = (ms: number): typeof fetch => (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(ms) });

/**
 * What the site serves (`<site>/alto-cli.json?names=alto-cli`, its package at `<site>/alto-cli.tgz`; else its
 * appos-cli.*), or why it isn't asked (a site that isn't https, or http on this machine); undefined when it serves none,
 * or only an appos-cli to an install under alto-cli (`own`, never moved back).
 */
async function offerOf(site: string, fetcher: typeof fetch, own: string): Promise<Offer | string | undefined> {
  const url = URL.canParse(site) ? new URL(site) : undefined;
  if (!url || url.username || url.password || !(url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.href)))) return `${site} isn't an https site (or http on this machine): no CLI is taken from it.`;
  // ?names=alto-cli: this CLI takes a package under either name. The site answers a CLI that asks without it (one
  // before 0.1.5, which takes only appos-cli) with 404, so it asks for appos-cli.json next (workers/dashboard/worker.ts).
  let name = "alto-cli";
  let response = await fetcher(`${site}/${name}.json?names=${PACKAGE}`, { redirect: "error", headers: { accept: "application/json" } });
  if (!response.ok) {
    name = "appos-cli";
    response = await fetcher(`${site}/${name}.json`, { redirect: "error", headers: { accept: "application/json" } });
  }
  if (!response.ok) return undefined;
  const answer = (await response.json().catch(() => undefined)) as { name?: unknown; version?: unknown; stamp?: unknown; build?: unknown; signature?: unknown } | undefined;
  if (!isPackage(answer?.name) || typeof answer.version !== "string" || !/^\d+\.\d+\.\d+/.test(answer.version)) return undefined;
  if (own === PACKAGE && answer.name !== PACKAGE) return undefined;
  const int = (n: unknown) => (typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined);
  const stamp = int(answer.stamp);
  const build = int(answer.build);
  const signature = typeof answer.signature === "string" && answer.signature ? answer.signature.slice(0, 200) : undefined;
  return {
    from: site,
    name: answer.name,
    url: `${site}/${name}.tgz`,
    cli: { version: answer.version.slice(0, 40), ...(stamp !== undefined && { stamp }) },
    ...(build !== undefined && { build }),
    ...(signature && { signature }),
  };
}

// ── One at a time ──

/**
 * Takes the update lock of the install under `prefix`: its release, or undefined while another process holds it. It is
 * a SQLite transaction left open, so the operating system's lock on a file: a process that dies, however it does, holds
 * it no longer. A file SQLite can't lock is made one: a damaged one emptied in place, so whoever holds it by then still
 * does, a folder or a link removed. Throws when this account can't write there.
 */
async function takeLock(prefix: string): Promise<(() => void) | undefined> {
  const sqlite = await import("node:sqlite");
  const all = releasesDir(prefix);
  if (!existsSync(all)) {
    mkdirSync(all, { recursive: true });
    chmodSync(all, 0o755);
  }
  accessSync(all, constants.W_OK);
  const file = join(all, "update.lock");
  for (let tries = 0; ; tries++) {
    const was = lstatSync(file, { throwIfNoEntry: false });
    // One it can only read, SQLite opens without a word, and then no lock on it keeps anyone out.
    if (was) accessSync(file, constants.W_OK);
    let db: DatabaseSync | undefined;
    try {
      db = new sqlite.DatabaseSync(file);
      db.exec("BEGIN EXCLUSIVE");
      const held = db;
      return () => held.close();
    } catch (error) {
      db?.close();
      if (/locked/.test(String(error))) return undefined;
      if (tries || !was) throw error;
      // Never through a link: it may lead to another file altogether.
      if (was.isFile()) truncateSync(file);
      else rmSync(file, { recursive: true, force: true });
    }
  }
}

// ── When ──

/** A CLI that failed to install or was refused, and when. */
type Failed = Cli & { build?: number; at: number };
/**
 * update-check.json: when the last check started; the CLIs that failed or were refused lately (`failed`); and, by CLI
 * folder (`readOnly`: the install this account was told it can't update), the release this machine last updated it to (`releases`: its build, the high-water mark below which no
 * release is taken again, and the SHA-256 of its package).
 */
type CheckState = { at?: number; readOnly?: string; failed?: Failed[]; releases?: Record<string, { build: number; sha256: string; at: number }> };

const failedIn = (state: CheckState): Failed[] => (Array.isArray(state.failed) ? state.failed.filter((f) => typeof f?.version === "string" && typeof f.at === "number") : []);
const sameRelease = (a: Cli & { build?: number }, b: Offer) => a.version === b.cli.version && a.stamp === b.cli.stamp && a.build === b.build;

/** Whether a check is due (the last one started `every` ago or more); if so, it is marked started now. */
function claimCheck(every: number): boolean {
  const now = Date.now();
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

const detached = (command: string, args: string[]) => {
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
};

/**
 * Starts `alto update --background` beside this command when a check is due: an hour since the last (`force`, at
 * `alto agent` start or when a board refused this CLI as too old: a minute). Only a CLI that updates itself. Never
 * waits, never throws; true when it started one.
 */
export function startUpdate(options: { force?: boolean } = {}): boolean {
  // The Claude Code plugin this package ships, once it differs from the copy Claude Code runs (setup.ts refreshPlugin).
  try {
    if (installOf(CLI_DIR).kind === "npm") {
      refreshPlugin();
      refreshShim();
      retireOldPackage();
    }
  } catch {
    // Never in a command's way.
  }
  try {
    if (autoUpdateOff() || installOf(CLI_DIR).kind !== "npm") return false;
    if (!claimCheck(options.force ? FORCED_EVERY_MS : CHECK_EVERY_MS)) return false;
    detached(process.execPath, [join(RUNNING_DIR, "bin/alto.js"), "update", "--background"]);
    return true;
  } catch {
    return false;
  }
}

/** What the background update left to say, said once by the next command to read it (alto.ts besideCommand): one line, or undefined. */
export function updateNews(): string | undefined {
  const file = newsFile();
  const mine = `${file}.${process.pid}`;
  try {
    renameSync(file, mine);
  } catch {
    return undefined;
  }
  const news = readJson<{ updated?: Cli; failed?: Cli & { why?: string }; refused?: Cli & { why?: string }; readOnly?: string }>(mine, {});
  rmSync(mine, { force: true });
  if (news.readOnly) return `alto: this account can't write ${news.readOnly}, so it doesn't update the Alto CLI there. The account that installed it does: alto update`;
  if (news.updated?.version) return `alto updated to ${cliName(news.updated)}`;
  if (news.refused?.version) return `alto: the newer Alto CLI ${cliName(news.refused)} isn't installed${news.refused.why ? `: ${news.refused.why}` : ""}. This CLI stays as it is.`;
  if (news.failed?.version) return `alto: installing the newer Alto CLI ${cliName(news.failed)} failed${news.failed.why ? `: ${news.failed.why}` : ""}. Try it again: alto update`;
  return undefined;
}

// The Board module (cli.ts, a copy) starts an update and says its news around each of its commands, its hooks too, as the
// Board CLI does. In this CLI the front door does both, once for every command (alto.ts besideCommand), so here only the
// module's forced start is one: alto agent's, and a board's refusal of this CLI as too old.
export const autoUpdate = (options: { force?: boolean } = {}): boolean => options.force === true && startUpdate(options);
export const newsLine = (): string | undefined => undefined;

// ── The update ──

/**
 * npm beside the Node running this (the one that installed it, usually), else the PATH's; its first error line on
 * failure. POSIX only, as the CLI is: its plugin hooks, monitor and board shim are sh.
 */
const runNpm = (args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const beside = join(dirname(process.execPath), "npm");
    const npm = existsSync(beside) ? beside : "npm";
    execFile(npm, args, { timeout: 5 * 60_000, maxBuffer: 4 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (!error) return resolve();
      const line = String(stderr).split("\n").map((l) => l.replace(/^npm (ERR!|error)\s*/, "").trim()).find((l) => l && !/^(code|errno|syscall)\b/.test(l));
      reject(new Error((error as NodeJS.ErrnoException).code === "ENOENT" ? "npm isn't on the PATH" : `npm: ${(line ?? error.message).slice(0, 200)}`));
    });
  });

type UpdateResult =
  | { done: "updated"; from: Cli; to: Cli; source: string; release: { build: number; sha256: string }; notes: string[] }
  | { done: "current"; cli: Cli; notes: string[] }
  | { done: "skipped"; why: string; notes: string[] }
  | { done: "failed"; to?: Cli; why: string; notes: string[]; refused?: true };

/** A package this CLI won't install whatever the retry: unsigned, a signature that doesn't verify, or an older one. */
class Refused extends Error {}

/** A verified release, ready to install: its bytes, the CLI they are, its build and their SHA-256. */
type Verified = { bytes: Uint8Array; to: Cli; build: number; sha256: string };

/**
 * `alto update`: installs the CLI the site serves when it is newer than the one on disk and a release signed by one
 * of RELEASE_KEYS (release.ts). In the background (`background`) it says nothing itself: it leaves
 * the news for the next command (newsLine), and a CLI that failed to install, or was refused, waits a day before it is
 * tried again.
 */
export async function selfUpdate(options: { background?: boolean } = {}): Promise<UpdateResult> {
  const cliDir = CLI_DIR;
  const now = Date.now();
  const site = siteOf();
  const notes: string[] = [];
  const install = installOf(cliDir);
  if (install.kind === "checkout") return { done: "skipped", why: `This Alto CLI runs from a checkout (${install.root}), which doesn't update itself. Update it: ${updateCommand(cliDir)}`, notes };
  if (install.kind === "other") return { done: "skipped", why: `This Alto CLI isn't npm's global install (it runs from ${cliDir}), so it doesn't update itself. Update it: ${updateCommand(cliDir)}`, notes };
  let release: (() => void) | undefined;
  try {
    release = await takeLock(install.prefix);
  } catch (error) {
    // Said once for the install: every later command of this account fails the same way.
    const state = readJson<CheckState>(checkFile(), {});
    if (options.background && /^(EACCES|EPERM|EROFS)$/.test((error as NodeJS.ErrnoException).code ?? "") && state.readOnly !== install.prefix) {
      writeJson(checkFile(), { ...state, readOnly: install.prefix });
      writeJson(newsFile(), { readOnly: install.prefix });
    }
    return { done: "failed", why: `${releasesDir(install.prefix)} can't be written: ${error instanceof Error ? error.message : String(error)}`, notes };
  }
  if (!release) return { done: "skipped", why: "Another alto command is updating this CLI now. Try again in a minute.", notes };
  try {
    // Nothing there, not a whole CLI (an update killed as it made its link, or an npm install that was), or one that
    // doesn't start, which left this command to an older release (bin/alto.js): one that runs is put there, unless npm is
    // just writing one. This release first; npm, run by hand, may have emptied it through the link.
    if (RUNNING_DIR !== CLI_DIR && !(await starts(CLI_DIR))) {
      // Whole, but for a newer Node than this command's: the install is every account's, so its link stays.
      const wants = nodeWanted(CLI_DIR);
      if (wants) return { done: "skipped", why: `The Alto CLI in ${CLI_DIR} needs Node ${wants}, and this is ${process.versions.node}. Run it with that one.`, notes };
      await sleep(LOADED_MS);
      if (!(await starts(CLI_DIR))) {
        for (const dir of [RUNNING_DIR, ...releasesOf(install.prefix).map((r) => cliIn(r.dir, basename(CLI_DIR)))]) {
          if (!(await starts(dir))) continue;
          await forEveryone(() => pointAt(install.prefix, CLI_DIR, dir));
          break;
        }
      }
    }
    const mine = onDisk(cliDir);
    if (!mine) return { done: "failed", why: `The CLI in ${cliDir} can't be read now (being installed?).`, notes };
    const fetcher = timed(20_000);
    const own = packageIn(cliDir);
    const answer = await offerOf(site, fetcher, own).catch((error: unknown) => `${site} couldn't be reached: ${error instanceof Error ? error.message : String(error)}`);
    if (typeof answer === "string") return { done: "skipped", why: answer, notes };
    if (!answer) return { done: "skipped", why: `${site} serves no Alto CLI to update from.`, notes };
    const offer = answer;
    // Moving to the package's new name: at the same version too, never an older one.
    const moving = offer.name !== own;
    if (!newer(offer.cli, mine) && !(moving && !newer(mine, offer.cli))) return { done: "current", cli: mine, notes };
    const target = moving ? join(dirname(cliDir), offer.name) : cliDir;
    const state = readJson<CheckState>(checkFile(), {});
    const failed = failedIn(state).find((f) => sameRelease(f, offer));
    // In the background, one that failed less than a day ago waits.
    if (options.background && failed && now - failed.at < RETRY_FAILED_MS) return { done: "skipped", why: `Installing ${cliName(offer.cli)} failed less than a day ago.`, notes };
    // The high-water mark of the folder it goes to: a move's alto-cli release may have an older build than this folder's
    // appos-cli one (released by a later deploy at the same version and stamp), never older code (above).
    const mark = state.releases?.[target]?.build ?? 0;
    let verified: Verified | undefined;
    let miss: { why: string; refused: boolean } | undefined;
    try {
      verified = await download(offer, mine, mark, fetcher, moving);
    } catch (error) {
      miss = { why: error instanceof Error ? error.message : String(error), refused: error instanceof Refused };
    }
    if (verified) {
      try {
        await forEveryone(() => install_(verified, install.prefix, target));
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
      ...(verified && !miss && { releases: { ...latest.releases, [target]: { build: verified.build, sha256: verified.sha256, at: now } } }),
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
 * Downloads the site's package and checks it is a release signed by one of RELEASE_KEYS (release.ts) of the package, CLI
 * and build the site said, over these exact bytes, newer than this CLI (or, `moving` to the package's new name, no
 * older) and of no earlier build than `mark` (the release this
 * machine last updated to; a build is signed once, so the same build is the same package): the bytes to install, or
 * why not (Refused: never taken).
 */
async function download(offer: Offer, mine: Cli, mark: number, fetcher: typeof fetch, moving: boolean): Promise<Verified> {
  if (!RELEASE_KEYS.length) throw new Refused(`no release key is pinned in this CLI yet (no release of it can verify)`);
  if (!offer.signature || offer.build === undefined) throw new Refused(`${offer.from} serves it with no release signature`);
  if (offer.build < mark) throw new Refused(`${offer.from} serves it as release build ${offer.build}, older than build ${mark}, which this CLI was updated to`);
  const response = await fetcher(offer.url, { redirect: "error" });
  if (!response.ok) throw new Error(`${offer.from} answered ${response.status} for its CLI package`);
  if (Number(response.headers.get("content-length") ?? 0) > MAX_PACKAGE_BYTES) throw new Error(`${offer.from}'s CLI package is too large`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_PACKAGE_BYTES) throw new Error(`${offer.from}'s CLI package is too large`);
  // Over these bytes, before anything reads inside them: the release the site said, signed by a key this CLI trusts.
  const said = { name: offer.name, version: offer.cli.version, ...(offer.cli.stamp !== undefined && { stamp: offer.cli.stamp }), build: offer.build };
  if (!verifyRelease(bytes, said, offer.signature)) throw new Refused(`the release signature ${offer.from} serves with it doesn't verify (the package isn't the one signed, or no key this CLI trusts signed it)`);
  const pkg = packageOf(bytes);
  if (!pkg) throw new Error(`what ${offer.from} served isn't a package`);
  if (pkg.name !== offer.name) throw new Error(`${offer.from} served ${pkg.name.slice(0, 80)}, not ${offer.name}`);
  const to: Cli = { version: pkg.version, ...(pkg.stamp !== undefined && { stamp: pkg.stamp }), ...(pkg.contract !== undefined && { contract: pkg.contract }) };
  if (to.version !== offer.cli.version || to.stamp !== offer.cli.stamp) throw new Error(`${offer.from} served ${cliName(to)}, not the ${cliName(offer.cli)} it said`);
  // A signed release, but older than this CLI (or of an older contract): never installed.
  if (!newer(to, mine) && !(moving && !newer(mine, to))) throw new Refused(`${offer.from}'s package, ${cliName(to)}, is no newer than this CLI`);
  return { bytes, to, build: offer.build, sha256: sha256Of(bytes) };
}

/** Does `work` on the install so that every account can read what it makes, whatever this one's umask. */
async function forEveryone(work: () => Promise<void>): Promise<void> {
  const was = process.umask(0o022);
  try {
    await work();
  } finally {
    process.umask(was);
  }
}

/** Puts a link at `path` by a rename: whoever opens the path finds the old one or the new one, never nothing. */
function relink(path: string, target: string): void {
  const next = `${path}.${process.pid}`;
  rmSync(next, { force: true });
  symlinkSync(relative(dirname(path), target), next);
  renameSync(next, path);
}

/** A new folder among the releases, which every account can read: they share the install (mkdtemp's is this one's alone). */
function newFolder(prefix: string, name: string): string {
  const dir = mkdtempSync(join(releasesDir(prefix), `${name}-`));
  chmodSync(dir, 0o755);
  return dir;
}

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;

/**
 * Makes the release in `dir` the install's CLI: `cliDir` links to it. A folder npm made there can't be replaced by a
 * rename, so the first time it is set aside among the releases, the `alto` command running the new release already, and
 * the commands that started before that given LOADED_MS to load. When that fails, all is put back as it was.
 */
async function pointAt(prefix: string, cliDir: string, dir: string): Promise<void> {
  const command = join(prefix, "bin/alto");
  mkdirSync(dirname(command), { recursive: true });
  if (isLink(cliDir)) {
    // In use until now: commands may still be loading from it, so sweep takes it last.
    const [replaced] = relative(releasesDir(prefix), resolve(dirname(cliDir), readlinkSync(cliDir))).split("/");
    if (replaced && existsSync(join(releasesDir(prefix), replaced))) utimesSync(join(releasesDir(prefix), replaced), new Date(), new Date());
    relink(cliDir, dir);
  } else {
    const before = isLink(command) ? resolve(dirname(command), readlinkSync(command)) : undefined;
    let aside: string | undefined;
    relink(command, join(dir, "bin/alto.js"));
    try {
      if (existsSync(cliDir)) {
        await sleep(LOADED_MS);
        const to = cliIn(newFolder(prefix, "npm"), basename(cliDir));
        mkdirSync(dirname(to), { recursive: true });
        renameSync(cliDir, to);
        aside = to;
      }
      relink(cliDir, dir);
    } catch (error) {
      if (aside) renameSync(aside, cliDir);
      if (before && existsSync(before)) relink(command, before);
      throw error;
    }
  }
  relink(command, join(cliDir, "bin/alto.js"));
}

/** Whether the install under `prefix` runs from `release`, a folder of releasesDir: its link or its command leads there. */
const leadsTo = (prefix: string, cliDir: string, release: string): boolean =>
  [cliDir, join(prefix, "bin/alto")].some((path) => isLink(path) && resolve(dirname(path), readlinkSync(path)).startsWith(`${release}/`));

/** In a release's folder: a file for each command running from it, named by its process. */
const IN_USE = "in-use";

/** Marks the release this command runs from as in use until it ends: sweep leaves it, for the code a long one loads late. */
export function markInUse(): void {
  if (RUNNING_DIR === CLI_DIR) return;
  const mark = join(RUNNING_DIR, "../../..", IN_USE, String(process.pid));
  try {
    mkdirSync(dirname(mark), { recursive: true });
    writeFileSync(mark, "");
    process.once("exit", () => rmSync(mark, { force: true }));
  } catch {
    // Another account's install: its releases are kept a while anyway (KEPT_MS).
  }
}

/** Whether a command runs from `release` now. */
function inUse(release: string): boolean {
  const marks = join(release, IN_USE);
  return existsSync(marks) && readdirSync(marks).some((pid) => isAlive(Number(pid)));
}

/** The releases kept under `prefix`, the one in use last first. */
const releasesOf = (prefix: string): { name: string; dir: string; at: number }[] => {
  const all = releasesDir(prefix);
  return readdirSync(all, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, dir: join(all, e.name), at: statSync(join(all, e.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
};

/** Removes the releases but `current`, the KEPT_RELEASES others in use last, any replaced within KEPT_MS (MOST_RELEASES at most), and any a command still runs from. */
function sweep(prefix: string, current: string): void {
  const others = releasesOf(prefix).filter((r) => r.name !== current);
  for (const [i, { dir, at }] of others.entries()) if (i >= KEPT_RELEASES && (i >= MOST_RELEASES || Date.now() - at > KEPT_MS) && !inUse(dir)) rmSync(dir, { recursive: true, force: true });
}

/** The Node the CLI in `dir` needs (its package.json's `engines.node`, ">=22.18"), when the one running this is older. */
function nodeWanted(dir: string): string | undefined {
  try {
    const range = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { engines?: { node?: unknown } }).engines?.node;
    const least = typeof range === "string" ? /^>=\s*(\d+(?:\.\d+){0,2})$/.exec(range.trim())?.[1] : undefined;
    return least && newerVersion(least, process.versions.node) ? least : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the CLI in `dir` is whole and starts. */
const starts = async (dir: string): Promise<boolean> => {
  const cli = onDisk(dir);
  return !!cli && runs(dir, cli.version).then(() => true, () => false);
};

/** Runs the `alto` command of the CLI in `dir` itself (ALTO_FALLBACK: no older one in its place), for its version; throws when it doesn't say it. */
const runs = (dir: string, version: string): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(process.execPath, [join(dir, "bin/alto.js"), "--version"], { timeout: 60_000, env: { ...process.env, ALTO_AUTO_UPDATE: "0", ALTO_FALLBACK: "0" } }, (error, stdout, stderr) => {
      if (!error && stdout.trim() === version) return resolve();
      const said = String(stderr).split("\n").find((l) => /Error/.test(l)) ?? (error ? error.message : `it says it is ${JSON.stringify(stdout.trim().slice(0, 40))}`);
      reject(new Error(`the new CLI doesn't run: ${said.slice(0, 200)}`));
    });
  });

/** Installs a verified release (download's) as `cliDir`, with no install scripts: in a folder of its own, checked, then linked. */
async function install_({ bytes, to, build }: Verified, prefix: string, cliDir: string): Promise<void> {
  const release = newFolder(prefix, String(build));
  try {
    const file = join(release, "alto-cli.tgz");
    writeFileSync(file, bytes);
    // A local file, never the URL (npm 11 refuses a URL unless --allow-remote): --allow-file in case its default goes the same way.
    await runNpm(["install", "--global", "--prefix", release, "--allow-file=all", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", file]);
    rmSync(file);
    const dir = cliIn(release, basename(cliDir));
    const got = onDisk(dir);
    if (!got || got.version !== to.version || got.stamp !== to.stamp) throw new Error(`npm finished, but the CLI it installed is ${got ? cliName(got) : "unreadable"}`);
    await runs(dir, to.version);
    await pointAt(prefix, cliDir, dir);
  } catch (error) {
    // Kept once anything leads to it: the command may run from it.
    if (!leadsTo(prefix, cliDir, release)) rmSync(release, { recursive: true, force: true });
    throw error;
  }
  try {
    sweep(prefix, basename(release));
  } catch {
    // Left for the next update.
  }
}
