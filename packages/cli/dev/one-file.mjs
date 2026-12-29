// The Alto CLI as one file, all of it (bin/alto.js's CLI, the developer commands built in): scripts/cli-bundle.ts
// builds it from this file, with what it imports, for machines without the CLI installed (the dev server's
// /__alto/cli.mjs) and for an install's developer commands (dev-tool/alto.mjs, src/dev-tool.ts).
//   curl -fsSL "$ALTO_URL/__alto/cli.mjs" -o alto.mjs && node alto.mjs push .
// Run, it is the CLI; imported (an install's src/dev-tool.ts), it only lends its devCommand.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { alto } from "../src/alto.ts";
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
if (ran) runCli(alto, self);
