// The files of a folder that a pack takes: `appos pack` (packages/appos-cli/dev/commands.mjs) and @assistant-ui/appos's pack() and
// appos-pack (pack.ts) all walk with this, so one folder packs into one bundle whichever command packed it.
// Node only. Imports carry .ts so Node can run this file with type stripping.
import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * The bundle path of `file` under `root`, as packFiles takes it: a URL path, so a literal "%", "?" or "#" in a name is
 * escaped here (packFiles encodes the rest, such as a space, once). "a%20b.jpg" and "a b.jpg" stay two files.
 */
export function packPath(root: string, file: string): string {
  return "/" + relative(root, file).split(sep).map((s) => s.replace(/[%?#]/g, encodeURIComponent)).join("/");
}

/**
 * Whether `root`, packed for a folder someone named (`named`), is a build's output, as packWalk's `built` takes it: a
 * folder found inside the named one (its dist/ or the like), or one with no package.json at its top (`appos sign
 * app/dist`). A package.json there makes it a project folder.
 */
export function isBuildOutput(root: string, named: string = root): boolean {
  return root !== named || !existsSync(join(root, "package.json"));
}

/**
 * The files under `dir`. Dot names stay out (.git, .DS_Store, .env and the like), but the build's
 * `.vite/appos-startup.json`, which packFiles reads (workers/dashboard/src/lib/pack.ts). A symlink is neither file nor
 * folder here (readdir describes the link, not its target), so none leads out of `dir` (a pnpm install is all links).
 * A node_modules is an install and stays out, except below the top of a build's output (`built`), where it is a
 * library the app serves as files (the Code app's workbench). In a project folder packed as it is, any node_modules
 * is an install, a subproject's too. Files that hold keys or secrets by their name (SECRET_FILE: id_rsa, *.pem, *.key,
 * secrets.json, credentials.json, wrangler.toml, .env and the like) stay out everywhere: a project folder packed as it is would publish them.
 */
const SECRET_FILE =
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|.+\.(?:pem|key|p12|pfx|jks|keystore|ppk)|(?:secrets?|credentials?|service-account|client_secret)\.json|wrangler\.(?:toml|json|jsonc)|\.dev\.vars|\.env|\.env\..+|\.npmrc|\.netrc)$/i;

export function packWalk(dir: string, built: boolean, top = true): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (top && e.name === ".vite" && e.isDirectory()) {
      const vite = join(dir, e.name);
      return readdirSync(vite, { withFileTypes: true }).filter((f) => f.name === "appos-startup.json" && f.isFile()).map((f) => join(vite, f.name));
    }
    // Secret files first, dot names among them (.env, .npmrc): then every other dot name (.aws/ and its credentials too).
    if ((e.isFile() && SECRET_FILE.test(e.name)) || e.name.startsWith(".") || (e.name === "node_modules" && (top || !built))) return [];
    const path = join(dir, e.name);
    return e.isDirectory() ? packWalk(path, built, false) : e.isFile() ? [path] : [];
  });
}
