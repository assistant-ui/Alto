// The files of a folder that a pack takes: `alto pack`, @alto-os/sdk's pack() and
// `alto-sdk pack`, and `mint deploy` all read it with this (packedFolder), so one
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
 * `.vite/appos-startup.json`, which packFiles reads. A symlink is neither file nor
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
  /** The pattern minding the case, as git reads it on Linux, and not minding it, as on a Mac and on Windows (core.ignorecase). */
  re: RegExp;
  anyCase: RegExp;
  negate: boolean;
  dirOnly: boolean;
}

/** The named classes a bracket may hold ([[:digit:]]), as git has them, each as the inside of a regex class. */
const NAMED_CLASS: Record<string, string> = {
  alnum: "a-zA-Z0-9",
  alpha: "a-zA-Z",
  blank: " \\t",
  cntrl: "\\x00-\\x1f\\x7f",
  digit: "0-9",
  graph: "\\x21-\\x7e",
  lower: "a-z",
  print: "\\x20-\\x7e",
  punct: "!-\\/:-@\\[-`{-~",
  space: " \\t\\n\\v\\f\\r",
  upper: "A-Z",
  xdigit: "0-9A-Fa-f",
};

/**
 * The bracket that opens at `glob[at]`, read as git reads one: `!` or `^` first negates; a `]` right after that is a
 * member, not the end; `\` takes the next character as it is; `a-z` is a range; `[:name:]` is a named class. A bracket never matches "/". Its regex source and where it ends; undefined when
 * it never closes or names a class git doesn't know, which makes the whole pattern match nothing.
 */
function bracketSource(glob: string, at: number): { re: string; end: number } | undefined {
  const member = (c: string) => c.replace(/[\\\]\[^-]/g, "\\$&");
  let i = at + 1;
  const negate = glob[i] === "!" || glob[i] === "^";
  if (negate) i++;
  let inside = "";
  for (let first = true; ; first = false) {
    let c = glob[i];
    if (c === undefined) return undefined;
    if (c === "]" && !first) break;
    if (c === "[" && glob[i + 1] === ":") {
      const close = glob.indexOf(":]", i + 2);
      // Without its ":]" it is a "[" like any other member.
      if (close >= 0) {
        const named = NAMED_CLASS[glob.slice(i + 2, close)];
        if (named === undefined) return undefined;
        inside += named;
        i = close + 2;
        continue;
      }
    }
    if (c === "\\" && (c = glob[++i]) === undefined) return undefined;
    if (glob[i + 1] === "-" && glob[i + 2] !== undefined && glob[i + 2] !== "]") {
      let to = glob[(i += 2)];
      if (to === "\\" && (to = glob[++i]) === undefined) return undefined;
      // A range that runs backwards holds its first character alone.
      inside += c <= to ? `${member(c)}-${member(to)}` : member(c);
    } else inside += member(c);
    i++;
  }
  return { re: negate ? `[^/${inside}]` : inside ? `(?!/)[${inside}]` : "(?!)", end: i };
}

/**
 * A gitignore glob (no leading "/", no trailing "/") as a regex source: `*` and `?` stop at "/", `**` crosses it, a
 * bracket is bracketSource's. Undefined for a pattern that matches nothing in git (a bracket that isn't one).
 */
function globSource(glob: string): string | undefined {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "\\" && i + 1 < glob.length) re += glob[++i].replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    else if (c === "*" && glob[i + 1] === "*") {
      // Any run of stars longer than one is `**`.
      let after = i + 2;
      while (glob[after] === "*") after++;
      const slashBefore = i === 0 || glob[i - 1] === "/";
      if (slashBefore && glob[after] === "/") (re += "(?:.*/)?"), (i = after);
      else if (slashBefore && after === glob.length) (re += ".*"), (i = after - 1);
      else (re += "[^/]*"), (i = after - 1);
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const bracket = bracketSource(glob, i);
      if (!bracket) return undefined;
      re += bracket.re;
      i = bracket.end;
    } else re += c.replace(/[.+^${}()|\/\]]/g, "\\$&");
  }
  return re;
}

/** The rules of the .gitignore in `dir`, if it has one. As in git, a byte order mark at the file's start is skipped. */
function ignoreRules(dir: string): IgnoreRule[] {
  const file = join(dir, ".gitignore");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").replace(/^\ufeff/, "").split(/\r?\n/).flatMap((line) => {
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
    const source = globSource(p);
    if (source === undefined) return [];
    const whole = `^${anchored ? "" : "(?:.*/)?"}${source}$`;
    return [{ base: dir, re: new RegExp(whole), anyCase: new RegExp(whole, "i"), negate, dirOnly }];
  });
}

/**
 * Whether the last of `rules` that matches `path` ignores it, read either way: minding the case or not. A pack can't
 * know on which kind of computer the folder's git runs, so what either reading ignores stays out.
 */
function ignored(rules: IgnoreRule[], path: string, isDir: boolean): boolean {
  let out = false;
  let outAnyCase = false;
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue;
    const at = relative(r.base, path).split(sep).join("/");
    if (r.re.test(at)) out = !r.negate;
    if (r.anyCase.test(at)) outAnyCase = !r.negate;
  }
  return out || outAnyCase;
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
