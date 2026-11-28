#!/usr/bin/env node
import { appos } from "../dist/appos.js";

// A reader that stops early (`appos board tasks | head`) is not an error.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

appos(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
