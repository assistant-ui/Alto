/**
 * Whether this CLI is current enough for a board. It says the CLI contract it speaks on every request
 * (x-board-cli-contract, protocol.ts CLI_CONTRACT); a board refuses one below its own with 426 update-required, which
 * prints one line with the command that updates this CLI, and `board stream` waits for the CLI on disk to speak the
 * board's contract, then starts again as it. Nothing else refuses a CLI. Every other answer says which CLI the board was
 * built beside (x-board-cli-latest); when that one is newer, a command says so in one quiet line on stderr, at most once
 * a day, and goes on. An npm global install says none of it: it updates itself from its boards (self-update.ts).
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { configDir, readJson, writeJson } from "./config.ts";
import { CLI_CONTRACT } from "./protocol.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** packages/cli of the checkout this CLI was built in, or the installed package's folder. */
export const CLI_DIR = resolve(here, "..");
const STAMP_FILE = join(here, "stamp.json");
const PROTOCOL_FILE = join(here, "protocol.js");

/** This CLI's version (package.json). */
export const CLI_VERSION: string = (JSON.parse(readFileSync(join(CLI_DIR, "package.json"), "utf8")) as { version: string }).version;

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

/** The contract the CLI on disk speaks now (a reinstall rewrites dist/protocol.js); undefined while it can't be read. */
export function contractOnDisk(file = PROTOCOL_FILE): number | undefined {
  try {
    const m = /export const CLI_CONTRACT = (\d+)/.exec(readFileSync(file, "utf8"));
    return m ? Number(m[1]) : undefined;
  } catch {
    return undefined;
  }
}

/** A checkout's CLI (scripts/ beside it) or the published package's (it ships no scripts). */
export const fromCheckout = (cliDir = CLI_DIR) => existsSync(join(cliDir, "scripts/stamp.mjs"));

/**
 * How this CLI was installed, so how it updates: from a checkout (git pull, then its build); into npm's global
 * folder, `<prefix>/lib/node_modules/appos-cli` (`<prefix>/node_modules/…` on Windows), which it updates itself
 * (self-update.ts); or anywhere else (npx, a project's node_modules), which npm install -g replaces.
 */
export type Install = { kind: "checkout"; root: string } | { kind: "npm"; prefix: string } | { kind: "other" };
export function installOf(cliDir = CLI_DIR, platform: NodeJS.Platform = process.platform): Install {
  if (fromCheckout(cliDir)) return { kind: "checkout", root: resolve(cliDir, "../..") };
  const modules = dirname(cliDir);
  if (basename(cliDir) !== "appos-cli" || basename(modules) !== "node_modules") return { kind: "other" };
  if (platform === "win32") return { kind: "npm", prefix: dirname(modules) };
  return basename(dirname(modules)) === "lib" ? { kind: "npm", prefix: dirname(dirname(modules)) } : { kind: "other" };
}

/** APPOS_AUTO_UPDATE=0 (or off, false, no): this CLI doesn't update itself. `appos update` still does, when asked. */
export const autoUpdateOff = (env: NodeJS.ProcessEnv = process.env) => /^(0|off|false|no)$/i.test(env.APPOS_AUTO_UPDATE?.trim() ?? "");

/** Whether this CLI keeps itself current (self-update.ts): installed in npm's global folder, and not turned off. */
export const updatesItself = (cliDir = CLI_DIR, env: NodeJS.ProcessEnv = process.env) => installOf(cliDir).kind === "npm" && !autoUpdateOff(env);

/** The command that updates this CLI: a checkout's pull and build; appos update for npm's global install; else the site's install line. */
export function updateCommand(cliDir = CLI_DIR): string {
  const install = installOf(cliDir);
  if (install.kind === "checkout") return `git -C ${install.root} pull && pnpm -C ${cliDir} build`;
  const site = (process.env.APPOS_SITE || "https://appos.assistant-ui.workers.dev").replace(/\/+$/, "");
  return install.kind === "npm" ? "appos update" : `npm i -g --allow-remote=all '${site}/appos-cli.tgz'`;
}

/** The board's 426 body, as a Refused carries it (apps/board/src/actor/client-gate.ts UpdateRequired). */
export type UpdateRequiredData = { board?: { build?: number; version?: string; contract?: number; cli?: number; cliVersion?: string }; client?: { contract?: number; build?: number } };

/** A refusal (client.ts Refused) that says update required. */
type Refusal = { code: string; data?: Record<string, unknown> };
export const isUpdateRequired = (e: unknown): e is Refusal => e instanceof Error && (e as Partial<Refusal>).code === "update-required";

/** The one line a refusal prints: what the board needs, what this CLI is, and the command that updates it. */
export function updateLine(e: Refusal, cliDir = CLI_DIR): string {
  const board = ((e.data ?? {}) as UpdateRequiredData).board;
  const which = board?.version ? `Board ${board.version}` : "this board";
  const needs = board?.contract !== undefined ? ` (contract ${board.contract}; this one, ${CLI_VERSION}, speaks ${CLI_CONTRACT})` : "";
  return `appos: update required: ${which} needs a newer appOS CLI${needs}. Update it: ${updateCommand(cliDir)}`;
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

/**
 * Hears a board's answer. Its x-board-cli-latest names the Board CLI built beside it (@agentbase/board), not this
 * package, so an appOS CLI keeps none of it: it hears of a newer self from the appOS site (self-update.ts), and a
 * board's 426 still says when it is too old for one.
 */
export function hearLatest(_headers: Headers): void {}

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
    writeJson(nudgeFile(), { at: now, ...((why || said.checkout === true) && { checkout: true }) });
  } catch {
    // Not remembered (the config folder can't be written): said again next time, still one line.
  }
  return `board: a newer board CLI is out; this one still works.${why} Update it: ${updateCommand(cliDir)}`;
}
