// What @alto-os/sdk/pack's pack() does (../pack.ts), and the SDK's own builds with it: the Vite plugin and the Next.js
// adapter pack the output they just wrote, which nobody named by hand (`named`).
//
// Imports carry .ts so Node can run this file with type stripping.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { packFiles } from "../../../app-bundle/src/pack.ts";
import { findManifestAt, linkManifest, manifestPath, manifestPaths } from "../../../app-bundle/src/swbn/boot-manifest.ts";
import { packedBundleError } from "../../../app-bundle/src/swbn/manifest.ts";
import { readWbn } from "../../../app-bundle/src/swbn/wbn.ts";
import { bareImport } from "./bare-imports.ts";
import { defaultManifest } from "./default-manifest.ts";
import { isBuildOutput, packedFolder, packNotes } from "../../../app-bundle/src/pack-walk.ts";

export interface PackOptions {
  /**
   * The app: index.html at its root, plus its assets and (optionally) its manifest. A build's output, or a project
   * folder as it is ("."), whose package.json, lockfiles and node_modules stay out. What git ignores stays out of
   * either, and so does what a name or a file's own text says holds keys or secrets.
   */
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
  /** The manifest pack() wrote into the bundle, when the folder has none (`/manifest.webmanifest`). */
  manifest?: Record<string, unknown>;
  /**
   * What the pack noticed, a sentence each, for whoever runs it to print: what it left out for its name, for the
   * private key it holds or as git ignores it, what went in though its name may say a secret, and which script or
   * stylesheet a page loads that the bundle doesn't have. Empty for none.
   */
  notes: string[];
}

/**
 * Packs `dir` into a .wbn at `out`. `/index.html` is also served at `/`, the primary URL. The bundle `out` names (any
 * "[hash]" of it) stays out, so a folder packs into itself again unchanged. With no web app manifest in the folder, the
 * bundle gets a default /manifest.webmanifest (defaultManifest's name, and package.json's description and icons found).
 * Where the page doesn't link the manifest, the page in the bundle does: an app is signed only with it. The folder stays as it is.
 * Warns on the console when a script of the page imports a package by name, which no browser can load. What it left
 * out for its name, for the key it holds or as git ignores it comes back as `notes` (packNotes), and so does a script or
 * a stylesheet that a page loads and the bundle doesn't have. A page whose script or stylesheet tag loads a file that was
 * left out fails the pack, and so does an index.html built for a sub-path; the error has the notes up to there as its
 * `notes`. `named`: somebody named `dir` by hand (packedFolder).
 */
export async function packApp({ dir, out }: PackOptions, named: boolean): Promise<PackResult> {
  const root = resolve(dir);
  const target = resolve(out);
  const [before, after] = target.split("[hash]");
  const own = (f: string) => (after === undefined ? f === target : f.length === target.length + 6 && f.startsWith(before) && f.endsWith(after) && /^[0-9a-f]{12}$/.test(f.slice(before.length, -after.length || undefined)));
  const packed = packedFolder(root, isBuildOutput(root), (f) => !own(f), named);
  const { files } = packed;
  // Before anything is added to the files: what was left out, and what a page asks for that isn't among them.
  const notes = packNotes(packed);
  // What it noticed up to there goes with the error (`notes`), for whoever prints the reason to print first.
  if (notes.error) throw Object.assign(new Error(notes.error), { notes: notes.lines });
  const page = files.find((f) => f.path === "/index.html");
  const text = (path: string) => {
    const f = files.find((f) => f.path === path);
    return f && new TextDecoder().decode(f.body);
  };
  let manifest: Record<string, unknown> | undefined;
  const html = text("/index.html");
  // A default manifest only for a folder with no file at a manifest's paths: one that is there is the app's. One that
  // doesn't parse fails the pack; one that parses to something else (an array, a string) is packed as it is, as before.
  const present = html === undefined ? [] : manifestPaths(html, "/").filter((path) => text(path) !== undefined);
  let found = findManifestAt(text, "/")?.path;
  for (const path of found ? [] : present) {
    try {
      JSON.parse(text(path)!);
    } catch (e) {
      throw new Error(`${path.slice(1)} isn't valid JSON: ${(e as Error).message}`);
    }
  }
  if (html !== undefined && !present.length) {
    manifest = packManifest(root, html, files.map((f) => f.path));
    found = "/manifest.webmanifest";
    files.push({ path: found, body: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) });
  }
  if (page && html !== undefined && found && manifestPath(html, "/") !== found) {
    // Byte for byte but for the link, whatever the page's encoding, and after its byte order mark.
    const [, bom, rest] = /^(\xef\xbb\xbf)?([^]*)$/.exec(Buffer.from(page.body).toString("latin1"))!;
    page.body = new Uint8Array(Buffer.from((bom ?? "") + linkManifest(rest!, found), "latin1"));
  }
  const bare = html === undefined ? undefined : bareImport(html, text);
  if (bare) {
    console.warn(
      `alto: ${bare.file} imports "${bare.name}" by name, which a browser can't load, so that script won't run. Bundle the app first (Vite does, with alto() from @alto-os/sdk/vite), or give the page an import map.`,
    );
  }
  const wbn = packFiles(files);
  const wrong = packedBundleError(readWbn(wbn));
  if (wrong) throw new Error(wrong);
  const hash = createHash("sha256").update(wbn).digest("hex");
  const written = resolve(out.replaceAll("[hash]", hash.slice(0, 12)));
  mkdirSync(dirname(written), { recursive: true });
  writeFileSync(written, wbn);
  return { out: written, hash, size: wbn.length, files: files.length, manifest, notes: notes.lines };
}

const ICON = /^\/(?:icons?\/)?(?:icon|logo|favicon|apple-touch-icon|android-chrome)[\w.-]*\.(png|svg|webp)$/i;

/** The manifest for a folder that has none: defaultManifest's, with package.json's description and the icons among `paths`. */
function packManifest(root: string, html: string, paths: string[]): Record<string, unknown> {
  // The project's package.json: the folder's own, else the one where the pack runs (`alto-sdk pack site` in a build script).
  const project = existsSync(join(root, "package.json")) ? root : process.cwd();
  let description: unknown;
  try {
    description = JSON.parse(readFileSync(join(project, "package.json"), "utf8")).description;
  } catch {
    // No package.json, or not JSON: no description.
  }
  const { name, start_url } = defaultManifest(project, html, basename(root));
  const icons = paths.filter((p) => ICON.test(p)).map((src) => {
    const ext = ICON.exec(src)![1].toLowerCase();
    const size = /(\d{2,4})x\1|[-_.](\d{2,4})\./.exec(src);
    const px = size?.[1] ?? size?.[2];
    return { src, type: ext === "svg" ? "image/svg+xml" : `image/${ext}`, sizes: ext === "svg" ? "any" : px ? `${px}x${px}` : undefined };
  });
  return {
    name,
    short_name: name,
    ...(typeof description === "string" && description.trim() ? { description: description.trim() } : {}),
    start_url,
    display: "standalone",
    ...(icons.length ? { icons } : {}),
  };
}
