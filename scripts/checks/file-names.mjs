import { execFileSync } from "node:child_process";
import { basename } from "node:path/posix";

const ref = process.argv[2] ?? "HEAD";
const tree = execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", ref], { encoding: "utf8", maxBuffer: 8 << 20 });
const modules = new Map();

for (const file of tree.split("\0")) {
  const name = basename(file);
  if (!/\.(?:[cm]?[jt]sx?|swift|css|html|sh|bash|c)$/i.test(name)) continue;
  if (!/^\.?[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(name)) {
    console.error(file + " must use lowercase words separated by hyphens. Keep dots for suffixes.");
    process.exitCode = 1;
  }

  if (!/\.[cm]?[jt]sx?$/.test(name)) continue;
  const stem = file.slice(0, file.lastIndexOf("."));
  if (modules.has(stem)) {
    console.error(file + " and " + modules.get(stem) + " have the same extensionless import path.");
    process.exitCode = 1;
  }
  modules.set(stem, file);
}
