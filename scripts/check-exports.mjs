#!/usr/bin/env node
// Each published package exports the names Simon approved, no more and no fewer. A published package is one under
// packages/ that isn't private and has an `exports` map (@alto-os/sdk, @alto-os/shell and @alto-os/host, its old
// name, which re-exports it and is held to its list); its publishConfig.exports, when it has them, are what npm gets.
// Its public-exports.json holds, per entry of `exports`, the `approved` names: the names npm has (seeded from
// @assistant-ui/appos 0.0.2's tarball) and the changes Simon approved since. A name added to or removed from an entry
// fails the check until the export is undone or Simon approves the change to that file: changing `approved` is the
// approval. A name waiting on a decision of his is listed under `pending`, by entry, with where he decides it: the
// check passes on it and lists it, and `--publish=<package dir>` (npm-publish.yml, one per package) refuses while
// that package has a pending name, and fails for a dir that is no published package. A pending name nothing exports
// fails.
//
// Names are read from a commit's files (git), not the working tree, so pre-push checks what the push sends:
// each entry's declaration file (its `types` condition) is traced back to the source tsc emits it from
// (tsconfig.build.json's rootDir and outDir), and that source's export statements are read, `export *` followed.
//
//   node scripts/check-exports.mjs [<commit>]              every difference fails (pre-push)
//   node scripts/check-exports.mjs [<commit>] --publish=packages/shell   that package's pending names fail too
//                                                          (npm-publish.yml, per package)
import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { parseSync } from "vite";

/** The file of approved names, next to each published package's package.json. */
const APPROVED = "public-exports.json";

/**
 * The names a module exports, `export *` followed (`default` excepted, as ES modules do). `read(path)` gives a
 * repo-relative file's text, or undefined. Throws for what it can't list: a file it can't read or parse, `export =`,
 * or an `export *` from a package that isn't one of this repo's.
 */
function moduleNames(file, read, seen = new Set()) {
  if (seen.has(file)) return new Set();
  seen.add(file);
  const text = read(file);
  if (text === undefined) throw new Error(`${file} isn't there`);
  const lang = file.endsWith(".d.ts") ? "dts" : file.endsWith(".tsx") ? "tsx" : "ts";
  const { program, errors } = parseSync(file, text, { lang, sourceType: "module" });
  if (errors.length) throw new Error(`${file} doesn't parse: ${errors[0].message}`);
  const names = new Set();
  const name = (node) => node.name ?? node.value;
  for (const node of program.body) {
    if (node.type === "ExportDefaultDeclaration") names.add("default");
    else if (node.type === "TSExportAssignment" || node.type === "TSNamespaceExportDeclaration") throw new Error(`${file}: export = and export as namespace can't be listed`);
    else if (node.type === "ExportAllDeclaration" && node.exported) names.add(name(node.exported));
    else if (node.type === "ExportAllDeclaration") {
      for (const n of moduleNames(resolveModule(file, node.source.value, read), read, seen)) if (n !== "default") names.add(n);
    } else if (node.type === "ExportNamedDeclaration") {
      for (const s of node.specifiers) names.add(name(s.exported));
      const d = node.declaration;
      if (d?.type === "VariableDeclaration") for (const v of d.declarations) for (const n of bindingNames(v.id)) names.add(n);
      else if (d?.id) names.add(name(d.id));
    }
  }
  return names;
}

/** The names a binding pattern binds (`const { a, b: [c] } = …`). */
function bindingNames(pattern) {
  if (!pattern) return [];
  if (pattern.type === "Identifier") return [pattern.name];
  if (pattern.type === "ObjectPattern") return pattern.properties.flatMap((p) => bindingNames(p.type === "RestElement" ? p.argument : p.value));
  if (pattern.type === "ArrayPattern") return pattern.elements.flatMap((e) => bindingNames(e?.type === "RestElement" ? e.argument : e));
  if (pattern.type === "AssignmentPattern") return bindingNames(pattern.left);
  return [];
}

/**
 * A relative specifier's file, as TypeScript looks for it: as written, then by extension, then an index file. For an
 * entry of a package in this repo (@alto-os/host re-exports @alto-os/shell), the source its `exports` name.
 */
function resolveModule(from, specifier, read) {
  const [, pkg, entry = ""] = /^@alto-os\/([\w-]+)(\/.+)?$/.exec(specifier) ?? [];
  const source = pkg && JSON.parse(read(`packages/${pkg}/package.json`) ?? "null")?.exports?.[`.${entry}`];
  if (typeof source === "string") return posix.join("packages", pkg, source);
  if (!specifier.startsWith(".")) throw new Error(`${from}: export * from "${specifier}" re-exports a package, whose names can't be listed here`);
  const base = posix.join(posix.dirname(from), specifier);
  const stem = base.replace(/\.[cm]?js$/, "");
  const found = [base, ...[".ts", ".tsx", ".d.ts", "/index.ts", "/index.tsx", "/index.d.ts"].map((ext) => stem + ext)].find(
    (f) => /\.tsx?$/.test(f) && read(f) !== undefined,
  );
  if (!found) throw new Error(`${from}: export * from "${specifier}" resolves to no file`);
  return found;
}

/** An exports target's declaration file: its `types` condition, nested conditions included. */
function typesPath(target) {
  if (typeof target === "string") return /\.d\.[cm]?ts$/.test(target) ? target : undefined;
  if (!target || typeof target !== "object") return undefined;
  if (typeof target.types === "string") return target.types;
  for (const value of Object.values(target)) {
    const found = typesPath(value);
    if (found) return found;
  }
  return undefined;
}

/** The package of this repo a source only re-exports (`export * from "@alto-os/shell/react"` and nothing else), as its folder. */
const reexported = (text) => /^export \* from "@alto-os\/([\w-]+)(?:\/[\w-]+)?";\n?$/.exec(text)?.[1];

/**
 * Each published package among `packageDirs` (repo-relative folders): `{ dir, name, entries: { ".": [names], … }, list }`,
 * `list` the folder whose approved names it is held to: its own, or that of the package all its entries only re-export.
 */
function publishedExports(read, packageDirs) {
  const packages = [];
  for (const dir of packageDirs) {
    const manifest = JSON.parse(read(`${dir}/package.json`) ?? "null");
    if (!manifest || manifest.private || !manifest.exports) continue;
    // What npm gets: publishConfig's exports when the package has them (pnpm pack puts them in place of the in-repo
    // ones, which may name source files).
    const exports = manifest.publishConfig?.exports ?? manifest.exports;
    const { rootDir, outDir } = JSON.parse(read(`${dir}/tsconfig.build.json`) ?? "{}").compilerOptions ?? {};
    if (!rootDir || !outDir) throw new Error(`${dir}/tsconfig.build.json sets no rootDir and outDir, so ${manifest.name}'s declarations can't be traced to their source`);
    const map = typeof exports === "string" || !Object.keys(exports).some((k) => k.startsWith(".")) ? { ".": exports } : exports;
    const entries = {};
    const from = new Set();
    for (const [key, target] of Object.entries(map)) {
      const types = typesPath(target);
      if (!types) throw new Error(`${manifest.name}: exports["${key}"] names no types, so its names can't be listed`);
      const underOut = posix.relative(posix.join(dir, outDir), posix.join(dir, types));
      if (underOut.startsWith("..")) throw new Error(`${manifest.name}: exports["${key}"].types (${types}) isn't under ${outDir}`);
      const stem = posix.join(dir, rootDir, underOut).replace(/\.d\.ts$/, "");
      const source = [`${stem}.ts`, `${stem}.tsx`].find((f) => read(f) !== undefined);
      if (!source) throw new Error(`${manifest.name}: exports["${key}"] (${types}) has no source at ${stem}.ts(x)`);
      entries[key] = [...moduleNames(source, read)].sort();
      from.add(reexported(read(source)));
    }
    const [other] = from;
    packages.push({ dir, name: manifest.name, entries, list: from.size === 1 && other ? `packages/${other}` : dir });
  }
  return packages;
}

/**
 * How `entries` differ from a public-exports.json's names (`{ approved, pending }`), one line each: "<entry> added:
 * <name>", "<entry> removed: <name>", or "<entry> pending, not exported: <name>". A pending name isn't a difference.
 */
function differences(entries, { approved, pending = {} }) {
  const out = [];
  for (const key of [...new Set([...Object.keys(approved), ...Object.keys(pending), ...Object.keys(entries)])].sort()) {
    const now = new Set(entries[key] ?? []);
    const ok = new Set(approved[key] ?? []);
    const waiting = new Set(Object.keys(pending[key] ?? {}));
    for (const n of [...now].filter((n) => !ok.has(n) && !waiting.has(n)).sort()) out.push(`${key} added: ${n}`);
    for (const n of [...ok].filter((n) => !now.has(n)).sort()) out.push(`${key} removed: ${n}`);
    for (const n of [...waiting].filter((n) => !now.has(n)).sort()) out.push(`${key} pending, not exported: ${n}`);
  }
  return out;
}

/** A public-exports.json's pending names, one line each: "<entry> <name> (<where Simon decides it>)". */
function pendingNames({ pending = {} }) {
  return Object.entries(pending).flatMap(([key, names]) => Object.entries(names).map(([n, why]) => `${key} ${n} (${why})`));
}

/** A reader of the files at `commit` in the repo at `cwd`. */
function gitReader(cwd, commit) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 << 20 });
  const files = new Set(git("ls-tree", "-r", "--name-only", `${commit}^{commit}`).split("\n"));
  return {
    read: (path) => (files.has(path) ? git("show", `${commit}:${path}`) : undefined),
    packageDirs: [...files].flatMap((f) => /^(packages\/[^/]+)\/package\.json$/.exec(f)?.[1] ?? []),
  };
}

/**
 * The check: each published package's differences at `commit` from the names in its file there. With `publish`, a
 * published package's dir, that package's pending names fail too, and a dir that is none fails. Returns the lines to
 * print and whether it failed.
 */
function check(cwd, commit, { publish } = {}) {
  const at = gitReader(cwd, commit);
  const lines = [];
  let failed = false;
  const packages = publishedExports(at.read, at.packageDirs);
  if (publish !== undefined && !packages.some((p) => p.dir === publish)) {
    failed = true;
    lines.push(`check-exports: --publish=${publish} names no published package (${packages.map((p) => p.dir).join(", ")}).`);
  }
  for (const { dir, name, entries, list } of packages) {
    const file = `${list}/${APPROVED}`;
    const text = at.read(file);
    if (text === undefined) {
      failed = true;
      lines.push(`check-exports: ${name} has no ${file}, the list of its exported names Simon approved.`);
      continue;
    }
    const names = JSON.parse(text);
    const diff = differences(entries, names);
    const pending = pendingNames(names);
    const publishing = publish === dir;
    if (!diff.length) lines.push(`check-exports: ${name}'s exported names at ${commit} match ${file}${pending.length ? "'s approved and pending names" : ""}.`);
    if (pending.length) {
      if (publishing) failed = true;
      lines.push(`check-exports: ${name} exports names that wait on Simon (pending in ${file})${publishing ? ", so it can't be published yet" : ""}:`);
      lines.push(...pending.map((d) => `  ${d}`));
    }
    if (diff.length) {
      failed = true;
      lines.push(`check-exports: ${name}'s exported names at ${commit} differ from ${file}, the names Simon approved:`);
      lines.push(...diff.map((d) => `  ${d}`));
      lines.push(
        `Undo the change, or put it to Simon: a name changes only with his approval, recorded in ${file}'s approved names. ` +
          `A name only this repo uses goes in a module no exports entry re-exports.`,
      );
    }
  }
  return { lines, failed };
}

const args = process.argv.slice(2);
const flag = args.find((a) => a.startsWith("--publish"));
if (flag && !flag.startsWith("--publish=")) throw new Error("--publish takes the package's dir: --publish=packages/<name>.");
const publish = flag?.slice("--publish=".length).replace(/\/$/, "");
const commit = args.find((a) => !a.startsWith("--publish")) ?? "HEAD";
const { lines, failed } = check(process.cwd(), commit, { publish });
// It reads the commit, not the working tree: a change not committed yet isn't what it checked.
if (commit === "HEAD" && execFileSync("git", ["status", "--porcelain", "--", "packages"], { encoding: "utf8" }).trim())
  lines.push("check-exports: packages/ has changes not committed: this checked HEAD without them (commit, then run it again).");
(failed ? console.error : console.log)(lines.join("\n"));
process.exitCode = failed ? 1 : 0;
