// node scripts/checks/old-names.mjs <from> <to>: no comment or doc at <to> names a file that was renamed or deleted since <from>.
// A path counts when no file ends with it any more. A bare name, when no other file has it: in the old one's app, package
// or worker for a comment there, in the whole repo for one elsewhere. A push that moves nothing reads nothing.
import { execFileSync } from "node:child_process";
import { basename, dirname, join } from "node:path/posix";
import { parseSync } from "vite";

// The exceptions: an old name that is meant as it stands, by the file that says it. A trailing slash is a whole folder.
const ALLOWED = {
  // Copies of files kept in other repos, which name those repos' files. (The Board's say so in their first line.)
  "apps/tracehub/upstream/": "*",
  "apps/prsummary/vendor/": "*",
  // Guides, whose files are the reader's own.
  "apps/examples/gallery/docs/": "*",
  // A React sandbox's own app, and the address of the frame it runs in.
  "apps/pages/": ["App.tsx", "frame.html"],
  "apps/shared/sandbox/": ["App.tsx"],
  // Files of other repos: Base's, TraceHub's, aiellie.apps'.
  "apps/docs/base.mjs": ["Icon.tsx"],
  "apps/tracehub/cli/vite.config.ts": ["src/bundle.ts"],
  "packages/ui/src/ask-alto.tsx": ["chat.tsx"],
  // An app's own file, in an example.
  "packages/sdk/src/": ["src/chat.ts", "app/manifest.ts"],
};

const [from = "HEAD~1", to = "HEAD"] = process.argv.slice(2);
const git = (args, options) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 << 20, ...options });
/** A new branch or a first push has nothing to compare with. */
if (/^0+$/.test(from)) process.exit(0);
const old = new Map();
const moved = git(["diff", "--name-status", "-z", "-M", "--diff-filter=RD", from, to]).split("\0");
for (let i = 0; moved[i]; ) {
  const renamed = moved[i++][0] === "R";
  const path = moved[i++];
  const now = renamed ? moved[i++] : undefined;
  const name = basename(path);
  old.set(name, [...(old.get(name) ?? []), { path, now }]);
}
if (!old.size) process.exit(0);

const tree = git(["ls-tree", "-rz", to]).split("\0").filter(Boolean);
const files = new Map(tree.map((row) => [row.slice(row.indexOf("\t") + 1), row.split(" ")[2].slice(0, 40)]));
const named = new Map();
for (const path of files.keys()) named.set(basename(path), [...(named.get(basename(path)) ?? []), path]);
const area = (path) => path.split("/", 2).join("/");
const allowed = (file, said) => Object.entries(ALLOWED).some(([place, names]) => (place.endsWith("/") ? file.startsWith(place) : file === place) && (names === "*" || names.includes(said)));

const NAME = /(?<![\w@./-])(?:\.{0,2}\/)?(?:[\w@.[\]-]+\/)*[\w@.-]*\w\.(?:[cm]?[jt]sx?|css|html|sh|swift|md|jsonc?|c|ya?ml|py|toml)(?![\w/-]|\.\w)/g;
/** Each comment of a file, or a doc whole, and where it starts. */
function* comments(file, source) {
  if (/\.(?:md|txt)$/.test(file)) yield [0, source];
  else if (/\.[cm]?[jt]sx?$/.test(file)) for (const { start, end } of parseSync(file, source).comments) yield [start, source.slice(start, end)];
  else {
    const slashes = /\.(?:css|swift|c|jsonc|html)$/.test(file);
    for (const m of source.matchAll(slashes ? /<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(?<!\S)\/\/.*/g : /(?<!\S)#.*/g)) yield [m.index, m[0]];
  }
}

/** What was renamed or deleted, when `said` in `file` can only mean that. */
function stale(file, said) {
  const path = /^\.\.?\//.test(said) ? join(dirname(file), said) : said.replace(/^\//, "");
  const ends = (whole) => whole === path || whole.endsWith("/" + path);
  const was = old.get(basename(path))?.filter((o) => ends(o.path));
  if (!was?.length) return;
  const still = (named.get(basename(path)) ?? []).filter(ends);
  if (!still.length) return was[0];
  // Another file has this bare name: the comment means that one, unless it is only elsewhere.
  const near = was.find((o) => area(o.path) === area(file));
  if (!path.includes("/") && near && !still.some((o) => area(o) === area(file) || o === near.now)) return near;
}

// Only the files that say one of the names are read and parsed, each at `to`.
const names = [...old.keys()].flatMap((name) => ["-e", name]);
let hits = "";
try {
  hits = git(["grep", "-lIzF", ...names, to, "--", "*.md", "*.txt", "*.[jt]s", "*.[cm][jt]s", "*.[jt]sx", "*.css", "*.swift", "*.c", "*.jsonc", "*.html", "*.sh", "*.yml", "*.yaml", "*.toml", "*.py", "*Dockerfile", "*CODEOWNERS", ":!*CHANGELOG.md", ":!patches"]);
} catch (e) {
  if (e.status !== 1) throw e;
}
const readers = hits.split("\0").filter(Boolean).map((hit) => hit.slice(to.length + 1));
const blobs = execFileSync("git", ["cat-file", "--batch"], { input: readers.map((file) => files.get(file) + "\n").join(""), maxBuffer: 256 << 20 });
let offset = 0;
for (const file of readers) {
  const start = blobs.indexOf(10, offset) + 1;
  const size = Number(blobs.toString("ascii", offset, start - 1).split(" ")[2]);
  const source = blobs.toString("utf8", start, start + size);
  offset = start + size + 1;
  if (/^(?:\/\/|<!--) A copy of assistant-ui\//.test(source)) continue;
  for (const [start, text] of comments(file, source)) {
    for (const { 0: name, index } of text.matchAll(NAME)) {
      const was = stale(file, name);
      if (!was || allowed(file, name)) continue;
      console.error(`${file}:${source.slice(0, start + index).split("\n").length} names ${name}, ${was.now ? "now " + was.now : "which is deleted"}.`);
      process.exitCode = 1;
    }
  }
}
if (process.exitCode) console.error("old-names: correct these comments (of a file that was split, look up each thing a comment names), or if one means another file, add it to ALLOWED in scripts/checks/old-names.mjs.");
