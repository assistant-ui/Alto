// The appos CLI as one file for machines without this repo: scripts/appos.mjs with what it imports from src/ (the
// signing code, src/lib/swbn) built in, on Node 20 and later with nothing installed. The dev server serves it at
// /__appos/cli.mjs (scripts/relay.ts), and appos-cli ships it as dev-tool/appos.mjs (packages/appos-cli/scripts/site.mjs).
// In a checkout, scripts/appos.mjs runs from source.
import { join } from "node:path";
import { build, type Rolldown } from "vite";

/** The bundled CLI's text. */
export async function bundleCli(): Promise<string> {
  const out = await build({
    configFile: false,
    logLevel: "warn",
    root: join(import.meta.dirname, ".."),
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: join(import.meta.dirname, "appos.mjs"),
      write: false,
      target: "node20",
      minify: false,
      rollupOptions: { output: { format: "es", entryFileNames: "appos.mjs" } },
    },
  });
  const [{ output }] = (Array.isArray(out) ? out : [out]) as Rolldown.RolldownOutput[];
  const chunks = output.filter((o): o is Rolldown.OutputChunk => o.type === "chunk");
  if (chunks.length !== 1) throw new Error(`The CLI built into ${chunks.length} files, not one.`);
  return chunks[0].code;
}
