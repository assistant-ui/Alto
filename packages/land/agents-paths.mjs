// node agents-paths.mjs <root> [<commit>] [<main before it>]: every path of the repository at <root> that an AGENTS.md of it
// names is there, at <commit> (HEAD). A file or folder that moved or went otherwise sends each agent that starts cold to
// nothing. Alto, Inbox and nomOS run it before a push. Exit 1 with each missing one as <file>:<line>: <path>.
//
// A path is words with slashes whose first one is a folder at the repository's root, now or on main before (origin/main),
// so a renamed root folder is noticed too. It may also be meant from the AGENTS.md's own folder. Skipped: a path under ~ or
// in a web address, one right after another repository's name (assistant-ui/alto `packages/cli`), one with a placeholder
// (<name>, *), and what git ignores (a build's output). A file named without its folder isn't looked for.
import { execFileSync, spawnSync } from "node:child_process";
import { posix } from "node:path";

const [root, commit = "HEAD", main = "origin/main"] = process.argv.slice(2);
if (!root) throw new Error("usage: node agents-paths.mjs <root> [<commit>] [<main before it>]");
/** Whose repositories are named as owner/name: other words with a slash (and/or) are no repository. */
const REPOSITORY = /(?<![\w/.-])(?:assistant-ui|Yonom)\/[\w.-]+(?:['’]s)?[ `(]+$/;

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "inherit"] });
const passes = (...args) => spawnSync("git", args, { cwd: root, stdio: "ignore" }).status === 0;
const files = git("ls-tree", "-rz", "--name-only", commit).split("\0").filter(Boolean);
const there = new Set(files.flatMap((f) => f.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
// A pull request's checkout on GitHub may have no main to ask.
const trees = passes("cat-file", "-e", `${main}^{commit}`) ? [commit, main] : [commit];
const folders = new Set(trees.flatMap((t) => git("ls-tree", "-dz", "--name-only", t).split("\0").filter(Boolean)));

for (const file of files.filter((f) => posix.basename(f) === "AGENTS.md")) {
  git("show", `${commit}:${file}`).split("\n").forEach((line, i) => {
    for (const m of line.matchAll(/(?<![\w/~.@$:<>*-])[\w.@-]+(?:\/[\w.@<>*-]+)+/g)) {
      const path = m[0].replace(/\.+$/, "");
      if (!folders.has(path.split("/")[0]) || /[<>*]/.test(path) || REPOSITORY.test(line.slice(0, m.index))) continue;
      if (there.has(path) || there.has(posix.join(posix.dirname(file), path)) || passes("check-ignore", "-q", "--no-index", path)) continue;
      console.error(`${file}:${i + 1}: ${path} isn't in this repository. Name where it is now, or take it out.`);
      process.exitCode = 1;
    }
  });
}
