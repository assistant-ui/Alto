// The shell's scripts and styles compressed as far as Brotli goes, each beside its file as <file>.br, which
// workers/dashboard/worker.ts squeezedFile answers with. Cloudflare compresses what passes through it quickly rather than
// well: a fifth more for the same file. Not in the service worker's list (scripts/build/pwa.ts), which names files by their address.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, brotliDecompressSync, constants } from "node:zlib";
import type { Plugin } from "vite";
import { afterBuild } from "./after-build.ts";

const compress = promisify(brotliCompress);

export function brotli(): Plugin {
  let dir = "";
  const squeeze = afterBuild("alto-brotli", async () => {
    await Promise.all(
      readdirSync(dir)
        .filter((name) => /\.(?:js|css)$/.test(name))
        .map(async (name) => {
          const file = readFileSync(join(dir, name));
          const small = await compress(file, { params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: file.length } });
          // Browsers keep these for a year: never one that isn't its file.
          if (!brotliDecompressSync(small).equals(file)) throw new Error(`brotli: ${name} doesn't come back as it was`);
          writeFileSync(join(dir, `${name}.br`), small);
        }),
    );
  });
  return {
    ...squeeze,
    configResolved(config) {
      dir = join(config.root, config.build.outDir, config.build.assetsDir);
    },
  };
}
