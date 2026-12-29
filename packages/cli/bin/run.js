import { crashText, logFailure } from "./failure-log.js";

/**
 * Runs the CLI with this process's arguments, as bin/alto.js and the one-file CLI (dev/one-file.mjs) do. `root` is the
 * CLI's own folder or file, for a crash's line (failure-log.js).
 */
export function runCli(alto, root) {
  // A reader that stops early (`alto board tasks | head`) is not an error.
  process.stdout.on("error", (error) => {
    if (error.code === "EPIPE") process.exit(0);
    throw error;
  });

  // A failed command (exit 1) or a crash goes in the machine's failure log too (failure-log.js); a usage error or a
  // refusal (2) doesn't. On exit, so a developer command that exits the process itself (dev/commands.mjs) is logged as well.
  const argv = process.argv.slice(2);
  let crashed = false;
  process.once("exit", (code) => {
    if (code === 1 && !crashed) logFailure("alto", argv, "exit 1");
  });
  alto(argv).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      crashed = true;
      logFailure("alto", argv, crashText(error, root));
      throw error;
    },
  );
}
