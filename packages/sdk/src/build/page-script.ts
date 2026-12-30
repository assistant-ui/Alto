import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inHead } from "../../../app-bundle/src/swbn/boot-manifest.ts";

/**
 * The service worker hands a request for the app's server to the page that made it. Put the listener in every
 * page of the finished build, as a classic script so it runs before even an inline script's first request.
 * Return those pages so the Next adapter can link their manifest without walking the build again.
 */
export async function writePageScript(
  out: string,
  entry: string,
  fileName: string,
  page: RegExp,
): Promise<string[]> {
  const { build } = await import("esbuild-wasm");
  await build({
    stdin: {
      contents: `import { install } from ${JSON.stringify(entry)};\ninstall();`,
      resolveDir: dirname(entry),
      sourcefile: "alto-page.js",
      loader: "js",
    },
    bundle: true,
    format: "iife",
    target: "es2022",
    minify: true,
    outfile: join(out, fileName),
    logLevel: "warning",
  });
  const script = `<script src="/${fileName}"></script>`;
  const pages = readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && page.test(e.name))
    .map((e) => join(e.parentPath, e.name));
  for (const file of pages) {
    const html = readFileSync(file, "utf8");
    writeFileSync(file, inHead(html, script));
  }
  return pages;
}
