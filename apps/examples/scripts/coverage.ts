// Which public exports of Alto's two packages the examples use: @alto-os/sdk (what an app imports, and the
// build tools that make it a bundle) and @alto-os/shell (what a site that embeds apps imports).
//
// The exports are the packages' own in this repo (packages/sdk, packages/shell), as main has them: each
// entry of its public-exports.json (".", "./server", …), named by its module specifier: "@alto-os/shell/react".
// An example uses a name when a file under examples/ imports it (`import { AltoApp }`, `import type { … }`, a default
// import) or names the entry itself as a string, as a Next.js config does for the adapter
// (`import.meta.resolve("@alto-os/sdk/next")` uses its default export).
//
// coverage.json holds the names the examples covered when it was last updated. The check fails when the examples
// cover a different set: fewer (an example stopped using a name) or more (the baseline is stale, so a later drop would
// go unseen). Names the package adds stay uncovered without failing, and are listed.
//
//   node scripts/coverage.ts            report, and check against coverage.json (CI)
//   node scripts/coverage.ts --update   write coverage.json from the examples now
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseSync } from "vite";

export const PACKAGES = ["@alto-os/sdk", "@alto-os/shell"];

/** Per entry ("@alto-os/sdk", "@alto-os/shell/server", …), sorted names. */
export type Names = Record<string, string[]>;

export type Node = { type: string; [key: string]: unknown };

/** A TypeScript file's top-level statements, as Vite's parser reads them. */
export function parse(file: string, text: string): Node[] {
  const lang = file.endsWith(".d.ts") ? "dts" : file.endsWith(".tsx") ? "tsx" : "ts";
  const { program, errors } = parseSync(file, text, { lang, sourceType: "module" });
  if (errors.length) throw new Error(`${file} doesn't parse: ${errors[0].message}`);
  return program.body as unknown as Node[];
}

const nameOf = (n: unknown) => {
  const node = n as { name?: string; value?: string };
  return node.name ?? node.value ?? "";
};

/**
 * Each entry of a package in this repo, by its specifier, and the names it exports: its public-exports.json, the names
 * npm gets, which Alto's pre-push check (scripts/check-exports.mjs) holds equal to what the entries export, approved
 * names and those pending a decision.
 */
export function packageExports(packageDir: string): { name: string; version: string; exports: Names } {
  const { name, version } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as { name: string; version: string };
  const { approved, pending = {} } = JSON.parse(readFileSync(join(packageDir, "public-exports.json"), "utf8")) as {
    approved: Names;
    pending?: Record<string, Record<string, string>>;
  };
  const exports: Names = {};
  for (const entry of new Set([...Object.keys(approved), ...Object.keys(pending)]))
    exports[`${name}${entry.slice(1)}`] = [...new Set([...(approved[entry] ?? []), ...Object.keys(pending[entry] ?? {})])].sort();
  return { name, version, exports };
}

/** The entry a module specifier names, when it is one of PACKAGES' ("@alto-os/shell/server"). */
function entryOf(specifier: string): string | undefined {
  return PACKAGES.some((p) => specifier === p || specifier.startsWith(`${p}/`)) ? specifier : undefined;
}

/** Calls `visit` on every node under `node`, depth first. */
export function walk(node: unknown, visit: (n: Node) => void) {
  if (Array.isArray(node)) for (const n of node) walk(n, visit);
  else if (node && typeof node === "object") {
    if (typeof (node as Node).type === "string") visit(node as Node);
    for (const v of Object.values(node)) if (v && typeof v === "object") walk(v, visit);
  }
}

/** What one source file uses of the package, per entry. */
export function usedNames(file: string, text: string): Names {
  const used: Record<string, Set<string>> = {};
  const use = (entry: string, name: string) => (used[entry] ??= new Set()).add(name);
  const body = parse(file, text);
  const imports = new Set<Node>();
  for (const node of body) {
    if (node.type !== "ImportDeclaration" && node.type !== "ExportNamedDeclaration" && node.type !== "ExportAllDeclaration") continue;
    const source = node.source as { value: string } | null;
    const entry = source && entryOf(source.value);
    if (!source || !entry) continue;
    imports.add(source as unknown as Node);
    if (node.type === "ExportAllDeclaration") throw new Error(`${file}: export * from "${source.value}": name what the example uses`);
    for (const s of (node.specifiers as Node[]) ?? []) {
      if (s.type === "ImportNamespaceSpecifier") throw new Error(`${file}: import * from "${source.value}": import the names the example uses`);
      if (s.type === "ImportDefaultSpecifier") use(entry, "default");
      else if (s.type === "ImportSpecifier") use(entry, nameOf(s.imported));
      else if (s.type === "ExportSpecifier") use(entry, nameOf(s.local));
    }
  }
  // The entry named as a string, outside an import: a path to the module itself, as in a Next.js adapter config.
  walk(body, (n) => {
    if (n.type === "Literal" && typeof n.value === "string" && !imports.has(n)) {
      const entry = entryOf(n.value);
      if (entry) use(entry, "default");
    }
  });
  return Object.fromEntries(Object.entries(used).map(([e, s]) => [e, [...s].sort()]));
}

/** Every .ts and .tsx file under `dir`, node_modules and build output aside. */
export function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".") || entry.name === "dist") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out.sort();
}

export interface Report {
  /** Per entry: exported names the examples use, and those they don't. */
  covered: Names;
  missing: Names;
  /** Names an example imports that the packages don't export: "@alto-os/shell/server AiThing (examples/x.ts)". */
  unknown: string[];
  count: { covered: number; total: number };
}

export function coverage(exports: Names, files: { path: string; text: string }[]): Report {
  const used: Record<string, Map<string, string>> = {};
  for (const { path, text } of files)
    for (const [entry, names] of Object.entries(usedNames(path, text))) for (const n of names) (used[entry] ??= new Map()).set(n, path);
  const covered: Names = {};
  const missing: Names = {};
  const unknown: string[] = [];
  let c = 0;
  let total = 0;
  for (const [entry, names] of Object.entries(exports)) {
    covered[entry] = names.filter((n) => used[entry]?.has(n));
    missing[entry] = names.filter((n) => !used[entry]?.has(n));
    c += covered[entry].length;
    total += names.length;
  }
  for (const [entry, names] of Object.entries(used))
    for (const [n, path] of names) if (!exports[entry]?.includes(n)) unknown.push(`${entry} ${n} (${path})`);
  return { covered, missing, unknown, count: { covered: c, total } };
}

/** How the report differs from the baseline, one line each; empty when it matches. */
export function differences(report: Report, baseline: Names): string[] {
  const out: string[] = [];
  const entries = new Set([...Object.keys(baseline), ...Object.keys(report.covered)]);
  for (const entry of [...entries].sort()) {
    const before = new Set(baseline[entry] ?? []);
    const now = new Set(report.covered[entry] ?? []);
    for (const n of before) if (!now.has(n)) out.push(`${entry} ${n}: no example uses it any more`);
    for (const n of now) if (!before.has(n)) out.push(`${entry} ${n}: covered now, but coverage.json doesn't list it`);
  }
  return out;
}

function main() {
  const root = resolve(import.meta.dirname, "..");
  const installed = PACKAGES.map((p) => packageExports(realpathSync(join(root, "node_modules", p))));
  const packages = installed.map((p) => `${p.name}@${p.version}`);
  const exports: Names = Object.assign({}, ...installed.map((p) => p.exports));
  const files = sourceFiles(join(root, "examples")).map((path) => ({ path: relative(root, path), text: readFileSync(path, "utf8") }));
  const report = coverage(exports, files);
  const pct = Math.round((100 * report.count.covered) / report.count.total);
  console.log(`${packages.join(", ")}: the examples use ${report.count.covered} of ${report.count.total} exports (${pct}%)`);
  for (const entry of Object.keys(exports)) {
    console.log(`  ${entry}: ${report.covered[entry].length}/${exports[entry].length}`);
    if (report.missing[entry].length) console.log(`    unused: ${report.missing[entry].join(", ")}`);
  }
  if (report.unknown.length) {
    console.error(`Imported but not exported by ${packages.join(" or ")}:\n  ${report.unknown.join("\n  ")}`);
    process.exit(1);
  }
  const file = join(root, "coverage.json");
  if (process.argv.includes("--update")) {
    writeFileSync(file, `${JSON.stringify({ packages, covered: report.covered }, null, 2)}\n`);
    console.log("Wrote coverage.json.");
    return;
  }
  const baseline = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { covered: Names }).covered : {};
  const diff = differences(report, baseline);
  if (diff.length) {
    console.error(`\nCoverage differs from coverage.json:\n  ${diff.join("\n  ")}`);
    console.error("Bring back the example that used a dropped name, or, if the change is meant, run `pnpm coverage --update` and commit coverage.json.");
    process.exit(1);
  }
}

if (import.meta.main) main();
