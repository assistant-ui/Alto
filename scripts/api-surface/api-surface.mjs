#!/usr/bin/env node
// Writes docs/api-surface/<package>.md for every published package from its
// built declaration files; `--check` exits 1 when a page is out of date.
//
//   node scripts/api-surface/api-surface.mjs            write the pages, refresh baselines from npm
//   node scripts/api-surface/api-surface.mjs --check    compare against the committed pages, no network
//   node scripts/api-surface/api-surface.mjs --offline  write the pages from the committed baselines
//   node scripts/api-surface/api-surface.mjs --json <file>  also dump the model (for the combined view)
//
// Purpose lines come from JSDoc, else from scripts/api-surface/notes/<slug>.json,
// which also holds examples, concept names and hand-picked candidates.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { SyntaxKind } from "typescript/unstable/ast";
import { API, SymbolFlags } from "typescript/unstable/sync";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const config = JSON.parse(readFileSync(join(here, "config.json"), "utf8"));
const outDir = join(root, "docs/api-surface");
const baselineDir = join(outDir, "baselines");
const notesDir = join(here, "notes");

const args = process.argv.slice(2);
const check = args.includes("--check");
const offline = check || args.includes("--offline");
const jsonOut = args.includes("--json")
  ? args[args.indexOf("--json") + 1]
  : null;

const posix = (p) => p.split(sep).join("/");
const rel = (p) => posix(relative(root, p));
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const slugOf = (name) => name.replace(/^@/, "").replace(/\//g, "-");
// Bump when the rendering changes: baselines hash the rendered declarations.
const FORMAT = 5;
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);

// ---------- packages ----------

const findPackages = () => {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > config.searchDepth) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (
        !ent.isDirectory() ||
        ent.name === "node_modules" ||
        ent.name.startsWith(".")
      )
        continue;
      const d = join(dir, ent.name);
      const pj = join(d, "package.json");
      if (existsSync(pj)) {
        const pkg = readJson(pj);
        if (!pkg.private && pkg.exports) found.push({ dir: d, pkg });
      }
      walk(d, depth + 1);
    }
  };
  for (const r of config.roots) walk(join(root, r), 1);
  return found.sort((a, b) => a.pkg.name.localeCompare(b.pkg.name, "en"));
};

const entriesOf = (pkg) => {
  const exp = pkg.exports;
  if (!exp) return [];
  const map =
    typeof exp === "string" || exp.types || exp.default ? { ".": exp } : exp;
  return Object.entries(map)
    .filter(([sub]) => sub !== "./package.json")
    .map(([sub, target]) => {
      const types =
        typeof target === "string"
          ? target
          : (target.types ?? target.import?.types);
      if (!types)
        throw new Error(`${pkg.name} "${sub}" has no types condition`);
      return {
        subpath: sub,
        specifier: sub === "." ? pkg.name : `${pkg.name}/${sub.slice(2)}`,
        types,
      };
    });
};

// ---------- text helpers ----------

const stripComments = (s) => {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === "\\" ? 2 : 1;
      out += s.slice(i, j + 1);
      i = j;
    } else if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end === -1 ? s.length : end + 1;
    } else if (c === "/" && s[i + 1] === "/") {
      const end = s.indexOf("\n", i);
      i = end === -1 ? s.length : end - 1;
    } else out += c;
  }
  return out;
};

// One line of declaration text; string literals keep their exact spelling.
const squash = (s) =>
  stripComments(s)
    .split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\s+/g, " ")
            .replace(/([([<]) /g, "$1")
            .replace(/ ([)\]>])/g, "$1")
            .replace(/[;,]\s*}/g, " }")
            .replace(/,\s*([)\]>])/g, "$1"),
    )
    .join("")
    .replace(/;$/, "")
    .trim();

// What a reader sees: `import("…").X` reads as `X` (hashes keep the module).
const display = (s) => s.replace(/import\("[^"]+"\)\./g, "");

// Folds the deepest `{…}` groups until `s` fits `max`; never cuts text.
const shorten = (s, max) => {
  if (s.length <= max) return s;
  for (;;) {
    let depth = 0;
    let deepest = 0;
    for (const c of s) {
      if (c === "{") deepest = Math.max(deepest, ++depth);
      else if (c === "}") depth--;
    }
    if (deepest === 0 || s.length <= max) break;
    let out = "";
    depth = 0;
    let skipping = false;
    for (const c of s) {
      if (c === "{") {
        depth++;
        if (depth === deepest && !skipping) {
          skipping = true;
          out += "{…}";
          continue;
        }
      }
      if (c === "}") {
        depth--;
        if (skipping && depth === deepest - 1) {
          skipping = false;
          continue;
        }
      }
      if (!skipping) out += c;
    }
    if (out === s) break;
    s = out.replace(/{ …}|{…}/g, "{…}");
    if (deepest === 1) break;
  }
  return s;
};

// The first sentence, ending outside parentheses and code spans, never at "e.g.".
const firstSentence = (doc) => {
  const flat = doc.replace(/\s+/g, " ").trim();
  const cap = (line) => (line.length > 220 ? `${line.slice(0, 219)}…` : line);
  let depth = 0;
  let code = false;
  for (let i = 0; i < flat.length; i++) {
    const c = flat[i];
    if (c === "`") code = !code;
    else if (code) continue;
    else if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (
      depth === 0 &&
      ".!?".includes(c) &&
      (i + 1 === flat.length || flat[i + 1] === " ") &&
      !/\b(e\.g|i\.e|etc|vs|cf)$/i.test(flat.slice(0, i))
    )
      return cap(flat.slice(0, i + 1));
  }
  return cap(flat);
};

// ---------- declarations ----------

const KIND = {
  [SyntaxKind.FunctionDeclaration]: "function",
  [SyntaxKind.VariableDeclaration]: "const",
  [SyntaxKind.ClassDeclaration]: "class",
  [SyntaxKind.InterfaceDeclaration]: "interface",
  [SyntaxKind.TypeAliasDeclaration]: "type",
  [SyntaxKind.ModuleDeclaration]: "namespace",
  [SyntaxKind.EnumDeclaration]: "enum",
};
const TYPE_KINDS = new Set(["interface", "type", "namespace"]);

const hasModifier = (node, kind) =>
  !!node.modifiers?.some((m) => m.kind === kind);
const isPrivateMember = (m) =>
  hasModifier(m, SyntaxKind.PrivateKeyword) ||
  hasModifier(m, SyntaxKind.ProtectedKeyword) ||
  m.name?.kind === SyntaxKind.PrivateIdentifier;

const typeParams = (n) =>
  n.typeParameters?.length
    ? `<${n.typeParameters.map((t) => squash(t.getText())).join(", ")}>`
    : "";
const params = (n) =>
  `(${(n.parameters ?? []).map((p) => squash(p.getText())).join(", ")})`;
const fnSig = (name, fn) =>
  `${name}${typeParams(fn)}${params(fn)}${fn.type ? `: ${squash(fn.type.getText())}` : ""}`;

const memberLines = (members) =>
  members
    .filter(
      (m) => !isPrivateMember(m) && m.kind !== SyntaxKind.SemicolonClassElement,
    )
    .map((m) => squash(m.getText()).replace(/^declare /, ""));

const headBefore = (node, membersStart) =>
  squash(
    node.getSourceFile().text.slice(node.getStart(), membersStart),
  ).replace(/\s*{$/, "");

// One declaration → { kind, head, members }
const render = (name, node) => {
  const kind = KIND[node.kind];
  switch (node.kind) {
    case SyntaxKind.FunctionDeclaration:
      return { kind, head: fnSig(name, node), members: [] };
    case SyntaxKind.VariableDeclaration: {
      const t = node.type;
      if (t?.kind === SyntaxKind.FunctionType)
        return { kind, head: fnSig(name, t), members: [] };
      if (t?.kind === SyntaxKind.TypeLiteral)
        return {
          kind,
          head: `const ${name}:`,
          members: memberLines(t.members),
        };
      if (t)
        return {
          kind,
          head: `const ${name}: ${squash(t.getText())}`,
          members: [],
        };
      return {
        kind,
        head: `const ${name} = ${node.initializer ? squash(node.initializer.getText()) : "unknown"}`,
        members: [],
      };
    }
    case SyntaxKind.ClassDeclaration:
    case SyntaxKind.InterfaceDeclaration: {
      const head = headBefore(node, node.members.pos)
        .replace(/^export /, "")
        .replace(/^declare /, "")
        .replace(/^default /, "");
      return { kind, head, members: memberLines(node.members) };
    }
    case SyntaxKind.TypeAliasDeclaration: {
      const head = `type ${name}${typeParams(node)} =`;
      if (node.type.kind === SyntaxKind.TypeLiteral)
        return { kind, head, members: memberLines(node.type.members) };
      return {
        kind,
        head: `${head} ${squash(node.type.getText())}`,
        members: [],
      };
    }
    case SyntaxKind.EnumDeclaration:
      return {
        kind,
        head: `enum ${name}`,
        members: node.members.map((m) => squash(m.getText())),
      };
    case SyntaxKind.ModuleDeclaration:
      return { kind, head: `namespace ${name}`, members: [] };
    default:
      return {
        kind: "other",
        head: `${name}: ${squash(node.getText())}`,
        members: [],
      };
  }
};

const packageNameAt = (() => {
  const cache = new Map();
  return (file) => {
    let d = dirname(file);
    const seen = [];
    while (d !== dirname(d)) {
      if (cache.has(d)) break;
      seen.push(d);
      const pj = join(d, "package.json");
      if (existsSync(pj)) {
        cache.set(d, readJson(pj).name ?? null);
        break;
      }
      d = dirname(d);
    }
    const name = cache.get(d) ?? null;
    for (const s of seen) cache.set(s, name);
    return name;
  };
})();

const commonDir = (files) => {
  const parts = files.map((f) => dirname(f).split(sep));
  const out = [];
  for (let i = 0; ; i++) {
    const p = parts[0][i];
    if (p === undefined || parts.some((q) => q[i] !== p)) break;
    out.push(p);
  }
  return out.join(sep);
};

// Reads the exports of one package's declaration files. `pkgRoot` holds the
// package.json the files belong to (the workspace package, or an npm tarball).
const extract = (pkg, pkgRoot) => {
  const entries = entriesOf(pkg).map((e) => ({
    ...e,
    file: resolve(pkgRoot, e.types),
  }));
  const missing = entries.filter((e) => !existsSync(e.file));
  if (missing.length)
    throw new Error(
      `${pkg.name}: ${missing.map((e) => rel(e.file)).join(", ")} missing; build first (${config.buildHint})`,
    );
  if (!entries.length) return { entries: [], items: [] };

  const tmp = mkdtempSync(join(tmpdir(), "api-surface-"));
  const tsconfig = join(tmp, "tsconfig.json");
  writeFileSync(
    tsconfig,
    JSON.stringify({
      compilerOptions: {
        module: "esnext",
        moduleResolution: "bundler",
        target: "esnext",
        jsx: "react-jsx",
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        types: [],
      },
      files: entries.map((e) => e.file),
    }),
  );
  const api = new API({ cwd: pkgRoot });
  try {
    const project = api
      .updateSnapshot({ openProjects: [tsconfig] })
      .getProjects()[0];
    const { program, checker } = project;
    const base = commonDir(entries.map((e) => e.file));
    const items = [];

    const describe = (entry, sym, path, parentId, originPath) => {
      const target =
        sym.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
      const name = path.at(-1);
      const nodes = target.declarations
        .map((d) => d.resolve(project))
        .filter(Boolean);
      const file = nodes[0]?.getSourceFile().fileName;
      const owner = file ? packageNameAt(file) : null;
      const module = file
        ? posix(relative(base, file))
            .replace(/\.d\.[cm]?ts$/, "")
            .replace(/^(\.\.\/)+/, "")
        : "";
      const rendered = nodes.map((n) => render(name, n));
      const kinds = [...new Set(rendered.map((r) => r.kind))];
      const raw = rendered.filter(
        (r, i) =>
          rendered.findIndex((o) => o.head === r.head) === i &&
          !(kinds.length > 1 && r.kind === "namespace"),
      );
      const decls = raw.map((r) => ({
        kind: r.kind,
        head: display(r.head),
        members: r.members.map(display),
      }));
      const qualified = path.join(".");
      const original = originPath ?? [target.name];
      const tags = [
        ...new Set(target.getJsDocTags(checker).map((t) => t.name)),
      ].filter((t) =>
        ["deprecated", "experimental", "alpha", "beta", "internal"].includes(t),
      );
      const item = {
        id: `${entry.subpath}:${qualified}`,
        entry: entry.subpath,
        name: qualified,
        parent: parentId,
        symbol: target.id,
        kinds,
        typeOnly:
          kinds.every((k) => TYPE_KINDS.has(k)) &&
          !(target.flags & SymbolFlags.Value),
        module,
        origin: owner && owner !== pkg.name ? owner : null,
        originName: original.join("."),
        decls,
        heads: decls.map((d) => d.head),
        members: decls.flatMap((d) => d.members),
        doc: firstSentence(target.getDocumentationComment(checker)),
        tags,
        hash: hash(
          `${kinds.join(",")}|${raw.map((r) => [r.head, ...r.members].join("\n")).join("\n\n")}`,
        ),
      };
      items.push(item);
      if (target.flags & SymbolFlags.Namespace) {
        const statics =
          SymbolFlags.Property | SymbolFlags.Method | SymbolFlags.Accessor;
        const inner = [...target.getExports().values()].filter(
          (s) => s.name !== "prototype" && !(s.flags & statics),
        );
        for (const s of inner.sort((a, b) =>
          a.name.localeCompare(b.name, "en"),
        ))
          describe(entry, s, [...path, s.name], item.id, [...original, s.name]);
      }
    };

    for (const entry of entries) {
      const sf = program.getSourceFile(entry.file);
      const mod = checker.getSymbolAtLocation(sf);
      const exps = mod ? checker.getExportsOfModule(mod) : [];
      for (const s of [...exps].sort((a, b) =>
        a.name.localeCompare(b.name, "en"),
      ))
        describe(entry, s, [s.name], null);
    }
    return {
      entries: entries.map(({ subpath, specifier, types }) => ({
        subpath,
        specifier,
        types,
      })),
      items,
    };
  } finally {
    api.close();
    rmSync(tmp, { recursive: true, force: true });
  }
};

// ---------- importers ----------

const SCAN_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|md|mdx)$/;
const repoFiles = (() => {
  let files;
  return () =>
    (files ??= execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard"],
      { cwd: root, encoding: "utf8" },
    )
      .split("\n")
      .filter(
        (f) =>
          f &&
          SCAN_EXT.test(f) &&
          !f.startsWith("docs/api-surface/") &&
          !f.startsWith("scripts/api-surface/"),
      )
      .filter((f) => !/(^|\/)(dist|node_modules)\//.test(f))
      .filter((f) => existsSync(join(root, f))));
})();

// The code in the docs: fenced blocks and inline spans of every Markdown file
// but changelogs, so a name counts as documented only where it reads as code.
const docsCode = (() => {
  let text;
  return () =>
    (text ??= repoFiles()
      .filter((f) => /\.mdx?$/.test(f) && !/(^|\/)CHANGELOG\.md$/.test(f))
      .map((f) => {
        const md = readFileSync(join(root, f), "utf8");
        const blocks = [...md.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map(
          (m) => m[1],
        );
        const inline = [
          ...md.replace(/```[\s\S]*?```/g, "").matchAll(/`([^`\n]+)`/g),
        ].map((m) => m[1]);
        return [...blocks, ...inline].join("\n");
      })
      .join("\n"));
})();
const mentioned = (name) =>
  new RegExp(`(?<![\\w$])${name.replace(/[.$]/g, "\\$&")}(?![\\w$])`).test(
    docsCode(),
  );

// Per specifier: the names imported from it, "*" for a namespace or dynamic import.
const scanImports = (pkgDirRel, pkgName) => {
  const used = new Map();
  const texts = [];
  const add = (spec, name) => {
    if (!used.has(spec)) used.set(spec, new Set());
    used.get(spec).add(name);
  };
  const esc = pkgName.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const spec = `["'](${esc}(?:/[^"']*)?)["']`;
  const named = new RegExp(
    `(?:import|export)\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\{([^}]*)\\}\\s*from\\s*${spec}`,
    "g",
  );
  const star = new RegExp(
    `(?:import\\s+(?:type\\s+)?\\*\\s+as\\s+[\\w$]+|export\\s+\\*(?:\\s+as\\s+[\\w$]+)?)\\s+from\\s*${spec}`,
    "g",
  );
  const dflt = new RegExp(
    `import\\s+(?:type\\s+)?[\\w$]+\\s+from\\s*${spec}`,
    "g",
  );
  const dyn = new RegExp(`import\\(\\s*${spec}\\s*\\)`, "g");
  for (const f of repoFiles()) {
    if (f === pkgDirRel || f.startsWith(`${pkgDirRel}/`)) continue;
    const text = readFileSync(join(root, f), "utf8");
    if (!text.includes(pkgName)) continue;
    let hit = false;
    for (const m of text.matchAll(named)) {
      hit = true;
      for (const part of m[1].split(",")) {
        const n = part
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)[0]
          .trim();
        if (n) add(m[2], n);
      }
    }
    for (const m of text.matchAll(star)) ((hit = true), add(m[1], "*"));
    for (const m of text.matchAll(dflt)) ((hit = true), add(m[1], "default"));
    for (const m of text.matchAll(dyn)) ((hit = true), add(m[1], "*"));
    if (hit) texts.push(text);
  }
  return { used, texts };
};

// ---------- baselines ----------

const semver = (v) => {
  const [core, pre] = v.split("-");
  return { nums: core.split(".").map(Number), pre: pre ?? null };
};
const cmpVersion = (a, b) => {
  const x = semver(a);
  const y = semver(b);
  for (let i = 0; i < 3; i++)
    if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre.localeCompare(y.pre, "en", { numeric: true });
};

const committedBaseline = (slug) => {
  if (!existsSync(baselineDir)) return null;
  const files = readdirSync(baselineDir).filter(
    (f) => f.startsWith(`${slug}@`) && f.endsWith(".json"),
  );
  if (!files.length) return null;
  files.sort((a, b) =>
    cmpVersion(b.slice(slug.length + 1, -5), a.slice(slug.length + 1, -5)),
  );
  return {
    file: join(baselineDir, files[0]),
    data: readJson(join(baselineDir, files[0])),
  };
};

const npm = (...a) =>
  execFileSync("npm", a, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

// The release a page diffs against: the package.json version once it is on
// npm, else the newest published version below it.
const resolveBaseline = (pkg, dir, slug) => {
  const committed = committedBaseline(slug);
  if (offline) return committed?.data ?? null;
  let versions;
  try {
    versions = JSON.parse(npm("view", pkg.name, "versions", "--json"));
  } catch {
    return committed?.data ?? null;
  }
  versions = [versions].flat().filter((v) => cmpVersion(v, pkg.version) <= 0);
  if (!versions.length) return null;
  const version = versions.sort(cmpVersion).at(-1);
  if (committed?.data.version === version && committed.data.format === FORMAT)
    return committed.data;

  const unpack = join(dir, "node_modules/.api-surface", version);
  rmSync(unpack, { recursive: true, force: true });
  mkdirSync(unpack, { recursive: true });
  const tgz = npm(
    "pack",
    `${pkg.name}@${version}`,
    "--pack-destination",
    unpack,
    "--silent",
  )
    .trim()
    .split("\n")
    .at(-1);
  execFileSync("tar", ["-xzf", join(unpack, tgz), "-C", unpack]);
  const published = readJson(join(unpack, "package/package.json"));
  const { items } = extract(published, join(unpack, "package"));
  rmSync(unpack, { recursive: true, force: true });
  const data = {
    package: pkg.name,
    version,
    format: FORMAT,
    items: items.map(baselineItem),
  };
  mkdirSync(baselineDir, { recursive: true });
  for (const f of readdirSync(baselineDir))
    if (f.startsWith(`${slug}@`)) rmSync(join(baselineDir, f));
  writeFileSync(
    join(baselineDir, `${slug}@${version}.json`),
    `${JSON.stringify(data, null, 2)}\n`,
  );
  return data;
};

// ---------- model ----------

const notesFor = (slug) => {
  const p = join(notesDir, `${slug}.json`);
  return existsSync(p) ? readJson(p) : {};
};

const noteKey = (notes, field, item) =>
  notes[field]?.[`${item.entry}:${item.name}`] ?? notes[field]?.[item.name];

const build = ({ dir, pkg }) => {
  const slug = slugOf(pkg.name);
  const notes = notesFor(slug);
  const { entries, items } = extract(pkg, dir);
  const dirRel = rel(dir);
  const { used, texts } = scanImports(dirRel, pkg.name);

  const bySymbol = new Map();
  for (const it of items) {
    const list = bySymbol.get(it.symbol) ?? [];
    list.push(it);
    bySymbol.set(it.symbol, list);
  }

  for (const it of items) {
    const entry = entries.find((e) => e.subpath === it.entry);
    const names = used.get(entry.specifier);
    const top = it.name.split(".")[0];
    if (!it.parent)
      it.imported = !!names && (names.has("*") || names.has(it.name));
    else {
      const parentImported = !!names && (names.has("*") || names.has(top));
      const re = new RegExp(
        `\\b${it.name.replace(/\./g, "\\.").replace(/\$/g, "\\$")}\\b`,
      );
      it.imported = parentImported && texts.some((t) => re.test(t));
    }
    it.documented = mentioned(it.name);
    it.purpose =
      it.doc ||
      noteKey(notes, "purposes", it) ||
      (it.origin && notesFor(slugOf(it.origin)).purposes?.[it.originName]) ||
      "";
    it.purposeFrom = it.doc ? "jsdoc" : it.purpose ? "notes" : null;
    it.example = noteKey(notes, "examples", it) ?? null;
    it.concept =
      notes.concepts?.[it.module] ??
      (it.origin ? `Re-exported from ${it.origin}` : it.module || "(other)");
    const marks = new Set(it.tags.filter((t) => t !== "alpha" && t !== "beta"));
    if (it.tags.includes("alpha") || it.tags.includes("beta"))
      marks.add("experimental");
    if (/(^|\/)(internal|.*-internal|testing)$/.test(it.entry))
      marks.add("internal entry");
    if (/^(unstable_|experimental_)/.test(top)) marks.add("experimental");
    if (/^_/.test(top)) marks.add("internal");
    for (const m of noteKey(notes, "marks", it) ?? []) marks.add(m);
    if (pkg.deprecated || /^deprecated\b/i.test(pkg.description ?? ""))
      marks.add("deprecated package");
    it.marks = [...marks].sort();
    const twins = bySymbol.get(it.symbol).filter((o) => o !== it);
    it.alsoAt = twins
      .filter((o) => o.entry !== it.entry)
      .map((o) => `${o.entry}:${o.name}`);
    it.aliases = [
      ...new Set(twins.filter((o) => o.name !== it.name).map((o) => o.name)),
    ];
  }

  const top = items.filter((i) => !i.parent);
  const candidates = deriveCandidates(pkg, entries, items, notes);
  const baseline = resolveBaseline(pkg, dir, slug);
  const diff = baseline ? diffAgainst(baseline, items) : null;

  const known = new Set(items.flatMap((i) => [i.name, `${i.entry}:${i.name}`]));
  const staleNotes = ["purposes", "examples", "marks"].flatMap((f) =>
    Object.keys(notes[f] ?? {})
      .filter((k) => !known.has(k))
      .map((k) => `${f}: ${k}`),
  );

  return {
    name: pkg.name,
    slug,
    version: pkg.version,
    description: pkg.description ?? "",
    dir: dirRel,
    bins: pkg.bin
      ? typeof pkg.bin === "string"
        ? { [pkg.name]: pkg.bin }
        : pkg.bin
      : {},
    entries: entries.map((e) => ({
      ...e,
      count: top.filter((i) => i.entry === e.subpath).length,
    })),
    stats: {
      entries: entries.length,
      exports: top.length,
      unique: new Set(top.map((i) => i.symbol)).size,
      members: items.length - top.length,
      types: top.filter((i) => i.typeOnly).length,
      values: top.filter((i) => !i.typeOnly).length,
      withoutPurpose: top.filter((i) => !i.purpose).length,
      unimported: top.filter((i) => !i.imported).length,
      undocumented: top.filter((i) => !i.documented).length,
      marked: top.filter((i) => i.marks.length).length,
    },
    candidates,
    baseline: baseline
      ? { version: baseline.version, current: baseline.format === FORMAT }
      : null,
    diff,
    staleNotes,
    items: items.map(({ symbol, ...rest }) => rest),
  };
};

// ---------- candidates ----------

const deriveCandidates = (pkg, entries, items, notes) => {
  const out = [];
  const top = items.filter((i) => !i.parent);
  const add = (action, names, reason, source = "generated") =>
    out.push({ action, names, reason, source });

  for (const c of notes.candidates ?? [])
    add(c.action, c.names, c.reason, "review");

  const seen = new Set();
  for (const it of top) {
    if (seen.has(it.symbol)) continue;
    const twins = top.filter((o) => o.symbol === it.symbol);
    if (twins.length < 2) continue;
    for (const t of twins) seen.add(t.symbol);
    const names = [...new Set(twins.map((t) => t.name))];
    const where = [...new Set(twins.map((t) => t.entry))];
    if (names.length > 1 && !/^deprecated\b/i.test(pkg.description ?? ""))
      add(
        "merge",
        names,
        `one declaration exported under ${names.length} names${where.length > 1 ? ` across ${where.join(", ")}` : ""}`,
      );
    else if (!it.origin)
      add(
        "merge",
        names,
        `exported from ${where.length} entry points (${where.join(", ")}); one home is enough`,
      );
  }

  const origins = new Map();
  for (const it of top.filter((i) => i.origin))
    origins.set(it.origin, [...(origins.get(it.origin) ?? []), it.name]);
  for (const [origin, names] of origins)
    if (!/^deprecated\b/i.test(pkg.description ?? ""))
      add(
        "cut",
        [...new Set(names)].slice(0, 8),
        `${new Set(names).size} re-export(s) of ${origin}: users can import ${origin} directly`,
      );

  for (const it of top.filter((i) => i.tags.includes("deprecated")))
    add("cut", [it.name], "marked @deprecated and still exported");

  const homes = new Map();
  for (const it of top.filter((i) => !i.origin && i.module))
    homes.set(it.module, [...(homes.get(it.module) ?? []), it]);
  for (const [module, list] of homes) {
    const where = [...new Set(list.map((i) => i.entry))];
    if (where.length < 2) continue;
    const specs = where.map(
      (w) => entries.find((e) => e.subpath === w).specifier,
    );
    add(
      "merge",
      [...new Set(list.map((i) => i.name))],
      `one source module (\`${module}\`) split across ${specs.map((s) => `\`${s}\``).join(" and ")}`,
    );
  }

  // A type another export's signature names is needed to spell that signature.
  const named = (it) => {
    const re = new RegExp(
      `(?<![\\w$.])${it.name.replace(/\$/g, "\\$")}(?![\\w$])`,
    );
    return items.some(
      (o) =>
        o.symbol !== it.symbol &&
        [...o.heads, ...o.members].some((t) => re.test(t)),
    );
  };
  const unused = top.filter(
    (i) =>
      (!config.importers || !i.imported) &&
      !i.documented &&
      !i.origin &&
      !i.marks.includes("internal entry") &&
      !(i.typeOnly && named(i)),
  );
  const byEntry = new Map();
  for (const it of unused)
    byEntry.set(it.entry, [...(byEntry.get(it.entry) ?? []), it.name]);
  for (const [entry, names] of byEntry) {
    const spec = entries.find((e) => e.subpath === entry).specifier;
    add(
      "cut",
      names,
      config.importers
        ? `exported from \`${spec}\`, but nothing outside the package imports it and no doc shows it`
        : `exported from \`${spec}\`, but no doc shows it`,
    );
  }

  for (const e of entries.filter((x) =>
    /(^|\/)(internal|.*-internal|testing)$/.test(x.subpath),
  )) {
    const inEntry = top.filter((i) => i.entry === e.subpath && !i.origin);
    const idle = inEntry.filter((i) => !i.imported);
    if (inEntry.length)
      add(
        "cut",
        idle.length ? idle.map((i) => i.name) : [e.specifier],
        `internal entry \`${e.specifier}\` ships ${inEntry.length} exports${!config.importers ? "" : idle.length ? ` (${idle.length} imported nowhere outside the package)` : ", all imported by other packages here"}; a public path for internals invites dependents`,
      );
  }

  if (config.rules?.namespacedTypes) {
    const bare = top.filter(
      (i) =>
        i.typeOnly &&
        !i.kinds.includes("namespace") &&
        !i.origin &&
        !i.marks.includes("internal entry"),
    );
    if (bare.length)
      add(
        "rename",
        bare.map((i) => i.name),
        "type exported bare; repo rule: exported types live in a namespace (`Statewire.Options`)",
      );
  }
  if (config.rules?.noFactories) {
    const factories = top.filter(
      (i) => /^create[A-Z]/.test(i.name) && !i.typeOnly && !i.origin,
    );
    if (factories.length)
      add(
        "rename",
        factories.map((i) => i.name),
        "named like a `createXxx` factory, which AGENTS.md rules out for stateful units (tap resources instead); worth checking whether each holds state",
      );
  }

  return out;
};

// A generated candidate another one already covers says nothing new.
const dedupe = (list) => {
  const covers = (d, c) =>
    d !== c &&
    d.action === c.action &&
    c.names.every((n) => d.names.includes(n)) &&
    (d.source === "review" ||
      d.names.length > c.names.length ||
      list.indexOf(d) < list.indexOf(c));
  return list.filter(
    (c) => c.source === "review" || !list.some((d) => covers(d, c)),
  );
};

// ---------- diff ----------

const baselineItem = ({ id, kinds, decls, hash }) => ({
  id,
  kinds,
  head: shorten(
    decls.map((d) => (d.members.length ? `${d.head} {…}` : d.head)).join(" | "),
    160,
  ),
  members: decls.flatMap((d) => d.members.map((m) => shorten(m, 120))),
  hash,
});

const diffAgainst = (baseline, items) => {
  const before = new Map(baseline.items.map((i) => [i.id, i]));
  const now = new Map(items.map((i) => [i.id, baselineItem(i)]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [id, it] of now) {
    const b = before.get(id);
    if (!b) added.push({ id, head: it.head });
    else if (b.hash !== it.hash) {
      const was = new Set(b.members);
      const is = new Set(it.members);
      changed.push({
        id,
        before: b.head,
        after: it.head,
        addedMembers: it.members.filter((m) => !was.has(m)),
        removedMembers: b.members.filter((m) => !is.has(m)),
      });
    }
  }
  for (const [id, b] of before)
    if (!now.has(id)) removed.push({ id, head: b.head });
  return { added, removed, changed };
};

// ---------- markdown ----------

const code = (s) => `\`${s.replace(/`/g, "'")}\``;
const fence = (lines) => ["```ts", ...lines, "```"];

const renderItem = (it, pkgModel, depth = 0) => {
  const pad = "  ".repeat(depth);
  const out = [];
  const kinds = it.kinds.join(" + ");
  const marks = it.marks.length ? ` · **${it.marks.join(", ")}**` : "";
  const flags = it.parent
    ? []
    : [
        ...(config.importers && !it.imported ? ["no importer"] : []),
        ...(it.documented ? [] : ["undocumented"]),
      ];
  const unused = flags.length ? ` · _${flags.join(", ")}_` : "";
  const purpose = it.purpose ? ` — ${it.purpose}` : " — _no purpose line yet_";
  out.push(
    `${pad}- ${code(it.name.split(".").at(-1))} · ${kinds}${marks}${unused}${purpose}`,
  );
  if (it.alsoAt.length)
    out.push(`${pad}  Also exported as ${it.alsoAt.map(code).join(", ")}.`);
  const sig = it.decls.flatMap((d) =>
    d.members.length
      ? [`${d.head} {`, ...d.members.map((m) => `  ${m}`), "}"]
      : [d.head],
  );
  if (!it.kinds.every((k) => k === "namespace"))
    out.push(...fence(sig).map((l) => `${pad}  ${l}`));
  if (it.example)
    out.push(
      `${pad}  Example:`,
      ...fence(it.example.split("\n")).map((l) => `${pad}  ${l}`),
    );
  const kids = pkgModel.items.filter((k) => k.parent === it.id);
  if (kids.length) {
    out.push(
      "",
      `${pad}  <details><summary>${kids.length} member${kids.length === 1 ? "" : "s"} of ${code(it.name)}</summary>`,
      "",
    );
    for (const k of kids) out.push(...renderItem(k, pkgModel, depth + 1));
    out.push("", `${pad}  </details>`, "");
  }
  return out;
};

const renderPage = (m) => {
  const L = [];
  const s = m.stats;
  L.push(
    `<!-- Generated by scripts/api-surface/api-surface.mjs from ${m.dir}'s built declarations. Edit scripts/api-surface/notes/${m.slug}.json, then run \`${config.command}\`. -->`,
    "",
    `# ${m.name} API surface`,
    "",
    m.description,
    "",
    `- **${s.exports}** exports (${s.values} values, ${s.types} types${s.unique !== s.exports ? `, ${s.unique} distinct` : ""}) over **${s.entries}** entry point${s.entries === 1 ? "" : "s"}${s.members ? `, plus ${s.members} namespace members` : ""}`,
    `- ${config.importers ? `**${s.unimported}** exports with no importer in this repo outside the package; ` : ""}**${s.undocumented}** not shown in any doc; **${s.withoutPurpose}** without a purpose line; **${s.marked}** marked experimental, internal or deprecated`,
    `- Version ${m.version}${m.baseline ? `; changes below are against ${m.baseline.version} on npm` : "; not on npm yet"}`,
  );
  if (Object.keys(m.bins).length)
    L.push(`- Binaries: ${Object.keys(m.bins).map(code).join(", ")}`);
  L.push("", "## Candidates to merge, rename or cut", "");
  if (!m.candidates.length) L.push("None found.");
  for (const c of m.candidates) {
    const names =
      c.names.length > 12
        ? `${c.names.slice(0, 12).map(code).join(", ")} and ${c.names.length - 12} more`
        : c.names.map(code).join(", ");
    L.push(
      `- **${c.action}** ${names} — ${c.reason}${c.source === "review" ? "" : " _(generated)_"}`,
    );
  }
  L.push(
    "",
    `## Changes since ${m.baseline ? m.baseline.version : "the last release"}`,
    "",
  );
  if (!m.diff) L.push("No published release to compare against.");
  else if (
    !m.diff.added.length &&
    !m.diff.removed.length &&
    !m.diff.changed.length
  )
    L.push("No changes to the surface.");
  else {
    for (const a of m.diff.added)
      L.push(`- added ${code(a.id)}: ${code(a.head)}`);
    for (const r of m.diff.removed)
      L.push(`- removed ${code(r.id)}: ${code(r.head)}`);
    for (const c of m.diff.changed) {
      L.push(
        `- changed ${code(c.id)}${c.before === c.after ? "" : `: ${code(c.before)} → ${code(c.after)}`}`,
      );
      for (const x of c.removedMembers) L.push(`  - − ${code(x)}`);
      for (const x of c.addedMembers) L.push(`  - + ${code(x)}`);
    }
  }
  L.push("", "## Entry points", "");
  for (const e of m.entries)
    L.push(`- ${code(e.specifier)} — ${e.count} exports`);

  for (const e of m.entries) {
    L.push("", `## ${code(e.specifier)}`, "");
    const top = m.items.filter((i) => !i.parent && i.entry === e.subpath);
    const shown = new Set();
    const concepts = [...new Set(top.map((i) => i.concept))];
    for (const concept of concepts) {
      L.push(`### ${concept}`, "");
      for (const it of top.filter((i) => i.concept === concept)) {
        const first = m.items.find(
          (o) =>
            !o.parent &&
            o.alsoAt.includes(it.id) &&
            m.entries.findIndex((x) => x.subpath === o.entry) <
              m.entries.findIndex((x) => x.subpath === it.entry),
        );
        if (first && !shown.has(it.id)) {
          L.push(
            `- ${code(it.name)} — same as ${code(`${first.entry}:${first.name}`)}`,
          );
          continue;
        }
        shown.add(it.id);
        L.push(...renderItem(it, m));
      }
      L.push("");
    }
  }
  if (m.staleNotes.length)
    L.push(
      "## Notes without an export",
      "",
      ...m.staleNotes.map((n) => `- ${code(n)}`),
      "",
    );
  return `${L.join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`;
};

const renderIndex = (models) => {
  const L = [
    `<!-- Generated by scripts/api-surface/api-surface.mjs. Run \`${config.command}\` to refresh. -->`,
    "",
    "# API surface",
    "",
    "One page per published package: every export grouped by concept, its signature, a purpose line, candidates to merge, rename or cut, and the changes since the last npm release.",
    "",
    "| Package | Version | Entry points | Exports | No importer | Candidates | Changes since release |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const m of models) {
    const d = m.diff
      ? m.diff.added.length + m.diff.removed.length + m.diff.changed.length
      : "–";
    L.push(
      `| [${m.name}](./${m.slug}.md) | ${m.version} | ${m.stats.entries} | ${m.stats.exports} | ${config.importers ? m.stats.unimported : "–"} | ${m.candidates.length} | ${d} |`,
    );
  }
  return `${L.join("\n")}\n`;
};

// ---------- main ----------

const models = findPackages().map(build);

// One name, two packages: the same thing twice, or two things a reader mixes up.
const owners = new Map();
for (const m of models)
  for (const it of m.items)
    if (!it.parent && !it.origin && it.name !== "default")
      owners.set(it.name, [...(owners.get(it.name) ?? []), { m, it }]);
for (const [name, list] of owners) {
  const pkgs = [...new Set(list.map((x) => x.m.name))];
  if (pkgs.length < 2) continue;
  for (const m of models.filter((x) => pkgs.includes(x.name))) {
    const others = pkgs.filter((p) => p !== m.name);
    const mine = list.find((x) => x.m === m).it;
    const same = list.some((x) => x.m !== m && x.it.hash === mine.hash);
    m.candidates.push({
      action: same ? "merge" : "rename",
      names: [name],
      reason: same
        ? `${others.map(code).join(", ")} exports the same declaration under this name: one implementation could serve both`
        : `${others.map(code).join(", ")} exports a different \`${name}\`: one name, two meanings`,
      source: "generated",
    });
  }
}
for (const m of models) m.candidates = dedupe(m.candidates);

// A reviewed candidate naming something no package here exports has gone stale.
const exported = new Set(
  models.flatMap((m) => [m.name, ...m.items.map((i) => i.name)]),
);
for (const m of models)
  for (const c of notesFor(m.slug).candidates ?? [])
    for (const n of c.names)
      if (!exported.has(n) && !exported.has(n.split(".")[0]))
        m.staleNotes.push(`candidates: ${n}`);
const pages = new Map([[join(outDir, "README.md"), renderIndex(models)]]);
for (const m of models) pages.set(join(outDir, `${m.slug}.md`), renderPage(m));

if (jsonOut)
  writeFileSync(
    resolve(jsonOut),
    JSON.stringify({ repo: config.repo, packages: models }, null, 2),
  );

if (check) {
  const stale = [];
  for (const [file, text] of pages)
    if (!existsSync(file) || readFileSync(file, "utf8") !== text)
      stale.push(rel(file));
  const expected = new Set([...pages.keys()].map((f) => f.split(sep).pop()));
  if (existsSync(outDir))
    for (const f of readdirSync(outDir))
      if (f.endsWith(".md") && !expected.has(f))
        stale.push(`docs/api-surface/${f} (no such package)`);
  for (const m of models)
    if (m.baseline && !m.baseline.current)
      stale.push(
        `docs/api-surface/baselines/${m.slug}@${m.baseline.version}.json (older format)`,
      );
  if (stale.length) {
    console.error(
      `API surface pages are out of date:\n  ${stale.join("\n  ")}\nRun \`${config.command}\` and commit the result.`,
    );
    process.exit(1);
  }
  console.log(
    `API surface pages are current (${models.length} package${models.length === 1 ? "" : "s"}).`,
  );
} else {
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(outDir))
    if (f.endsWith(".md") && !pages.has(join(outDir, f)))
      rmSync(join(outDir, f));
  for (const [file, text] of pages) writeFileSync(file, text);
  for (const m of models)
    console.log(
      `${m.name}: ${m.stats.exports} exports, ${m.candidates.length} candidates`,
    );
}
