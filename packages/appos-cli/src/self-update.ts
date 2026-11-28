/**
 * The board CLI keeps itself current (AUI-461, Simon: "add autoupdate to the cli"). Each Board build serves the CLI
 * packed beside it at `<board>/cli.tgz`, and `GET api/board/cli-install` answers a member with a signed URL of it, good
 * for an hour, and which CLI it is: `{ url, cli: { contract, version, stamp, build, signature } }`
 * (apps/board/src/actor/cli.ts). So a Board build is all it takes to ship a CLI change, with no npm release and no
 * version to bump:
 *   - At most once an hour, and when `board agent` starts, a command starts `board update --background` beside itself
 *     (detached: the command never waits for it). That asks each attached board which CLI it serves, takes the newest,
 *     and installs it when it is newer than the CLI on disk: by version, then by build stamp (scripts/stamp.mjs: when
 *     the CLI's code last changed; the version moves only with an npm release). Never an older one, whatever a board
 *     serves, and never one of an older CLI contract.
 *   - It installs the way npm's global install was made: `npm install --global --prefix <prefix> <package>`. A
 *     checkout's CLI updates with git pull and scripts/install.sh, and one from anywhere else (npx) with npm: neither
 *     updates itself (update.ts installOf).
 *   - Quiet: the next command says it in one line on stderr, "board updated to 0.1.1 (Nov 27, 2:05 PM)", and nothing is
 *     said otherwise. An install that fails is said once for that CLI, and tried again a day later.
 *   - `board update` does it now and says what it did. BOARD_AUTO_UPDATE=0 turns the background one off.
 *   - Safety: only a signed release (release.ts, AUI-465), with no way around it. The board says the release's build
 *     number and signature beside the CLI it names (`cli.build`, `cli.signature`), and the signature must verify, by a
 *     key pinned in release.ts, over the exact bytes npm is then given and the name, version, stamp and build the board
 *     said: so neither a board nor the host it runs on can put code of its own on this machine, nor hand back an older
 *     release: never one older than this CLI, and never a build below the one this machine last updated it to (its
 *     high-water mark, update-check.json `releases`). One with no signature isn't even downloaded. Refused, it is
 *     said once ("isn't installed", and why) and this CLI stays as it is; `board update` says it too; and the next
 *     newest offer is tried, so a board that serves junk can't hold the CLI back from another board's release. And
 *     still: the package comes from the attached board's own origin, over https (a board on this machine: its loopback
 *     URL), at its /cli.tgz, with no redirect; it is a package named @agentbase/board, of the version and stamp the
 *     board said; and npm installs it with no install scripts (the CLI needs none).
 *   - One update at a time: a lock in the config folder (update.lock), taken over once its holder is gone.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { isLoopback } from "./auth.ts";
import { BoardClient } from "./client.ts";
import { boards, configDir, readJson, writeJson, type BoardEntry } from "./config.ts";
import { RELEASE_KEYS, sha256Of, verifyRelease } from "./release.ts";
import { CLI_DIR, autoUpdateOff, contractOnDisk, installOf, newerVersion, stampOnDisk, updateCommand } from "./update.ts";

/** A board CLI: its version (package.json), build stamp (dist/stamp.json) and the CLI contract it speaks. */
export type Cli = { version: string; stamp?: number; contract?: number };

/** The package name this installs, and nothing else. */
export const PACKAGE = "@agentbase/board";
/** How often a command starts a check at most; one that `board agent` or a refusal forces, at most once a minute. */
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

/** Whether a board's package URL is the board's own: its origin, https (or a board on this machine), its /cli.tgz. */
export function fromBoard(raw: string, entry: Pick<BoardEntry, "url">): boolean {
  let url: URL;
  let board: URL;
  try {
    url = new URL(raw);
    board = new URL(entry.url);
  } catch {
    return false;
  }
  if (url.origin !== board.origin || url.username || url.password || !url.pathname.endsWith("/cli.tgz")) return false;
  return url.protocol === "https:" || (url.protocol === "http:" && isLoopback(board.href));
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

// ── What the boards serve ──

/**
 * A board's offer: the CLI it serves, a signed URL of it and, for a release, its build number and signature
 * (release.ts), if it said them.
 */
export type Offer = { prefix: string; url: string; cli: Cli; build?: number; signature?: string };

const timed = (ms: number): typeof fetch => (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(ms) });

/** What one board serves, or why it isn't taken (a URL off the board's origin); undefined when it serves none. */
async function offerOf(prefix: string, entry: BoardEntry, fetcher: typeof fetch): Promise<Offer | string | undefined> {
  const answer = await new BoardClient(entry, {}, fetcher).cliInstall();
  const cli = answer?.cli as (Partial<Cli> & { build?: unknown; signature?: unknown }) | undefined;
  if (typeof answer?.url !== "string" || typeof cli?.version !== "string" || !/^\d+\.\d+\.\d+/.test(cli.version)) return undefined;
  if (!fromBoard(answer.url, entry)) return `${prefix} serves its CLI from ${URL.canParse(answer.url) ? new URL(answer.url).origin : "something that isn't a URL"}, not from the board's own /cli.tgz over https: not taken.`;
  const int = (n: unknown) => (typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined);
  const stamp = int(cli.stamp);
  const contract = int(cli.contract);
  const build = int(cli.build);
  const signature = typeof cli.signature === "string" && cli.signature ? cli.signature.slice(0, 200) : undefined;
  return {
    prefix,
    url: answer.url,
    cli: { version: cli.version.slice(0, 40), ...(stamp !== undefined && { stamp }), ...(contract !== undefined && { contract }) },
    ...(build !== undefined && { build }),
    ...(signature && { signature }),
  };
}

/** The CLIs they serve that are newer than `mine`, newest first (of one CLI, the later release build first); never an older one. */
export function newerOffers(offers: readonly Offer[], mine: Cli): Offer[] {
  return offers.filter((offer) => newer(offer.cli, mine)).sort((a, b) => (newer(a.cli, b.cli) ? -1 : newer(b.cli, a.cli) ? 1 : (b.build ?? 0) - (a.build ?? 0)));
}

/** The newest CLI any of them serves, when it is newer than `mine`; never an older one. */
export const pick = (offers: readonly Offer[], mine: Cli): Offer | undefined => newerOffers(offers, mine)[0];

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

/** The failures kept (update-check.json from before kept one, not a list). */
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
 * Starts `board update --background` beside this command when a check is due: an hour since the last (`force`, at
 * `board agent` start or when a board refused this CLI as too old: a minute). Only a CLI that updates itself, with a
 * board attached. Never waits, never throws; true when it started one.
 */
export function autoUpdate(options: { force?: boolean; now?: number; env?: NodeJS.ProcessEnv; cliDir?: string; spawner?: Spawner } = {}): boolean {
  try {
    const cliDir = options.cliDir ?? CLI_DIR;
    if (autoUpdateOff(options.env) || installOf(cliDir).kind !== "npm" || !Object.keys(boards()).length) return false;
    if (!claimCheck(options.now, options.force ? FORCED_EVERY_MS : CHECK_EVERY_MS)) return false;
    (options.spawner ?? detached)(process.execPath, [join(cliDir, "bin/board.js"), "update", "--background"]);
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
  if (news.updated?.version) return `board updated to ${cliName(news.updated)}`;
  if (news.refused?.version) return `board: the newer board CLI ${cliName(news.refused)} isn't installed${news.refused.why ? `: ${news.refused.why}` : ""}. This CLI stays as it is.`;
  if (news.failed?.version) return `board: installing the newer board CLI ${cliName(news.failed)} failed${news.failed.why ? `: ${news.failed.why}` : ""}. Try it again: board update`;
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
  | { done: "updated"; from: Cli; to: Cli; board: string; release: { build: number; sha256: string }; notes: string[] }
  | { done: "current"; cli: Cli; notes: string[] }
  | { done: "skipped"; why: string; notes: string[] }
  | { done: "failed"; to?: Cli; why: string; notes: string[]; refused?: true };

/** A package this CLI won't install whatever the retry: unsigned, a signature that doesn't verify, or an older one. */
class Refused extends Error {}

/** A verified release, ready to install: its bytes, the CLI they are, its build and their SHA-256. */
type Verified = { bytes: Uint8Array; to: Cli; build: number; sha256: string };

/**
 * `board update`: installs the newest CLI an attached board serves when it is newer than the one on disk and a
 * release signed by one of `keys` (release.ts; tests pass their own). One that is refused or can't be downloaded
 * doesn't stop the next newest from being tried: a board serving junk can't hold the CLI back from another's release.
 * In the background (`background`) it says nothing itself: it leaves the news for the next command (newsLine), and a
 * CLI that failed to install, or was refused, waits a day before it is tried again.
 */
export async function selfUpdate(options: { background?: boolean; cliDir?: string; fetcher?: typeof fetch; npm?: Npm; now?: number; keys?: readonly string[] } = {}): Promise<UpdateResult> {
  const cliDir = options.cliDir ?? CLI_DIR;
  const keys = options.keys ?? RELEASE_KEYS;
  const now = options.now ?? Date.now();
  const notes: string[] = [];
  const install = installOf(cliDir);
  if (install.kind === "checkout") return { done: "skipped", why: `This board CLI runs from a checkout (${install.root}), which doesn't update itself. Update it: ${updateCommand(cliDir)}`, notes };
  if (install.kind === "other") return { done: "skipped", why: `This board CLI isn't npm's global install (it runs from ${cliDir}), so it doesn't update itself. Update it: ${updateCommand(cliDir)}`, notes };
  const attachedHere = Object.entries(boards());
  if (!attachedHere.length) return { done: "skipped", why: "No board is attached here to update from. Run: board attach <url>", notes };
  const release = takeLock(now);
  if (!release) return { done: "skipped", why: "Another board command is updating this CLI now. Try again in a minute.", notes };
  try {
    const mine = onDisk(cliDir);
    if (!mine) return { done: "failed", why: `The CLI in ${cliDir} can't be read now (being installed?).`, notes };
    const fetcher = options.fetcher ?? timed(20_000);
    const offers: Offer[] = [];
    for (const answer of await Promise.all(attachedHere.map(([prefix, entry]) => offerOf(prefix, entry, fetcher).catch(() => undefined)))) {
      if (typeof answer === "string") notes.push(answer);
      else if (answer) offers.push(answer);
    }
    if (!offers.length) return { done: "skipped", why: `No attached board serves a board CLI to update from. Update it from npm: npm install -g ${PACKAGE}@latest`, notes };
    const candidates = newerOffers(offers, mine);
    if (!candidates.length) return { done: "current", cli: mine, notes };
    const state = readJson<CheckState>(checkFile(), {});
    const failed = failedIn(state);
    const failedOf = (offer: Offer) => failed.find((f) => sameRelease(f, offer));
    // In the background, one that failed less than a day ago waits; the others are tried.
    const tried = options.background ? candidates.filter((offer) => !(failedOf(offer) && now - failedOf(offer)!.at < RETRY_FAILED_MS)) : candidates;
    if (!tried.length) return { done: "skipped", why: `Installing ${cliName(candidates[0]!.cli)} failed less than a day ago.`, notes };
    const mark = state.releases?.[cliDir]?.build ?? 0;
    const misses: { offer: Offer; why: string; refused: boolean }[] = [];
    let verified: (Verified & { offer: Offer }) | undefined;
    for (const offer of tried) {
      try {
        verified = { ...(await download(offer, mine, mark, fetcher, keys)), offer };
        break;
      } catch (error) {
        misses.push({ offer, why: error instanceof Error ? error.message : String(error), refused: error instanceof Refused });
      }
    }
    const saidOf = (miss: { offer: Offer; why: string; refused: boolean }) => (miss.refused ? `${miss.why}, so it isn't installed, and this CLI stays ${cliName(mine)}.` : miss.why);
    let installError: string | undefined;
    if (verified) {
      try {
        await install_(verified.bytes, verified.to, install.prefix, options.npm ?? runNpm, cliDir);
      } catch (error) {
        installError = error instanceof Error ? error.message : String(error);
      }
    }
    // What was refused or failed is remembered (each waits a day in the background); what installed is the new mark.
    const missed = [...misses.map((m) => m.offer), ...(installError ? [verified!.offer] : [])];
    const latest = readJson<CheckState>(checkFile(), {});
    const keep = failedIn(latest).filter((f) => now - f.at < 2 * RETRY_FAILED_MS && !missed.some((o) => sameRelease(f, o)) && !(verified && !installError && sameRelease(f, verified.offer)));
    writeJson(checkFile(), {
      ...latest,
      failed: [...keep, ...missed.map((o) => ({ ...o.cli, ...(o.build !== undefined && { build: o.build }), at: now }))].slice(-20),
      ...(verified && !installError && { releases: { ...latest.releases, [cliDir]: { build: verified.build, sha256: verified.sha256, at: now } } }),
    });
    if (verified && !installError) {
      for (const miss of misses) notes.push(`${cliName(miss.offer.cli)} from ${miss.offer.prefix} wasn't taken: ${saidOf(miss)}`);
      if (options.background) writeJson(newsFile(), { updated: verified.to });
      return { done: "updated", from: mine, to: verified.to, board: verified.offer.prefix, release: { build: verified.build, sha256: verified.sha256 }, notes };
    }
    // None installed: the newest one's why is the answer, the others' are notes. Said once for that CLI: a retry a day
    // later that fails again says nothing more.
    const first = installError ? { offer: verified!.offer, why: installError, refused: false } : misses[0]!;
    for (const miss of misses) if (miss !== first) notes.push(`${cliName(miss.offer.cli)} from ${miss.offer.prefix} wasn't taken: ${saidOf(miss)}`);
    if (options.background && !failedOf(first.offer)) writeJson(newsFile(), first.refused ? { refused: { ...first.offer.cli, why: first.why } } : { failed: { ...first.offer.cli, why: first.why } });
    return { done: "failed", to: first.offer.cli, why: saidOf(first), notes, ...(first.refused && { refused: true as const }) };
  } finally {
    release();
  }
}

/**
 * Downloads the board's package and checks it is a release signed by one of `keys` (release.ts) of the CLI and build
 * the board said, over these exact bytes, newer than this CLI and of no earlier build than `mark` (the release this
 * machine last updated to; a build is signed once, so the same build is the same package): the bytes to install, or
 * why not (Refused: never taken).
 */
async function download(offer: Offer, mine: Cli, mark: number, fetcher: typeof fetch, keys: readonly string[]): Promise<Verified> {
  if (!offer.signature || offer.build === undefined) throw new Refused(`${offer.prefix} serves it with no release signature`);
  if (offer.build < mark) throw new Refused(`${offer.prefix} serves it as release build ${offer.build}, older than build ${mark}, which this CLI was updated to`);
  const response = await fetcher(offer.url, { redirect: "error" });
  if (!response.ok) throw new Error(`${offer.prefix} answered ${response.status} for its CLI package`);
  if (Number(response.headers.get("content-length") ?? 0) > MAX_PACKAGE_BYTES) throw new Error(`${offer.prefix}'s CLI package is too large`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_PACKAGE_BYTES) throw new Error(`${offer.prefix}'s CLI package is too large`);
  // Over these bytes, before anything reads inside them: the release the board said, signed by a key this CLI trusts.
  const said = { name: PACKAGE, version: offer.cli.version, ...(offer.cli.stamp !== undefined && { stamp: offer.cli.stamp }), build: offer.build };
  if (!verifyRelease(bytes, said, offer.signature, keys)) throw new Refused(`the release signature ${offer.prefix} serves with it doesn't verify (the package isn't the one signed, or no key this CLI trusts signed it)`);
  const pkg = packageOf(bytes);
  if (!pkg) throw new Error(`what ${offer.prefix} served isn't a package`);
  if (pkg.name !== PACKAGE) throw new Error(`${offer.prefix} served ${pkg.name.slice(0, 80)}, not ${PACKAGE}`);
  const to: Cli = { version: pkg.version, ...(pkg.stamp !== undefined && { stamp: pkg.stamp }), ...(pkg.contract !== undefined && { contract: pkg.contract }) };
  if (to.version !== offer.cli.version || to.stamp !== offer.cli.stamp) throw new Error(`${offer.prefix} served ${cliName(to)}, not the ${cliName(offer.cli)} it said`);
  // A signed release, but older than this CLI (or of an older contract): never installed.
  if (!newer(to, mine)) throw new Refused(`${offer.prefix}'s package, ${cliName(to)}, is no newer than this CLI`);
  return { bytes, to, build: offer.build, sha256: sha256Of(bytes) };
}

/** Installs these bytes (download's, verified) where this CLI is, with no install scripts. */
async function install_(bytes: Uint8Array, to: Cli, prefix: string, npm: Npm, cliDir: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "board-update-"));
  try {
    const file = join(dir, "board-cli.tgz");
    writeFileSync(file, bytes);
    // A local file, never the URL (npm 11 refuses a URL unless --allow-remote): --allow-file in case its default goes the same way.
    await npm(["install", "--global", "--prefix", prefix, "--allow-file=all", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const after = onDisk(cliDir);
  if (!after || after.version !== to.version || after.stamp !== to.stamp) throw new Error(`npm finished, but the CLI in ${cliDir} is ${after ? cliName(after) : "unreadable"}`);
}
