// The Bakeoff runner as one file, dist/bakeoff-runner.mjs, with the Alto CLI's sign-in and MCP client in it and the
// sandbox (Dockerfile, firewall.sh, sandbox.sh, craft.sh and the scripts it runs in containers) as text, so it runs on
// its own (`pnpm exec vite build -c apps/bakeoff/runner/vite.config.ts`; bin.ts and runner.ts say how). Node's own modules stay imports.
import { execFileSync } from "node:child_process";
import { mergeConfig, type Plugin } from "vite";
import { bundleCli } from "../../../packages/cli/scripts/cli-bundle.ts";
import { articles } from "../../examples/gallery/articles.vite.ts";
import { staticCli } from "../../static-cli.vite.ts";

/** virtual:bakeoff-kit-cli: Alto's CLI as one file with its dependencies in it (bundleCli), as text: the kit has nothing installed. */
function kitCli(): Plugin {
  const id = "virtual:bakeoff-kit-cli";
  return {
    name: "bakeoff-kit-cli",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load: async (loaded) => (loaded === `\0${id}` ? `export default ${JSON.stringify(await bundleCli())};` : undefined),
  };
}

export default mergeConfig(staticCli(import.meta.dirname, "bakeoff-runner", "bin.ts"), {
  plugins: [
    articles,
    kitCli(),
    {
      // kit.ts ships Alto's SDK built (packages/sdk/dist), so it's built fresh before kit.ts reads it.
      name: "alto-build",
      buildStart: () => void execFileSync("pnpm", ["client:build"], { cwd: `${import.meta.dirname}/../../..` }),
    },
  ],
});
