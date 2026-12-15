// The appOS CLI as one file, all of it (bin/appos.js's CLI, the developer commands built in): scripts/cli-bundle.ts
// builds it from this file, with what it imports, for machines without the CLI installed (the dev server's
// /__appos/cli.mjs) and for an install's developer commands (dev-tool/appos.mjs, src/dev-tool.ts).
//   curl -fsSL "$APPOS_URL/__appos/cli.mjs" -o appos.mjs && node appos.mjs push .
// Run, it is the CLI; imported (an install's src/dev-tool.ts), it only lends its devCommand.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { appos } from "../src/appos.ts";
import { builtInDevCommands } from "../src/dev-tool.ts";
import * as commands from "./commands.mjs";
import { runCli } from "../bin/run.js";

builtInDevCommands(commands);
export const { devCommand } = commands;

const self = fileURLToPath(import.meta.url);
const ran = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(self);
  } catch {
    return false;
  }
})();
if (ran) runCli(appos, self);
