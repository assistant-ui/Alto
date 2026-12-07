// What the build writes next to the runner's extension.js (builtins.ts, BuiltinAssets): esbuild's wasm, gzipped
// (14 MB, 3.6 MB so), which the first build loads (extension.ts).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import type { BuiltinAssets } from "../../builtins.ts";

export default {
  "esbuild.wasm.gz": () => gzipSync(readFileSync(createRequire(import.meta.url).resolve("esbuild-wasm/esbuild.wasm"))),
} satisfies BuiltinAssets;
