#!/usr/bin/env node
// appos-pack: the command-line pack(), for an app built without Vite or Next.js
// (a hand-written page, another bundler's output). `appos-pack <dir> [--out <file>]`.
// Imports carry .ts so Node can run this file with type stripping.
import { relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { pack } from "./pack.ts";

const HELP = `Usage: appos-pack <dir> [--out <file>]

Packs a built app folder (index.html at its root, plus its assets and its
web app manifest) into an unsigned appOS bundle (.wbn).

  --out <file>  Where to write it (default dist/app.wbn). "[hash]" in the name
                becomes the first 12 hex digits of the bundle's SHA-256.
  -h, --help    Show this help.
`;

/** Runs appos-pack with `args`; the exit code. */
async function main(args: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { out: { type: "string" }, help: { type: "boolean", short: "h" } } });
  } catch (e) {
    process.stderr.write(`appos-pack: ${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (positionals.length !== 1) {
    process.stderr.write(`appos-pack: name one folder to pack.\n\n${HELP}`);
    return 2;
  }
  const [dir] = positionals;
  const out = values.out ?? "dist/app.wbn";
  const inside = relative(resolve(dir), resolve(out));
  if (!inside.startsWith("..") && !inside.startsWith(sep) && inside !== "") {
    process.stderr.write(`appos-pack: ${out} is inside ${dir}, so the next pack would hold it: name an --out outside it.\n`);
    return 2;
  }
  try {
    const r = await pack({ dir, out });
    console.log(`appos: packed ${relative(process.cwd(), resolve(dir)) || "."} into ${relative(process.cwd(), r.out)} (${r.files} files, ${Math.round(r.size / 1024)} KB)`);
    return 0;
  } catch (e) {
    process.stderr.write(`appos-pack: ${(e as Error).message}\n`);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
