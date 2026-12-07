// VS Code: Code-OSS's web workbench as an appOS app (did:web:appos.assistant-ui.workers.dev:apps:vscode). The
// workbench is built from source by `pnpm vscode:workbench` (workbench/build.ts) into public/vscode/; this config
// builds the page that starts it and its built-in extensions (extensions/, collected by builtins.ts), each into
// <name>/ next to the page: extension.ts as extension.js, CommonJS, which is how the extension host loads a web
// extension, with `vscode` its own; the folder's other files as they are; and the files its assets.mts makes.
// It puts the terminal's Linux kernel in linux/, and finishes the workbench's extension host page
// (workbench/extension-host-page.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type InlineConfig, type Plugin } from "vite";
import { staticApp } from "../static-app.vite.ts";
import { type BuiltinAssets, collectBuiltins, type LocalBuiltin, workbenchBuiltins } from "./builtins.ts";
import { checkUnkernel, sourceOffer } from "./linux-source.ts";
import { EXTENSION_HOST_PAGE, extensionHostPage } from "./workbench/extension-host-page.ts";

const config = staticApp(import.meta.dirname, "vscode", 10063);
const dist = config.build?.outDir ?? resolve(import.meta.dirname, "dist");
const builtins = collectBuiltins(resolve(import.meta.dirname, "extensions"));

const extension = (builtin: LocalBuiltin, write: boolean): InlineConfig => ({
  configFile: false,
  logLevel: "warn",
  root: import.meta.dirname,
  build: {
    outDir: resolve(dist, builtin.name),
    write,
    emptyOutDir: false,
    copyPublicDir: false,
    target: "es2022",
    lib: { entry: builtin.entry, formats: ["cjs"], fileName: () => "extension.js" },
    rollupOptions: { external: ["vscode"] },
  },
});

/**
 * The terminal's Linux (src/linux.ts): unkernel's kernel, gzipped, its licenses (GPL-2.0 for Linux and BusyBox), and
 * where its source is, with the written offer (linux-source.ts).
 */
const unkernel = checkUnkernel();
const LINUX_FILES: BuiltinAssets = {
  "unkernel.wasm.gz": () => gzipSync(readFileSync(resolve(unkernel, "dist/unkernel.wasm"))),
  ...Object.fromEntries(["LICENSE", "LICENSE-MIT", "THIRD-PARTY.md"].map((name) => [name, () => readFileSync(resolve(unkernel, name))])),
  "SOURCE.md": sourceOffer,
};

/**
 * unkernel names its kernel and its GL and Vulkan renderers next to itself (`new URL("./…", import.meta.url)`), which
 * Vite would put in the bundle as they are. linux.ts passes the kernel, gzipped, and asks for neither renderer, so they
 * stay out.
 */
function unkernelAssetsOut(): Plugin {
  return {
    name: "vscode-unkernel-assets-out",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${unkernel}/dist/`)) return;
      return code.replace(/new URL\("\.\/([\w.-]+\.(?:wasm|mjs))", import\.meta\.url\)/g, 'new URL("./$1", location.href)');
    },
  };
}

const assetsOf = async (builtin: LocalBuiltin): Promise<BuiltinAssets> =>
  builtin.assets ? ((await import(builtin.assets)) as { default: BuiltinAssets }).default : {};

/** The page's list of them, for the workbench's options (src/options/builtins.ts). */
function builtinList(): Plugin {
  const id = "virtual:vscode-builtins";
  return {
    name: "vscode-builtin-list",
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load: (source) => (source === `\0${id}` ? `export default ${JSON.stringify(workbenchBuiltins(builtins))};` : null),
  };
}

function builtinExtensions(): Plugin {
  return {
    name: "vscode-builtin-extensions",
    apply: "build",
    async closeBundle() {
      for (const builtin of builtins.local) {
        const out = resolve(dist, builtin.name);
        for (const file of builtin.files) {
          await mkdir(dirname(join(out, file)), { recursive: true });
          await copyFile(join(builtin.dir, file), join(out, file));
        }
        await build(extension(builtin, true));
        for (const [file, make] of Object.entries(await assetsOf(builtin))) await writeFile(join(out, file), make());
      }
      await mkdir(resolve(dist, "linux"), { recursive: true });
      for (const [name, make] of Object.entries(LINUX_FILES)) await writeFile(resolve(dist, "linux", name), make());
      // APPOS_VSCODE_LOCAL=1: a bundle for a local sandbox (README, "VS Code").
      const page = resolve(dist, EXTENSION_HOST_PAGE);
      writeFileSync(page, extensionHostPage(readFileSync(page, "utf8"), { local: process.env.APPOS_VSCODE_LOCAL === "1" }));
    },
  };
}

/** `pnpm vscode:dev` serves each extension's folder, building its extension.js and making its assets on each request. */
function builtinExtensionsDev(): Plugin {
  return {
    name: "vscode-builtin-extensions-dev",
    apply: "serve",
    configureServer(server) {
      for (const [name, make] of Object.entries(LINUX_FILES)) server.middlewares.use(`/linux/${name}`, (_req, res) => res.end(make()));
      for (const builtin of builtins.local) {
        server.middlewares.use(`/${builtin.name}/`, async (req, res, next) => {
          const file = (req.url ?? "").split("?")[0].slice(1);
          if (file === "extension.js") {
            const result = await build(extension(builtin, false));
            const { output } = (Array.isArray(result) ? result[0] : result) as { output: { code: string }[] };
            res.setHeader("content-type", "text/javascript");
            return res.end(output[0].code);
          }
          const make = (await assetsOf(builtin))[file];
          if (make) return res.end(make());
          if (!builtin.files.includes(file)) return next();
          if (file.endsWith(".json")) res.setHeader("content-type", "application/json");
          res.end(readFileSync(join(builtin.dir, file)));
        });
      }
    },
  };
}

config.plugins?.push(unkernelAssetsOut(), builtinList(), builtinExtensions(), builtinExtensionsDev());
export default config;
