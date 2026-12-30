// The files of a folder that a pack takes: `alto pack`, @alto-os/sdk's pack() and
// `alto-sdk pack`, and `mint deploy` all read it with this (packedFolder), so one
// folder packs into one bundle whichever command packed it.
// Node only. Imports carry .ts so Node can run this file with type stripping.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pageLoads } from "./page-tags.ts";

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
 * any node_modules is an install, a subproject's too, and what only the project needs stays out as well: package.json
 * and lockfiles. What git ignores stays out of every folder (packedFolder says which rules count).
 *
 * Files and folders that hold keys or secrets by their name (secretName) stay out everywhere, whatever a .gitignore
 * says: a folder packed as it is would publish them. Their names say what they are: a private key (id_rsa, *.pem,
 * *.key, *.p8), a key store, a password store or list (*.kdbx, htpasswd), an environment file (.env, env.local, *.env),
 * a file or folder named for secrets or credentials, a cloud account's or a service account's keys, a cloud's or
 * cluster's settings (wrangler.toml, kubeconfig, *.tfstate, *.tfvars), and a copy of any of them (.bak, .old, .orig).
 * A file whose name may say a secret and that an app may as well ship on purpose (MAYBE_SECRET: design tokens, a public
 * key, a database) goes in, and the pack names it (packNotes).
 */
const SECRET_FILE =
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|.+\.(?:pem|key|p8|p12|pfx|jks|keystore|ppk|kdbx|env|tfvars)|.+\.tfvars\.json|.+\.tfstate(?:\.backup)?|secrets?\.(?:json|ya?ml|toml|ini|txt|xml|properties|conf|cfg)|.+\.secrets?\.json|credentials?(?:\.(?:json|ya?ml|toml|ini|txt|csv|xml))?|.*credentials\.csv|accesskeys\.csv|rootkey\.csv|service[-_]?account(?:[-_]?key)?\.json|.+-firebase-adminsdk-.+\.json|client_secret.*\.json|wrangler\.(?:toml|json|jsonc)|kubeconfig|\.?htpasswd|\.dev\.vars|\.env|\.env\..+|env\.(?:local|development|production|staging|test)(?:\.local)?|\.npmrc|\.netrc)$/i;
/** What a build tool sets on the options it packs its own output with (the SDK's Vite plugin and Next.js adapter): nobody named that folder by hand. */
export const BY_BUILD = Symbol.for("alto.pack.by-build");

const SECRET_FOLDER = /^(?:secrets?|credentials?)$/i;

/** Whether a file's or a folder's name says keys or secrets; a copy's name (.bak, .old, .orig) says what its original's does. */
const secretName = (name: string, folder: boolean) => (folder ? SECRET_FOLDER.test(name) : SECRET_FILE.test(name.replace(/(?:\.(?:bak|old|orig))+$/i, "")));

/** Names that may say a secret, in files an app may ship on purpose: they are packed, and named. */
const MAYBE_SECRET = /^(?:token\.json|auth\.json|wp-config\.php|sentry\.properties|keystore\.properties|local\.settings\.json|.+\.(?:asc|gpg|sqlite3?|db|sql|sql\.gz|ovpn))$/i;

/**
 * What a file holds that is a private key whatever its name: a PEM or PGP block with its key in it, after the header
 * lines a key with a passphrase has (not the two words alone, which a library's code may have), or JSON's
 * "private_key" with a value. Looked for in files up to MAX_READ.
 */
const HOLDS_KEY = /-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----(?:\\[rn]|\s){0,8}(?:[A-Za-z][A-Za-z0-9-]{0,40}: [^\r\n\\]{0,200}(?:\\[rn]|\s){1,8}){0,10}(?:\\[rn]|[A-Za-z0-9+\/=\s]){64,}|"private_key"\s{0,8}:\s{0,8}"[^"]{32,}"/;
const MAX_READ = 64 * 1024;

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
 * where it doesn't mind the case, which is ASCII's alone. `failed`: its own memory, across the tries a star makes.
 */
function globMatches(glob: string, text: string, anyCase: boolean, g = 0, t = 0, failed = new Set<number>()): boolean {
  const low = (c: string) => (anyCase && isUpper(c) ? c.toLowerCase() : c);
  // After a star the rest is tried at each place of the name. A place of the pattern with a place of the name that
  // didn't match once never will: remembered, so a line of many stars costs their number times the name's length, no more.
  const rest = (after: number, at: number) => {
    const key = after * (text.length + 1) + at;
    if (failed.has(key)) return false;
    return globMatches(glob, text, anyCase, after, at, failed) || (failed.add(key), false);
  };
  for (; g < glob.length; g++, t++) {
    let c = glob[g];
    if (c === "*") {
      const start = g;
      while (glob[g + 1] === "*") g++;
      const after = g + 1;
      const bounded = g > start && (start === 0 || glob[start - 1] === "/") && (after === glob.length || glob[after] === "/" || (glob[after] === "\\" && glob[after + 1] === "/"));
      if (bounded && glob[after] === "/" && rest(after + 1, t)) return true;
      if (after === glob.length) return bounded || !text.includes("/", t);
      for (; t < text.length; t++) {
        if (rest(after, t)) return true;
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
 * The rules of the .gitignore in `dir`, if it has one, or of another ignore `file` whose patterns are relative to `dir`. As in git, a byte order mark at the file's start is skipped. A
 * line with a bracket that isn't one is no rule, as in git, and is kept in `left.unreadable`, which stops the pack
 * (packNotes): whoever wrote it meant some file to stay out.
 */
function ignoreRules(dir: string, left: LeftOut, file = join(dir, ".gitignore")): IgnoreRule[] {
  if (!existsSync(file) || !statSync(file).isFile()) return [];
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
    if (unreadable(glob)) return (left.unreadable ??= `${file}, line ${n + 1}: "${line.trim()}" has a bracket that never closes, or a [:name:] that git doesn't know, so git ignores nothing by it. Correct the line or take it out: the pack doesn't guess what it should leave out.`), [];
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

/**
 * What a pack left out that somebody might miss, as paths in the folder (a folder as one, with "/" after it): what was
 * left out for its name, what a file holds, and what git ignores.
 */
export interface LeftOut {
  named: string[];
  holds: string[];
  ignored: string[];
  /** The first ignore line that can't be read, in words: git ignores nothing by it, and the pack stops (packNotes). */
  unreadable?: string;
  /**
   * The packed folder is itself ignored by a rule above it, so it is a build's output, in which the rules above it
   * don't count: how many of its files and folders those rules would have left out. Counted only for a folder
   * somebody named by hand, and said only when it isn't none: a build tool packs its own output every time.
   */
  output?: number;
  /** The packed folder's own .gitignore is nothing but `*`, and didn't count (packWalk). */
  star?: true;
}

function packWalk(dir: string, built: boolean, left: LeftOut, rules: IgnoreRule[], above: IgnoreRule[] = [], root = dir): string[] {
  const top = dir === root;
  const said = (path: string) => relative(root, path).split(sep).join("/");
  let own = ignoreRules(dir, left);
  // A build may write a .gitignore of nothing but `*` into its output (some with `!.gitignore`), to keep it out of
  // git: for a pack that would leave the whole folder out, so at the packed folder's top such a file doesn't count,
  // and is said. A `*` with a list of what may ship (`!index.html`) is the folder's own choice, and holds as git has it.
  if (top && own.some((r) => r.glob === "*" && !r.negate) && own.every((r) => (r.negate ? r.glob === ".gitignore" : r.glob === "*"))) (own = []), (left.star = true);
  rules = [...rules, ...own];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (top && e.name === ".vite" && e.isDirectory()) {
      const vite = join(dir, e.name);
      return readdirSync(vite, { withFileTypes: true }).filter((f) => f.name === "appos-startup.json" && f.isFile()).map((f) => join(vite, f.name));
    }
    const path = join(dir, e.name);
    const folder = e.isDirectory();
    // Secret names first, dot names among them (.env, .npmrc): then every other dot name (.aws/ and its credentials too).
    if ((folder || e.isFile()) && secretName(e.name, folder)) return left.named.push(said(path) + (folder ? "/" : "")), [];
    if (e.name.startsWith(".") || (e.name === "node_modules" && (top || !built))) return [];
    if (!built && e.isFile() && PROJECT_FILE.test(e.name)) return [];
    if (ignored(rules, path, folder)) return left.ignored.push(said(path) + (folder ? "/" : "")), [];
    // In a build's output: what the rules above it would have left out goes in, and is counted.
    if (above.length && ignored(above, path, folder)) left.output = (left.output ?? 0) + 1;
    return folder ? packWalk(path, built, left, rules, above, root) : e.isFile() ? [path] : [];
  });
}

/** The person's own ignore file, as git finds it: core.excludesFile of their git config, else git's default place. */
function ownIgnoreFile(): string {
  const home = homedir();
  const config = process.env.XDG_CONFIG_HOME || join(home, ".config");
  for (const file of [join(home, ".gitconfig"), join(config, "git", "config")]) {
    const named = existsSync(file) ? /^\s*excludesfile\s*=\s*"?([^"\n]+?)"?\s*$/im.exec(readFileSync(file, "utf8"))?.[1] : undefined;
    if (named) return named.startsWith("~/") ? join(home, named.slice(2)) : resolve(home, named);
  }
  return join(config, "git", "ignore");
}

/**
 * The rules git has for `root` from above it: the person's own ignore file, the repository's .git/info/exclude (a
 * worktree's is its repository's) and the .gitignore of each folder from the repository's top down to the one that
 * holds `root`. None outside a repository. When one of them ignores `root` itself or a folder it is in (dist, build,
 * out), or everything directly in it (`dist/*`), `root` is a build's output that somebody named on
 * purpose: then none of them counts inside it (`output`).
 * Its own .gitignore files count either way (packWalk reads them).
 */
function rulesAbove(root: string, left: LeftOut): { rules: IgnoreRule[]; output?: "itself" | "inside" } {
  let top = root;
  while (!existsSync(join(top, ".git"))) {
    if (dirname(top) === top) return { rules: [] };
    top = dirname(top);
  }
  const above: LeftOut = { named: [], holds: [], ignored: [] };
  let git = join(top, ".git");
  if (statSync(git).isFile()) {
    // A worktree's .git names its own folder, which names the repository's.
    const own = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(git, "utf8"))?.[1];
    git = own ? resolve(top, own) : git;
    const common = join(git, "commondir");
    if (existsSync(common)) git = resolve(git, readFileSync(common, "utf8").trim());
  }
  let rules = [...ignoreRules(top, above, ownIgnoreFile()), ...ignoreRules(top, above, join(git, "info", "exclude"))];
  const down = relative(top, root).split(sep).filter(Boolean);
  for (let dir = top, i = 0; i < down.length; i++) {
    rules = [...rules, ...ignoreRules(dir, above)];
    dir = join(dir, down[i]!);
    if (ignored(rules, dir, true)) return { rules, output: "itself" };
  }
  // `dist/*` or `dist/**` above, as many have it: the folder isn't ignored, and all that is in it is.
  // Never by its page alone: one ignored index.html is no sign of an output.
  const inside = readdirSync(root, { withFileTypes: true }).filter((e) => !e.name.startsWith("."));
  if (inside.length > 0 && inside.every((e) => ignored(rules, join(root, e.name), e.isDirectory()))) return { rules, output: "inside" };
  left.unreadable ??= above.unreadable;
  return { rules };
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

/**
 * The files a pack of `root` takes, read, each at its path in the bundle, index.html by readPage; `keep` leaves some
 * out. What git ignores stays out, in a project folder and in any other: by the folder's own .gitignore files, and by
 * the rules above it (rulesAbove). A file that holds a private key stays out whatever its name (HOLDS_KEY). With what
 * it left out: every command that packs says it with packNotes. `named`: somebody named this folder by hand; false
 * for a build tool that packs its own output.
 */
export function packedFolder(root: string, built: boolean, keep: (file: string) => boolean = () => true, named = true): Packed {
  const left: LeftOut = { named: [], holds: [], ignored: [] };
  root = resolve(root);
  const { rules, output } = rulesAbove(root, left);
  const files = packWalk(root, built, left, output ? [] : rules, output === "inside" || (output && named) ? rules : [])
    .filter(keep)
    .flatMap((file) => {
      const path = packPath(root, file);
      const body = path === "/index.html" ? readPage(file) : new Uint8Array(readFileSync(file));
      if (body.length <= MAX_READ && HOLDS_KEY.test(Buffer.from(body.buffer, body.byteOffset, body.length).toString("latin1"))) return left.holds.push(relative(root, file).split(sep).join("/")), [];
      return [{ path, body }];
    });
  return { files, left };
}

/**
 * What a pack says of what it left out, the same from every command: `lines` to print, and `error` when the pack
 * can't go on. What was left out for its name or for the key it holds is named one by one; what git ignores is
 * counted; node_modules and dot names aren't said. A file packed though its name may say a secret is named too. It stops for a .gitignore line it
 * can't read, and for a script or a stylesheet that a page's own tag loads and that was left out: that page breaks.
 * Anything else a tag loads and that was left out (a picture, an icon) is a line: the page works without it.
 */
export function packNotes({ files, left }: Packed): { lines: string[]; error?: string } {
  const lines: string[] = [];
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (left.star) lines.push("This folder's own .gitignore ignores everything (*), as a build writes it to keep its output out of git: it doesn't count for the pack.");
  if (left.output) lines.push(`${left.output === 1 ? "1 file or folder here is" : `${left.output} files or folders here are`} ignored by a .gitignore above this folder and packed all the same: the folder is itself ignored there, so it is taken for a build's output, in which those rules don't count.`);
  if (left.named.length) lines.push(`Left out for ${left.named.length === 1 ? "its name, which says" : "their names, which say"} keys or secrets: ${left.named.join(", ")}.`);
  if (left.holds.length) lines.push(`Left out for what ${left.holds.length === 1 ? "it holds" : "they hold"}, a private key: ${left.holds.join(", ")}.`);
  const folders = left.ignored.filter((f) => f.endsWith("/")).length;
  if (left.ignored.length) lines.push(`Left out as git ignores ${left.ignored.length === 1 ? "it" : "them"}: ${[left.ignored.length - folders && count(left.ignored.length - folders, "file"), folders && count(folders, "folder")].filter(Boolean).join(" and ")}.`);
  const maybe = files.map((f) => f.path.slice(1)).filter((f) => MAYBE_SECRET.test(f.split("/").pop()!));
  if (maybe.length) lines.push(`Packed, though ${maybe.length === 1 ? "its name" : "their names"} may say a secret: ${maybe.join(", ")}. Whoever opens the app can read what its bundle holds.`);
  if (left.unreadable) return { lines, error: left.unreadable };
  for (const page of files.filter((f) => /\.html?$/i.test(f.path))) {
    for (const { path, needed } of pageLoads(new TextDecoder().decode(page.body), page.path)) {
      const among = (out: string[]) => out.some((o) => (o.endsWith("/") ? path.startsWith(o) : path === o));
      const named = among(left.named);
      const holds = among(left.holds);
      if (!named && !holds && !among(left.ignored)) continue;
      const why = named ? "for its name, which says keys or secrets" : holds ? "as it holds a private key" : "as git ignores it";
      const then = named ? "Give it another name, if it holds no secret." : holds ? "Take the key out of it." : "Take it out of the .gitignore, if the app needs it.";
      if (needed) return { lines, error: `${page.path.slice(1)} loads ${path}, which the pack left out ${why}: the page would break. ${then}` };
      lines.push(`${page.path.slice(1)} loads ${path}, which the pack left out ${why}: it will be missing there. ${then}`);
    }
  }
  return { lines };
}
