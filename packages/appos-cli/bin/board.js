#!/usr/bin/env node
// The Board module alone (what appos board runs), for its tests; not a command the package installs (appos.js is).
import { main } from "../dist/cli.js";

// A reader that stops early (`board tasks | head`) is not an error.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
