// @assistant-ui/appos/pack: packs a built app folder into an unsigned .wbn,
// for a site's build to embed (an unsigned bundle's identity is its URL, so it
// must be served from the embedding site itself). Node only; the package's
// bin has the same step as `appos-pack <dir> --out app.wbn` (pack-cli.ts).
//
//   import { pack } from "@assistant-ui/appos/pack";
//   const { out } = await pack({ dir: "examples/assistant/dist", out: "public/apps/assistant.[hash].wbn" });
//
// Imports carry .ts so Node can run this file with type stripping.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { packFiles } from "../../../src/lib/pack.ts";

export interface PackOptions {
  /** The built app: index.html at its root, plus its assets and manifest. */
  dir: string;
  /** Where to write the .wbn. "[hash]" in the name becomes the first 12 hex digits of its SHA-256. */
  out: string;
}

export interface PackResult {
  /** The file written. */
  out: string;
  /** SHA-256 of the .wbn, hex. */
  hash: string;
  size: number;
  files: number;
}

const SKIP = new Set([".DS_Store", ".git", "node_modules"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Packs `dir` into a .wbn at `out`. `/index.html` is also served at `/`, the primary URL. */
export async function pack({ dir, out }: PackOptions): Promise<PackResult> {
  const root = resolve(dir);
  const files = walk(root).map((f) => ({ path: "/" + relative(root, f).split(sep).join("/"), body: new Uint8Array(readFileSync(f)) }));
  const wbn = packFiles(files);
  const hash = createHash("sha256").update(wbn).digest("hex");
  const target = resolve(out.replaceAll("[hash]", hash.slice(0, 12)));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, wbn);
  return { out: target, hash, size: wbn.length, files: files.length };
}
