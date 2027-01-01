import { posix } from "node:path";
import { parseSync } from "vite";

/**
 * The names a module exports, `export *` followed (`default` excepted, as ES modules do). `read(path)` gives a
 * repo-relative file's text, or undefined. Those exported as a type alone also go into `types`. Throws for what it can't list: a file it can't read or parse, `export =`,
 * or an `export *` from a package.
 */
function moduleNames(file, read, types, seen = new Set()) {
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
      for (const n of moduleNames(resolveModule(file, node.source.value, read), read, types, seen)) if (n !== "default") names.add(n);
    } else if (node.type === "ExportNamedDeclaration") {
      const d = node.declaration;
      for (const s of node.specifiers) {
        names.add(name(s.exported));
        if (node.exportKind === "type" || s.exportKind === "type") types.add(name(s.exported));
      }
      if (d?.type === "TSInterfaceDeclaration" || d?.type === "TSTypeAliasDeclaration") types.add(name(d.id));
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

/** A relative specifier's file, as TypeScript looks for it: as written, then by extension, then an index file. */
function resolveModule(from, specifier, read) {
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

/** Each published package among `packageDirs` (repo-relative folders): `{ dir, name, entries: { ".": [names], … }, types }`, `types` being
 * each entry's names that are types alone. */
export function publishedExports(read, packageDirs) {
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
    const types = {};
    for (const [key, target] of Object.entries(map)) {
      const declared = typesPath(target);
      if (!declared) throw new Error(`${manifest.name}: exports["${key}"] names no types, so its names can't be listed`);
      const underOut = posix.relative(posix.join(dir, outDir), posix.join(dir, declared));
      if (underOut.startsWith("..")) throw new Error(`${manifest.name}: exports["${key}"].types (${declared}) isn't under ${outDir}`);
      const stem = posix.join(dir, rootDir, underOut).replace(/\.d\.ts$/, "");
      const source = [`${stem}.ts`, `${stem}.tsx`].find((f) => read(f) !== undefined);
      if (!source) throw new Error(`${manifest.name}: exports["${key}"] (${declared}) has no source at ${stem}.ts(x)`);
      types[key] = new Set();
      entries[key] = [...moduleNames(source, read, types[key])].sort();
    }
    packages.push({ dir, name: manifest.name, entries, types });
  }
  return packages;
}
