// The appOS CLI as one file for machines without it installed: packages/appos-cli (dev/one-file.mjs, its whole CLI with
// the developer commands built in), with its dependencies and what the commands import from workers/dashboard/src (the
// signing code, lib/swbn) built in, on Node 20 and later with nothing installed. The dev server serves it at
// /__appos/cli.mjs (scripts/relay.ts), and each deploy ships it in the CLI's package as dev-tool/appos.mjs
// (packages/appos-cli/scripts/site.mjs), where an install runs its developer commands from it (src/dev-tool.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build, type Plugin, type Rolldown } from "vite";

const CLI = join(import.meta.dirname, "../packages/appos-cli");

/**
 * The CLI reads its version from its package.json beside its files (src/update.ts, a copy of the Board CLI's), which a
 * single file has none of: the version goes in at build time.
 */
function version(): Plugin {
  const read = `(JSON.parse(readFileSync(join(CLI_DIR, "package.json"), "utf8")) as { version: string }).version`;
  return {
    name: "appos-cli-version",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/packages/appos-cli/src/update.ts")) return;
      if (!code.includes(read)) throw new Error("src/update.ts no longer reads its version as cli-bundle.ts expects.");
      const { version } = JSON.parse(readFileSync(join(CLI, "package.json"), "utf8")) as { version: string };
      return code.replace(read, JSON.stringify(version));
    },
  };
}

/** The bundled CLI's text. */
export async function bundleCli(): Promise<string> {
  const out = await build({
    configFile: false,
    logLevel: "warn",
    root: join(import.meta.dirname, ".."),
    plugins: [version()],
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: join(CLI, "dev/one-file.mjs"),
      write: false,
      target: "node20",
      minify: false,
      rolldownOptions: { output: { format: "es", entryFileNames: "appos.mjs", codeSplitting: false } },
    },
  });
  const [{ output }] = (Array.isArray(out) ? out : [out]) as Rolldown.RolldownOutput[];
  const chunks = output.filter((o): o is Rolldown.OutputChunk => o.type === "chunk");
  if (chunks.length !== 1) throw new Error(`The CLI built into ${chunks.length} files, not one.`);
  return `#!/usr/bin/env node\n${chunks[0].code.replace(/^#!.*\n/, "")}`;
}
