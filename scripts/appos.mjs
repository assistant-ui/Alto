#!/usr/bin/env node
// `appos` in this checkout (`pnpm appos …`, `node scripts/appos.mjs …`, package.json's bin): the appOS CLI,
// packages/appos-cli, run from source, so a change to it runs at once. Its developer commands (push, dev, publish and
// the rest) are packages/appos-cli/dev/commands.mjs.
import { fileURLToPath } from "node:url";
import { appos } from "../packages/appos-cli/src/appos.ts";
import { runCli } from "../packages/appos-cli/bin/run.js";

runCli(appos, fileURLToPath(new URL("../packages/appos-cli", import.meta.url)).replace(/\/$/, ""));
