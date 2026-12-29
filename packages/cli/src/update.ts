// A copy of assistant-ui/board packages/cli/src/update.ts at 5e205fcfc914e44528c2152ccb21d0399c287ca5: change it there, then pnpm -C packages/cli sync:board.
/**
 * Whether this CLI is current enough for a board. It says the CLI contract it speaks on every request
 * (x-board-cli-contract, protocol.ts CLI_CONTRACT); a board refuses one below its own with 426 update-required, which
 * prints one line with the command that updates this CLI, and `board stream` waits for the CLI on disk to speak the
 * board's contract, then starts again as it. Nothing else refuses a CLI. Every other answer says which CLI the board was
 * built beside (x-board-cli-latest); when that one is newer, a command says so in one quiet line on stderr, at most once
 * a day, and goes on. An npm global install says none of it: it updates itself from its boards (self-update.ts). It
 * says instead, once a day, that the CLI moved to the Alto CLI and how to switch (movedLine).
 *
 * The Alto CLI (edition.ts) updates from the Alto site instead (its own self-update.ts): it hears nothing of the CLI a
 * board was built beside, which is this package, not it, and a board's 426 still says when it is too old.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { configDir, readJson, writeJson } from "./config.ts";
import { ALTO_INSTALL, ALTO_INSTALL_ONCE } from "./connect.ts";
import { alto, edition, installedDir } from "./edition.ts";
import { namedFor } from "./join.ts";
import { CLI_CONTRACT } from "./protocol.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** The folder this process's own code is in. */
export const RUNNING_DIR = resolve(here, "..");
/**
 * packages/cli of the checkout this CLI was built in, or the installed package's folder, which a release may
 * be linked at (edition.ts). What another program keeps a path to (a plugin's folder) goes by this one: a release's own goes away.
 */
export const CLI_DIR = installedDir(RUNNING_DIR);
const STAMP_FILE = join(here, "stamp.json");
/** The CLI on disk: the dist beside bin/board.js, which a checkout's install switches to each new build (scripts/install.sh). */
const PROTOCOL_FILE = join(CLI_DIR, "dist/protocol.js");

/** The version, as a build of this CLI into one file, which has no package.json beside it, defines it (the Alto CLI's scripts/cli-bundle.ts). */
declare const __CLI_VERSION__: string | undefined;
/** This CLI's version (package.json). */
export const CLI_VERSION: string = typeof __CLI_VERSION__ === "string" ? __CLI_VERSION__ : (JSON.parse(readFileSync(join(RUNNING_DIR, "package.json"), "utf8")) as { version: string }).version;

/** The build stamp in dist/stamp.json (scripts/stamp.mjs: when the CLI's code last changed); undefined when there's none. */
export function stampOnDisk(file = STAMP_FILE): number | undefined {
  try {
    const n = (JSON.parse(readFileSync(file, "utf8")) as { stamp?: unknown }).stamp;
    return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

/** This running CLI's stamp: read once, at start. */
export const CLI_STAMP = stampOnDisk();

/** The contract the CLI on disk speaks now (an install changes dist/protocol.js); undefined while it can't be read. */
export function contractOnDisk(file = PROTOCOL_FILE): number | undefined {
  try {
    const m = /export const CLI_CONTRACT = (\d+)/.exec(readFileSync(file, "utf8"));
    return m ? Number(m[1]) : undefined;
  } catch {
    return undefined;
  }
}

/** A checkout's CLI (scripts/install.sh beside it; the Alto CLI's: scripts/stamp.mjs) or a package's (it ships no scripts). */
const fromCheckout = (cliDir = CLI_DIR) => existsSync(join(cliDir, alto() ? "scripts/stamp.mjs" : "scripts/install.sh"));

/**
 * How this CLI was installed, so how it updates: from a checkout (git pull, then scripts/install.sh); into npm's global
 * folder, `<prefix>/lib/node_modules/@agentbase/board` (the Alto CLI's: `…/alto-cli`, or `…/appos-cli`, its package's name
 * before the Alto rename; `<prefix>/node_modules/…` on
 * Windows), which it updates itself
 * (self-update.ts); or anywhere else (npx, a project's node_modules), which npm install -g replaces.
 */
export type Install = { kind: "checkout"; root: string } | { kind: "npm"; prefix: string } | { kind: "other" };
export function installOf(cliDir = CLI_DIR, platform: NodeJS.Platform = process.platform): Install {
  if (fromCheckout(cliDir)) return { kind: "checkout", root: resolve(cliDir, "../..") };
  const modules = alto() ? dirname(cliDir) : dirname(dirname(cliDir));
  const named = alto() ? ["alto-cli", "appos-cli"].includes(basename(cliDir)) : basename(cliDir) === "board" && basename(dirname(cliDir)) === "@agentbase";
  if (!named || basename(modules) !== "node_modules") return { kind: "other" };
  if (platform === "win32") return { kind: "npm", prefix: dirname(modules) };
  return basename(dirname(modules)) === "lib" ? { kind: "npm", prefix: dirname(dirname(modules)) } : { kind: "other" };
}

/** BOARD_AUTO_UPDATE=0 (or off, false, no; the Alto CLI's: ALTO_AUTO_UPDATE): this CLI doesn't update itself. `board update` still does, when asked. */
export const autoUpdateOff = (env: NodeJS.ProcessEnv = process.env) => /^(0|off|false|no)$/i.test((alto() ? env.ALTO_AUTO_UPDATE : env.BOARD_AUTO_UPDATE)?.trim() ?? "");

/** Whether this CLI keeps itself current (self-update.ts): installed in npm's global folder, and not turned off. */
const updatesItself = (cliDir = CLI_DIR, env: NodeJS.ProcessEnv = process.env) => installOf(cliDir).kind === "npm" && !autoUpdateOff(env);

// ── The Alto CLI ──

/**
 * Switching an npm install of this CLI to the Alto CLI: install it unless it's there, remove this one, then `alto
 * setup`, which adds the board command and puts the alto plugin in Claude Code in place of the board plugin. alto copies
 * this CLI's config folder at its first command: the boards, the sign-in and the paired devices come along. Before it
 * removes anything it checks that alto is ours, by its help's first words: npm's unrelated alto-cli has an alto too.
 */
export const SWITCH = `${ALTO_INSTALL_ONCE} && { alto help | grep -q "^alto: the Alto CLI" || { echo "The alto command here did not answer as the Alto CLI, so nothing was removed. If it is npm's unrelated alto-cli, run npm rm -g alto-cli, then this line again." >&2; false; }; } && npm rm -g @agentbase/board && alto setup`;

/**
 * The command that updates this CLI: a checkout's install script (the Alto CLI's: its build); board update (alto
 * update) for npm's global install; else the Alto CLI.
 */
export function updateCommand(cliDir = CLI_DIR): string {
  const install = installOf(cliDir);
  if (install.kind === "checkout") return `git -C ${install.root} pull && ${alto() ? `pnpm -C ${cliDir} build` : join(cliDir, "scripts/install.sh")}`;
  if (install.kind === "npm") return `${edition.cli} update`;
  return alto() ? ALTO_INSTALL : `${ALTO_INSTALL_ONCE} && alto setup`;
}

/**
 * The command that puts back what this CLI is missing: a checkout's install script; the Board CLI's, the switch to the
 * Alto CLI. The Alto CLI's is the way it was installed, since npm refuses the other beside it: from the Alto site's URL,
 * into npm's global folder; or by npm's @alto-os/cli, which keeps the CLI in a prefix of its own named alto-cli and
 * installs it anew at its next run once that is gone.
 */
export function reinstallCommand(cliDir = CLI_DIR): string {
  const install = installOf(cliDir);
  if (install.kind === "checkout") return updateCommand(cliDir);
  if (!alto()) return SWITCH;
  if (install.kind !== "npm") return ALTO_INSTALL;
  return basename(install.prefix) === "alto-cli" ? `rm -rf '${install.prefix}' && ${ALTO_INSTALL}` : "npm i -g --allow-remote=all 'https://alto-os.com/alto-cli.tgz'";
}

/** What this CLI's own lines call it. */
const cliName = () => (alto() ? "Alto CLI" : "board CLI");

/** The board's 426 body, as a Refused carries it (apps/board/src/actor/client-gate.ts UpdateRequired). */
export type UpdateRequiredData = { board?: { build?: number; version?: string; contract?: number; cli?: number; cliVersion?: string }; client?: { contract?: number; build?: number } };

/** A refusal (client.ts Refused) that says update required. */
type Refusal = { code: string; data?: Record<string, unknown> };
export const isUpdateRequired = (e: unknown): e is Refusal => e instanceof Error && (e as Partial<Refusal>).code === "update-required";

/** The one line a refusal prints: what the board needs, what this CLI is, and the command that updates it. */
export function updateLine(e: Refusal, cliDir = CLI_DIR): string {
  const board = ((e.data ?? {}) as UpdateRequiredData).board;
  // The line ends in a command to run: of the board's words only what has a version's and a number's shape is in it.
  const which = typeof board?.version === "string" && /^\d+\.\d+\.\d+[\w.+-]{0,30}$/.test(board.version) ? `Board ${board.version}` : "this board";
  const needs = Number.isSafeInteger(board?.contract) ? ` (contract ${board!.contract}; this one, ${CLI_VERSION}, speaks ${CLI_CONTRACT})` : "";
  return `${edition.cli}: update required: ${which} needs a newer ${cliName()}${needs}. Update it: ${updateCommand(cliDir)}`;
}

/** Waits until the CLI on disk speaks contract `needed` (checks every `everyMs`); false if `signal` aborts first. */
export async function waitForUpdate(needed: number | undefined, signal?: AbortSignal, everyMs = 15_000, read: () => number | undefined = contractOnDisk): Promise<boolean> {
  const want = needed ?? CLI_CONTRACT + 1;
  while (!signal?.aborted) {
    const now = read();
    if (now !== undefined && now >= want) return true;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, everyMs);
      signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
    });
  }
  return false;
}

// ── A newer CLI is out ──

/** The CLI a board was built beside (its x-board-cli-latest). */
export type LatestCli = { contract?: number; version?: string; stamp?: number };

/** `x-board-cli-latest: contract=1; version=0.1.0; stamp=1764000000`, or undefined for anything else. */
export function parseLatest(raw: string | null): LatestCli | undefined {
  if (!raw) return undefined;
  const fields = new Map(raw.split(";").map((part) => part.trim().split("=", 2) as [string, string | undefined]));
  const int = (v: string | undefined) => (v && /^\d{1,12}$/.test(v) ? Number(v) : undefined);
  const version = fields.get("version");
  const latest: LatestCli = {
    ...(int(fields.get("contract")) !== undefined && { contract: int(fields.get("contract")) }),
    ...(version && /^\d+\.\d+\.\d+/.test(version) && { version: version.slice(0, 40) }),
    ...(int(fields.get("stamp")) !== undefined && { stamp: int(fields.get("stamp")) }),
  };
  return Object.keys(latest).length ? latest : undefined;
}

/** a > b, by their numbers (`0.1.10` > `0.1.9`); a pre-release counts as its release. */
export function newerVersion(a: string, b: string): boolean {
  const parts = (v: string) => v.split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/**
 * Whether `latest` is newer than this CLI. A checkout's CLI goes by the stamp (its version moves only with releases),
 * the published package's by the version (a stamp on main is not a release it can install).
 */
export function behind(latest: LatestCli, self: { version: string; stamp?: number } = { version: CLI_VERSION, stamp: CLI_STAMP }, checkout = fromCheckout()): boolean {
  if (latest.contract !== undefined && latest.contract > CLI_CONTRACT) return true;
  if (checkout) return latest.stamp !== undefined && self.stamp !== undefined && latest.stamp > self.stamp;
  return latest.version !== undefined && newerVersion(latest.version, self.version);
}

let heard: LatestCli | undefined;

/** Hears a board's answer: keeps what it says of the newest CLI when that is newer than this one. Not the Alto CLI's (above). */
export function hearLatest(headers: Headers): void {
  if (heard || alto()) return;
  const latest = parseLatest(headers.get("x-board-cli-latest"));
  if (latest && behind(latest)) heard = latest;
}

/** Forgets what this command heard (main runs once per command; its tests run many). */
export const forgetHeard = () => void (heard = undefined);

/** How often the nudge is said at most. */
export const NUDGE_EVERY_MS = 24 * 3600_000;
const nudgeFile = () => join(configDir(), "update-nudge.json");

/**
 * The quiet line that says a newer CLI is out: once a day, when a board this command asked said so; else undefined.
 * None from a CLI that updates itself (self-update.ts says when it did). A checkout's first one says why it doesn't.
 */
export function nudgeLine(now = Date.now(), cliDir = CLI_DIR, quiet = updatesItself(cliDir)): string | undefined {
  if (!heard || quiet) return undefined;
  const said = readJson<{ at?: unknown; checkout?: unknown }>(nudgeFile(), {});
  if (typeof said.at === "number" && said.at <= now && now - said.at < NUDGE_EVERY_MS) return undefined;
  const install = installOf(cliDir);
  const why = install.kind === "checkout" && said.checkout !== true ? ` It runs from a checkout (${install.root}), which doesn't update itself.` : "";
  try {
    writeJson(nudgeFile(), { ...said, at: now, ...((why || said.checkout === true) && { checkout: true }) });
  } catch {
    // Not remembered (the config folder can't be written): said again next time, still one line.
  }
  return `board: a newer board CLI is out; this one still works.${why} Update it: ${updateCommand(cliDir)}`;
}

/**
 * The line that says the CLI moved, once a day, from npm's global install of it that runs no named agent (a named
 * agent stays on this CLI for now). A checkout never says it. Undefined otherwise.
 */
export function movedLine(now = Date.now(), cliDir = CLI_DIR, env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): string | undefined {
  if (alto() || installOf(cliDir).kind !== "npm" || env.BOARD_AGENT || namedFor(cwd)) return undefined;
  const said = readJson<{ moved?: unknown }>(nudgeFile(), {});
  if (typeof said.moved === "number" && said.moved <= now && now - said.moved < NUDGE_EVERY_MS) return undefined;
  try {
    writeJson(nudgeFile(), { ...said, moved: now });
  } catch {
    // Not remembered: said again next time, still one line.
  }
  return `board: the Board CLI is now the Alto CLI; this one still works. Switch (your boards, sign-in and paired devices come along): ${SWITCH}`;
}
