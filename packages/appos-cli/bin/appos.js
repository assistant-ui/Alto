#!/usr/bin/env node
import { appos } from "../dist/appos.js";
import { fileURLToPath } from "node:url";
import { runCli } from "./run.js";

runCli(appos, fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, ""));
