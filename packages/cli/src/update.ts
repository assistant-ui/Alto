/**
 * Whether this CLI is current enough for an inbox. It says the CLI contract it speaks on every request
 * (x-board-cli-contract, protocol.ts CLI_CONTRACT); an inbox refuses one below its own with 426 update-required, which
 * prints one line with the command that updates this CLI, and `alto inbox stream` waits for the CLI on disk to speak the
 * inbox's contract, then starts again as it. Nothing else refuses a CLI. It updates itself from the Alto site (self-update.ts).
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ALTO_INSTALL } from "./connect.ts";
import { installedDir } from "./edition.ts";
import { CLI_CONTRACT } from "./protocol.ts";
import { quoted, shellWord } from "./shell.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** The folder this process's own code is in. */
export const RUNNING_DIR = resolve(here, "..");
/**
 * packages/cli of the checkout this CLI was built in, or the installed package's folder, which a release may
 * be linked at (edition.ts). What another program keeps a path to (a plugin's folder) goes by this one: a release's own goes away.
 */
export const CLI_DIR = installedDir(RUNNING_DIR);
/** The CLI on disk: the dist beside bin/alto.js. */
const PROTOCOL_FILE = join(CLI_DIR, "dist/protocol.js");

/** The version, as a build of this CLI into one file, which has no package.json beside it, defines it (the Alto CLI's scripts/cli-bundle.ts). */
declare const __CLI_VERSION__: string | undefined;
/** This CLI's version (package.json). */
export const CLI_VERSION: string = typeof __CLI_VERSION__ === "string" ? __CLI_VERSION__ : (JSON.parse(readFileSync(join(RUNNING_DIR, "package.json"), "utf8")) as { version: string }).version;

/** The contract the CLI on disk speaks now (an install changes dist/protocol.js); undefined while it can't be read. */
export function contractOnDisk(file = PROTOCOL_FILE): number | undefined {
  try {
    const m = /export const CLI_CONTRACT = (\d+)/.exec(readFileSync(file, "utf8"));
    return m ? Number(m[1]) : undefined;
  } catch {
    return undefined;
  }
}

/** A checkout's CLI (scripts/stamp.mjs beside it) or a package's (it ships no scripts). */
const fromCheckout = (cliDir = CLI_DIR) => existsSync(join(cliDir, "scripts/stamp.mjs"));

/**
 * How this CLI was installed, so how it updates: from a checkout (git pull, then its build); into npm's global folder,
 * `<prefix>/lib/node_modules/alto-cli` (or `…/appos-cli`, its package's name before the Alto rename; `<prefix>/node_modules/…`
 * on Windows), which it updates itself (self-update.ts); or anywhere else (npx, a project's node_modules), which npm install -g replaces.
 */
export type Install = { kind: "checkout"; root: string } | { kind: "npm"; prefix: string } | { kind: "other" };
export function installOf(cliDir = CLI_DIR, platform: NodeJS.Platform = process.platform): Install {
  if (fromCheckout(cliDir)) return { kind: "checkout", root: resolve(cliDir, "../..") };
  const modules = dirname(cliDir);
  if (!["alto-cli", "appos-cli"].includes(basename(cliDir)) || basename(modules) !== "node_modules") return { kind: "other" };
  if (platform === "win32") return { kind: "npm", prefix: dirname(modules) };
  return basename(dirname(modules)) === "lib" ? { kind: "npm", prefix: dirname(dirname(modules)) } : { kind: "other" };
}

/** ALTO_AUTO_UPDATE=0 (or off, false, no): this CLI doesn't update itself. `alto inbox update` still does, when asked. */
export const autoUpdateOff = (env: NodeJS.ProcessEnv = process.env) => /^(0|off|false|no)$/i.test(env.ALTO_AUTO_UPDATE?.trim() ?? "");

/**
 * The command that updates this CLI: a checkout's build; alto update for npm's global install; else its
 * install line.
 */
export function updateCommand(cliDir = CLI_DIR): string {
  const install = installOf(cliDir);
  if (install.kind === "checkout") return `git -C ${shellWord(install.root)} pull && pnpm -C ${shellWord(cliDir)} build`;
  if (install.kind === "npm") return "alto update";
  return ALTO_INSTALL;
}

/**
 * The command that puts back what this CLI is missing: a checkout's build; else the way it was installed, since npm refuses the other beside it: from the Alto site's URL,
 * into npm's global folder; or by npm's @alto-os/cli, which keeps the CLI in a prefix of its own named alto-cli and
 * installs it anew at its next run once that is gone.
 */
export function reinstallCommand(cliDir = CLI_DIR): string {
  const install = installOf(cliDir);
  if (install.kind === "checkout") return updateCommand(cliDir);
  if (install.kind !== "npm") return ALTO_INSTALL;
  return basename(install.prefix) === "alto-cli" ? `rm -rf ${quoted(install.prefix)} && ${ALTO_INSTALL}` : "npm i -g --allow-remote=all 'https://alto-os.com/alto-cli.tgz'";
}

/** The inbox's 426 body, as a Refused carries it (apps/inbox/src/actor/client-gate.ts UpdateRequired). */
export type UpdateRequiredData = { board?: { build?: number; version?: string; contract?: number; cli?: number; cliVersion?: string }; client?: { contract?: number; build?: number } };

/** A refusal (client.ts Refused) that says update required. */
type Refusal = { code: string; data?: Record<string, unknown> };
export const isUpdateRequired = (e: unknown): e is Refusal => e instanceof Error && (e as Partial<Refusal>).code === "update-required";

/** The one line a refusal prints: what the inbox needs, what this CLI is, and the command that updates it. */
export function updateLine(e: Refusal, cliDir = CLI_DIR): string {
  const board = ((e.data ?? {}) as UpdateRequiredData).board;
  // The line ends in a command to run: of the inbox's words only what has a version's and a number's shape is in it.
  const which = typeof board?.version === "string" && /^\d+\.\d+\.\d+[\w.+-]{0,30}$/.test(board.version) ? `Inbox ${board.version}` : "this inbox";
  const needs = Number.isSafeInteger(board?.contract) ? ` (contract ${board!.contract}; this one, ${CLI_VERSION}, speaks ${CLI_CONTRACT})` : "";
  return `alto: update required: ${which} needs a newer Alto CLI${needs}. Update it: ${updateCommand(cliDir)}`;
}

/**
 * Waits until the CLI on disk speaks contract `needed` (checks every `everyMs`); false if `signal` aborts first, and at
 * once for a number no contract above this CLI's has: it is the inbox's word, and the caller starts again on a yes.
 */
export async function waitForUpdate(needed: number | undefined, signal?: AbortSignal, everyMs = 15_000, read: () => number | undefined = contractOnDisk): Promise<boolean> {
  const want = needed ?? CLI_CONTRACT + 1;
  if (!Number.isSafeInteger(want) || want <= CLI_CONTRACT) return false;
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

/** a > b, by their numbers (`0.1.10` > `0.1.9`); a pre-release counts as its release. */
export function newerVersion(a: string, b: string): boolean {
  const parts = (v: string) => v.split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
