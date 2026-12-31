// Emits the dashboard's service worker (workers/dashboard/src/sw.js) into production builds,
// with the build's precache list and a version derived from it. Dev builds
// get no sw.js, and the shell only registers it in production.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { minifySync, type Plugin } from "vite";
import { HASHED_FILE } from "../../workers/dashboard/built-files.ts";

type OutputBundle = Record<string, { type: string; source?: string | Uint8Array }>;

const SW_SOURCE = join(import.meta.dirname, "../../workers/dashboard/src/sw.js");

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => !name.startsWith("."))
    .flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
}

/** The service worker's source for a build: its precache list and version. */
function serviceWorker(bundle: OutputBundle, publicDir: string): string {
  // workers/dashboard/public/apps/ holds the published apps' DID documents and icons and the
  // catalog, static/ Home's video, explore/ the pictures of Alto for Mac's page, and icons/preview.png the picture other sites show for a link, icons/app-* the large icons of the apps that open by themselves: served, never precached,
  // and no reason for a shell update.
  const publicFiles = walk(publicDir)
    .map((f) => relative(publicDir, f).split(sep).join("/"))
    .filter((f) => !f.startsWith("apps/") && !f.startsWith("static/") && !f.startsWith("explore/") && f !== "icons/preview.png" && !/^icons\/app-.*-(?:180|512)\.png$/.test(f));
  const built = Object.keys(bundle).filter((f) => f !== "index.html" && !f.startsWith("first-home.html") && !f.endsWith(".map"));
  // Install what index.html links first. Other chunks, icons, fonts and canvas textures wait for the page to go quiet.
  const index = bundle["index.html"]?.source;
  if (!index) throw new Error("Missing dashboard index.html");
  const html = typeof index === "string" ? index : new TextDecoder().decode(index);
  const precache = ["/"];
  const lazy: string[] = [];
  for (const f of [...publicFiles, ...built].sort()) {
    // The page of an app by itself is asked for by its folder, as index.html is.
    const path = "/" + f.replace(/^(app\/[^/]+\/)index\.html$/, "$1");
    (html.includes(path) ? precache : lazy).push(path);
  }
  // The worker without its comments, as the build's printer writes it again, nothing renamed or folded: every visitor's
  // browser fetches it at each visit, and a comment is no reason for a new version.
  const printed = minifySync("sw.js", readFileSync(SW_SOURCE, "utf8"), { compress: false, mangle: false, codegen: { removeWhitespace: false } });
  if (printed.errors.length) throw new Error(`pwa: ${SW_SOURCE} doesn't parse: ${printed.errors[0]!.message}`);
  const source = printed.code;
  // Changes whenever anything precached does: the hashed names, index.html
  // (its asset links, and the commit it names), the public files' contents and the worker itself.
  const hash = createHash("sha256").update(source).update(HASHED_FILE.source).update(JSON.stringify([precache, lazy])).update(index);
  for (const f of publicFiles) hash.update(readFileSync(join(publicDir, f)));
  const version = hash.digest("hex").slice(0, 12);
  return source
    .replace("self.__ALTO_VERSION__", () => JSON.stringify(version))
    .replace("self.__ALTO_PRECACHE__", () => JSON.stringify(precache))
    .replace("self.__ALTO_LAZY__", () => JSON.stringify(lazy))
    .replace("self.__ALTO_HASHED__", () => HASHED_FILE.toString());
}

export function altoPwa(): Plugin {
  let publicDir = "";
  return {
    name: "alto-pwa",
    apply: "build",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle: {
      // After Vite's own plugins have added index.html to the bundle.
      order: "post",
      handler(_options, bundle) {
        this.emitFile({ type: "asset", fileName: "sw.js", source: serviceWorker(bundle, publicDir) });
      },
    },
  };
}
