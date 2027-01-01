// node scripts/checks/agents-paths.mjs [<commit>]: every path of this repository that an AGENTS.md names is there. A file or folder
// that moved or went otherwise sends each agent that starts cold to nothing.
//
// A path is words with slashes whose first one is a folder at the repository's root. Skipped: a path under ~ or in a web
// address, one right after another repository's name (assistant-ui/inbox `packages/inbox-engine`), one with a placeholder
// (<name>, *), and what git ignores (a build's output). A file named without its folder isn't looked for.
import { spawnSync } from "node:child_process";
import { filesAt, readSources } from "./commit-files.mjs";

const files = filesAt(process.argv[2] ?? "HEAD", [], 64 << 20);
const there = new Set([...files.keys()].flatMap((f) => f.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
const folders = new Set([...files.keys()].filter((f) => f.includes("/")).map((f) => f.split("/")[0]));
const ignored = (path) => spawnSync("git", ["check-ignore", "-q", "--no-index", path]).status === 0;

for (const [file, text] of readSources(files, [...files.keys()].filter((f) => /(^|\/)AGENTS\.md$/.test(f)), 8 << 20)) {
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(/(?<![\w/~.@$:<>*-])[\w.@-]+(?:\/[\w.@<>*-]+)+/g)) {
      const path = m[0].replace(/\.+$/, "");
      if (!folders.has(path.split("/")[0]) || /[<>*]/.test(path) || there.has(path)) continue;
      const before = /(?<![\w/.-])([\w.-]+\/[\w.-]+)[ `(]+$/.exec(line.slice(0, m.index))?.[1];
      if ((before && !there.has(before)) || ignored(path)) continue;
      console.error(`${file}:${i + 1}: ${path} isn't in this repository. Name where it is now, or take it out.`);
      process.exitCode = 1;
    }
  });
}
