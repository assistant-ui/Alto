// The Bakeoff runner as one file, dist/bakeoff-runner.mjs, with the appOS CLI's sign-in and MCP client in it and the
// sandbox (Dockerfile, firewall.sh, sandbox.sh, craft.sh and the scripts it runs in containers) as text, so it runs on
// its own (`pnpm exec vite build -c apps/bakeoff/runner/vite.config.ts`; bin.ts and runner.ts say how). Node's own modules stay imports.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const REPO = resolve(import.meta.dirname, "../../..");
/** Where the kit's CLI starts: appOS's CLI's developer commands (kit.ts, KIT_CLI). */
const CLI_ENTRY = "packages/appos-cli/dev/commands.mjs";
/** A relative specifier in an import, an export from, or a dynamic import with a plain string. */
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g;

/**
 * virtual:bakeoff-kit-cli: the kit's CLI and every file of the repository it imports, followed import by import from
 * CLI_ENTRY at build time, keyed as kit.ts's glob keys them ("./packages/…"), each as its text. A specifier that names
 * no file fails the build, so the kit never ships a CLI that can't load.
 */
function kitCli(): Plugin {
  const id = "virtual:bakeoff-kit-cli";
  return {
    name: "bakeoff-kit-cli",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load(loaded) {
      if (loaded !== `\0${id}`) return undefined;
      const files: Record<string, string> = {};
      const walk = (path: string) => {
        const key = `./${relative(REPO, path)}`;
        if (key in files) return;
        const text = readFileSync(path, "utf8");
        files[key] = text;
        this.addWatchFile(path);
        for (const [, spec] of text.matchAll(IMPORT)) {
          const to = resolve(dirname(path), spec!);
          if (!existsSync(to)) this.error(`${key} imports ${spec}, which isn't there: the kit's CLI couldn't load it.`);
          walk(to);
        }
      };
      walk(join(REPO, CLI_ENTRY));
      return `export default ${JSON.stringify(files)};`;
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  logLevel: "warn",
  plugins: [
    kitCli(),
    {
      // kit.ts ships appOS's SDK built (packages/appos/dist), so it's built fresh before kit.ts reads it.
      name: "appos-build",
      buildStart: () => void execFileSync("pnpm", ["client:build"], { cwd: `${import.meta.dirname}/../../..` }),
    },
  ],
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "bin.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rolldownOptions: { output: { entryFileNames: "bakeoff-runner.mjs", format: "es" } },
  },
});
