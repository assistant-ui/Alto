// The examples are grouped by feature area: examples/<nn>-<area>/<nn>-<slug>/. The numbers order the areas and the
// examples in the gallery's sidebar; <slug> names an example in URLs and its bundle (/apps/<slug>.wbn), so it is unique
// across areas. An area folder holds a README.md (its title, the first "# " line) and its examples. Each example holds
// its app in app/ and, when it shows a host page of its own, that page in host/: two packages, neither importing the
// other (README.md, "Layout"). The gallery (gallery/examples.ts) reads the same names through import.meta.glob.
//
// The page imports this file, so it uses nothing of Node's; list-examples.ts reads the folders from disk.

export interface ExampleFolder {
  /** Relative to examples/: "01-packing/01-hello". */
  folder: string;
  slug: string;
}

export const NUMBERED = /^(\d\d)-([a-z0-9-]+)$/;

/** The examples among `paths` ("<area>/<example>", relative to examples/), in order. */
export function exampleFolders(paths: string[]): ExampleFolder[] {
  return paths
    .filter((p) => p.split("/").length === 2 && p.split("/").every((part) => NUMBERED.test(part)))
    .sort()
    .map((folder) => ({ folder, slug: folder.split("/")[1].replace(NUMBERED, "$2") }));
}

/**
 * Which route file answers each /api/<route>: "<area>/<nn>-<slug>/host/api/<route>.ts", relative to examples/, as an
 * example's host/vite.config.ts serves it. The gallery serves every example on one origin, so two examples can't share a route name.
 * `files` are the examples' route files, relative to examples/.
 */
export function apiRoutes(files: string[]): Map<string, string> {
  const routes = new Map<string, string>();
  for (const file of files) {
    const m = /^(\d\d-[a-z0-9-]+\/\d\d-[a-z0-9-]+)\/host\/api\/([a-z0-9-]+)\.ts$/.exec(file);
    if (!m) continue;
    const other = routes.get(m[2]);
    if (other) throw new Error(`/api/${m[2]} is both examples/${other} and examples/${file}: rename one, since the gallery serves them on one origin`);
    routes.set(m[2], file);
  }
  return routes;
}

/** The route name in an /api/<route> path, or undefined. */
export function apiRouteName(pathname: string): string | undefined {
  return /^\/api\/([a-z0-9-]+)$/.exec(pathname)?.[1];
}
