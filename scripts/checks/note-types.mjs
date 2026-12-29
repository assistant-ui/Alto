// Notes type errors in the working tree at a push, and never refuses one: a build only strips the types, so nothing else
// would say it. `tsc --noEmit` at the root alone: `pnpm typecheck` has the smaller projects too, `pnpm -C apps/examples
// typecheck` the examples, which would make each push half a second longer. No errors, no output. "pre-push: note: " is
// what pnpm land passes on. A check that can't run, or takes over 6 seconds, is given up.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SHOWN = 5;
let out = "";
// Its own process group: tsc is a script that starts the compiler, and both have to end.
const tsc = spawn(process.execPath, ["node_modules/typescript/lib/tsc.js", "--noEmit", "--pretty", "false"], {
  cwd: root,
  detached: true,
  stdio: ["ignore", "pipe", "ignore"],
});
const giveUp = setTimeout(() => {
  try {
    process.kill(-tsc.pid, "SIGKILL");
  } catch {}
  process.exit(0);
}, 6000);
tsc.stdout.setEncoding("utf8").on("data", (text) => (out += text));
tsc.on("error", () => process.exit(0));
tsc.on("close", () => {
  clearTimeout(giveUp);
  const errors = out.match(/^\S.*error TS\d+: .*$/gm) ?? [];
  if (!errors.length) return;
  const more = errors.length > SHOWN ? `, the first ${SHOWN}` : "";
  console.log(`pre-push: note: type errors, which don't stop this push (${errors.length}${more}; pnpm exec tsc --noEmit shows them):`);
  for (const error of errors.slice(0, SHOWN)) console.log(`pre-push: note:   ${error}`);
});
