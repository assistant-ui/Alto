// appos-client/linux/vite: what appos-client/linux (index.ts) boots, in an app's build, under linux/: unkernel's kernel,
// gzipped (12.7 MB, 4.8 MB so), its licenses (GPL-2.0 for Linux and BusyBox) and SOURCE.md, which names the source and
// carries the written offer (source.ts). The app's distro image goes in through its public/linux/ (image.ts). `vite`
// serves the same files.
//
//   plugins: [...linux(resolve(import.meta.dirname, "linux.json"))]
import { mkdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";
import { checkUnkernel, readConfig, sourceOffer } from "./source.ts";

export function linux(configFile: string): Plugin[] {
  const config = readConfig(configFile);
  const unkernel = checkUnkernel();
  const files: Record<string, () => Uint8Array | string> = {
    "unkernel.wasm.gz": () => gzipSync(readFileSync(resolve(unkernel, "dist/unkernel.wasm"))),
    ...Object.fromEntries(["LICENSE", "LICENSE-MIT", "THIRD-PARTY.md"].map((name) => [name, () => readFileSync(resolve(unkernel, name))])),
    "SOURCE.md": () => sourceOffer(config),
  };
  let outDir = "";
  return [
    {
      // unkernel names its kernel and its GL and Vulkan renderers next to itself (`new URL("./…", import.meta.url)`),
      // which Vite would put in the bundle as they are. index.ts passes the kernel, gzipped, and asks for neither
      // renderer, so they stay out.
      name: "appos-linux-assets-out",
      enforce: "pre",
      transform(code, id) {
        if (!id.startsWith(`${unkernel}/dist/`)) return;
        return code.replace(/new URL\("\.\/([\w.-]+\.(?:wasm|mjs))", import\.meta\.url\)/g, 'new URL("./$1", location.href)');
      },
    },
    {
      name: "appos-linux",
      apply: "build",
      configResolved: (resolved) => void (outDir = resolved.build.outDir),
      async closeBundle() {
        await mkdir(resolve(outDir, "linux"), { recursive: true });
        for (const [name, make] of Object.entries(files)) await writeFile(resolve(outDir, "linux", name), make());
      },
    },
    {
      name: "appos-linux-dev",
      apply: "serve",
      configureServer(server) {
        for (const [name, make] of Object.entries(files)) server.middlewares.use(`/linux/${name}`, (_req, res) => res.end(make()));
      },
    },
  ];
}
