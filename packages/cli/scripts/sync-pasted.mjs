// src/pasted.ts, how a person's pasted words are marked, is the Board engine's file (assistant-ui/inbox
// packages/board-engine/src/nomos/packages/domain/src/pasted.ts): the page, the board and this CLI must write the same
// bytes, so it is changed there and taken here at one commit of inbox's main. This writes it under a line that names
// the commit; pasted.json records the commit and the SHA-256 of the file as written. The pre-push hook refuses a push
// to main while the file was edited here (--verify).
//
//   pnpm -C packages/cli sync:pasted <an assistant-ui/inbox checkout> [<commit>]   (its origin/main by default)
//   node packages/cli/scripts/sync-pasted.mjs --verify   exits 1 when src/pasted.ts isn't as this wrote it
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const cli = resolve(import.meta.dirname, "..");
const MANIFEST = join(cli, "pasted.json");
const FILE = join(cli, "src/pasted.ts");
const REPO = "assistant-ui/inbox";
const PATH = "packages/board-engine/src/nomos/packages/domain/src/pasted.ts";
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

if (process.argv[2] === "--verify") {
  let hash;
  try {
    hash = sha256(readFileSync(FILE));
  } catch {}
  if (hash !== JSON.parse(readFileSync(MANIFEST, "utf8")).sha256) {
    console.error(`packages/cli/src/pasted.ts isn't as sync:pasted wrote it. Change it in ${REPO} (${PATH}), then pnpm -C packages/cli sync:pasted <an inbox checkout>.`);
    process.exit(1);
  }
  process.exit(0);
}

const [checkout, given] = process.argv.slice(2);
if (!checkout) {
  console.error("Usage: pnpm -C packages/cli sync:pasted <an assistant-ui/inbox checkout> [<commit>]");
  process.exit(2);
}
// pnpm runs this in packages/cli; a relative path is from where the command was typed.
const git = (...a) => execFileSync("git", ["-C", resolve(process.env.INIT_CWD ?? process.cwd(), checkout), ...a], { encoding: "buffer", maxBuffer: 16 << 20 });
if (!given) git("fetch", "-q", "origin", "main");
const commit = git("rev-parse", "--verify", `${given ?? "origin/main"}^{commit}`).toString().trim();
const text = `// ${REPO} ${PATH} at ${commit}: change it there, then pnpm -C packages/cli sync:pasted.\n${git("show", `${commit}:${PATH}`).toString()}`;
writeFileSync(FILE, text);
writeFileSync(MANIFEST, `${JSON.stringify({ source: `${REPO} ${PATH}`, commit, sha256: sha256(text) }, null, 2)}\n`);
console.log(`src/pasted.ts taken from ${REPO} ${commit.slice(0, 12)}.`);
