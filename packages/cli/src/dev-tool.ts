/**
 * The developer commands: `alto push`, `alto dev`, `alto publish` and the rest are dev/commands.mjs (once Alto's
 * scripts/alto.mjs), run in this process with the same arguments. Whose copy runs is devCommandsFile()'s one rule.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The script's commands, as its usage() lists them; git runs git-credential, so help leaves it out. */
const LISTED = ["push", "dev", "sign", "pack", "publish", "promote", "prune", "keygen", "origin", "secrets", "git-setup"];
export const DEV_COMMANDS = new Set([...LISTED, "git-credential"]);
/** What alto help says of them, beside devCommandsFile(), which it describes. */
export const DEV_HELP = `alto ${LISTED.join(" | ")} …
                                  Build, sign, publish and push apps, or run one in dev mode (alto dev).
                                  alto push --help lists them all. A CLI run from an Alto checkout runs
                                  that checkout's code.`;

type DevCommands = { devCommand(argv: string[]): Promise<void> };

const here = dirname(fileURLToPath(import.meta.url));
/** The copy an install ships: the whole CLI as one file, the commands built in (scripts/cli-bundle.ts, scripts/site.mjs). */
const SHIPPED = resolve(here, "../dev-tool/alto.mjs");

/** The commands the one-file CLI has built in (dev/one-file.mjs): it runs those, and looks for no file. */
let builtIn: DevCommands | undefined;
export function builtInDevCommands(commands: DevCommands): void {
  builtIn = commands;
}

/**
 * Where the developer commands' code comes from, the one rule for it. Simon (AUI-892): in an Alto checkout the CLI
 * runs the checkout's own code, so Alto's developers try their changes as they make them. So a CLI that runs from a
 * checkout (its source, its build, or a link to either) runs the checkout's dev/commands.mjs from source; any other
 * install runs the copy it ships. Never a file found from the folder the command is typed in: any folder can hold a
 * package.json named "alto", and running the CLI there would run that folder's code.
 */
function devCommandsFile(): string | undefined {
  const checkout = checkoutOf(here);
  if (checkout) return join(checkout, "packages/cli/dev/commands.mjs");
  return existsSync(SHIPPED) ? SHIPPED : undefined;
}

/** The Alto checkout `dir` is in: the folder above it with Alto's package.json and the developer commands' source. */
function checkoutOf(dir: string): string | undefined {
  for (; ; dir = dirname(dir)) {
    if (existsSync(join(dir, "packages/cli/dev/commands.mjs"))) {
      try {
        if ((JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string }).name === "alto") return dir;
      } catch {
        // Not the Alto repo's package.json: keep looking up.
      }
    }
    if (dirname(dir) === dir) return undefined;
  }
}

/** Runs the command with its arguments, its output as its own; its exit code. A command that fails exits the process. */
export async function runDevTool(argv: string[], io: { err: (text: string) => void }): Promise<number> {
  let commands = builtIn;
  if (!commands) {
    const file = devCommandsFile();
    if (!file) {
      io.err("alto: this install has no developer commands. Run them from an Alto checkout (node scripts/alto.mjs push …), or reinstall the Alto CLI.");
      return 1;
    }
    commands = (await import(pathToFileURL(file).href)) as DevCommands;
  }
  await commands.devCommand(argv);
  return 0;
}
