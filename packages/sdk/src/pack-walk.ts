// The files of a folder that a pack takes: `alto pack` (packages/cli/dev/commands.mjs), @alto-os/sdk's pack() and
// `alto-sdk pack` (pack.ts), and `mint deploy` (apps/mint/cli/mint.ts) all read it with this (packedFolder), so one
// folder packs into one bundle whichever command packed it.
// Node only. Imports carry .ts so Node can run this file with type stripping.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * The bundle path of `file` under `root`, as packFiles takes it: a URL path, so a literal "%", "?" or "#" in a name is
 * escaped here (packFiles encodes the rest, such as a space, once). "a%20b.jpg" and "a b.jpg" stay two files.
 */
function packPath(root: string, file: string): string {
  return "/" + relative(root, file).split(sep).map((s) => s.replace(/[%?#]/g, encodeURIComponent)).join("/");
}

/**
 * Whether `root`, packed for a folder someone named (`named`), is a build's output, as packWalk's `built` takes it: a
 * folder found inside the named one (its dist/ or the like), or one with no package.json at its top (`alto sign
 * app/dist`). A package.json there makes it a project folder.
 */
export function isBuildOutput(root: string, named: string = root): boolean {
  return root !== named || !existsSync(join(root, "package.json"));
}

/**
 * The files under `dir`. Dot names stay out (.git, .DS_Store, .env and the like), but the build's
 * `.vite/appos-startup.json`, which packFiles reads (packages/app-bundle/src/pack.ts). A symlink is neither file nor
 * folder here (readdir describes the link, not its target), so none leads out of `dir` (a pnpm install is all links).
 * A node_modules is an install and stays out, except below the top of a build's output (`built`), where it is a
 * library the app serves as files (the Code app's workbench). In a project folder packed as it is (`alto-sdk pack .`),
 * any node_modules is an install, a subproject's too, and what only the project needs stays out as well: package.json,
 * lockfiles, and what its .gitignore files ignore (each applies to its folder, as git reads them). Files that hold keys
 * or secrets by their name (SECRET_FILE: id_rsa, *.pem, *.key, secrets.json, credentials.json, wrangler.toml, .env and
 * the like) stay out everywhere: a project folder packed as it is would publish them.
 */
const SECRET_FILE =
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|.+\.(?:pem|key|p12|pfx|jks|keystore|ppk)|(?:secrets?|credentials?|service-account|client_secret)\.json|wrangler\.(?:toml|json|jsonc)|\.dev\.vars|\.env|\.env\..+|\.npmrc|\.netrc)$/i;

/** What a project folder keeps for its package manager, not for the app. */
const PROJECT_FILE = /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.(?:yaml|json)|yarn\.lock|bun\.lockb?)$/;

interface IgnoreRule {
  /** The folder of the .gitignore that holds it: its patterns match paths relative to it. */
  base: string;
  re: RegExp;
  negate: boolean;
  dirOnly: boolean;
}

/** A gitignore glob (no leading "/", no trailing "/") as a regex source: `*` and `?` stop at "/", `**` crosses it. */
function globSource(glob: string): string {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "\\" && i + 1 < glob.length) re += glob[++i].replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    else if (c === "*" && glob[i + 1] === "*") {
      const slashAfter = glob[i + 2] === "/";
      const slashBefore = i === 0 || glob[i - 1] === "/";
      if (slashBefore && slashAfter) (re += "(?:.*/)?"), (i += 2);
      else if (slashBefore && i + 2 === glob.length) (re += ".*"), (i += 1);
      else (re += "[^/]*"), (i += 1);
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end < 0) re += "\\[";
      else (re += "[" + glob.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\") + "]"), (i = end);
    } else re += c.replace(/[.+^${}()|\/]/g, "\\$&");
  }
  return re;
}

/** The rules of the .gitignore in `dir`, if it has one. */
function ignoreRules(dir: string): IgnoreRule[] {
  const file = join(dir, ".gitignore");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\r?\n/).flatMap((line) => {
    let p = line.replace(/(?<!\\)\s+$/, "");
    if (!p || p.startsWith("#")) return [];
    const negate = p.startsWith("!");
    if (negate) p = p.slice(1);
    const dirOnly = p.endsWith("/");
    if (dirOnly) p = p.slice(0, -1);
    // A "/" before the end anchors the pattern to the .gitignore's folder; without one it matches a name at any depth.
    const anchored = p.includes("/");
    p = p.replace(/^\//, "");
    if (!p) return [];
    return [{ base: dir, re: new RegExp(`^${anchored ? "" : "(?:.*/)?"}${globSource(p)}$`), negate, dirOnly }];
  });
}

/** Whether the last of `rules` that matches `path` ignores it. */
function ignored(rules: IgnoreRule[], path: string, isDir: boolean): boolean {
  let out = false;
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue;
    if (r.re.test(relative(r.base, path).split(sep).join("/"))) out = !r.negate;
  }
  return out;
}

function packWalk(dir: string, built: boolean, top = true, rules: IgnoreRule[] = []): string[] {
  if (!built) rules = [...rules, ...ignoreRules(dir)];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (top && e.name === ".vite" && e.isDirectory()) {
      const vite = join(dir, e.name);
      return readdirSync(vite, { withFileTypes: true }).filter((f) => f.name === "appos-startup.json" && f.isFile()).map((f) => join(vite, f.name));
    }
    // Secret files first, dot names among them (.env, .npmrc): then every other dot name (.aws/ and its credentials too).
    if ((e.isFile() && SECRET_FILE.test(e.name)) || e.name.startsWith(".") || (e.name === "node_modules" && (top || !built))) return [];
    const path = join(dir, e.name);
    if (!built && ((e.isFile() && PROJECT_FILE.test(e.name)) || ignored(rules, path, e.isDirectory()))) return [];
    return e.isDirectory() ? packWalk(path, built, false, rules) : e.isFile() ? [path] : [];
  });
}

/** The page at `file`, as a pack takes it: Alto reads one as UTF-8 (its title, its links), so one saved as UTF-16 comes as that, its byte order mark too. */
export function readPage(file: string): Uint8Array {
  const body = new Uint8Array(readFileSync(file));
  const utf16 = body[0] === 0xff && body[1] === 0xfe ? "utf-16le" : body[0] === 0xfe && body[1] === 0xff ? "utf-16be" : undefined;
  return utf16 ? new TextEncoder().encode(`\ufeff${new TextDecoder(utf16).decode(body)}`) : body;
}

/** The files a pack of `root` takes, read, each at its path in the bundle, index.html by readPage; `keep` leaves some out. */
export function packedFolder(root: string, built: boolean, keep: (file: string) => boolean = () => true): { path: string; body: Uint8Array }[] {
  return packWalk(root, built)
    .filter(keep)
    .map((file) => {
      const path = packPath(root, file);
      return { path, body: path === "/index.html" ? readPage(file) : new Uint8Array(readFileSync(file)) };
    });
}
