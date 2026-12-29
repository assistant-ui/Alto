#!/usr/bin/env node
// `alto` in this checkout (`pnpm alto …`, `node scripts/alto.mjs …`, package.json's bin): the Alto CLI,
// packages/cli, run from source, so a change to it runs at once. Its developer commands (push, dev, publish and
// the rest) are packages/cli/dev/commands.mjs.
import { fileURLToPath } from "node:url";
import { alto } from "../packages/cli/src/alto.ts";
import { runCli } from "../packages/cli/bin/run.js";

runCli(alto, fileURLToPath(new URL("../packages/cli", import.meta.url)).replace(/\/$/, ""));
