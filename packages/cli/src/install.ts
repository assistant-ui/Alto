/**
 * How a release of the CLI goes into an npm prefix, for the two that do it: the CLI updating itself (self-update.ts) and
 * npm's @alto-os/cli on its first run (packages/cli-npm). npm installs the package into a folder of its own among the
 * prefix's releases, it is run once, and only then do the install's link and its `alto` command lead to it.
 * What it is given is verified already. It imports only edition.ts, since packages/cli-npm bundles it.
 */
import { execFile, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { RELEASES } from "./edition.ts";

/** Which CLI a release is: its version (package.json) and build stamp (dist/stamp.json). */
type Built = { version: string; stamp?: number };

/** By when a command that has started has loaded its code. */
export const LOADED_MS = 5_000;

/** Where an install under `prefix` keeps its releases, a folder each, and its update lock. */
export const releasesDir = (prefix: string) => join(prefix, "lib", RELEASES);
/** The CLI's folder in a release's: where npm puts it, bin/alto.js looks for it and installedDir (edition.ts) reads it from. */
export const cliIn = (release: string, name: string) => join(release, "lib/node_modules", name);

/** A CLI as a line says it: `0.1.1 (built Nov 27, 2:05 PM)`, the time its code last changed, in this machine's time zone. */
export const cliName = (cli: Built) =>
  cli.stamp === undefined ? cli.version : `${cli.version} (built ${new Date(cli.stamp * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })})`;

/** The CLI in `dir`; undefined when it isn't a whole one. */
export function builtIn(dir: string): Built | undefined {
  try {
    const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version?: unknown };
    if (typeof version !== "string") return undefined;
    const stamp = stampIn(dir);
    return { version, ...(stamp !== undefined && { stamp }) };
  } catch {
    return undefined;
  }
}

/** Its build stamp, or undefined when it has none. */
function stampIn(dir: string): number | undefined {
  try {
    const { stamp } = JSON.parse(readFileSync(join(dir, "dist/stamp.json"), "utf8")) as { stamp?: unknown };
    return typeof stamp === "number" && Number.isInteger(stamp) && stamp > 0 ? stamp : undefined;
  } catch {
    return undefined;
  }
}

/**
 * npm beside the Node running this (the one that installed it, usually), else the PATH's; its first error line on
 * failure. POSIX only, as the CLI is: its plugin hooks, monitor and board shim are sh.
 */
const runNpm = (args: string[], started: (child: ChildProcess) => void): Promise<void> =>
  new Promise((resolve, reject) => {
    const beside = join(dirname(process.execPath), "npm");
    const npm = existsSync(beside) ? beside : "npm";
    const child = execFile(npm, args, { timeout: 5 * 60_000, maxBuffer: 4 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (!error) return resolve();
      const line = String(stderr).split("\n").map((l) => l.replace(/^npm (ERR!|error)\s*/, "").trim()).find((l) => l && !/^(code|errno|syscall)\b/.test(l));
      reject(new Error((error as NodeJS.ErrnoException).code === "ENOENT" ? "npm isn't on the PATH" : `npm: ${(line ?? error.message).slice(0, 200)}`));
    });
    started(child);
  });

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
export async function pointAt(prefix: string, cliDir: string, dir: string): Promise<void> {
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

/** Runs the `alto` command of the CLI in `dir` itself (ALTO_FALLBACK: no older one in its place), for its version; throws when it doesn't say it. */
export const runs = (dir: string, version: string, started?: (child: ChildProcess) => void): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [join(dir, "bin/alto.js"), "--version"], { timeout: 60_000, env: { ...process.env, ALTO_AUTO_UPDATE: "0", ALTO_FALLBACK: "0" } }, (error, stdout, stderr) => {
      if (!error && stdout.trim() === version) return resolve();
      const said = String(stderr).split("\n").find((l) => /Error/.test(l)) ?? (error ? error.message : `it says it is ${JSON.stringify(stdout.trim().slice(0, 40))}`);
      reject(new Error(`the new CLI doesn't run: ${said.slice(0, 200)}`));
    });
    started?.(child);
  });

/**
 * Installs a verified release under `prefix` in a folder of its own, with no install scripts, and runs it once: that
 * folder, which nothing leads to yet. One that fails or is interrupted (Ctrl-C, SIGTERM, its terminal closed) leaves no folder.
 */
export async function unpackRelease({ bytes, to, build }: { bytes: Uint8Array; to: Built; build: number }, prefix: string, name: string): Promise<string> {
  const release = newFolder(prefix, String(build));
  let child: ChildProcess | undefined;
  let stopped: number | undefined;
  const started = (c: ChildProcess) => void (child = c);
  const remove = () => {
    child?.kill("SIGKILL");
    rmSync(release, { recursive: true, force: true });
  };
  // The child, which writes there, ends first; the folder goes once it has (below), or it would make files there again.
  const stop = (_: NodeJS.Signals, signal: number) => {
    stopped = 128 + signal;
    child?.kill("SIGKILL");
  };
  process.on("exit", remove).on("SIGINT", stop).on("SIGTERM", stop).on("SIGHUP", stop);
  try {
    const file = join(release, "alto-cli.tgz");
    writeFileSync(file, bytes);
    // A local file, never the URL (npm 11 refuses a URL unless --allow-remote): --allow-file in case its default goes the same way.
    await runNpm(["install", "--global", "--prefix", release, "--allow-file=all", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", file], started);
    rmSync(file);
    const dir = cliIn(release, name);
    const got = builtIn(dir);
    if (!got || got.version !== to.version || got.stamp !== to.stamp) throw new Error(`npm finished, but the CLI it installed is ${got ? cliName(got) : "unreadable"}`);
    await runs(dir, to.version, started);
    if (stopped !== undefined) throw new Error("stopped");
    return release;
  } catch (error) {
    remove();
    if (stopped !== undefined) process.exit(stopped);
    throw error;
  } finally {
    process.off("exit", remove).off("SIGINT", stop).off("SIGTERM", stop).off("SIGHUP", stop);
  }
}

/** Makes the release in the folder `release` (unpackRelease's) the install's CLI, `cliDir`. */
export async function linkRelease(prefix: string, cliDir: string, release: string): Promise<void> {
  try {
    await pointAt(prefix, cliDir, cliIn(release, basename(cliDir)));
  } catch (error) {
    // Kept once anything leads to it: the command may run from it.
    if (!leadsTo(prefix, cliDir, release)) rmSync(release, { recursive: true, force: true });
    throw error;
  }
}
