// The Alto CLI as one file for machines without it installed: packages/cli (dev/one-file.mjs, its whole CLI with
// the developer commands built in), with its dependencies and what the commands import from workers/dashboard/src (the
// signing code, lib/swbn) built in, on Node 20 and later with nothing installed. The dev server serves it at
// /__alto/cli.mjs (scripts/relay.ts), and each deploy ships it in the CLI's package as dev-tool/alto.mjs
// (packages/cli/scripts/site.mjs), where an install runs its developer commands from it (src/dev-tool.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build, type Rolldown } from "vite";

const CLI = join(import.meta.dirname, "../packages/cli");

/** The bundled CLI's text. */
export async function bundleCli(): Promise<string> {
  const { version } = JSON.parse(readFileSync(join(CLI, "package.json"), "utf8")) as { version: string };
  const out = await build({
    configFile: false,
    logLevel: "warn",
    root: join(import.meta.dirname, ".."),
    // Its version, which the package reads from its package.json (src/update.ts): one file has none beside it.
    define: { __CLI_VERSION__: JSON.stringify(version) },
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: join(CLI, "dev/one-file.mjs"),
      write: false,
      target: "node20",
      minify: false,
      rolldownOptions: { output: { format: "es", entryFileNames: "alto.mjs", codeSplitting: false } },
    },
  });
  const [{ output }] = (Array.isArray(out) ? out : [out]) as Rolldown.RolldownOutput[];
  const chunks = output.filter((o): o is Rolldown.OutputChunk => o.type === "chunk");
  if (chunks.length !== 1) throw new Error(`The CLI built into ${chunks.length} files, not one.`);
  return `#!/usr/bin/env node\n${chunks[0].code.replace(/^#!.*\n/, "")}`;
}
