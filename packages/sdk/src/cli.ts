#!/usr/bin/env node
// alto-sdk: the SDK's command line. `alto-sdk pack <dir> [--out <file>]` is the command-line pack(), for an app built
// without Vite or Next.js (a hand-written page, another bundler's output).
// Imports carry .ts so Node can run this file with type stripping.
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pack } from "./pack.ts";

const HELP = `Usage: alto-sdk <command>

Commands:
  pack <dir> [--out <file>]  Pack an app's folder into a bundle (.wbn)

alto-sdk <command> --help says more.
`;

const PACK_HELP = `Usage: alto-sdk pack <dir> [--out <file>]

Packs an app's folder into an unsigned Alto bundle (.wbn): every file in it,
served at its path, with <dir>/index.html as the app's page.

  <dir>         The folder to pack: a build's output (dist), or a site's own
                folder as it is ("."). Dot files and folders, what a name says
                holds secrets (.env, *.pem, *.key, credentials.json...), a
                small file that holds a private key, the bundle --out names,
                node_modules at the top and what git ignores always stay out.
                A folder that is itself ignored (dist) is a build's output:
                the rules above it don't count inside it. A folder with a
                package.json (a project) also leaves out package.json,
                lockfiles and every node_modules.
  --out <file>  Where to write it (default dist/app.wbn). "[hash]" in the name
                becomes the first 12 hex digits of the bundle's SHA-256.
  -h, --help    Show this help.

The bundle needs a web app manifest: the one index.html links, else
manifest.webmanifest or manifest.json. With none, alto-sdk pack writes a
manifest.webmanifest into the bundle (named for the page's <title>, else
package.json's name; its description; icon*.png/svg as icons) and says so.

A site with no bundler, in package.json:
  "scripts": { "build": "alto-sdk pack . --out dist/app.wbn" }
`;

/** Runs `alto-sdk pack` with `args`; the exit code. */
async function packCommand(args: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { out: { type: "string" }, help: { type: "boolean", short: "h" } } });
  } catch (e) {
    process.stderr.write(`alto-sdk pack: ${(e as Error).message}\n\n${PACK_HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(PACK_HELP);
    return 0;
  }
  if (positionals.length !== 1) {
    process.stderr.write(`alto-sdk pack: name one folder to pack.\n\n${PACK_HELP}`);
    return 2;
  }
  const [dir] = positionals;
  const out = values.out ?? "dist/app.wbn";
  try {
    const r = await pack({ dir, out });
    for (const note of r.notes) console.warn(`alto: ${note}`);
    if (r.manifest) console.log(`alto: ${dir} has no web app manifest; wrote a default manifest.webmanifest ("${r.manifest.name}") into the bundle`);
    console.log(`alto: packed ${relative(process.cwd(), resolve(dir)) || "."} into ${relative(process.cwd(), r.out)} (${r.files} files, ${Math.round(r.size / 1024)} KB)`);
    return 0;
  } catch (e) {
    for (const note of (e as { notes?: string[] }).notes ?? []) console.warn(`alto: ${note}`);
    process.stderr.write(`alto-sdk pack: ${(e as Error).message}\n`);
    return 1;
  }
}

/** Runs alto-sdk with `args`; the exit code. */
async function main([command, ...rest]: string[]): Promise<number> {
  if (command === "pack") return packCommand(rest);
  if (command === undefined || command === "-h" || command === "--help" || command === "help") {
    process.stdout.write(HELP);
    return command === undefined ? 2 : 0;
  }
  process.stderr.write(`alto-sdk: no command "${command}".\n\n${HELP}`);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
