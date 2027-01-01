import { resolve } from "node:path";
import { DEV_COMMANDS } from "../src/dev-tool.ts";
import { printable } from "../src/printable.ts";

/** The folder the command was typed in: pnpm runs this script in the repo root and names that folder INIT_CWD. */
export const typedIn = process.env.INIT_CWD ?? process.cwd();
/** A path argument, as typed in that folder. */
export const pathArg = (path) => resolve(typedIn, path);
/** Set by `alto dev`: errors throw (and the watch goes on) instead of exiting. */
let keepAlive = false;

export function keepWatchingOnError() {
  keepAlive = true;
}

export function serverLine(text) {
  console.log(process.stdout.isTTY && typeof text === "string" ? printable(text) : text);
}

export function die(message) {
  if (keepAlive) throw new Error(message);
  console.error(printable(message));
  process.exit(1);
}

/** Alto's version, as `--version` printed it when these commands ran on their own. */
const CLI_VERSION = "0.0.1";

const USAGE = new Map();
/** Flags with a value (`--key <keyfile>`) are accepted across developer commands. */
const VALUE_FLAGS = new Set();

function fullUsage() {
  return `usage:
${[...USAGE.values()].join("\n")}
  alto --version
  token: push's --token, $ALTO_TOKEN, or a .alto-token file in the Alto repo or this folder
  url:   push's --url, $ALTO_URL, default http://localhost:10031 (Alto's dev server)
  cloud: secrets' --cloud or git-setup's origin, else $ALTO_SITE, else https://alto-os.com (secrets: its older
         address, https://appos.assistant-ui.workers.dev, while you are signed in only there)
  ALTO_NO_BROWSER=1: git's sign-in (git-credential) asks you to paste the page it lands on, opening no browser
  did:   the key's did:key by default; did:web:… or did:plc:… for published apps
  build: alto.build in the manifest, one number per bundle. alto.minimumBuild (1 up to the build) is the
         oldest build a copy that ran this one may go back to`;
}

function usage(code = 1) {
  console.error(fullUsage());
  process.exit(code);
}

export function misuse(why, cmd) {
  const own = USAGE.get(cmd);
  console.error(`alto: ${why}`);
  console.error(own ? `usage:\n${own}` : fullUsage());
  process.exit(1);
}

function parseArgs(argv, cmd) {
  const out = { _: [], build: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-build") out.build = false;
    else if (a === "--no-open") out.open = false;
    else if (a === "--json") out.json = true;
    else if (a === "--in-place" && cmd === "sign") out.inPlace = true;
    else if (a === "--clear" && cmd === "secrets") out.clear = true;
    else if (a === "-h" || a === "--help") usage(0);
    else if (a.startsWith("--")) {
      const [k, v] = a.includes("=") ? a.slice(2).split(/=(.*)/s) : [a.slice(2), argv[++i]];
      if (!VALUE_FLAGS.has(k)) misuse(`${cmd ? `${cmd} ` : ""}takes no --${k}.`, cmd);
      if (v === undefined) misuse(`--${k} needs a value.`, cmd);
      // --build is the build number. --no-build skips the build step.
      out[k === "build" ? "buildNumber" : k] = v;
    } else out._.push(a);
  }
  return out;
}

export function developerCommands(commands) {
  function missing(cmd) {
    throw new Error(`alto ${cmd} needs a name in dev-tool.ts, a usage line and a handler.`);
  }
  for (const [name, [run, usage]] of Object.entries(commands)) {
    if (!DEV_COMMANDS.has(name) || typeof run !== "function" || !usage) missing(name);
    USAGE.set(name, `  alto ${name} ${usage}`);
    for (const [, flag] of usage.matchAll(/--([a-z]+) </g)) VALUE_FLAGS.add(flag);
  }
  for (const name of DEV_COMMANDS.keys()) {
    if (!Object.hasOwn(commands, name)) missing(name);
  }

  return async function devCommand([cmd, ...rest]) {
    if (cmd === "--version" || cmd === "version") {
      console.log(CLI_VERSION);
      process.exit(0);
    }
    const opts = parseArgs(rest, cmd);
    const command = DEV_COMMANDS.get(cmd);
    if (command && (opts._.length === 1 || (command.optionalTarget && !opts._.length))) {
      const run = commands[cmd][0];
      await run(opts._[0], opts);
    } else if (!command) usage();
    else misuse(`${cmd} takes ${command?.optionalTarget ? "at most one argument" : "one argument"}, not ${opts._.length}.`, cmd);
  };
}
