import { relative } from "node:path";
import type { Plugin, Rolldown } from "vite";

/**
 * The entry's static import graph, before Vite loses the distinction between startup and lazy chunks.
 * Keep this build input out of the app's pages. The packer consumes it and writes a byte boundary.
 * Extra entry points come from observing an app's first useful screen (e.g. Riff awaits a dynamic import).
 */
export function startupInput(bundle: Rolldown.OutputBundle, root: string, extra: string[] = []) {
  const files = new Set<string>();
  const visit = (name: string) => {
    const chunk = bundle[name];
    if (!chunk || chunk.type !== "chunk" || files.has(name)) return;
    files.add(name);
    for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css);
    for (const dependency of chunk.imports) visit(dependency);
  };
  // Compare the resolved paths from Vite, which honors resolve.preserveSymlinks for both.
  const dir = root.replaceAll("\\", "/");
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== "chunk") continue;
    const id = chunk.facadeModuleId?.replaceAll("\\", "/");
    if ((chunk.isEntry && id && relative(dir, id) === "index.html") || extra.some((path) => id?.endsWith("/" + path))) visit(chunk.fileName);
  }
  if (!files.size) return;
  // The default Alto UI face. Other scripts, weights and monospace load on demand.
  for (const path of Object.keys(bundle)) if (/(^|\/)geist-latin-wght-normal-[^/]+\.woff2$/.test(path)) files.add(path);
  return { type: "asset" as const, fileName: STARTUP_FILE, source: JSON.stringify([...files].sort()) };
}

/** Its "appos" is from before the Alto rename: packers read it from builds made with the published SDK, so it stays. */
export const STARTUP_FILE = ".vite/appos-startup.json";

export function startupAssets(extra: string[] = []): Plugin {
  return {
    name: "alto-startup",
    apply: "build",
    generateBundle(_, bundle) {
      const input = startupInput(bundle, this.environment.config.root, extra);
      if (input) this.emitFile(input);
    },
  };
}
