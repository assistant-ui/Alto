// node scripts/checks/one-copy.mjs [<commit>]: pnpm-lock.yaml has one copy of each package below. Such a package keeps
// what belongs together in its module (Statewire hands a page's options to its transport there), so with two copies, of
// two versions or of one with two sets of peers, one doesn't know what the other was given, and nothing says so.
import { execFileSync } from "node:child_process";

const ONE = ["statewire", "toolport", "@assistant-ui/tap"];

const lock = execFileSync("git", ["show", `${process.argv[2] ?? "HEAD"}:pnpm-lock.yaml`], { encoding: "utf8", maxBuffer: 32 << 20 });
const part = (name) => lock.split(`\n${name}:\n`)[1]?.split(/\n(?=\S)/)[0] ?? "";
const copies = [...part("snapshots").matchAll(/^ {2}'?((?:@[^/\s]+\/)?[^@\s']+)@([^\s']+?)'?:/gm)];
const users = part("importers").split(/\n(?= {2}\S)/);

for (const name of ONE) {
  const found = copies.filter((copy) => copy[1] === name).map((copy) => copy[2]);
  if (found.length === 1) continue;
  process.exitCode = 1;
  if (!found.length) {
    console.error(`one-copy: pnpm-lock.yaml has no ${name}. If nothing uses it any more, take it out of ONE here.`);
    continue;
  }
  console.error(`one-copy: pnpm-lock.yaml has ${found.length} copies of ${name}:`);
  for (const copy of found) {
    const by = users.filter((user) => user.split("\n").some((line, i, all) => line.trim() === `version: ${copy}` && new RegExp(`^\\s+'?${name}'?:$`).test(all[i - 2]))).map((user) => user.trim().split(":")[0]);
    console.error(`  ${copy}  used by ${by.join(", ") || "other packages"}`);
  }
}
if (process.exitCode) console.error("one-copy: give all of them the same version, and the same version of each package in the brackets: `overrides` in pnpm-workspace.yaml, then pnpm install.");
