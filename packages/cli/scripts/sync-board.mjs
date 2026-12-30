// The Board module (`alto board …`) is the Board CLI's code: assistant-ui/inbox `packages/cli`, copied here at one
// commit of the Board's main. This copies its src (but the tests, and the files each CLI has its own of: OWN), three of its
// docs (DOCS) and its README (as docs/board-cli.md), each naming its source, and writes board.json: the commit and
// each copy's SHA-256. Change them in the Board, then run this. Where the two CLIs differ, the code asks
// src/edition.ts (in the Board), and anything that differs goes there: each CLI keeps its own (this one's is Alto's,
// with its top-level commands, OWN, and cmd()), never a copy of the other's in shared code. The Board's CI fails while the copy isn't its main's packages/cli (--check), and
// Alto's pre-push hook refuses a push to main while a copy was edited here (--verify).
//
//   pnpm -C packages/cli sync:board [<Board commit>]   (BOARD_REPO: a Board checkout, default ~/code/board; origin/main by default)
//   node scripts/sync-board.mjs --check <dir>  exits 1 when the copy here isn't the packages/cli of the Board checkout at <dir>
//   node scripts/sync-board.mjs --verify [<commit>]  exits 1 when a copy at <commit> (HEAD) isn't as this wrote it (board.json's SHA-256s)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const cli = resolve(import.meta.dirname, "..");
const MANIFEST = join(cli, "board.json");
/** Where the Board CLI's code is, as each copy and board.json name it. */
const SOURCE = "assistant-ui/inbox packages/cli";

/**
 * What the Alto CLI keeps of its own: which CLI this is (edition.ts), its sign-in (the Board copies it from here) and
 * how it updates itself.
 */
const OWN = new Set(["src/edition.ts", "src/auth.ts", "src/self-update.ts", "src/release.ts"]);

/**
 * The Board's docs copied here: the contract, and the two the copied code cites. Its other docs are the Board's own
 * scripts, tests and trial notes.
 */
const DOCS = new Set(["docs/contract.md", "docs/codex-integration.md", "docs/antigravity-integration.md"]);

/** Each copied file of the Board's packages/cli, by its path there: where it goes here. */
function placeOf(path) {
  if (path === "README.md") return "docs/board-cli.md";
  if (DOCS.has(path)) return path;
  if (path.startsWith("src/") && path.endsWith(".ts") && !path.endsWith(".test.ts") && !OWN.has(path)) return path;
  return undefined;
}

const header = (place, path) =>
  place.endsWith(".md")
    ? `<!-- A copy of ${SOURCE}/${path}: change it there, then pnpm -C packages/cli sync:board. -->\n`
    : `// A copy of ${SOURCE}/${path}: change it there, then pnpm -C packages/cli sync:board.\n`;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
function writeChanged(path, text) {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

if (process.argv[2] === "--verify") {
  // The copy at a commit (the pre-push hook's; HEAD by default), read through git from the repo's root, as a hook's git
  // (its GIT_DIR may be relative to the root) expects.
  const at = process.argv[3] ?? "HEAD";
  const git = (...args) => execFileSync("git", args, { cwd: resolve(cli, "../.."), encoding: "utf8", maxBuffer: 64 << 20 });
  const read = (place) => git("show", `${at}:packages/cli/${place}`);
  const here = new Set(git("ls-tree", "-r", "--name-only", at, "--", "packages/cli/src", "packages/cli/docs").split("\n").filter(Boolean).map((p) => p.slice("packages/cli/".length)));
  const { files } = JSON.parse(read("board.json"));
  const edited = Object.entries(files).filter(([place, hash]) => !here.has(place) || sha256(read(place)) !== hash);
  const stray = [...here].filter((place) => /\.(ts|md)$/.test(place) && !(place in files) && read(place).split("\n", 1)[0].includes(`A copy of ${SOURCE}/`));
  if (edited.length || stray.length) {
    console.error(
      `The Board module was changed here: ${[...edited.map(([p]) => `${p} isn't as sync:board wrote it`), ...stray.map((p) => `${p} says it is a copy but board.json doesn't name it`)].join(", ")}. Change it in the Board (packages/cli), then pnpm -C packages/cli sync:board.`,
    );
    process.exit(1);
  }
  process.exit(0);
}

if (process.argv[2] === "--check") {
  const board = resolve(process.argv[3] ?? "");
  const from = join(board, "packages/cli");
  const want = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const path = relative(from, full);
        const place = placeOf(path);
        if (place) want.set(place, { path, text: readFileSync(full, "utf8") });
      }
    }
  };
  walk(join(from, "src"));
  walk(join(from, "docs"));
  want.set("docs/board-cli.md", { path: "README.md", text: readFileSync(join(from, "README.md"), "utf8") });
  const { files } = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const differ = [...want].filter(([place, { path, text }]) => !existsSync(join(cli, place)) || readFileSync(join(cli, place), "utf8") !== header(place, path) + text).map(([, { path }]) => path);
  const gone = Object.keys(files).filter((place) => !want.has(place));
  if (differ.length || gone.length) {
    console.error(
      `The Alto CLI's copy of packages/cli isn't this Board's: ${[...differ.map((p) => `${p} differs`), ...gone.map((p) => `${p} is gone here`)].join(", ")}. Run pnpm -C packages/cli sync:board in an Alto checkout once this lands, and push it (assistant-ui/alto packages/cli/scripts/sync-board.mjs).`,
    );
    process.exit(1);
  }
  console.log(`The Alto CLI's copy of packages/cli is this Board's (${want.size} files).`);
  process.exit(0);
}

const repo = process.env.BOARD_REPO ?? join(homedir(), "code/board");
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "buffer", maxBuffer: 64 << 20 });
git("fetch", "-q", "origin", "main");
const commit = git("rev-parse", "--verify", `${process.argv[2] ?? "origin/main"}^{commit}`).toString().trim();
const paths = git("ls-tree", "-r", "--name-only", commit, "--", "packages/cli/src", "packages/cli/docs", "packages/cli/README.md")
  .toString()
  .split("\n")
  .filter(Boolean)
  .map((p) => p.slice("packages/cli/".length));

// A copy may name only the docs copied beside it: another of the Board's is not here, so it needs its full URL.
const copies = new Map();
const missing = paths.flatMap((path) => {
  const place = placeOf(path);
  if (!place) return [];
  const body = git("show", `${commit}:packages/cli/${path}`).toString();
  copies.set(place, header(place, path) + body);
  const named = body.match(/(?<![\w/])docs\/[\w-]+\.md(?!\]\(https:)/g) ?? [];
  return [...new Set(named)].filter((doc) => !DOCS.has(doc)).map((doc) => `${path} names ${doc}`);
});
if (missing.length) {
  console.error(`Not copied: ${missing.join(", ")}, which this CLI doesn't have. Name it by its full URL in the Board (packages/cli), then run this again.`);
  process.exit(1);
}

const before = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")).files : {};
const files = {};
for (const [place, text] of copies) {
  writeChanged(join(cli, place), text);
  files[place] = sha256(text);
}
// A file the Board no longer has goes here too (but one this CLI now keeps of its own).
for (const place of Object.keys(before)) if (!(place in files) && !OWN.has(place)) rmSync(join(cli, place), { force: true });
writeChanged(MANIFEST, `${JSON.stringify({ board: SOURCE, commit, files }, null, 2)}\n`);
console.log(`The Board module copied from the Board ${commit.slice(0, 12)}: ${Object.keys(files).length} files.`);
