// The files of a folder that a pack takes: `alto pack`, @alto-os/sdk's pack() and
// `alto-sdk pack`, and `mint deploy` all read it with this (packedFolder), so one
// folder packs into one bundle whichever command packed it.
// Node only. Imports carry .ts so Node can run this file with type stripping.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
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
const SECRET_FOLDER = /^(?:secrets?|credentials?)$/i;

/** Whether a file's or a folder's name says keys or secrets; a copy's name (.bak, .old, .orig) says what its original's does. */
const secretName = (name: string, folder: boolean) => (folder ? SECRET_FOLDER.test(name) : SECRET_FILE.test(name.replace(/(?:\.(?:bak|old|orig))+$/i, "")));

/** Names that may say a secret, in files an app may ship on purpose: they are packed, and named. */
const MAYBE_SECRET = /^(?:token\.json|auth\.json|wp-config\.php|sentry\.properties|keystore\.properties|local\.settings\.json|.+\.(?:asc|gpg|sqlite3?|db|sql|sql\.gz|ovpn))$/i;

/** Where a private key's block begins: PEM's line, PGP's with BLOCK. */
const KEY_BEGINS = /-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----/g;
/** A line's end as a file has it, or as text in JSON or code writes it, escaped once or twice. */
const LINE_END = /\\\\r\\\\n|\\\\n|\\r\\n|\\n|\\r|\r\n|\n|\r/;
/** JSON's "private_key" with a value, as a service account's file has it. */
const KEY_VALUE = /"private_key"\s{0,8}:\s{0,8}"[^"]{32,}"/;

/**
 * Whether `text` holds a private key, whatever its file is called: a PEM or PGP block with its key in it, or JSON's
 * "private_key" with a value. Read line by line from each BEGIN: blank lines and the "Name: value" lines a key with a
 * passphrase has are passed, 20 at most, and the next line says: a key's characters, however far it is set in, or not
 * (the two words alone, which a library's code may have). Every file that isn't binary is read whole: a key set into
 * a built script far down is the likeliest one. A net, not a promise: a key written another way goes through.
 */
function holdsKey(text: string): boolean {
  if (KEY_VALUE.test(text)) return true;
  for (const begin of text.matchAll(KEY_BEGINS)) {
    const lines = text.slice(begin.index + begin[0].length, begin.index + begin[0].length + 8192).split(LINE_END, 21);
    for (const raw of lines) {
      // What code puts around a line of text: quotes, a plus, spaces.
      const line = raw.replace(/^[\s"'`+]+/, "");
      if (!line || /^[A-Za-z][A-Za-z0-9-]*: /.test(line)) continue;
      if (/^[A-Za-z0-9+\/=]{32}/.test(line)) return true;
      break;
    }
  }
  return false;
}

/** A file's text for holdsKey, a character a byte; UTF-16 with its byte order mark as what it says. Undefined for a binary file: a NUL among its first bytes. */
function textOf(body: Uint8Array): string | undefined {
  const all = Buffer.from(body.buffer, body.byteOffset, body.length);
  const utf16 = all[0] === 0xff && all[1] === 0xfe ? "utf-16le" : all[0] === 0xfe && all[1] === 0xff ? "utf-16be" : undefined;
  if (utf16) return new TextDecoder(utf16).decode(all.subarray(0, all.length & ~1));
  return all.subarray(0, 8192).includes(0) ? undefined : all.toString("latin1");
}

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
  /** The line as written and where it stands ("<file>, line 3"), for what a pack says of it. */
  line: string;
  at: string;
  /** The pattern is a plain name, with nothing to match by: compared as it is. */
  plain: boolean;
  /** Minding the case or not makes no difference to it for a name without capitals: no capital, bracket or escape in it. */
  caseless: boolean;
  /** Text any match has, in lower case: at its start, at its end, and somewhere. A path without them needs no matching. */
  head: string;
  tail: string;
  has: string;
}

/** A text with its ASCII capitals in lower case: the only case git doesn't mind. */
const lowered = (text: string) => text.replace(/[A-Z]+/g, (c) => c.toLowerCase());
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
    // What every match has, in lower case: the plain text before the first thing that matches by, after the last one,
    // and the longest stretch between (not looked for beside a bracket). None for a pattern with an escape. The "/" after a `**` may be none.
    const flat = glob.includes("\\") ? "" : lowered(glob).replace(/\*\*\//g, "**");
    const first = flat.search(/[*?[]/);
    const last = Math.max(flat.lastIndexOf("*"), flat.lastIndexOf("?"), flat.lastIndexOf("]"));
    const plains = !flat ? ["", "", ""] : [first < 0 ? flat : flat.slice(0, first), flat.includes("[") ? "" : flat.split(/[*?]/).reduce((a, b) => (b.length > a.length ? b : a), ""), flat.slice(last + 1)];
    const whole = !/[*?[\\]/.test(glob);
    return [{ base: dir, glob, anchored, negate, dirOnly, line: line.trim(), at: `${file}, line ${n + 1}`, plain: whole, caseless: !/[A-Z[\\]/.test(glob), head: plains[0]!, has: plains[1]!, tail: plains[2]! }];
  });
}

/**
 * The last of `rules` that matches `path`, read both ways: minding the case, and not. Each rule is asked once a
 * path, and the path is made relative once a folder of rules.
 */
function deciding(rules: IgnoreRule[], path: string, isDir: boolean): { minding?: IgnoreRule; any?: IgnoreRule } {
  let minding: IgnoreRule | undefined;
  let any: IgnoreRule | undefined;
  let base: string | undefined;
  let at = "";
  let name = "";
  let low = "";
  let lowName = "";
  let noCapitals = false;
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue;
    if (r.base !== base) {
      base = r.base;
      at = bytes(relative(base, path).split(sep).join("/"));
      name = at.slice(at.lastIndexOf("/") + 1);
      low = lowered(at);
      lowName = low.slice(low.lastIndexOf("/") + 1);
      noCapitals = low === at;
    }
    const text = r.anchored ? at : name;
    if (r.plain) {
      if (text === r.glob) minding = r;
      if ((r.anchored ? low : lowName) === lowered(r.glob)) any = r;
    } else if (!(r.anchored ? low : lowName).startsWith(r.head) || !(r.anchored ? low : lowName).endsWith(r.tail) || !(r.anchored ? low : lowName).includes(r.has)) {
      // It lacks what every match has.
    } else if (r.caseless && noCapitals) {
      if (globMatches(r.glob, text, false)) minding = any = r;
    } else {
      if (globMatches(r.glob, text, false)) minding = r;
      if (globMatches(r.glob, text, true)) any = r;
    }
  }
  return { minding, any };
}

/**
 * Whether git ignores `path` by `rules`, read either way: minding the case or not. A pack can't know on which kind of
 * computer the folder's git runs, so what either reading ignores stays out.
 */
function ignored(rules: IgnoreRule[], path: string, isDir: boolean): boolean {
  const { minding, any } = deciding(rules, path, isDir);
  return (!!minding && !minding.negate) || (!!any && !any.negate);
}

/**
 * What a pack left out that somebody might miss, as paths in the folder (a folder as one, with "/" after it): what was
 * left out for its name, what a file holds, and what git ignores.
 */
export interface LeftOut {
  /** Somebody named the packed folder by hand: only then is it said which rules didn't count in it (packNotes). */
  byHand?: boolean;
  named: string[];
  holds: string[];
  ignored: string[];
  /** The first ignore line that can't be read, in words: git ignores nothing by it, and the pack stops (packNotes). */
  unreadable?: string;
  /**
   * In a build's output the rules above it don't count: what of it they would have left out, each named by a rule
   * of its own (not by the rule that names the whole folder), and went in all the same. Said for a folder named by
   * hand and for one a build tool packs alike: nobody else tells.
   */
  output?: string[];
  /** Files beside the pages of a folder named for secrets, by their whole paths: in only when a tag of its pages loads one (packedFolder). */
  beside?: string[];
  /** The rule that left the folder's index.html out, with its file and line: the pack stops (packNotes). */
  page?: string;
  /** The packed folder's own .gitignore is nothing but `*`, and didn't count (packWalk). */
  star?: true;
  /** Rules from above that didn't count, as their lines: each ignores a folder this one is in, or everything (rulesAbove). */
  dropped?: string[];
}

/** What a page is made of, by its name: pages, styles, scripts, pictures and fonts. All that a folder named for secrets gives a pack, when it is a route. */
const PAGE_PART = /\.(?:html?|css|m?js|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot)$/i;

function packWalk(dir: string, built: boolean, left: LeftOut, rules: IgnoreRule[], above: IgnoreRule[] = [], root = dir, route = false): string[] {
  const top = dir === root;
  const said = (path: string) => relative(root, path).split(sep).join("/");
  let own = ignoreRules(dir, left);
  // A build may write a .gitignore of nothing but `*` into its output (some with `!.gitignore`), to keep it out of
  // git: for a pack that would leave the whole folder out, so at the packed folder's top such a file doesn't count,
  // and is said. A `*` with a list of what may ship (`!index.html`) is the folder's own choice, and holds as git has it.
  if (top && own.some((r) => r.line === "*") && own.every((r) => r.line === "*" || r.line === "!.gitignore")) (own = []), (left.star = true);
  rules = [...rules, ...own];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (top && e.name === ".vite" && e.isDirectory()) {
      const vite = join(dir, e.name);
      return readdirSync(vite, { withFileTypes: true }).filter((f) => f.name === "appos-startup.json" && f.isFile()).map((f) => join(vite, f.name));
    }
    const path = join(dir, e.name);
    const folder = e.isDirectory();
    // Secret names first, dot names among them (.env, .npmrc): then every other dot name (.aws/ and its credentials too).
    // A folder of that name is a route of the app (/credentials) only with an index.html right in it that is packed
    // itself. Then what a page is made of goes in from it (PAGE_PART, and what its pages' tags load: packedFolder), and
    // nothing else. Without one it stays out whole.
    let enters = route;
    if ((folder || e.isFile()) && secretName(e.name, folder)) {
      const page = join(path, "index.html");
      if (!folder || ignored(rules, path, true) || !existsSync(page) || ignored([...rules, ...ignoreRules(path, { named: [], holds: [], ignored: [] })], page, false)) return left.named.push(said(path) + (folder ? "/" : "")), [];
      enters = true;
    }
    if (route && e.isFile() && !PAGE_PART.test(e.name)) return (left.beside ??= []).push(path), [];
    if (e.name.startsWith(".") || (e.name === "node_modules" && (top || !built))) return [];
    if (!built && e.isFile() && PROJECT_FILE.test(e.name)) return [];
    if (ignored(rules, path, folder)) {
      // The app's page: said with the rule, since without it there is no app to pack.
      if (top && e.name === "index.html") {
        const { minding, any } = deciding(rules, path, false);
        const by = [minding, any].find((r) => r && !r.negate)!;
        left.page = `${by.at}: "${by.line}"`;
      }
      return left.ignored.push(said(path) + (folder ? "/" : "")), [];
    }
    // In a build's output: what the rules above it would have left out goes in, and is counted.
    if (above.length && ignored(above, path, folder)) (left.output ??= []).push(said(path) + (folder ? "/" : ""));
    return folder ? packWalk(path, built, left, rules, above, root, enters) : e.isFile() ? [path] : [];
  });
}

/** The person's own ignore file, as git finds it: core.excludesFile of the repository's config (`git`: its folder), else of their own, else git's default place. */
function ownIgnoreFile(git: string): string {
  const home = homedir();
  const config = process.env.XDG_CONFIG_HOME || join(home, ".config");
  for (const file of [join(git, "config"), join(home, ".gitconfig"), join(config, "git", "config")]) {
    const named = existsSync(file) ? /^\s*excludesfile\s*=\s*"?([^"\n]+?)"?\s*$/im.exec(readFileSync(file, "utf8"))?.[1] : undefined;
    // A path from its start, or from the person's home: git reads any other from wherever it runs, which a pack can't know.
    if (named?.startsWith("~/")) return join(home, named.slice(2));
    if (named?.startsWith("/")) return named;
  }
  return join(config, "git", "ignore");
}

/** A rule of nothing but stars: it ignores everything, wherever it stands. */
const bare = (r: IgnoreRule) => !r.negate && /^\*+$/.test(r.glob);

/**
 * The rules git has for `root` from above it: the person's own ignore file, the repository's .git/info/exclude (a
 * worktree's is its repository's) and the .gitignore of each folder from the repository's top down to the one that
 * holds `root`. None outside a repository: without git, only the .gitignore files inside the folder count.
 *
 * `output`: `root` is a build tool's own output (not `named`), or a rule names `root` itself or its contents (`dist`, `dist/`, `/dist/*`, `dist/**`), read both ways of
 * case: it is a build's output that somebody named on purpose, and none of the rules above counts inside it.
 * A rule that ignores a folder `root` is in (`work/` for work/site), or everything (a bare `*`, also for `root`
 * itself), would leave the whole folder out, which nobody who packs it means: that one rule doesn't count
 * (`left.dropped`), and all the others do. Neither is done for less than that: where the folder and its page are in,
 * the rules hold as git has them, an ignored page of another name or a script too. Its own .gitignore files count either way (packWalk reads them).
 */
function rulesAbove(root: string, left: LeftOut, named: boolean): { rules: IgnoreRule[]; output?: true } {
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
  let rules = [...ignoreRules(top, above, ownIgnoreFile(git)), ...ignoreRules(top, above, join(git, "info", "exclude"))];
  const drop = (rule: IgnoreRule, said = named) => {
    rules = rules.filter((r) => r !== rule);
    if (said) (left.dropped ??= []).push(rule.line);
  };
  /** Whether `glob` with its /* or /** off names `root`: a rule for all that is in it. */
  const contents = (r: IgnoreRule) => {
    const folder = r.negate ? undefined : /^(.+)\/\*\*?$/.exec(r.glob)?.[1];
    return folder !== undefined && globMatches(folder, bytes(relative(r.base, root).split(sep).join("/")), false);
  };
  const down = relative(top, root).split(sep).filter(Boolean);
  for (let dir = top, i = 0; i < down.length; i++) {
    rules = [...rules, ...ignoreRules(dir, above)];
    dir = join(dir, down[i]!);
    for (;;) {
      const { minding, any } = deciding(rules, dir, true);
      const by = [minding, any].find((r) => r && !r.negate);
      if (!by) break;
      if (i === down.length - 1 && !bare(by) && minding && !minding.negate && any && !any.negate) {
        // The rules that name the whole folder are no news of any file in it.
        for (;;) {
          const again = deciding(rules, dir, true);
          const whole = [again.minding, again.any].find((r) => r && !r.negate);
          if (!whole) break;
          drop(whole, false);
        }
        return { rules: rules.filter((r) => !contents(r)), output: true };
      }
      drop(by);
    }
  }
  // From here on the folder itself is in. Nothing more is taken from the rules unless they would leave its page out:
  // then the pack would be no app, which nobody who packs the folder means.
  const page = join(root, "index.html");
  if (existsSync(page) && ignored(rules, page, false)) {
    // Its contents, named: `dist/*` or `dist/**`.
    if (rules.some(contents)) return { rules: rules.filter((r) => !contents(r)), output: true };
    // A bare `*` further up, with the way down to here let back in (`!apps/`).
    for (;;) {
      const { minding, any } = deciding(rules, page, false);
      const by = [minding, any].find((r) => r && bare(r));
      if (!by) break;
      drop(by);
    }
  }
  // A build's own output, which its tool packs or found: the rules above don't count in it either way.
  if (!named) return { rules: rules.filter((r) => !contents(r)), output: true };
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
 * the rules above it (rulesAbove). A file that holds a private key stays out whatever its name (holdsKey). With what
 * it left out: every command that packs says it with packNotes. `named`: somebody named this folder by hand; false
 * for a build's output its tool packs itself, or that was found in the folder somebody named: the tool knows what it
 * is, and the rules above it don't count inside it.
 */
export function packedFolder(root: string, built: boolean, keep: (file: string) => boolean = () => true, named = true): Packed {
  const left: LeftOut = { named: [], holds: [], ignored: [], byHand: named };
  // Its real path, so a folder reached by a link finds its repository.
  const real = realpathSync(resolve(root));
  if (real !== resolve(root)) {
    const kept = keep;
    const given = resolve(root);
    keep = (file) => kept(join(given, relative(real, file)));
  }
  root = real;
  const { rules, output } = rulesAbove(root, left, named);
  const files = packWalk(root, built, left, output ? [] : rules, output ? rules : [])
    .filter(keep)
    .flatMap((file) => {
      const path = packPath(root, file);
      const body = path === "/index.html" ? readPage(file) : new Uint8Array(readFileSync(file));
      const text = textOf(body);
      if (text !== undefined && holdsKey(text)) return left.holds.push(relative(root, file).split(sep).join("/")), [];
      return [{ path, body }];
    });
  // Beside the pages of a folder named for secrets: what a tag of those pages loads goes in, the rest stays out by name.
  if (left.beside?.length) {
    const loaded = new Set(files.filter((f) => /\.html?$/i.test(f.path)).flatMap((f) => pageLoads(new TextDecoder().decode(f.body), f.path)).map((l) => l.path));
    for (const file of left.beside) {
      const at = relative(root, file).split(sep).join("/");
      const body = loaded.has(at) && keep(file) ? new Uint8Array(readFileSync(file)) : undefined;
      const text = body && textOf(body);
      if (body && !(text !== undefined && holdsKey(text))) files.push({ path: packPath(root, file), body });
      else left.named.push(at);
    }
  }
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
  /** Up to five of them by name, then how many more. */
  const some = (list: string[]) => (list.length <= 5 ? list.join(", ") : `${list.slice(0, 5).join(", ")} and ${list.length - 5} more`);
  if (left.byHand && left.dropped?.length) lines.push(`${left.dropped.length === 1 ? "A rule" : "Rules"} above this folder would leave all of it out (${[...new Set(left.dropped)].map((l) => `"${l}"`).join(", ")}): ${left.dropped.length === 1 ? "that one doesn't" : "those don't"} count for this pack, the other rules above do.`);
  if (left.byHand && left.star) lines.push("This folder's own .gitignore ignores everything (*), as a build writes it to keep its output out of git: it doesn't count for the pack.");
  if (left.output?.length) lines.push(`Packed, though a .gitignore above this folder ignores ${left.output.length === 1 ? "it" : "them"}: ${some(left.output)}. This folder is a build's output, in which the rules above it don't count.`);
  if (left.named.length) lines.push(`Left out for ${left.named.length === 1 ? "its name, which says" : "their names, which say"} keys or secrets: ${some(left.named)}.`);
  if (left.holds.length) lines.push(`Left out for what ${left.holds.length === 1 ? "it holds" : "they hold"}, a private key: ${some(left.holds)}.`);
  if (left.ignored.length) lines.push(`Left out as git ignores ${left.ignored.length === 1 ? "it" : "them"}: ${some(left.ignored)}.`);
  const maybe = files.map((f) => f.path.slice(1)).filter((f) => MAYBE_SECRET.test(f.split("/").pop()!));
  if (maybe.length) lines.push(`Packed, though ${maybe.length === 1 ? "its name" : "their names"} may say a secret: ${some(maybe)}. Whoever opens the app can read what its bundle holds.`);
  if (left.unreadable) return { lines, error: left.unreadable };
  if (left.page) return { lines, error: `index.html was left out, as git ignores it by ${left.page}. An app needs its page: change that rule, or add a line "!index.html" after it.` };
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
