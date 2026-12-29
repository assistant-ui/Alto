// The packages an app is built with, for Alto to show (Library's Info panel): `_alto/dependencies.json` in the bundle,
// `[{ "name", "version" }]` by name. Only what the app's own code imports, on its page and in its backend, as the build
// resolved it: a package's own dependencies are that package's.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, sep } from "node:path";
import type { Plugin } from "vite";
import { DEPENDENCIES_PATH, type Dependency } from "../../workers/dashboard/src/lib/dependency-list.ts";

/** The package a resolved module is part of: the nearest package.json with a name and a version. */
function packageOf(file: string): Dependency | undefined {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const path = join(dir, "package.json");
    if (!existsSync(path)) continue;
    const { name, version } = JSON.parse(readFileSync(path, "utf8")) as Partial<Dependency>;
    if (name && version) return { name, version };
  }
  return undefined;
}

/**
 * `plugin` goes in each build of the app (`root`, its folder); what they find is one list, written to `outDir` as each
 * ends, whichever is last.
 */
export function dependencyList(root: string, outDir: string): { plugin: () => Plugin } {
  const repo = join(root, "../..");
  const found = new Map<string, Dependency>();
  const own = (id: string) => id.startsWith(root + sep) && !id.includes(`${sep}node_modules${sep}`);
  return {
    plugin: () => ({
      name: "alto-dependency-list",
      apply: "build",
      buildEnd() {
        for (const id of this.getModuleIds()) {
          if (!own(id)) continue;
          const info = this.getModuleInfo(id);
          for (const to of [...(info?.importedIds ?? []), ...(info?.dynamicallyImportedIds ?? [])]) {
            // React's one file for all apps (react-runtime.ts), by the name it was imported by.
            const react = /^\0alto-react:(react(?:-dom)?)/.exec(to)?.[1];
            const file = react ? join(repo, "node_modules", react, "package.json") : to.replace(/^\0/, "").split("?")[0]!;
            if (!isAbsolute(file) || own(file)) continue;
            const dependency = packageOf(file);
            // The repo's own code outside a package is Alto's, not something the app is built with.
            if (dependency && dependency.name !== "alto") found.set(dependency.name, dependency);
          }
        }
      },
      closeBundle() {
        const path = join(outDir, DEPENDENCIES_PATH);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${JSON.stringify([...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1)))}\n`);
      },
    }),
  };
}
