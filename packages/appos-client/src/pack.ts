// @assistant-ui/appos/pack: packs a built app folder into an unsigned .wbn,
// for a site's build to embed (an unsigned bundle's identity is its URL, so it
// must be served from the embedding site itself). Node only; the package's
// bin has the same step as `appos-pack <dir> --out app.wbn` (pack-cli.ts).
//
//   import { pack } from "@assistant-ui/appos/pack";
//   const { out } = await pack({ dir: "assistant/dist", out: "public/apps/assistant.[hash].wbn" });
//
// Imports carry .ts so Node can run this file with type stripping.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { packFiles } from "../../../workers/dashboard/src/lib/pack.ts";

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

const SKIP = new Set([".DS_Store", ".git"]);

/**
 * The files under `dir`. A symlink is neither file nor folder here (readdir describes the link, not its target), so
 * none leads out of `dir` (a pnpm install is all links). A node_modules is an install and stays out, except below the
 * top of a build's output (`built`), where it is a library the app serves as files (the Code app's workbench). In
 * a project folder packed as it is, any node_modules is an install, a subproject's too.
 */
function walk(dir: string, built: boolean, top = true): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name) || (e.name === "node_modules" && (top || !built))) return [];
    const path = join(dir, e.name);
    return e.isDirectory() ? walk(path, built, false) : e.isFile() ? [path] : [];
  });
}

/** Packs `dir` into a .wbn at `out`. `/index.html` is also served at `/`, the primary URL. */
export async function pack({ dir, out }: PackOptions): Promise<PackResult> {
  const root = resolve(dir);
  // A package.json at the top: a project folder, not a build's output.
  const files = walk(root, !existsSync(join(root, "package.json"))).map((f) => ({ path: "/" + relative(root, f).split(sep).join("/"), body: new Uint8Array(readFileSync(f)) }));
  const wbn = packFiles(files);
  const hash = createHash("sha256").update(wbn).digest("hex");
  const target = resolve(out.replaceAll("[hash]", hash.slice(0, 12)));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, wbn);
  return { out: target, hash, size: wbn.length, files: files.length };
}
