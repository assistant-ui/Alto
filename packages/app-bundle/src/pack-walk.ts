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
 * or secrets by their name (SECRET_FILE) stay out everywhere, whatever a .gitignore says: a project folder packed as it
 * is would publish them. Their names say what they are: a private key (id_rsa, *.pem, *.key, *.p8), a key store, a
 * password store or list (*.kdbx, htpasswd), an environment file (.env, env.local, *.env), a file named for secrets or
 * credentials, a service account's key, a cloud's or cluster's settings (wrangler.toml, kubeconfig, *.tfstate, *.tfvars).
 * A file whose name may say a secret and that an app may as well ship on purpose (MAYBE_SECRET: design tokens, a public
 * key, a database) goes in, and the pack names it (packNotes).
 */
const SECRET_FILE =
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|.+\.(?:pem|key|p8|p12|pfx|jks|keystore|ppk|kdbx|env|tfvars)|.+\.tfvars\.json|.+\.tfstate(?:\.backup)?|secrets?\.(?:json|ya?ml|toml|ini|txt|xml|properties|conf|cfg)|credentials?(?:\.(?:json|ya?ml|toml|ini|txt|csv|xml))?|service[-_]?account(?:[-_]?key)?\.json|.+-firebase-adminsdk-.+\.json|client_secret.*\.json|wrangler\.(?:toml|json|jsonc)|kubeconfig|\.?htpasswd|\.dev\.vars|\.env|\.env\..+|env\.(?:local|development|production|staging|test)(?:\.local)?|\.npmrc|\.netrc)$/i;

/** Names that may say a secret, in files an app may ship on purpose: they are packed, and named. */
const MAYBE_SECRET = /^(?:token\.json|auth\.json|.+\.(?:asc|gpg|sqlite3?|sql))$/i;

/** What a project folder keeps for its package manager, not for the app. */
const PROJECT_FILE = /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.(?:yaml|json)|yarn\.lock|bun\.lockb?)$/;

interface IgnoreRule {
  /** The folder of the .gitignore that holds it: its patterns match paths relative to it. */
  base: string;
  /** The pattern, as bytes (a character per byte): git matches bytes, so "?" is one byte of a name, not one letter. */
  glob: string;
  /** It has a "/" before its end, so it matches the path from the .gitignore's folder; without one, a name at any depth. */
  anchored: boolean;
  negate: boolean;
  dirOnly: boolean;
}

/** A text as its UTF-8 bytes, a character per byte. */
const bytes = (text: string) => Buffer.from(text, "utf8").toString("latin1");
const isUpper = (c: string) => c >= "A" && c <= "Z";
const isLower = (c: string) => c >= "a" && c <= "z";
const isDigit = (c: string) => c >= "0" && c <= "9";

/** The named classes a bracket may hold ([[:digit:]]), as git has them. */
const NAMED_CLASS: Record<string, (c: string, anyCase: boolean) => boolean> = {
  alnum: (c) => isUpper(c) || isLower(c) || isDigit(c),
  alpha: (c) => isUpper(c) || isLower(c),
  blank: (c) => c === " " || c === "\t",
  cntrl: (c) => c < " " || c === "\x7f",
  digit: isDigit,
  graph: (c) => c > " " && c < "\x7f",
  lower: isLower,
  print: (c) => c >= " " && c < "\x7f",
  punct: (c) => c > " " && c < "\x7f" && !isUpper(c) && !isLower(c) && !isDigit(c),
  space: (c) => c === " " || (c >= "\t" && c <= "\r"),
  upper: (c, anyCase) => isUpper(c) || (anyCase && isLower(c)),
  xdigit: (c) => isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F"),
};

/**
 * The bracket that opens at `glob[at]`, read as git reads one, against the byte `c`: where it ends, and whether `c` is
 * in it. `!` or `^` first negates; a `]` right after that is a member, not the end; `\` takes the next byte as it is;
 * `a-z` is a range; `[:name:]` is a named class, when a `:` stands right before the next `]`. Undefined when it isn't
 * one: it never closes, or names a class git doesn't know. Git then lets the whole pattern match nothing.
 */
function bracket(glob: string, at: number, c: string, anyCase: boolean): { end: number; has: boolean } | undefined {
  let i = at + 1;
  const negate = glob[i] === "!" || glob[i] === "^";
  if (negate) i++;
  let has = false;
  // Its start, for a range: none after a named class or a range.
  let from: string | undefined;
  for (let first = true; ; first = false) {
    let m = glob[i];
    if (m === undefined) return undefined;
    if (m === "]" && !first) break;
    if (m === "\\") {
      if ((m = glob[++i]) === undefined) return undefined;
      if (c === m) has = true;
      from = m;
    } else if (m === "-" && from !== undefined && glob[i + 1] !== undefined && glob[i + 1] !== "]") {
      let to = glob[++i];
      if (to === "\\" && (to = glob[++i]) === undefined) return undefined;
      if (c >= from && c <= to) has = true;
      else if (anyCase && isLower(c) && c.toUpperCase() >= from && c.toUpperCase() <= to) has = true;
      from = undefined;
    } else if (m === "[" && glob[i + 1] === ":") {
      const close = glob.indexOf("]", i + 2);
      if (close < 0) return undefined;
      if (close > i + 2 && glob[close - 1] === ":") {
        const named = NAMED_CLASS[glob.slice(i + 2, close - 1)];
        if (!named) return undefined;
        if (named(c, anyCase)) has = true;
        i = close;
        from = undefined;
      } else {
        // Without its ":]" it is a "[" like any other member.
        if (c === "[") has = true;
        from = "[";
      }
    } else {
      if (c === m) has = true;
      from = m;
    }
    i++;
  }
  return { end: i, has: has !== negate && c !== "/" };
}

/** Whether `glob` has a bracket that isn't one (bracket), whatever it is matched against. */
function unreadable(glob: string): boolean {
  for (let i = 0; i < glob.length; i++) {
    if (glob[i] === "\\") i++;
    else if (glob[i] === "[") {
      const read = bracket(glob, i, "a", false);
      if (!read) return true;
      i = read.end;
    }
  }
  return false;
}

/**
 * Whether the gitignore pattern `glob` matches `text` whole, byte by byte, as git matches a path: `?` is one byte and
 * `*` any run of them, neither a "/"; a run of stars with a "/" or an end on both sides also crosses "/" (and `**` before a "/"
 * may match nothing); a bracket is one byte (bracket); `\` takes the next byte as it is. `anyCase`: as git matches
 * where it doesn't mind the case, which is ASCII's alone.
 */
function globMatches(glob: string, text: string, anyCase: boolean, g = 0, t = 0): boolean {
  const low = (c: string) => (anyCase && isUpper(c) ? c.toLowerCase() : c);
  for (; g < glob.length; g++, t++) {
    let c = glob[g];
    if (c === "*") {
      const start = g;
      while (glob[g + 1] === "*") g++;
      const after = g + 1;
      const bounded = g > start && (start === 0 || glob[start - 1] === "/") && (after === glob.length || glob[after] === "/" || (glob[after] === "\\" && glob[after + 1] === "/"));
      if (bounded && glob[after] === "/" && globMatches(glob, text, anyCase, after + 1, t)) return true;
      if (after === glob.length) return bounded || !text.includes("/", t);
      for (; t < text.length; t++) {
        if (globMatches(glob, text, anyCase, after, t)) return true;
        if (!bounded && text[t] === "/") return false;
      }
      return false;
    }
    const at = text[t];
    if (at === undefined) return false;
    if (c === "?") {
      if (at === "/") return false;
    } else if (c === "[") {
      const read = bracket(glob, g, low(at), anyCase);
      if (!read?.has) return false;
      g = read.end;
    } else {
      // A byte after a backslash is taken as it is, its case too: where git doesn't mind the case, an escaped capital matches nothing.
      if (c === "\\") {
        if ((c = glob[++g]) === undefined || low(at) !== c) return false;
      } else if (low(at) !== low(c)) return false;
    }
  }
  return t === text.length;
}

/**
 * The rules of the .gitignore in `dir`, if it has one. As in git, a byte order mark at the file's start is skipped. A
 * line with a bracket that isn't one stops the pack: git lets such a rule ignore nothing, and whoever wrote it meant
 * some file to stay out.
 */
function ignoreRules(dir: string): IgnoreRule[] {
  const file = join(dir, ".gitignore");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").replace(/^\ufeff/, "").split(/\r?\n/).flatMap((line, n) => {
    // Spaces at a line's end don't count, unless a "\\" stands before them; a tab there is part of the pattern.
    let p = line.replace(/(?<!\\) +$/, "");
    if (!p || p.startsWith("#")) return [];
    const negate = p.startsWith("!");
    if (negate) p = p.slice(1);
    const dirOnly = p.endsWith("/");
    if (dirOnly) p = p.slice(0, -1);
    // A "/" before the end anchors the pattern to the .gitignore's folder; without one it matches a name at any depth.
    const anchored = p.includes("/");
    p = p.replace(/^\//, "");
    if (!p) return [];
    const glob = bytes(p);
    if (unreadable(glob)) throw new Error(`${file}, line ${n + 1}: "${line.trim()}" has a bracket that never closes, or a [:name:] that git doesn't know, so git ignores nothing by it. Correct the line or take it out: the pack doesn't guess what it should leave out.`);
    return [{ base: dir, glob, anchored, negate, dirOnly }];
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
    const at = bytes(relative(r.base, path).split(sep).join("/"));
    const name = r.anchored ? at : at.slice(at.lastIndexOf("/") + 1);
    if (globMatches(r.glob, name, false)) out = !r.negate;
    if (globMatches(r.glob, name, true)) outAnyCase = !r.negate;
  }
  return out || outAnyCase;
}

/** What a pack left out that somebody might miss, as paths in the folder: files left out for their names, and what a .gitignore ignores (a folder as one, with "/" after it). */
export interface LeftOut {
  named: string[];
  ignored: string[];
}

function packWalk(dir: string, built: boolean, left: LeftOut, root = dir, rules: IgnoreRule[] = []): string[] {
  const top = dir === root;
  const said = (path: string) => relative(root, path).split(sep).join("/");
  if (!built) rules = [...rules, ...ignoreRules(dir)];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (top && e.name === ".vite" && e.isDirectory()) {
      const vite = join(dir, e.name);
      return readdirSync(vite, { withFileTypes: true }).filter((f) => f.name === "appos-startup.json" && f.isFile()).map((f) => join(vite, f.name));
    }
    const path = join(dir, e.name);
    // Secret files first, dot names among them (.env, .npmrc): then every other dot name (.aws/ and its credentials too).
    if (e.isFile() && SECRET_FILE.test(e.name)) return left.named.push(said(path)), [];
    if (e.name.startsWith(".") || (e.name === "node_modules" && (top || !built))) return [];
    if (!built && e.isFile() && PROJECT_FILE.test(e.name)) return [];
    if (!built && ignored(rules, path, e.isDirectory())) return left.ignored.push(said(path) + (e.isDirectory() ? "/" : "")), [];
    return e.isDirectory() ? packWalk(path, built, left, root, rules) : e.isFile() ? [path] : [];
  });
}

/** The page at `file`, as a pack takes it: Alto reads one as UTF-8 (its title, its links), so one saved as UTF-16 comes as that, its byte order mark too. */
export function readPage(file: string): Uint8Array {
  const body = new Uint8Array(readFileSync(file));
  const utf16 = body[0] === 0xff && body[1] === 0xfe ? "utf-16le" : body[0] === 0xfe && body[1] === 0xff ? "utf-16be" : undefined;
  return utf16 ? new TextEncoder().encode(`\ufeff${new TextDecoder(utf16).decode(body)}`) : body;
}

/** A pack's files, each at its path in the bundle, and what it left out (LeftOut). */
export interface Packed {
  files: { path: string; body: Uint8Array }[];
  left: LeftOut;
}

/** The files a pack of `root` takes, read, each at its path in the bundle, index.html by readPage; `keep` leaves some out. With what it left out: every command that packs says it with packNotes. */
export function packedFolder(root: string, built: boolean, keep: (file: string) => boolean = () => true): Packed {
  const left: LeftOut = { named: [], ignored: [] };
  const files = packWalk(root, built, left)
    .filter(keep)
    .map((file) => {
      const path = packPath(root, file);
      return { path, body: path === "/index.html" ? readPage(file) : new Uint8Array(readFileSync(file)) };
    });
  return { files, left };
}

/** What a page's tags name of the bundle's own files: src, href and the like, as paths in the bundle. */
function asked(html: string, at: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/\s(?:src|href|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const ref = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) continue;
    try {
      found.push(decodeURIComponent(new URL(ref, `http://x${at}`).pathname).slice(1));
    } catch {}
  }
  return found;
}

/**
 * What a pack says of what it left out, the same from every command: `lines` to print, and `error` when a page of the
 * bundle asks for a file that was left out, since the app would break. Files left out for their names are named one by
 * one; a .gitignore's are counted; node_modules and dot names aren't said. A file packed though its name may say a
 * secret is named too.
 */
export function packNotes({ files, left }: Packed): { lines: string[]; error?: string } {
  const lines: string[] = [];
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (left.named.length) lines.push(`Left out for ${left.named.length === 1 ? "its name, which says" : "their names, which say"} keys or secrets: ${left.named.join(", ")}.`);
  const folders = left.ignored.filter((f) => f.endsWith("/")).length;
  if (left.ignored.length) lines.push(`Left out by .gitignore: ${[left.ignored.length - folders && count(left.ignored.length - folders, "file"), folders && count(folders, "folder")].filter(Boolean).join(" and ")}.`);
  const maybe = files.map((f) => f.path.slice(1)).filter((f) => MAYBE_SECRET.test(f.split("/").pop()!));
  if (maybe.length) lines.push(`Packed, though ${maybe.length === 1 ? "its name" : "their names"} may say a secret: ${maybe.join(", ")}. Whoever opens the app can read what its bundle holds.`);
  for (const page of files.filter((f) => /\.html?$/i.test(f.path))) {
    for (const ref of asked(new TextDecoder().decode(page.body), page.path)) {
      const named = left.named.includes(ref);
      if (!named && !left.ignored.some((out) => (out.endsWith("/") ? ref.startsWith(out) : ref === out))) continue;
      return { lines, error: `${page.path.slice(1)} asks for ${ref}, which the pack left out ${named ? "for its name, which says keys or secrets" : "as a .gitignore ignores it"}: the app would break. ${named ? "Give the file another name, if it holds no secret." : "Take it out of the .gitignore, if the app needs it."}` };
    }
  }
  return { lines };
}
